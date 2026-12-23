%%% Operations alerts (owner's payment-system plan, 23 Dec 2026): the platform's
%%% and this server's monitors tell a person when something is down. Independent
%%% of the Ledger, which may be the thing that is down: a monitor on this machine
%%% posts {text} with a token; the people named in APM_OPS_ALERT_PARTICIPANTS (AVER
%%% participant ids, the owner today) get an empty push on the phones where they
%%% switched account alerts on, and the text as a red line in the app while it is
%%% open. Kept in memory only, for a day, the last 20.
-module(apm_ops).
-export([post/1, mine/1, recipients/0, clean/1]).

-define(T, apm_ops_alerts).
-define(KEEP_S, 86400).
-define(MAX, 20).

post(Req) ->
    Token = iolist_to_binary(application:get_env(apm, ops_alert_token, "")),
    Auth = cowboy_req:header(<<"authorization">>, Req, <<>>),
    case byte_size(Token) >= 24 andalso crypto:hash_equals(crypto:hash(sha256, Auth), crypto:hash(sha256, <<"Bearer ", Token/binary>>)) of
        false -> {json, 401, #{}, #{error => not_allowed}};
        true ->
            case maps:get(json, Req, #{}) of
                #{<<"text">> := T} when is_binary(T), byte_size(T) > 0 ->
                    Text = clean(T),
                    At = erlang:system_time(second),
                    ets:insert(?T, {{At, erlang:unique_integer([monotonic])}, Text}),
                    prune(At),
                    [apm_push:wake(E, 3600) || P <- recipients(), A <- apm_alerts:accounts_for(P), E <- endpoints(A)],
                    {json, 200, #{}, #{sent => true}};
                _ -> {json, 400, #{}, #{error => text_required}}
            end
    end.

%% For the app: the recent alerts, only for a recipient's account.
mine(Account) ->
    {ok, Rows} = apm_db:query("SELECT aver_participant FROM accounts WHERE account_id = $1::text::uuid", [Account]),
    case [P || {P} <- Rows, is_binary(P), lists:member(P, recipients())] of
        [] -> #{alerts => []};
        _ ->
            prune(erlang:system_time(second)),
            #{alerts => [#{at => At, text => T} || {{At, _}, T} <- lists:reverse(ets:tab2list(?T))]}
    end.

recipients() ->
    case application:get_env(apm, ops_alert_participants, "") of
        V when is_list(V); is_binary(V) -> [P || P <- binary:split(iolist_to_binary(V), [<<",">>, <<" ">>], [global, trim_all])];
        _ -> []
    end.

%% Text only: at most 500 characters, no control characters, no links.
clean(T0) ->
    T1 = re:replace(T0, "[\\x00-\\x1f\\x7f]+", " ", [global, unicode, {return, binary}]),
    T2 = re:replace(T1, "(?i)\\b(https?://|www\\.)\\S+", "[link removed]", [global, unicode, {return, binary}]),
    case string:length(T2) > 500 of true -> iolist_to_binary(string:slice(T2, 0, 500)); false -> T2 end.

prune(Now) ->
    _ = ets:select_delete(?T, [{{{'$1', '_'}, '_'}, [{'<', '$1', Now - ?KEEP_S}], [true]}]),
    case ets:info(?T, size) > ?MAX of
        true -> ets:delete(?T, ets:first(?T)), prune(Now);
        false -> ok
    end.

endpoints(Account) ->
    {ok, Rows} = apm_db:query("SELECT endpoint FROM account_alerts WHERE account_id = $1::text::uuid", [Account]),
    [E || {E} <- Rows].
