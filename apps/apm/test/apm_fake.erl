%%% Stand-ins for Averato City in the tests, on three ports: the Averato
%%% Ledger (wallet links; "signed-by-wallet" is the wallet's signature), the
%%% citizen API (echoes what reached it) and GeoGame (machines).
-module(apm_fake).
-export([start/0, stop/0, requests/0, init/2]).

start() ->
    catch ets:delete(apm_fake),
    %% Owned by a process that outlives the suite's setup process.
    Self = self(),
    spawn(fun() -> ets:new(apm_fake, [named_table, public, bag]), Self ! table, receive stop -> ok end end),
    receive table -> ok end,
    [begin
         {ok, _} = cowboy:start_clear(Name, [{port, Port}], #{env => #{dispatch => cowboy_router:compile([{'_', [{"/[...]", ?MODULE, Name}]}])}})
     end || {Name, Port} <- [{fake_ledger, 18611}, {fake_citizen, 18612}, {fake_geogame, 18613}, {fake_faucet, 18614}]],
    ok.

stop() -> [cowboy:stop_listener(N) || N <- [fake_ledger, fake_citizen, fake_geogame, fake_faucet]], ok.

requests() -> [R || {req, R} <- ets:tab2list(apm_fake)].

init(Req0, Who) ->
    {ok, Body, Req} = cowboy_req:read_body(Req0),
    B = case Body of <<>> -> #{}; _ -> jsx:decode(Body, [return_maps]) end,
    R = #{who => Who, method => cowboy_req:method(Req), path => cowboy_req:path(Req), qs => cowboy_req:qs(Req),
          auth => cowboy_req:header(<<"authorization">>, Req, undefined), body => B},
    ets:insert(apm_fake, {req, R}),
    case {Who, R} of
        %% A monthly statement as a file, as the Ledger hands it over.
        {fake_citizen, #{qs := <<"format=csv">>}} ->
            {ok, cowboy_req:reply(200, #{<<"content-type">> => <<"text/csv; charset=utf-8">>,
                                         <<"content-disposition">> => <<"attachment; filename=\"averato-statement-2026-12.csv\"">>,
                                         <<"x-internal">> => <<"not for phones">>},
                                  <<"date,title,amount\n2026-12-01,Opening,0\n">>, Req), Who};
        _ ->
            {S, Out} = reply(Who, R),
            {ok, cowboy_req:reply(S, #{<<"content-type">> => <<"application/json">>}, jsx:encode(Out), Req), Who}
    end.

reply(fake_ledger, #{path := <<"/v1/wallet-links/challenge">>, body := #{<<"eth_address">> := A, <<"display_name">> := N}}) ->
    Nonce = integer_to_binary(erlang:unique_integer([positive])),
    ets:insert(apm_fake, {challenge, Nonce, A, N}),
    {200, #{nonce => Nonce, message => <<"Open my Averato AVER account in the name of ", N/binary>>}};
reply(fake_ledger, #{path := <<"/v1/wallet-links">>, body := #{<<"nonce">> := Nonce, <<"signature">> := Sig}}) ->
    case {[{A, N} || {challenge, X, A, N} <- ets:tab2list(apm_fake), X =:= Nonce], Sig} of
        {[{A, N}], <<"signed-by-wallet">>} -> {201, #{participant_id => <<"0d3b6b9e-0000-4000-8000-0000000000aa">>, eth_address => A, display_name => N}};
        {[_], _} -> {401, #{code => <<"not_your_wallet">>}};
        _ -> {401, #{code => <<"challenge_invalid">>}}
    end;
reply(fake_citizen, R) -> {200, #{reached => maps:with([method, path, qs, auth, body], R)}};
reply(fake_geogame, #{path := <<"/api/machines">>}) ->
    N = length([x || {req, #{who := fake_geogame}} <- ets:tab2list(apm_fake)]),
    {200, #{machines => [#{id => <<"vu-2">>, name => <<"Fermato-Varna-01">>, lat => 43.2132, lng => 27.9035}], served => N}};
reply(fake_geogame, _) -> {200, #{sponsors => []}};
reply(fake_faucet, #{path := <<"/grant">>, body := #{<<"amount">> := A}}) when A > 50000000 -> {429, #{error => <<"daily_limit">>}};
reply(fake_faucet, #{path := <<"/grant">>, body := B}) -> {200, B#{state => <<"final">>}};
reply(_, _) -> {404, #{code => <<"not_found">>}}.
