%%% The database pool, then the migrations; `pg' groups hold the anonymous
%%% meeting point's connections by ID (apm_rv), in memory.
-module(apm_sup).
-behaviour(supervisor).
-export([start_link/0, init/1]).

start_link() -> supervisor:start_link({local, ?MODULE}, ?MODULE, []).

init([]) ->
    %% In memory only (apm_rv): call setups held 45 s for a closed app, the
    %% push addresses for wake IDs (3 days), when each wake ID was last used.
    _ = ets:new(apm_held_calls, [named_table, public, bag]),
    _ = ets:new(apm_rv_push, [named_table, public, bag]),
    _ = ets:new(apm_wakes, [named_table, public, set]),
    _ = ets:new(apm_req_rate, [named_table, public, set]),
    %% Countries, counted (apm_geo): the address ranges, and today's active accounts.
    ok = apm_geo:tables(),
    ok = apm_geo:load(),
    %% Account alerts: Ledger events already handled (their retries wake once).
    _ = ets:new(apm_alert_seen, [named_table, public, set]),
    _ = ets:new(apm_status_cache, [named_table, public, set]),   % the status page's last good files (apm_relay)
    _ = ets:new(apm_radmon_cache, [named_table, public, set]),   % the radiation monitor's readings, a minute (apm_relay)
    %% Operations alerts (apm_ops): the last day's, in memory only.
    _ = ets:new(apm_ops_alerts, [named_table, public, ordered_set]),
    Pg = #{id => apm_pg, start => {pg, start_link, [apm]}},
    case apm_rv:only() of
        %% A meeting point on its own (docs/MEETING_POINT.md): no database, nothing kept.
        true -> application:set_env(apm, ready, true), {ok, {#{strategy => one_for_one, intensity => 5, period => 10}, [Pg]}};
        false ->
            Ready = #{id => apm_ready, start => {apm_migrate, start_link, []}, restart => transient},
            {ok, {#{strategy => rest_for_one, intensity => 5, period => 10}, [Pg, apm_db:child_spec(), Ready]}}
    end.
