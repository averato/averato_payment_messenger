%%% Account alerts (owner, 20 Dec 2026: opt-in). A phone may switch them on in
%%% Account security; only then its push address is kept, under its account
%%% (account_alerts). The Ledger tells this server, by a signed webhook, about a
%%% few events concerning an account: someone asking to move it to a new phone
%%% (to the person and to their trusted contacts), the move started or finished,
%%% the account moved to new contracts, a support reply, a payment reported to
%%% its receiver. For each, the person's phones with alerts on get an EMPTY push
%%% (no payload, like every push here): "open the app". Nothing else is kept.
-module(apm_alerts).
-export([aip_event/1, set/3, subscribe/0, start/0, event/1, accounts_for/1, participants_of/2, verify/3]).

-define(MAX_PER_ACCOUNT, 5).
-define(TYPES, [<<"ledger.recovery.asked">>, <<"ledger.recovery.started">>, <<"ledger.recovery.finished">>,
                <<"ledger.account.moved">>, <<"ledger.support.reply">>, <<"ledger.payment.reported">>,
                <<"ledger.payroll.due">>]).

%% Switch alerts on or off for this phone's push address; with On undefined,
%% only say whether they are on.
set(Account, Endpoint, On) ->
    case apm_push:valid_endpoint(Endpoint) of
        false -> {error, bad_endpoint};
        true ->
            case On of
                true ->
                    {ok, [{N}]} = apm_db:query("SELECT count(*)::int FROM account_alerts WHERE account_id = $1::text::uuid", [Account]),
                    case N >= ?MAX_PER_ACCOUNT of
                        true -> {error, too_many_phones};
                        false ->
                            {ok, _} = apm_db:query("INSERT INTO account_alerts (account_id, endpoint) VALUES ($1::text::uuid, $2) "
                                                   "ON CONFLICT DO NOTHING", [Account, Endpoint]),
                            {ok, #{on => true}}
                    end;
                false ->
                    {ok, _} = apm_db:query("DELETE FROM account_alerts WHERE account_id = $1::text::uuid AND endpoint = $2", [Account, Endpoint]),
                    {ok, #{on => false}};
                _ ->
                    {ok, R} = apm_db:query("SELECT 1 FROM account_alerts WHERE account_id = $1::text::uuid AND endpoint = $2", [Account, Endpoint]),
                    {ok, #{on => R =/= []}}
            end
    end.

%% -- The Ledger's events -----------------------------------------------------------------

%% Subscribe once (the secret is kept in server_keys, never shown), retrying
%% until the Ledger answers; only where APM_LEDGER_EVENTS_URL is set.
start() ->
    case application:get_env(apm, ledger_events_url, "") of
        U when U =:= ""; U =:= <<>>; U =:= undefined -> ok;
        _ -> _ = spawn(fun() -> timer:sleep(5000), loop() end), ok
    end.
loop() ->
    case catch subscribe() of
        ok -> ok;
        Other -> logger:notice("alerts: not subscribed yet (~p), again in a minute", [Other]), timer:sleep(60000), loop()
    end.

subscribe() ->
    case secret() of
        {ok, _} -> ok;
        none ->
            Url = iolist_to_binary(application:get_env(apm, ledger_events_url, "")),
            case apm_relay:ledger(post, "/v1/webhook-subscriptions", #{url => Url, event_types => ?TYPES}) of
                {ok, #{<<"subscription_id">> := Id, <<"secret">> := S}} ->
                    {ok, _} = apm_db:query("INSERT INTO server_keys (name, public_key, private_key) VALUES ('ledger_events', $1, $2) "
                                           "ON CONFLICT (name) DO NOTHING", [integer_to_binary(Id), S]),
                    logger:notice("alerts: subscribed to the Ledger's events (subscription ~p)", [Id]),
                    ok;
                E -> E
            end
    end.

secret() ->
    case apm_db:query("SELECT private_key FROM server_keys WHERE name = 'ledger_events'", []) of
        {ok, [{S}]} -> {ok, S};
        _ -> none
    end.

%% X-Averato-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>, within 5 minutes.
verify(Secret, Header, Raw) ->
    Parts = maps:from_list([list_to_tuple(binary:split(P, <<"=">>)) || P <- binary:split(Header, <<",">>, [global]), binary:match(P, <<"=">>) =/= nomatch]),
    case {maps:find(<<"t">>, Parts), maps:find(<<"v1">>, Parts)} of
        {{ok, T}, {ok, V1}} ->
            Fresh = try abs(erlang:system_time(second) - binary_to_integer(T)) =< 300 catch _:_ -> false end,
            Want = binary:encode_hex(crypto:mac(hmac, sha256, Secret, <<T/binary, ".", Raw/binary>>), lowercase),
            Fresh andalso byte_size(V1) =:= byte_size(Want) andalso crypto:hash_equals(Want, string:lowercase(V1));
        _ -> false
    end.

%% POST /api/ledger-events (no JSON plugin: the raw body is what is signed).
event(Req0) ->
    {ok, Raw, Req} = read_all(Req0, <<>>),
    Sig = cowboy_req:header(<<"x-averato-signature">>, Req, <<>>),
    case secret() of
        none -> {status, 503};
        {ok, Secret} ->
            case verify(Secret, Sig, Raw) of
                false -> {status, 401};
                true ->
                    case catch jsx:decode(Raw, [return_maps]) of
                        #{<<"event_type">> := Type, <<"data">> := Data} = E ->
                            Seen = seen(maps:get(<<"event_id">>, E, null)),
                            _ = Seen orelse alert(Type, Data),
                            {status, 200};
                        _ -> {status, 400}
                    end
            end
    end.

%% The investment platform's notices ("aip.notice", one per investor): the
%% same signature scheme, its secret from APM_AIP_EVENTS_SECRET (the platform
%% subscribed us and handed it over in a file). An empty push to the person's
%% phones with alerts on; the text is fetched in the app.
aip_event(Req0) ->
    {ok, Raw, Req} = read_all(Req0, <<>>),
    Sig = cowboy_req:header(<<"x-averato-signature">>, Req, <<>>),
    case iolist_to_binary(application:get_env(apm, aip_events_secret, "")) of
        <<>> -> {status, 503};
        Secret ->
            case verify(Secret, Sig, Raw) of
                false -> {status, 401};
                true ->
                    case catch jsx:decode(Raw, [return_maps]) of
                        #{<<"data">> := #{<<"participant_id">> := P}} = E when is_binary(P) ->
                            _ = seen({aip, maps:get(<<"event_id">>, E, null)}) orelse
                                [apm_push:wake(Ep, 86400) || A <- accounts_for(P), Ep <- endpoints(A)],
                            {status, 200};
                        #{} -> {status, 200};
                        _ -> {status, 400}
                    end
            end
    end.

read_all(Req, Acc) ->
    case cowboy_req:read_body(Req, #{length => 65536}) of
        {ok, B, R} -> {ok, <<Acc/binary, B/binary>>, R};
        {more, B, R} when byte_size(Acc) < 262144 -> read_all(R, <<Acc/binary, B/binary>>);
        {more, _, R} -> {ok, Acc, R}
    end.

%% The same event may come again (retries): wake once.
seen(null) -> false;
seen({aip, null}) -> false;
seen(Id) ->
    case ets:info(apm_alert_seen, size) > 20000 of true -> ets:delete_all_objects(apm_alert_seen); false -> ok end,
    not ets:insert_new(apm_alert_seen, {Id}).

alert(Type, Data) ->
    TTL = case Type of <<"ledger.recovery.", _/binary>> -> 259200; _ -> 86400 end,
    [apm_push:wake(E, TTL) || P <- participants_of(Type, Data), A <- accounts_for(P), E <- endpoints(A)],
    ok.

%% Whose phones an event concerns.
participants_of(<<"ledger.recovery.asked">>, D) -> [maps:get(<<"person_id">>, D, null) | maps:get(<<"contact_ids">>, D, [])];
participants_of(<<"ledger.recovery.started">>, D) -> [maps:get(<<"person_id">>, D, null)];
participants_of(<<"ledger.recovery.finished">>, D) -> [maps:get(<<"person_id">>, D, null)];
participants_of(<<"ledger.account.moved">>, D) -> [maps:get(<<"participant_id">>, D, null)];
participants_of(<<"ledger.support.reply">>, D) -> [maps:get(<<"participant_id">>, D, null)];
participants_of(<<"ledger.payment.reported">>, D) -> [maps:get(<<"payee_id">>, D, null)];
participants_of(_, _) -> [].        % payroll.due names a company: its members' accounts are not known here yet

accounts_for(P) when is_binary(P) ->
    {ok, Rows} = apm_db:query("SELECT account_id::text FROM accounts WHERE aver_participant = $1", [P]),
    [A || {A} <- Rows];
accounts_for(_) -> [].

endpoints(Account) ->
    {ok, Rows} = apm_db:query("SELECT endpoint FROM account_alerts WHERE account_id = $1::text::uuid", [Account]),
    [E || {E} <- Rows].
