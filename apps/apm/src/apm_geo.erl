%%% Countries, counted: how many people registered, and how many accounts were
%%% active, per country per day (owner, 19 Dec 2026). Nothing else is kept: the
%%% address a request came from is looked up in memory and dropped, and only the
%%% day's count for its country goes into country_daily. No address, account or
%%% device is ever written next to a country.
%%%
%%% The country comes from DB-IP's free country database (CC BY 4.0,
%%% https://db-ip.com), a CSV file read at start (APM_GEOIP_CSV, .csv or
%%% .csv.gz; docs/COUNTRY_COUNTS.md). Without it every request counts as "??".
%%% The address is X-Real-IP, which our own nginx sets (deploy/nginx.conf);
%%% this server is reachable only through that nginx.
-module(apm_geo).
-export([tables/0, load/0, load/1, country/1, registered/1, active/2]).

-define(T, apm_geo).
-define(SEEN, apm_geo_seen).

%% Owned by the supervisor, so they live as long as the application.
tables() ->
    _ = ets:new(?T, [named_table, public, ordered_set, {read_concurrency, true}]),
    _ = ets:new(?SEEN, [named_table, public, set]),
    ok.

%% Read the database in the background: requests count as "??" until it is in.
load() ->
    case os:getenv("APM_GEOIP_CSV") of
        false -> ok;
        "" -> ok;
        Path -> _ = spawn(fun() -> load(Path) end), ok
    end.

load(Path) ->
    case file:read_file(Path) of
        {ok, Raw} ->
            Data = case lists:suffix(".gz", Path) of true -> zlib:gunzip(Raw); false -> Raw end,
            N = lists:foldl(fun(Line, Acc) -> Acc + row(Line) end, 0, binary:split(Data, <<"\n">>, [global])),
            logger:notice("apm_geo: ~b address ranges from ~s", [N, Path]),
            {ok, N};
        {error, E} ->
            logger:warning("apm_geo: cannot read ~s (~p): every country counts as ??", [Path, E]),
            {error, E}
    end.

row(Line) ->
    case binary:split(string:trim(Line), <<",">>, [global]) of
        [S, E, <<C1, C2>>] ->
            case {addr(S), addr(E)} of
                {{F, A}, {F, B}} -> ets:insert(?T, {{F, A}, B, <<C1, C2>>}), 1;
                _ -> 0
            end;
        _ -> 0
    end.

%% An address as {family, integer}; an IPv4 address inside IPv6 is IPv4.
addr(Bin) when is_binary(Bin) ->
    case inet:parse_address(binary_to_list(string:trim(Bin))) of
        {ok, {A, B, C, D}} -> {4, (A bsl 24) bor (B bsl 16) bor (C bsl 8) bor D};
        {ok, {0, 0, 0, 0, 0, 16#ffff, H, L}} -> {4, (H bsl 16) bor L};
        {ok, {_, _, _, _, _, _, _, _} = V6} -> {6, lists:foldl(fun(W, Acc) -> (Acc bsl 16) bor W end, 0, tuple_to_list(V6))};
        _ -> undefined
    end;
addr(_) -> undefined.

%% The two-letter country of an address, or <<"??">>.
country(Ip) ->
    case addr(Ip) of
        {F, N} ->
            case ets:prev(?T, {F, N + 1}) of
                %% ZZ is DB-IP's code for reserved and private ranges: no country.
                {F, _} = K -> case ets:lookup(?T, K) of [{_, End, C}] when N =< End, C =/= <<"ZZ">> -> C; _ -> <<"??">> end;
                _ -> <<"??">>
            end;
        undefined -> <<"??">>
    end.

%% A registration, from the request that made it.
registered(Req) -> count(<<"registration">>, Req).

%% An account active today: counted once a day, however often it opens the app.
%% Which accounts were seen today is kept in memory only, never with a country,
%% and yesterday's are dropped.
active(Account, Req) ->
    Day = today(),
    case ets:insert_new(?SEEN, {{Day, Account}}) of
        true ->
            _ = ets:select_delete(?SEEN, [{{{'$1', '_'}}, [{'=/=', '$1', Day}], [true]}]),
            count(<<"active">>, Req);
        false -> ok
    end.

count(Kind, Req) ->
    C = country(ip(Req)),
    _ = spawn(fun() ->
        case apm_db:query("INSERT INTO country_daily (day, kind, country, n) VALUES ((now() AT TIME ZONE 'utc')::date, $1, $2, 1) "
                          "ON CONFLICT (day, kind, country) DO UPDATE SET n = country_daily.n + 1", [Kind, C]) of
            {ok, _} -> ok;
            {ok, _, _} -> ok;
            E -> logger:warning("apm_geo: count not written: ~p", [E])
        end
    end),
    ok.

ip(Req) ->
    try cowboy_req:header(<<"x-real-ip">>, Req, undefined) of
        undefined -> undefined;
        V -> V
    catch _:_ -> undefined
    end.

today() ->
    {{Y, M, D}, _} = calendar:universal_time(),
    iolist_to_binary(io_lib:format("~4..0b-~2..0b-~2..0b", [Y, M, D])).
