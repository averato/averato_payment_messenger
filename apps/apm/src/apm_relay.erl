%%%-------------------------------------------------------------------
%%% @doc Averato City, relayed for the app (so it talks only to its own
%%% origin), for signed-in accounts only:
%%%   - AVER: the citizen API (`aver_api_url', the portal's
%%%     /api/aver-citizen): the person signs in with their wallet and signs
%%%     each payment; only the calls the app makes pass. The citizen
%%%     session travels as X-Aver-Session and is never kept here.
%%%   - Opening the AVER account (`link_challenge', `link'): the server, as
%%%     the platform service `service.messenger', asks the Averato Ledger
%%%     for a text naming the person; their wallet signs it; the Ledger
%%%     opens the account in their full name, bound to that wallet.
%%%   - The map: Averato GeoGame's public machines, prizes and sponsors.
%%%   - The test city (`test_faucet_url' set): test AVER from the test
%%%     city's faucet, never on the real chain.
%%%
%%% `aver_api_kind': portal (the portal's /api/aver-citizen, which maps the
%%% paths) or ledger (a Ledger directly, as the test city has no portal:
%%% /challenge and /session are its /v1/citizen/..., the rest /v1/...).
%%% @end
%%%-------------------------------------------------------------------
-module(apm_relay).

-export([radmon/1, invest/2, invest_allowed/2, meter_readings/1, ledger/3, recovery_status/1, status_page/1, merchant/2, checkout/2, merchant_allowed/2, aver/2, link_challenge/2, link/3, map/2, allowed/2, test_city/0, test_aver/2]).

-define(TIMEOUT_MS, 20000).

url(Key, Default) ->
    case application:get_env(apm, Key, "") of
        U when is_list(U), U =/= "" -> string:trim(U, trailing, "/");
        U when is_binary(U), U =/= <<>> -> string:trim(binary_to_list(U), trailing, "/");
        _ -> Default
    end.

%% -- AVER: the citizen API -----------------------------------------------------

aver(Req, Rest) ->
    Method = cowboy_req:method(Req),
    case allowed(Method, Rest) of
        false -> {json, 404, #{}, #{error => not_relayed}};
        true ->
            Qs = query_for(Rest, cowboy_req:qs(Req)),
            H = [{"authorization", "Bearer " ++ binary_to_list(S)} || S <- [cowboy_req:header(<<"x-aver-session">>, Req, undefined)], S =/= undefined]
                ++ [{"idempotency-key", binary_to_list(K)} || K <- [cowboy_req:header(<<"idempotency-key">>, Req, undefined)], K =/= undefined],
            Body = case maps:get(json, Req, #{}) of B when is_map(B) -> B; _ -> #{} end,
            Path = case application:get_env(apm, aver_api_kind, "portal") of
                       K when K =:= "ledger"; K =:= <<"ledger">>; K =:= ledger ->
                           case Rest of
                               <<"/challenge">> -> <<"/v1/citizen/challenge">>;
                               <<"/session">> -> <<"/v1/citizen/session">>;
                               _ -> <<"/v1", Rest/binary>>
                           end;
                       _ -> Rest
                   end,
            pass(Method, url(aver_api_url, "") ++ binary_to_list(<<Path/binary, Qs/binary>>), H, Body)
    end.

%% -- Merchant checkout (P-9; docs/MERCHANT_CHECKOUT.md) -------------------------------------
%% A shop's server, with its merchant key (Bearer avk_…), passed to the Ledger
%% unchanged: asking for payment requests, reading and cancelling them, and
%% subscribing to their "paid" webhook. Nothing else is relayed, and the Ledger
%% itself refuses a key anything beyond these (401 not_for_a_merchant_key).
%% Only where this server talks to the Ledger directly (ledger mode).
merchant(Req, Rest) ->
    Method = cowboy_req:method(Req),
    Key = cowboy_req:header(<<"authorization">>, Req, <<>>),
    case {ledger_mode() andalso merchant_relay_on(), merchant_allowed(Method, Rest), re:run(Key, "^Bearer avk_[0-9a-f]{48}$", [{capture, none}])} of
        {false, _, _} -> {json, 404, #{}, #{error => not_relayed}};
        {_, false, _} -> {json, 404, #{}, #{error => not_relayed}};
        {_, _, nomatch} -> {json, 401, #{}, #{error => merchant_key_required}};
        _ ->
            Qs = case cowboy_req:qs(Req) of <<>> -> <<>>; Q -> <<"?", Q/binary>> end,
            H = [{"authorization", binary_to_list(Key)}]
                ++ [{"idempotency-key", binary_to_list(K)} || K <- [cowboy_req:header(<<"idempotency-key">>, Req, undefined)], K =/= undefined],
            Body = case maps:get(json, Req, #{}) of B when is_map(B) -> B; _ -> #{} end,
            pass(Method, url(aver_api_url, "") ++ binary_to_list(<<"/v1", Rest/binary, Qs/binary>>), H, Body)
    end.

merchant_allowed(M, P) ->
    Id = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
    Rules = [{<<"POST">>, "^/payment-requests$"}, {<<"GET">>, "^/payment-requests$"},
             {<<"GET">>, "^/payment-requests/" ++ Id ++ "$"}, {<<"POST">>, "^/payment-requests/" ++ Id ++ "/cancel$"},
             {<<"GET">>, "^/payment-request-codes/[A-Za-z0-9]{6}$"},
             {<<"POST">>, "^/webhook-subscriptions$"}, {<<"DELETE">>, "^/webhook-subscriptions/[0-9]{1,12}$"}],
    lists:any(fun({RM, RP}) -> RM =:= M andalso re:run(P, RP, [{capture, none}]) =:= match end, Rules).

%% The payment page's view of a request: public, by its unguessable id. Only
%% what the customer sees (payee's name, amount, purpose, items, state); no
%% account, balance or payer. No token is sent or needed.
checkout(_Req, Id) ->
    case {ledger_mode(), re:run(Id, "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", [{capture, none}])} of
        {true, match} -> pass(<<"GET">>, url(aver_api_url, "") ++ "/v1/checkout/" ++ binary_to_list(Id), [], #{});
        _ -> {json, 404, #{}, #{error => not_relayed}}
    end.

%% The shops' relay is a new path from the internet to the Ledger: on only where
%% it is switched on (APM_MERCHANT_RELAY=on; the test city has it, live waits
%% for the owner). The payment page's public read needs no switch.
merchant_relay_on() ->
    case application:get_env(apm, merchant_relay, "") of
        V when V =:= "on"; V =:= <<"on">>; V =:= true -> true;
        _ -> false
    end.

%% The radiation monitor on the map (owner, 24 Dec; github.com/quanterall/radiation_monitor): its public readings and
%% forecasts, read here and kept for a minute, so phones never call it and our CSP stays as it is. Only these
%% reads; off where APM_RADMON_URL is not set.
radmon(What) ->
    Paths = #{<<"stations">> => "/api/stations", <<"forecasts">> => "/api/forecasts", <<"alerts">> => "/api/alerts",
              <<"sources">> => "/api/sources", <<"health">> => "/api/health"},
    case {url(radmon_url, ""), maps:find(What, Paths)} of
        {"", _} -> {json, 404, #{}, #{error => not_relayed}};
        {_, error} -> {json, 404, #{}, #{error => not_relayed}};
        {Base, {ok, P}} ->
            Now = erlang:system_time(second),
            H = #{<<"content-type">> => <<"application/json">>, <<"cache-control">> => <<"public, max-age=60">>},
            case ets:lookup(apm_radmon_cache, What) of
                [{_, At, Body}] when Now - At < 60 -> {status, 200, H, Body};
                Cached ->
                    case request(get, {Base ++ P, []}) of
                        {ok, 200, B} -> ets:insert(apm_radmon_cache, {What, Now, B}), {status, 200, H, B};
                        _ -> case Cached of                  % the monitor is away: the last reading, said to be old
                                 [{_, _, Old}] -> {status, 200, H#{<<"x-radmon-stale">> => <<"1">>}, Old};
                                 [] -> {json, 502, #{}, #{error => radmon_unavailable}}
                             end
                    end
            end
    end.

%% The Averato Investment Platform from the Messenger (owner, 23 Dec): the
%% person's own investor record, proposals, notices, mandate and actions, with
%% their Ledger citizen session as the platform's sign-in (its "citizen" mode).
%% Only these paths; off where APM_AIP_URL is not set.
invest(Req, Rest) ->
    Method = cowboy_req:method(Req),
    case {url(aip_url, ""), invest_allowed(Method, Rest), cowboy_req:header(<<"x-aver-session">>, Req, undefined)} of
        {"", _, _} -> {json, 404, #{}, #{error => not_relayed}};
        {_, false, _} -> {json, 404, #{}, #{error => not_relayed}};
        {_, _, undefined} -> {json, 401, #{}, #{error => aver_session_required}};
        {Base, true, S} ->
            Qs = case cowboy_req:qs(Req) of <<>> -> <<>>; Q -> <<"?", Q/binary>> end,
            Body = case maps:get(json, Req, #{}) of B when is_map(B) -> B; _ -> #{} end,
            pass(Method, Base ++ binary_to_list(<<"/api", Rest/binary, Qs/binary>>), [{"authorization", "Bearer " ++ binary_to_list(S)}], Body)
    end.

invest_allowed(M, P) ->
    Rules = [{<<"GET">>, "^/me$"}, {<<"POST">>, "^/me/(enroll|leave)$"}, {<<"GET">>, "^/me/proposals$"},
             {<<"GET">>, "^/projects/[a-z0-9-]{1,80}$"}, {<<"GET">>, "^/notices$"},
             {<<"POST">>, "^/me/mandate/text$"}, {<<"POST">>, "^/actions$"}],
    lists:any(fun({RM, RP}) -> RM =:= M andalso re:run(P, RP, [{capture, none}]) =:= match end, Rules).

%% The meter gateway (a deployment's own, e.g. behind meters.<domain>):
%% signed hourly readings, POST only, passed to the Ledger unchanged (its Bearer
%% service.meters token, Idempotency-Key, the body). The Ledger checks the token
%% and each reading's meter signature; the public proxy allows only the gateway's
%% address. Off unless switched on (APM_METER_RELAY=on).
meter_readings(Req) ->
    On = case application:get_env(apm, meter_relay, "") of V when V =:= "on"; V =:= <<"on">>; V =:= true -> true; _ -> false end,
    Auth = cowboy_req:header(<<"authorization">>, Req, <<>>),
    case {ledger_mode() andalso On, re:run(Auth, "^Bearer [A-Za-z0-9._-]{20,4096}$", [{capture, none}])} of
        {false, _} -> {json, 404, #{}, #{error => not_relayed}};
        {_, nomatch} -> {json, 401, #{}, #{error => token_required}};
        _ ->
            H = [{"authorization", binary_to_list(Auth)}]
                ++ [{"idempotency-key", binary_to_list(K)} || K <- [cowboy_req:header(<<"idempotency-key">>, Req, undefined)], K =/= undefined],
            Body = case maps:get(json, Req, #{}) of B when is_map(B) -> B; B when is_list(B) -> B; _ -> #{} end,
            pass(<<"POST">>, url(aver_api_url, "") ++ "/v1/meter-readings", H, Body)
    end.

%% A new phone waiting for its recovery (P-6): the state of the recovery onto
%% this wallet, public by the wallet address, with no name and no account.
recovery_status(Wallet) ->
    case {ledger_mode(), re:run(Wallet, "^0x[0-9a-fA-F]{40}$", [{capture, none}])} of
        {true, match} -> pass(<<"GET">>, url(aver_api_url, "") ++ "/v1/recovery-status/" ++ string:lowercase(binary_to_list(Wallet)), [], #{});
        _ -> {json, 404, #{}, #{error => not_relayed}}
    end.

%% The city's public status page (the Ledger's /status, P-13): the page, its
%% data, script and style, unchanged and nothing else. It shows no account or
%% amount. Through this server because it is the one that reaches the Ledger.
status_page(File) ->
    Types = #{<<"status">> => <<"text/html; charset=utf-8">>, <<"status.json">> => <<"application/json">>,
              <<"status.js">> => <<"text/javascript; charset=utf-8">>, <<"status.css">> => <<"text/css; charset=utf-8">>},
    case {ledger_mode(), maps:find(File, Types)} of
        {true, {ok, Type}} ->
            H = #{<<"content-type">> => Type, <<"cache-control">> => <<"no-cache">>},
            case request(get, {url(aver_api_url, "") ++ "/" ++ binary_to_list(File), []}) of
                {ok, 200, B} ->
                    ets:insert(apm_status_cache, [{File, B}]), ets:delete(apm_status_cache, down_since),
                    {status, 200, H, B};
                {ok, S, _} when S < 500 -> {status, S, #{<<"content-type">> => <<"text/plain">>}, <<"status page unavailable">>};
                _ -> status_down(File, H)
            end;
        _ -> {json, 404, #{}, #{error => not_relayed}}
    end.

%% The Ledger does not answer (stopped, unreachable, 5xx): the status page must
%% still say so, so it is served from the last good copy, with a status.json
%% that says the Ledger is down since the first failure (and checked now).
status_down(File, H) ->
    Now = calendar:system_time_to_rfc3339(erlang:system_time(second), [{offset, "Z"}]),
    Since = case ets:lookup(apm_status_cache, down_since) of
                [{_, S}] -> S;
                [] -> ets:insert(apm_status_cache, {down_since, Now}), Now
            end,
    case {File, ets:lookup(apm_status_cache, File)} of
        {<<"status.json">>, Cached} ->
            Last = case Cached of [{_, B}] -> (catch jsx:decode(B, [return_maps])); [] -> #{} end,
            {status, 200, H, jsx:encode(down_json(case Last of #{} -> Last; _ -> #{} end, Since, Now))};
        {_, [{_, B}]} -> {status, 200, H, B};
        {_, []} -> {status, 502, #{<<"content-type">> => <<"text/plain">>}, <<"status page unavailable">>}
    end.

down_json(Last, Since, Now) ->
    Detail = iolist_to_binary(["The Ledger has not answered since ", Since]),
    Known = [{<<"payments">>, <<"Payments">>}, {<<"balances">>, <<"Balances">>}, {<<"chain">>, <<"Averato Chain">>}, {<<"notifications">>, <<"Notifications">>}],
    Comps0 = case maps:get(<<"components">>, Last, []) of
                 L when is_list(L), L =/= [] -> L;
                 _ -> [#{<<"id">> => I, <<"name">> => N, <<"days">> => []} || {I, N} <- Known]
             end,
    Down = [I || {I, _} <- Known],
    Comps = [case lists:member(maps:get(<<"id">>, C, null), Down) of
                 true -> C#{<<"state">> => <<"down">>, <<"detail">> => Detail, <<"checked_at">> => list_to_binary(Now)};
                 false -> C
             end || C <- Comps0, is_map(C)],
    Last#{<<"overall">> => <<"down">>, <<"components">> => Comps, <<"generated_at">> => list_to_binary(Now),
          <<"incidents">> => maps:get(<<"incidents">>, Last, [])}.

ledger_mode() ->
    case application:get_env(apm, aver_api_kind, "portal") of
        K when K =:= "ledger"; K =:= <<"ledger">>; K =:= ledger -> url(aver_api_url, "") =/= "";
        _ -> false
    end.

%% What of a query string is passed on. The Payment Rings' calls are the
%% person's own (citizen scope): the Ledger decides whose they are from the
%% session and ignores a participant_id a phone might add, so this only makes
%% sure the phone never sends one. The consumption call keeps its own `days'.
%% Every other relayed call passes its query through as before (the exchange's
%% orders, for one, name their participant legitimately).
query_for(<<"/energy/consumption">>, Qs) ->
    case re:run(Qs, "(^|&)(days=[0-9]{1,4})(&|$)", [{capture, [2], binary}]) of
        {match, [D]} -> <<"?", D/binary>>;
        nomatch -> <<>>
    end;
query_for(P, _) when P =:= <<"/energy/bill">>; P =:= <<"/credit/essential">>;
                     P =:= <<"/energy/autosettle">>; P =:= <<"/energy/autosettle/line">>;
                     P =:= <<"/investment/headroom">>; P =:= <<"/settlements">>;
                     P =:= <<"/credit/repay">>; P =:= <<"/rings/balances">>; P =:= <<"/chain/contracts">>;
                     P =:= <<"/agents/mine">>; P =:= <<"/agents/sessions">>;
                     P =:= <<"/agents/sessions/pay">>; P =:= <<"/agents/sessions/voucher">>;
                     P =:= <<"/agents/sessions/reclaim">>; P =:= <<"/agents/sessions/cancel">>;
                     P =:= <<"/sessions/close">>; P =:= <<"/agents/ceiling">>; P =:= <<"/agents/pay">>;
                     P =:= <<"/agents/topup">>; P =:= <<"/agents/bring-back">> -> <<>>;
query_for(_, <<>>) -> <<>>;
query_for(_, Qs) -> <<"?", Qs/binary>>.

%% The calls the app makes (ids: uuids).
allowed(M, P) ->
    Id = "[0-9a-f-]{36}",
    Rules = [{<<"POST">>, "^/challenge$"}, {<<"POST">>, "^/session$"}, {<<"GET">>, "^/me/participants$"},
             {<<"GET">>, "^/accounts/" ++ Id ++ "/(balance|activity|statements)$"},
             %% Monthly statements (P-4): one month, as JSON, CSV or PDF (?format=csv|pdf).
             {<<"GET">>, "^/accounts/" ++ Id ++ "/statements/20[0-9]{2}-(0[1-9]|1[0-2])$"}, {<<"GET">>, "^/operations/" ++ Id ++ "$"},
             {<<"POST">>, "^/operations/" ++ Id ++ "/(signature|cancel)$"}, {<<"POST">>, "^/transfers$"},
             {<<"GET">>, "^/exchange/(price|producers|orders)$"}, {<<"POST">>, "^/exchange/(buy|sell)$"},
             {<<"POST">>, "^/exchange/orders/" ++ Id ++ "/(confirm|paid|decline)$"},
             %% Payment requests: asking (a shop), reading and paying one (a QR code or a short code).
             %% The marketplace's escrow: its steps, and reading a deal (deal_ref: 32 hex).
             {<<"POST">>, "^/market/(open|pay|approve|dispute|settle|cancel)$"},
             %% My own agent's account (its key is the agent's): the text to sign, then opening it.
             {<<"POST">>, "^/agents/challenge$"}, {<<"POST">>, "^/agents$"}, {<<"POST">>, "^/limits$"}, {<<"GET">>, "^/market/deals/[0-9a-f]{32}$"},
             %% The Payment Rings, for the signed-in person only (lib/rings.js): this
             %% cycle's electricity bill and consumption, the interest-free essential
             %% credit line, and settling the bill (partly or in full).
             {<<"GET">>, "^/energy/(bill|consumption|autosettle)$"}, {<<"GET">>, "^/credit/essential$"},
             %% Automatic settlement (P-2): the person's own standing instruction, at most
             %% so much AVER per 30 days, and whether it may use the essential line.
             %% The settling itself is the Ledger's (EnergyMint.autosettle), never the phone's.
             {<<"POST">>, "^/energy/autosettle(/line)?$"},
             %% A company's members (P-9): its owner manages merchant keys, webhooks and
             %% members; any member reads who the members are. The Ledger checks the role.
             {<<"GET">>, "^/merchant-keys$"}, {<<"POST">>, "^/merchant-keys$"},
             {<<"POST">>, "^/merchant-keys/" ++ Id ++ "/revoke$"},
             {<<"GET">>, "^/webhook-subscriptions$"}, {<<"POST">>, "^/webhook-subscriptions$"},
             {<<"DELETE">>, "^/webhook-subscriptions/[0-9]{1,12}$"},
             {<<"POST">>, "^/webhook-subscriptions/[0-9]{1,12}/rotate-secret$"},
             {<<"GET">>, "^/participants/" ++ Id ++ "/members$"},
             {<<"POST">>, "^/participants/" ++ Id ++ "/members(/" ++ Id ++ "/remove)?$"},
             %% The energy desk's sign-in (a producer's or trader's web desk): the person
             %% reads what is asked and approves it for one of their companies, or not.
             {<<"GET">>, "^/desk/logins/[A-Za-z0-9_-]{8,64}$"}, {<<"POST">>, "^/desk/logins/[A-Za-z0-9_-]{8,64}/decide$"},
             %% Recurring payroll (a company's): saved once, a run each month, approved
             %% and funded by the company's signers (it becomes a bulk payment).
             {<<"GET">>, "^/payrolls$"}, {<<"POST">>, "^/payrolls$"}, {<<"POST">>, "^/payrolls/" ++ Id ++ "$"},
             {<<"GET">>, "^/payroll-runs$"}, {<<"POST">>, "^/payroll-runs/" ++ Id ++ "/(approve|skip)$"},
             %% Opening a company (P-10): the person becomes its owner; its account is
             %% signed by the person's own wallet until it names its signers.
             {<<"POST">>, "^/companies$"},
             %% Customer support (P-8): the person's own cases, the thread, writing,
             %% closing; and the support desk, which the Ledger answers only for the
             %% people on its support list (403 for everyone else).
             {<<"GET">>, "^/support/cases$"}, {<<"POST">>, "^/support/cases$"},
             {<<"GET">>, "^/support/cases/" ++ Id ++ "$"},
             {<<"POST">>, "^/support/cases/" ++ Id ++ "/(messages|close)$"},
             {<<"GET">>, "^/support/queue$"}, {<<"GET">>, "^/support/queue/" ++ Id ++ "$"},
             {<<"POST">>, "^/support/queue/" ++ Id ++ "/(reply|state)$"},
             %% Account security (P-6): trusted contacts for recovery, a recovery asked
             %% for and confirmed by them (each signs the contract's own text), the old
             %% phone's cancel, the person's own new wallet, and a company's signers.
             {<<"GET">>, "^/recovery$"}, {<<"POST">>, "^/recovery/(contacts|requests|cancel)$"},
             {<<"POST">>, "^/recovery/requests/" ++ Id ++ "/confirm$"},
             {<<"POST">>, "^/account/key$"}, {<<"POST">>, "^/firm/signers$"},
             %% Reporting a payment (P-7): the payer reports it, the receiver returns it
             %% (a transfer back, signed) or declines; both read their reports.
             {<<"GET">>, "^/payment-reports$"}, {<<"POST">>, "^/payment-reports$"},
             {<<"POST">>, "^/payment-reports/" ++ Id ++ "/(return|decline)$"},
             %% Bulk payments (P-3): preparing a batch, funding it with exactly its total,
             %% cancelling it, and reading them. The payout itself is the Ledger's.
             {<<"GET">>, "^/bulk-payments$"}, {<<"POST">>, "^/bulk-payments$"},
             {<<"GET">>, "^/bulk-payments/[0-9a-f]{32}$"},
             {<<"POST">>, "^/bulk-payments/[0-9a-f]{32}/(fund|cancel)$"},
             {<<"GET">>, "^/investment/headroom$"},
             %% The Agent Ring (docs/AGENT_RING.md): the person's three rings, their own
             %% agents with their AT and limits, the ceiling over all of them, and the
             %% bridge both ways. The agents' AT is theirs; a person never holds AT.
             %% This chain's contract addresses (public: they are on the chain). The
             %% phone needs them because AverToken and AgentToken share function ids,
             %% so only the address says whether AVER or AT is moving.
             {<<"GET">>, "^/chain/contracts$"},
             {<<"GET">>, "^/rings/balances$"}, {<<"GET">>, "^/agents/mine$"},
             {<<"POST">>, "^/agents/(ceiling|topup|bring-back|pay)$"},
             {<<"GET">>, "^/chain$"}, {<<"GET">>, "^/offline/purse$"},
             {<<"POST">>, "^/offline/purse/(open|fund|release-request|release|redeemed)$"},
             {<<"POST">>, "^/offline/redeem$"},
             {<<"GET">>, "^/ring$"}, {<<"GET">>, "^/ring/members$"},
             {<<"POST">>, "^/ring/members(/state)?$"},
             {<<"POST">>, "^/ring/name$"},
             {<<"GET">>, "^/votes$"}, {<<"GET">>, "^/votes/[A-Za-z0-9._-]{1,64}$"},
             {<<"POST">>, "^/votes/[A-Za-z0-9._-]{1,64}/ballot$"},
             {<<"POST">>, "^/votes/[A-Za-z0-9._-]{1,64}/ballot/sign$"},
             {<<"GET">>, "^/agents/sessions$"},
             {<<"POST">>, "^/agents/sessions(/(pay|voucher|reclaim|cancel))?$"},
             {<<"POST">>, "^/sessions/close$"},
             {<<"POST">>, "^/settlements$"}, {<<"POST">>, "^/credit/repay$"},
             {<<"POST">>, "^/payment-requests$"}, {<<"GET">>, "^/payment-requests/" ++ Id ++ "$"},
             {<<"POST">>, "^/payment-requests/" ++ Id ++ "/cancel$"}, {<<"GET">>, "^/payment-request-codes/[A-Za-z0-9]{6}$"},
             %% A refund of a paid request, by the company's owner or operator (its wallet signs it).
             {<<"POST">>, "^/payment-requests/" ++ Id ++ "/refund$"}, {<<"GET">>, "^/payment-requests$"}],
    lists:any(fun({RM, Re}) -> RM =:= M andalso re:run(P, Re) =/= nomatch end, Rules).

%% -- Opening the AVER account ---------------------------------------------------

link_challenge(Account, FullName) ->
    #{eth_address := Eth} = apm_accounts:me(Account),
    case Eth of
        null -> {error, no_wallet_on_this_account};
        _ ->
            ledger(post, "/v1/wallet-links/challenge",
                   #{eth_address => Eth, display_name => FullName, external_id => <<"messenger:", Account/binary>>,
                     origin => list_to_binary(url(public_url, ""))})
    end.

link(Account, Nonce, Signature) ->
    case ledger(post, "/v1/wallet-links", #{nonce => Nonce, signature => Signature}) of
        {ok, #{<<"participant_id">> := P, <<"display_name">> := N}} ->
            ok = apm_accounts:set_aver(Account, P, N),
            %% The test city only: every new AVER account starts with 100 test AVER.
            _ = test_city() andalso spawn(fun() -> test_aver(Account, 100000000) end),
            %% The full name goes back to the phone (which keeps it), and is not kept here.
            {ok, (apm_accounts:me(Account))#{aver => #{participant_id => P, name => N}}};
        Other -> Other
    end.

ledger(Method, Path, Body) ->
    case url(ledger_url, "") of
        "" -> {error, aver_not_connected};
        Base ->
            H = [{"authorization", "Bearer " ++ binary_to_list(service_token())},
                 {"idempotency-key", binary_to_list(apm_util:token())}],
            case request(Method, {Base ++ Path, H, "application/json", jsx:encode(Body)}) of
                {ok, S, B} when S >= 200, S < 300 -> {ok, decode(B)};
                {ok, S, B} when S < 500 -> {error, maps:get(<<"code">>, decode(B), <<"refused">>)};
                _ -> {error, ledger_unavailable}
            end
    end.

%% The messenger's token as a platform service (10 minutes).
service_token() ->
    Now = erlang:system_time(second),
    Claims = #{<<"sub">> => <<"service:messenger">>, <<"iss">> => <<"averato-messenger">>, <<"roles">> => [<<"service.messenger">>],
               <<"iat">> => Now, <<"exp">> => Now + 600},
    {_, S} = jose_jwt:sign(jose_jwk:from_oct(iolist_to_binary(application:get_env(apm, jwt_secret, <<>>))),
                           #{<<"alg">> => <<"HS256">>}, jose_jwt:from_map(Claims)),
    {_, T} = jose_jws:compact(S),
    T.

%% -- The test city ----------------------------------------------------------------

test_city() -> url(test_faucet_url, "") =/= "".

%% Test AVER for the account's own AVER account, from the test city's faucet.
test_aver(Account, Amount) ->
    case {test_city(), apm_accounts:me(Account)} of
        {false, _} -> {error, not_a_test_city};
        {_, #{aver := null}} -> {error, open_your_aver_account_first};
        {_, #{aver := #{participant_id := P}}} ->
            case request(post, {url(test_faucet_url, "") ++ "/grant", [], "application/json",
                                jsx:encode(#{participant_id => P, amount => Amount})}) of
                {ok, 200, B} -> {ok, decode(B)};
                {ok, S, B} when S < 500 -> {error, maps:get(<<"error">>, decode(B), <<"refused">>)};
                _ -> {error, faucet_unavailable}
            end
    end.

%% -- The map: GeoGame's public data ---------------------------------------------

map(Req, What) ->
    Base = url(geogame_url, ""),
    Qs = case cowboy_req:qs(Req) of <<>> -> <<>>; Q -> <<"?", Q/binary>> end,
    Path = case What of
               machines -> "/api/machines";
               {machine, Id} -> "/api/machines/" ++ binary_to_list(Id);
               prizes -> "/api/prizes" ++ binary_to_list(Qs);
               sponsors -> "/api/sponsors" ++ binary_to_list(Qs)
           end,
    Key = {?MODULE, Path},
    Now = erlang:monotonic_time(millisecond),
    case persistent_term:get(Key, none) of
        {At, Body} when Now - At < 15000 -> {status, 200, json_headers(), Body};
        _ ->
            case request(get, {Base ++ Path, []}) of
                {ok, 200, B} -> persistent_term:put(Key, {Now, B}), {status, 200, json_headers(), B};
                {ok, S, B} -> {status, S, json_headers(), B};
                _ -> {json, 502, #{}, #{error => geogame_unreachable}}
            end
    end.

%% -- HTTP ---------------------------------------------------------------------------

pass(Method, Url, H, Body) ->
    Req = case Method of <<"GET">> -> {Url, H}; <<"DELETE">> -> {Url, H}; _ -> {Url, H, "application/json", jsx:encode(Body)} end,
    Verb = case Method of <<"GET">> -> get; <<"DELETE">> -> delete; _ -> post end,
    case request(Verb, Req, with_headers) of
        {ok, S, Hs, B} -> {status, S, headers_for(Hs), B};
        _ -> {json, 502, #{}, #{error => aver_unreachable}}
    end.

%% JSON, except a document the Ledger hands over as a file (a monthly
%% statement as CSV or PDF): its own type and file name, and nothing else of
%% its headers.
headers_for(Hs) ->
    Type = proplists:get_value("content-type", Hs, ""),
    case re:run(Type, "^(text/csv|application/pdf)\\b", [{capture, none}]) of
        match ->
            Disp = [{<<"content-disposition">>, list_to_binary(D)} || D <- [proplists:get_value("content-disposition", Hs, "")],
                                                                     re:run(D, "^attachment; filename=\"?[A-Za-z0-9._-]{1,80}\"?$", [{capture, none}]) =:= match],
            maps:from_list([{<<"content-type">>, list_to_binary(Type)}, {<<"cache-control">>, <<"no-store">>} | Disp]);
        nomatch -> json_headers()
    end.

request(Method, Req) ->
    case request(Method, Req, with_headers) of
        {ok, S, _, B} -> {ok, S, B};
        E -> E
    end.

request(Method, Req, with_headers) ->
    T0 = erlang:monotonic_time(millisecond),
    R = try httpc:request(Method, Req, [{timeout, ?TIMEOUT_MS}, {connect_timeout, 5000}], [{body_format, binary}]) of
            {ok, {{_, S, _}, Hs, B}} -> {ok, S, Hs, B};
            {error, E} -> {error, E}
        catch _:E -> {error, E}
        end,
    Took = erlang:monotonic_time(millisecond) - T0,
    case Took >= slow_ms() of
        true -> logger:warning("the Ledger took ~Bms for ~s", [Took, url_of(Req)]);
        false -> ok
    end,
    R.

%% Loud about a slow answer, quiet about a quick one. Settable, because what
%% counts as slow differs between a devnet and the live chain. 300 ms since the
%% gateway's reads became tens of milliseconds: above that a read is already
%% abnormal, and the old 900 ms would now catch nothing but writes, which wait
%% to be mined and are slow for a reason.
slow_ms() -> application:get_env(apm, relay_slow_ms, 300).

url_of(Req) when is_tuple(Req) ->
    case element(1, Req) of
        U when is_list(U) -> list_to_binary(U);
        U when is_binary(U) -> U;
        _ -> <<"?">>
    end;
url_of(_) -> <<"?">>.

json_headers() -> #{<<"content-type">> => <<"application/json">>, <<"cache-control">> => <<"no-store">>}.

decode(<<>>) -> #{};
decode(B) -> try jsx:decode(B, [return_maps]) catch _:_ -> #{} end.
