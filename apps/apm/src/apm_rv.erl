%%%-------------------------------------------------------------------
%%% @doc The anonymous meeting point (owner's decision, 26 Nov 2026: really
%%% peer to peer, introductions by random IDs, empty notifications).
%%%
%%% A WebSocket (/ws/rv) with no sign-in. A phone joins random-looking IDs:
%%% for each contact, one that only the two of them can compute (from their
%%% key pair, changing every day), and its own request ID. Two connections
%%% that joined the same ID are told so ("here") and can pass each other the
%%% setup of a direct link or a call. The server does not know whose IDs
%%% they are, keeps nothing on disk, and forgets an ID when no connection
%%% holds it.
%%%
%%% When nobody is there:
%%%  - a call offer is held (in memory) for 45 s for whoever joins that ID;
%%%  - with a wake ID, the phones registered for it get an empty
%%%    notification ("open the app"): no sender, no type, no content. A
%%%    phone registers its push address for its own wake IDs, in memory only,
%%%    for at most 3 days, renewed while it is online.
%%%
%%% A phone's own other devices hold the same IDs as it does, so the phone
%%% itself says when none of the other side's devices is there: `hold' on a
%%% call setup (held as if nobody were there), and `wake' (an empty notice).
%%%
%%% in:  join {tokens}, push {endpoint, wake}, signal {token, payload[, wake, hold]},
%%%      wake {token, wake}, ping
%%% out: here {token}, signal {token, payload}, absent {token, call_id?},
%%%      held {token, call_id}, error
%%% @end
%%%-------------------------------------------------------------------
-module(apm_rv).

-export([only/0, health/1, init/1, websocket_init/1, websocket_handle/2, websocket_info/2]).

-define(MAX_TOKENS, 3000).
-define(MAX_BYTES, 16384).
-define(HOLD_MS, 45000).
-define(PUSH_DAYS, 3).
-define(WAKE_EVERY_MS, 600000).          % one notice per wake ID per 10 minutes (calls: each call)
-define(TYPES, [<<"link.hello">>, <<"link.offer">>, <<"link.answer">>, <<"link.ice">>, <<"link.want">>, <<"link.close">>,
                <<"call.offer">>, <<"call.answer">>, <<"call.ice">>, <<"call.end">>, <<"call.busy">>,
                <<"request">>, <<"request.ack">>,
                <<"agent.hello">>, <<"agent.offer">>, <<"agent.answer">>, <<"agent.ice">>, <<"agent.close">>,
                <<"gcall.ring">>, <<"gcall.join">>, <<"gcall.here">>, <<"gcall.offer">>, <<"gcall.answer">>, <<"gcall.ice">>, <<"gcall.leave">>, <<"gcall.listen">>]).
-define(WAKES, [<<"link.want">>, <<"link.offer">>, <<"call.offer">>, <<"request">>]).
-define(REQ_PER_CONN, 20).               % contact requests per connection per hour
-define(REQ_PER_TOKEN, 60).              % ... and to one person's request ID per hour, from everyone
-define(RATE, 300).                       % frames per second, per connection (a call's ICE candidates come in bursts)

init(State) -> {ok, State}.

websocket_init(State) ->
    erlang:send_after(1000, self(), tick),
    {ok, State#{tokens => [], frames => 0}}.

websocket_handle({text, <<"ping">>}, State) -> {reply, {text, <<"pong">>}, State};
%% Too many this second: dropped (said so once); far too many: closed.
websocket_handle({text, _}, #{frames := N} = State) when N >= ?RATE * 5 -> {reply, close, State};
websocket_handle({text, _}, #{frames := N} = State) when N >= ?RATE ->
    {reply, [out(#{type => error, error => too_fast}) || N =:= ?RATE], State#{frames => N + 1}};
websocket_handle({text, Bin}, #{frames := N} = State) when byte_size(Bin) =< ?MAX_BYTES * 4 ->
    try jsx:decode(Bin, [return_maps]) of
        M when is_map(M) -> handle(M, State#{frames => N + 1});
        _ -> {reply, out(#{type => error, error => bad_frame}), State}
    catch _:_ -> {reply, out(#{type => error, error => bad_frame}), State}
    end;
websocket_handle(_, State) -> {reply, [out(#{type => error, error => too_large}), close], State}.

%% The IDs this connection stands for now (replacing the previous ones).
handle(#{<<"type">> := <<"join">>, <<"tokens">> := Ts}, #{tokens := Old} = State) when is_list(Ts), length(Ts) =< ?MAX_TOKENS ->
    case lists:all(fun token/1, Ts) of
        false -> {reply, out(#{type => error, error => bad_token}), State};
        true ->
            New = lists:usort(Ts),
            [pg:leave(apm, {rv, T}, self()) || T <- Old -- New],
            Added = New -- Old,
            [pg:join(apm, {rv, T}, self()) || T <- Added],
            Here = [T || T <- Added, others(T) =/= []],
            [P ! {rv_here, T} || T <- Here, P <- others(T)],
            Held = lists:append([held_for(T) || T <- Added]),
            {reply, [out(#{type => here, token => T}) || T <- Here] ++ Held, State#{tokens => New}}
    end;
handle(#{<<"type">> := <<"push">>, <<"endpoint">> := E, <<"wake">> := Ws}, State) when is_list(Ws), length(Ws) =< ?MAX_TOKENS ->
    case not only() andalso apm_push:valid_endpoint(E) andalso lists:all(fun token/1, Ws) of
        false -> {reply, out(#{type => error, error => bad_push}), State};
        true ->
            Until = erlang:system_time(second) + ?PUSH_DAYS * 86400,
            Now = erlang:system_time(second),
            _ = ets:select_delete(apm_rv_push, [{{'_', E, '_'}, [], [true]}, {{'_', '_', '$1'}, [{'<', '$1', Now}], [true]}]),
            true = ets:insert(apm_rv_push, [{W, E, Until} || W <- lists:usort(Ws)]),
            {ok, State}
    end;
handle(#{<<"type">> := <<"signal">>, <<"token">> := T, <<"payload">> := #{<<"type">> := Ty} = P} = M, #{tokens := Mine} = State) ->
    Wake = maps:get(<<"wake">>, M, null),
    case {token(T), lists:member(T, Mine), lists:member(Ty, ?TYPES), byte_size(jsx:encode(P)) =< ?MAX_BYTES,
          Wake =:= null orelse token(Wake)} of
        {true, true, true, true, true} when Ty =:= <<"request">> ->
            case request_allowed(T, State) of
                {ok, State2} -> deliver(T, Ty, P, Wake, M, State2);
                too_many -> {reply, out(#{type => error, error => too_many_requests, token => T}), State}
            end;
        {true, true, true, true, true} -> deliver(T, Ty, P, Wake, M, State);
        {_, false, _, _, _} -> {reply, out(#{type => error, error => join_first, token => T}), State};
        _ -> {reply, out(#{type => error, error => bad_signal, token => T}), State}
    end;
handle(#{<<"type">> := <<"wake">>, <<"token">> := T, <<"wake">> := W}, #{tokens := Mine} = State) ->
    case token(T) andalso token(W) andalso lists:member(T, Mine) of
        true -> wake(<<"link.want">>, W, null), {ok, State};
        false -> {reply, out(#{type => error, error => bad_wake}), State}
    end;
handle(_, State) -> {reply, out(#{type => error, error => unknown_frame}), State}.

%% Passed to the others at T; held / woken when none of the other side is there.
deliver(T, Ty, P, Wake, M, State) ->
    case {others(T), maps:get(<<"hold">>, M, false) =:= true} of
        {[], _} -> absent(T, Ty, P, Wake, State);
        {Ps, false} -> [X ! {rv_signal, T, P} || X <- Ps], {ok, State};
        {Ps, true} -> [X ! {rv_signal, T, P} || X <- Ps], absent(T, Ty, P, Wake, State)
    end.

%% Contact requests: at most ?REQ_PER_CONN an hour from one connection, and
%% ?REQ_PER_TOKEN an hour to one person's request ID (from everyone), so
%% nobody is flooded; the server still does not know who asks whom.
request_allowed(T, State) ->
    Now = erlang:monotonic_time(second),
    Mine = [X || X <- maps:get(requests, State, []), Now - X < 3600],
    case length(Mine) >= ?REQ_PER_CONN of
        true -> too_many;
        false ->
            case ets:lookup(apm_req_rate, T) of
                [{_, N, Since}] when Now - Since < 3600, N >= ?REQ_PER_TOKEN -> too_many;
                [{_, N, Since}] when Now - Since < 3600 -> true = ets:insert(apm_req_rate, {T, N + 1, Since}), {ok, State#{requests => [Now | Mine]}};
                _ -> true = ets:insert(apm_req_rate, {T, 1, Now}), {ok, State#{requests => [Now | Mine]}}
            end
    end.

%% Nobody else holds T now.
absent(T, Ty, P, Wake, State) ->
    CallId = maps:get(<<"call_id">>, P, null),
    Now = erlang:monotonic_time(millisecond),
    Calling = [x || {_, From, C, At, _} <- ets:lookup(apm_held_calls, T), From =:= self(), C =:= CallId, Now - At < ?HOLD_MS],
    wake(Ty, Wake, CallId),
    case {Ty, Calling} of
        {<<"call.offer">>, _} when is_binary(CallId) ->
            true = ets:insert(apm_held_calls, {T, self(), CallId, Now, P}),
            {reply, out(#{type => held, token => T, call_id => CallId}), State};
        {<<"call.end">>, _} ->
            ets:match_delete(apm_held_calls, {T, '_', CallId, '_', '_'}),
            {ok, State};
        {<<"call.", _/binary>>, [_ | _]} ->
            true = ets:insert(apm_held_calls, {T, self(), CallId, Now, P}),
            {reply, out(#{type => held, token => T, call_id => CallId}), State};
        _ -> {reply, out(#{type => absent, token => T, call_id => CallId, payload_type => Ty}), State}
    end.

%% An empty notice to the phones registered for this wake ID.
wake(Ty, W, CallId) when is_binary(W) ->
    case lists:member(Ty, ?WAKES) of
        false -> ok;
        true ->
            Key = case Ty of <<"call.offer">> -> {W, CallId}; _ -> W end,
            Now = erlang:monotonic_time(millisecond),
            case ets:lookup(apm_wakes, Key) of
                [{_, At}] when Now - At < ?WAKE_EVERY_MS -> ok;
                _ ->
                    true = ets:insert(apm_wakes, {Key, Now}),
                    Secs = erlang:system_time(second),
                    TTL = case Ty of <<"call.offer">> -> 45; _ -> 86400 end,
                    [apm_push:wake(E, TTL) || {_, E, Until} <- ets:lookup(apm_rv_push, W), Until > Secs],
                    ok
            end
    end;
wake(_, _, _) -> ok.

%% Call setups held for T, from another connection, still fresh (then gone).
held_for(T) ->
    Now = erlang:monotonic_time(millisecond),
    Me = self(),
    All = ets:lookup(apm_held_calls, T),
    Mine = [H || {_, From, _, _, _} = H <- All, From =/= Me],
    [ets:delete_object(apm_held_calls, H) || H <- Mine],
    [out(#{type => signal, token => T, payload => P}) || {_, _, _, At, P} <- lists:keysort(4, Mine), Now - At < ?HOLD_MS].

websocket_info({rv_here, T}, State) -> {reply, out(#{type => here, token => T}), State};
websocket_info({rv_signal, T, P}, State) -> {reply, out(#{type => signal, token => T, payload => P}), State};
websocket_info(tick, State) -> erlang:send_after(1000, self(), tick), {ok, State#{frames => 0}};
websocket_info(_, State) -> {ok, State}.

others(T) -> pg:get_members(apm, {rv, T}) -- [self()].

%% A random-looking ID: base64url, 22 to 64 characters (128 to 384 bits).
token(T) when is_binary(T), byte_size(T) >= 22, byte_size(T) =< 64 ->
    re:run(T, "^[A-Za-z0-9_-]+$") =/= nomatch;
token(_) -> false.

out(M) -> {text, jsx:encode(M)}.

%% A meeting point on its own (APM_MODE=rv, docs/MEETING_POINT.md): anyone may run
%% one; no database, no accounts, nothing kept. It passes setup messages between
%% the IDs that join it. Wakes stay with the meeting point a phone registered its
%% push address with (push addresses are bound to that server's key), so here
%% `push' frames are refused.
only() -> application:get_env(apm, mode, "full") =:= "rv".
health(_) -> {json, 200, #{}, #{status => ok, mode => rv}}.
