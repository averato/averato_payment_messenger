%%%-------------------------------------------------------------------
%%% @doc The messenger's HTTP API (docs/ARCHITECTURE.md). Every call but
%%% registering and recovering carries the phone's device token
%%% (Authorization: Bearer). The live connection is apm_ws.
%%% @end
%%%-------------------------------------------------------------------
-module(apm_api).

-export([radmon/1, invest/1, aip_event/1, ops_alert/1, ops_alerts/1, meter_readings/1, alerts/1, recovery_status/1, status_page/1, merchant/1, checkout/1, health/1, info/1, test_aver/1, push_key/1, challenge/1, register/1, recover/1, me/1, set_own/1, unlock/1, devices/1, remove_device/1, set_kem/1, user/1, account/1,
         ice/1,
         aver_link_challenge/1, aver_link/1, aver/1, map/1]).

health(_) ->
    case {application:get_env(apm, ready, false), catch apm_db:query("SELECT 1", [])} of
        {true, {ok, _}} -> json(200, #{status => ok});
        _ -> json(503, #{status => starting})
    end.

%% Notifications when the app is closed (apm_push).
push_key(_) -> json(200, #{public_key => apm_push:public_key()}).

%% What the app needs to know before signing in: is this the test city?
info(_) -> json(200, #{test_city => apm_relay:test_city(), market => market(), rings => rings(), game_url => game_url(), platform_url => cfg_bin(platform_url),
                       eagent => eagent(), agent_issuers => agent_issuers(), agent_indexes => agent_indexes()}).

%% Does this site's Ledger carry the Payment Rings (the person's electricity
%% bill, their essential credit line, settling)? APM_RINGS=true when it does.
%% Without it the app shows nothing of them and asks nothing, rather than
%% finding out with a failing request.
rings() -> lists:member(application:get_env(apm, rings, ""), ["true", <<"true">>, true]).

%% Is the marketplace open here? On a test city always (test AVER); elsewhere
%% only when this site is set up for it (APM_MARKET=true), which needs
%% MarketEscrow on that chain.
market() -> apm_relay:test_city() orelse lists:member(application:get_env(apm, market, ""), ["true", <<"true">>, true]).

%% Agent indexes this site suggests (APM_AGENT_INDEXES, comma-separated https URLs):
%% anyone may run one; the app checks every result itself.
agent_indexes() ->
    [list_to_binary(string:trim(U)) || U <- string:split(application:get_env(apm, agent_indexes, ""), ",", all),
                                       string:prefix(string:trim(U), "https://") =/= nomatch].

%% The attestation issuers this site's app accepts by default when it checks an
%% agent's membership (docs/AGENT_NETWORK_FORMATS_v0.2.md 2.4). Only a default:
%% the check is made on the phone, against the signatures.
agent_issuers() ->
    [#{id => list_to_binary(string:trim(Id)), name => list_to_binary(string:trim(N))}
     || P <- string:split(application:get_env(apm, agent_issuers, ""), ";", all),
        [Id, N] <- [string:split(P, "=")], string:prefix(string:trim(Id), "did:fvllmp:") =/= nomatch].

%% Whether "On my computer" offers to install eagent (/agents/eagent/): on once
%% the eagent team's installer is public (APM_EAGENT=true), without a new release.
eagent() -> lists:member(application:get_env(apm, eagent, ""), ["true", <<"true">>, true]).

%% Where GeoGame is (the test city may have its own).
game_url() ->
    case application:get_env(apm, game_url, "") of
        U when U =:= ""; U =:= <<>> -> cfg_bin(geogame_url);     % the deployment's GeoGame (APM_GEOGAME_URL)
        U -> iolist_to_binary(U)
    end.

%% A deployment's own address from its settings; null when it has none (no domain is built in).
cfg_bin(K) ->
    case application:get_env(apm, K, "") of
        V when V =:= ""; V =:= <<>> -> null;
        V -> iolist_to_binary(V)
    end.

%% The test city only: test AVER (at most 100 a day, by the faucet).
test_aver(Req) ->
    signed_in(Req, fun(Id) ->
        case maps:get(<<"amount">>, body(Req), 10000000) of
            A when is_integer(A), A > 0, A =< 100000000 -> reply(apm_relay:test_aver(Id, A));
            _ -> json(400, #{error => amount_up_to_100_aver})
        end
    end).

%% -- Registering and recovering (no token yet) --------------------------------------

challenge(Req) -> reply(apm_accounts:challenge(maps:get(<<"purpose">>, body(Req), null))).
register(Req) ->
    R = apm_accounts:register(body(Req)),
    case R of {ok, _} -> apm_geo:registered(Req); _ -> ok end,
    reply(R, 201).
recover(Req) -> reply(apm_accounts:recover(body(Req))).

%% -- The account ----------------------------------------------------------------------

me(Req) -> signed_in(Req, fun(Id) -> apm_geo:active(Id, Req), json(200, apm_accounts:me(Id)) end).

%% The account's post-quantum (ML-KEM-768) key, signed by its identity key.
set_kem(Req) -> signed_in(Req, fun(Id) -> reply(apm_accounts:set_kem(Id, body(Req))) end).

%% Account alerts (opt-in): this phone's push address for Ledger events about
%% my account; {endpoint, on: true|false}, or without `on' only the state.
alerts(Req) -> signed_in(Req, fun(Id) -> B = body(Req), reply(apm_alerts:set(Id, maps:get(<<"endpoint">>, B, null), maps:get(<<"on">>, B, undefined))) end).

%% The owner's own profile, encrypted on their phone with their recovery words.
set_own(Req) -> signed_in(Req, fun(Id) -> reply(apm_accounts:set_own(Id, maps:get(<<"own_enc">>, body(Req), null))) end).

%% The PIN: the vault's pepper (423 while locked).
unlock(Req) ->
    this_device(Req, fun(_, Dev) ->
        case apm_accounts:unlock(Dev, maps:get(<<"pin">>, body(Req), null)) of
            {ok, R} -> json(200, R);
            {error, locked, S} -> json(423, #{error => locked, locked_s => S});
            {error, wrong_pin} -> json(403, #{error => wrong_pin})
        end
    end).

%% The account's devices; removing another one (a lost phone).
devices(Req) -> this_device(Req, fun(Id, Dev) -> json(200, #{devices => apm_accounts:devices(Id, Dev)}) end).
remove_device(#{bindings := #{<<"id">> := D}} = Req) ->
    this_device(Req, fun(Id, Dev) -> reply(case apm_accounts:remove_device(Id, Dev, D) of ok -> {ok, #{removed => true}}; E -> E end) end).

%% Public keys and names, to anyone (no sign-in): the server does not learn
%% which account looks up whom.
user(#{bindings := #{<<"username">> := U}}) -> found(apm_accounts:lookup(U)).

account(#{bindings := #{<<"id">> := A}}) -> found(case uuid(A) of true -> apm_accounts:profile(A); false -> none end).

%% Contacts live on the phones only (owner's decision, 26 Nov 2026): the
%% server keeps no list of who knows whom.

%% The STUN servers for a direct call (never a relay).
ice(_) -> json(200, apm_calls:ice()).                         % no sign-in: not who is about to connect

%% -- AVER -----------------------------------------------------------------------------------

aver_link_challenge(Req) ->
    signed_in(Req, fun(Id) ->
        case string:trim(maps:get(<<"full_name">>, body(Req), <<>>)) of
            N when byte_size(N) >= 3, byte_size(N) =< 120 -> reply(apm_relay:link_challenge(Id, N));
            _ -> json(400, #{error => full_name_required})
        end
    end).

aver_link(Req) ->
    signed_in(Req, fun(Id) ->
        B = body(Req),
        reply(apm_relay:link(Id, maps:get(<<"nonce">>, B, null), maps:get(<<"signature">>, B, null)))
    end).

aver(Req) ->
    signed_in(Req, fun(_) ->
        <<"/api/aver/citizen", Rest/binary>> = cowboy_req:path(Req),
        apm_relay:aver(Req, Rest)
    end).

%% The radiation monitor's public readings for the map (no sign-in: they are public data).
radmon(#{bindings := #{<<"what">> := W}}) -> apm_relay:radmon(W).

%% The Averato Investment Platform: the person's own calls, and its signed notices.
invest(Req) -> signed_in(Req, fun(_) -> <<"/api/invest", Rest/binary>> = cowboy_req:path(Req), apm_relay:invest(Req, Rest) end).
aip_event(Req) -> apm_alerts:aip_event(Req).

%% Operations alerts: a monitor on this machine posts one; the owner's app reads them.
ops_alert(Req) -> apm_ops:post(Req).
ops_alerts(Req) -> signed_in(Req, fun(Id) -> json(200, apm_ops:mine(Id)) end).

%% A meter gateway's readings (a deployment's own, e.g. behind meters.<domain>).
meter_readings(Req) -> apm_relay:meter_readings(Req).

%% A new phone waiting for its recovery: public, by its wallet.
recovery_status(#{bindings := #{<<"wallet">> := W}}) -> apm_relay:recovery_status(W).

%% The city's public status page, from the Ledger.
status_page(#{bindings := #{<<"file">> := F}}) -> apm_relay:status_page(F).

%% Merchant checkout (P-9): a shop's server with its merchant key, and the
%% payment page's public view of a request. Neither needs a messenger account.
merchant(Req) ->
    <<"/api/merchant/v1", Rest/binary>> = cowboy_req:path(Req),
    apm_relay:merchant(Req, Rest).
checkout(#{bindings := #{<<"id">> := Id}} = Req) -> apm_relay:checkout(Req, Id).

%% -- The map -----------------------------------------------------------------------------------

map(#{bindings := B} = Req) ->
    signed_in(Req, fun(_) ->
        case {cowboy_req:path(Req), B} of
            {<<"/api/map/machines">>, _} -> apm_relay:map(Req, machines);
            {_, #{<<"id">> := M}} -> case re:run(M, "^[A-Za-z0-9_-]{1,64}$") of
                                         {match, _} -> apm_relay:map(Req, {machine, M});
                                         nomatch -> json(404, #{error => not_found})
                                     end;
            {<<"/api/map/prizes">>, _} -> apm_relay:map(Req, prizes);
            {<<"/api/map/sponsors">>, _} -> apm_relay:map(Req, sponsors)
        end
    end).

%% -- helpers ------------------------------------------------------------------------------------

this_device(Req, F) ->
    case apm_accounts:device_of(cowboy_req:header(<<"authorization">>, Req, undefined)) of
        {ok, Id, Dev} -> F(Id, Dev);
        none -> json(401, #{error => not_signed_in})
    end.

signed_in(Req, F) ->
    case apm_accounts:by_token(cowboy_req:header(<<"authorization">>, Req, undefined)) of
        {ok, Id} -> F(Id);
        none -> json(401, #{error => not_signed_in})
    end.


uuid(X) -> is_binary(X) andalso re:run(X, "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$") =/= nomatch.

found(none) -> json(404, #{error => not_found});
found(P) -> json(200, P).

body(Req) -> case maps:get(json, Req, #{}) of M when is_map(M) -> M; _ -> #{} end.

reply(R) -> reply(R, 200).
reply({ok, R}, S) -> json(S, R);
reply({error, E}, _) when is_atom(E); is_binary(E) -> json(422, #{error => E});
reply({error, E}, _) -> json(422, #{error => iolist_to_binary(io_lib:format("~p", [E]))}).

json(S, B) -> {json, S, #{}, B}.
