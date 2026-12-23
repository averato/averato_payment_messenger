%%%-------------------------------------------------------------------
%%% @doc Applies the migrations in db/migrations, once each, recorded in
%%% schema_migrations (the same ledger as the platform's container
%%% entrypoint, which applies them before the release starts). Runs at
%%% start and exits.
%%% @end
%%%-------------------------------------------------------------------
-module(apm_migrate).

-export([start_link/0, run/0]).

start_link() ->
    ok = run(),
    ok = apm_names:convert_old(),
    application:set_env(apm, ready, true),
    %% Account alerts: subscribe to the Ledger's events (once), now the tables are there.
    ok = apm_alerts:start(),
    ignore.

run() ->
    {ok, _} = apm_db:query("CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())", []),
    Dir = dir(),
    {ok, Files} = file:list_dir(Dir),
    lists:foreach(fun(F) ->
        case apm_db:query("SELECT 1 FROM schema_migrations WHERE filename = $1", [list_to_binary(F)]) of
            {ok, [_]} -> ok;
            {ok, []} ->
                {ok, Sql} = file:read_file(filename:join(Dir, F)),
                ok = apm_db:tx(fun(Q) ->
                    [{ok, _} = Q(Stmt, []) || Stmt <- statements(Sql)],
                    {ok, _} = Q("INSERT INTO schema_migrations (filename) VALUES ($1)", [list_to_binary(F)]),
                    ok
                end),
                logger:info("messenger: applied migration ~s", [F])
        end
    end, lists:sort([F || F <- Files, filename:extension(F) =:= ".sql"])).

%% `migrations_dir' if set; in the container /app/db/migrations; in
%% development the project's db/migrations (through _build's link to apps/apm).
dir() ->
    Candidates = [D || D <- [application:get_env(apm, migrations_dir, undefined), "/app/db/migrations",
                             filename:join([code:lib_dir(apm), "..", "..", "..", "..", "db", "migrations"]),
                             filename:join([code:lib_dir(apm), "..", "..", "db", "migrations"])],
                       D =/= undefined],
    case [D || D <- Candidates, filelib:is_dir(D)] of
        [D | _] -> D;
        [] -> error({no_migrations_dir, Candidates})
    end.

%% Statements split on ";" at line ends; comments dropped.
statements(Sql) ->
    Lines = [L || L <- binary:split(Sql, ~"\n", [global]), not is_comment(L)],
    Body = iolist_to_binary(lists:join(~"\n", Lines)),
    [S || S <- [string:trim(string:trim(X), trailing, ";") || X <- binary:split(Body, ~";\n", [global])], S =/= <<>>].

is_comment(L) -> string:prefix(string:trim(L, leading), "--") =/= nomatch.
