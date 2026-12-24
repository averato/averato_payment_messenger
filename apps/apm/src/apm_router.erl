-module(apm_router).
-behaviour(nova_router).
-export([routes/1]).

-define(A(F), fun apm_api:F/1).

routes(_Env) ->
    case apm_rv:only() of
        %% A meeting point on its own: only /ws/rv and its health.
        true -> [#{prefix => "", security => false, routes => [{"/api/health", fun apm_rv:health/1, #{methods => [get]}},
                                                              {"/ws/rv", apm_rv, #{protocol => ws}}]}];
        false -> routes()
    end.

routes() ->
    Aver = [{"/api/aver/citizen/" ++ P, ?A(aver), #{methods => [M]}} ||
               {P, M} <- [{"challenge", post}, {"session", post}, {"me/participants", get}, {"accounts/:id/:what", get}, {"accounts/:id/:what/:month", get},
                          {"operations/:id", get}, {"operations/:id/:what", post}, {"transfers", post},
                          {"exchange/:what", get}, {"exchange/:what", post}, {"exchange/orders", get}, {"exchange/orders/:id/:what", post},
                          {"payment-requests", post}, {"payment-requests", get}, {"payment-requests/:id", get}, {"payment-requests/:id/:what", post},
                          {"payment-request-codes/:code", get}, {"market/:step", post}, {"market/deals/:ref", get},
                          {"agents/challenge", post}, {"agents", post}, {"limits", post},
                          %% The Payment Rings (lib/rings.js): the person's own bill, consumption,
                          %% essential credit line and settlement. Which of these are really passed
                          %% on is decided by apm_relay's allow-list, not by the route.
                          {"energy/:what", get}, {"credit/:what", get}, {"investment/:what", get},
                          {"settlements", post}, {"credit/:what", post},
                          %% Automatic settlement (P-2): the person's own standing instruction.
                          {"energy/:what", post}, {"energy/:what/:more", post},
                          %% A company's members: merchant keys, webhooks, the members themselves.
                          {"merchant-keys", get}, {"merchant-keys", post}, {"merchant-keys/:id/:what", post},
                          {"webhook-subscriptions", get}, {"webhook-subscriptions", post},
                          {"webhook-subscriptions/:id", delete}, {"webhook-subscriptions/:id/:what", post},
                          {"participants/:id/members", get}, {"participants/:id/members", post},
                          {"participants/:id/members/:person/:what", post},
                          %% The energy desk's sign-in.
                          {"desk/logins/:id", get}, {"desk/logins/:id/:what", post},
                          %% Recurring payroll.
                          {"payrolls", get}, {"payrolls", post}, {"payrolls/:id", post},
                          {"payroll-runs", get}, {"payroll-runs/:id/:what", post},
                          %% Opening a company (P-10).
                          {"companies", post},
                          %% Customer support (P-8).
                          {"support/cases", get}, {"support/cases", post}, {"support/cases/:id", get},
                          {"support/cases/:id/:what", post},
                          {"support/queue", get}, {"support/queue/:id", get}, {"support/queue/:id/:what", post},
                          %% Account security (P-6).
                          {"recovery", get}, {"recovery/:what", post}, {"recovery/:what/:id/:act", post},
                          {"account/key", post}, {"firm/signers", post},
                          %% Reporting a payment (P-7).
                          {"payment-reports", get}, {"payment-reports", post}, {"payment-reports/:id/:what", post},
                          %% Bulk payments (P-3): a person paying many, in two signatures.
                          {"bulk-payments", get}, {"bulk-payments", post}, {"bulk-payments/:id", get},
                          {"bulk-payments/:id/:what", post},
                          %% The Agent Ring: the three rings, the person's agents, and the bridge.
                          {"chain/contracts", get},
                          {"rings/balances", get}, {"agents/mine", get}, {"chain", get}, {"offline/purse", get}, {"offline/purse/open", post},
                          {"offline/purse/fund", post}, {"offline/purse/release-request", post},
                          {"offline/purse/release", post}, {"offline/purse/redeemed", post}, {"offline/redeem", post},
                          {"ring", get}, {"ring/members", get}, {"ring/members", post},
                          {"ring/members/state", post}, {"ring/name", post}, {"votes", get}, {"votes/:id", get},
                          {"votes/:id/ballot", post}, {"votes/:id/ballot/sign", post},
                          {"agents/sessions", get}, {"agents/sessions", post},
                          {"agents/sessions/:what", post}, {"sessions/close", post},
                          {"agents/ceiling", post}, {"agents/pay", post}, {"agents/topup", post}, {"agents/bring-back", post}]],
    %% The Ledger's signed events (account alerts): no JSON plugin, so the raw
    %% body, which the signature covers, is read as it came.
    [#{prefix => "", security => false, routes => [{"/api/ledger-events", fun apm_alerts:event/1, #{methods => [post]}},
                                                     {"/api/aip-events", fun apm_alerts:aip_event/1, #{methods => [post]}}]},
     #{prefix => "", security => false,
       plugins => [{pre_request, nova_request_plugin, #{decode_json_body => true}}],
       routes => [
        {"/api/health", ?A(health), #{methods => [get]}},
        %% Merchant checkout (P-9): shops' servers (merchant keys) and the payment page.
        {"/api/checkout/:id", ?A(checkout), #{methods => [get]}},
        {"/api/status-page/:file", ?A(status_page), #{methods => [get]}},
        {"/api/recovery-status/:wallet", ?A(recovery_status), #{methods => [get]}},
        {"/api/meters/v1/meter-readings", ?A(meter_readings), #{methods => [post]}},
        {"/api/merchant/v1/payment-requests", ?A(merchant), #{methods => [get, post]}},
        {"/api/merchant/v1/payment-requests/:id", ?A(merchant), #{methods => [get]}},
        {"/api/merchant/v1/payment-requests/:id/:what", ?A(merchant), #{methods => [post]}},
        {"/api/merchant/v1/payment-request-codes/:code", ?A(merchant), #{methods => [get]}},
        {"/api/merchant/v1/webhook-subscriptions", ?A(merchant), #{methods => [post]}},
        {"/api/merchant/v1/webhook-subscriptions/:id", ?A(merchant), #{methods => [delete]}},
        {"/api/info", ?A(info), #{methods => [get]}},
        {"/api/push/key", ?A(push_key), #{methods => [get]}},
        {"/api/test/aver", ?A(test_aver), #{methods => [post]}},
        {"/api/challenges", ?A(challenge), #{methods => [post]}},
        {"/api/accounts", ?A(register), #{methods => [post]}},
        {"/api/recover", ?A(recover), #{methods => [post]}},
        {"/api/me", ?A(me), #{methods => [get]}},
        {"/api/me/unlock", ?A(unlock), #{methods => [post]}},
        {"/api/me/kem", ?A(set_kem), #{methods => [post]}},
        {"/api/me/own", ?A(set_own), #{methods => [post]}},
        {"/api/me/alerts", ?A(alerts), #{methods => [post]}},
        {"/api/me/ops-alerts", ?A(ops_alerts), #{methods => [get]}},
        {"/api/ops-alert", ?A(ops_alert), #{methods => [post]}},
        %% The radiation monitor on the map (public readings, relayed).
        {"/api/radmon/:what", ?A(radmon), #{methods => [get]}},
        %% The Averato Investment Platform (the person's own calls).
        {"/api/invest/me", ?A(invest), #{methods => [get]}},
        {"/api/invest/me/:what", ?A(invest), #{methods => [get, post]}},
        {"/api/invest/me/:what/:more", ?A(invest), #{methods => [post]}},
        {"/api/invest/projects/:slug", ?A(invest), #{methods => [get]}},
        {"/api/invest/notices", ?A(invest), #{methods => [get]}},
        {"/api/invest/actions", ?A(invest), #{methods => [post]}},
        {"/api/me/devices", ?A(devices), #{methods => [get]}},
        {"/api/me/devices/:id", ?A(remove_device), #{methods => [delete]}},
        {"/api/users/:username", ?A(user), #{methods => [get]}},
        {"/api/accounts/:id", ?A(account), #{methods => [get]}},
        {"/api/ice", ?A(ice), #{methods => [get]}},
        {"/api/aver/link/challenge", ?A(aver_link_challenge), #{methods => [post]}},
        {"/api/aver/link", ?A(aver_link), #{methods => [post]}},
        {"/api/map/machines", ?A(map), #{methods => [get]}},
        {"/api/map/machines/:id", ?A(map), #{methods => [get]}},
        {"/api/map/prizes", ?A(map), #{methods => [get]}},
        {"/api/map/sponsors", ?A(map), #{methods => [get]}}
       ] ++ Aver},
     #{prefix => "", security => false, routes => [{"/ws/rv", apm_rv, #{protocol => ws}}]}].
