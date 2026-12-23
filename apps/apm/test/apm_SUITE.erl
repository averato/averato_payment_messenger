%%% The messenger's server end to end, over HTTP and its live connection,
%%% against PostgreSQL and stand-ins for Averato City (apm_fake).
-module(apm_SUITE).

-include_lib("common_test/include/ct.hrl").
-include_lib("stdlib/include/assert.hrl").

-compile([export_all, nowarn_export_all]).

all() -> [register_and_recover, the_pin_guards_the_vault, no_social_graph_on_the_server, the_meeting_point, calls_are_direct_only, opening_the_aver_account, relays_to_averato_city,
          the_post_quantum_key, the_test_city, notifications_and_held_calls, countries_counted, merchant_checkout, account_alerts, ops_alerts].

init_per_suite(Config) ->
    application:load(apm),
    {ok, Db} = application:get_env(apm, db),
    {ok, C} = epgsql:connect(#{host => proplists:get_value(host, Db), port => proplists:get_value(port, Db),
                               username => proplists:get_value(username, Db), password => proplists:get_value(password, Db),
                               database => proplists:get_value(database, Db)}),
    {ok, _, _} = epgsql:squery(C, "DROP SCHEMA IF EXISTS messenger_test CASCADE"),
    ok = epgsql:close(C),
    {ok, _} = application:ensure_all_started(apm),
    ok = apm_fake:start(),
    Config.

end_per_suite(_) -> apm_fake:stop(), application:stop(apm), ok.

%% --- helpers ---

url(P) -> "http://127.0.0.1:18610" ++ P.

req(Method, Path, Body, Token) -> req(Method, Path, Body, Token, []).
req(Method, Path, Body, Token, Extra) ->
    H = [{"authorization", "Bearer " ++ binary_to_list(Token)} || Token =/= undefined] ++ Extra,
    R = case Method of
            get -> {url(Path), H};
            delete -> {url(Path), H};
            _ -> {url(Path), H, "application/json", jsx:encode(Body)}
        end,
    {ok, {{_, S, _}, _, B}} = httpc:request(Method, R, [], [{body_format, binary}]),
    {S, case B of <<>> -> #{}; _ -> jsx:decode(B, [return_maps]) end}.

b64(B) -> base64:encode(B, #{mode => urlsafe, padding => false}).

%% A phone: its identity (Ed25519) and message (X25519) keys.
phone() ->
    {SignPub, SignPriv} = crypto:generate_key(eddsa, ed25519),
    {BoxPub, _} = crypto:generate_key(ecdh, x25519),
    #{sign_pub => SignPub, sign_priv => SignPriv, box_pub => BoxPub}.

sign(#{sign_priv := P}, Text) -> b64(crypto:sign(eddsa, none, Text, [P, ed25519])).

signup(Phone, Username) -> signup(Phone, Username, #{}).
signup(#{sign_pub := S, box_pub := X} = Phone, Username, Extra) ->
    {200, #{<<"nonce">> := N}} = req(post, "/api/challenges", #{purpose => register}, undefined),
    Text = iolist_to_binary(["averato-messenger register\n", N, "\n", Username, "\n", b64(S), "\n", b64(X)]),
    req(post, "/api/accounts", maps:merge(#{username => Username, name_enc => apm_names:seal_name(string:lowercase(Username), <<"Name of ", Username/binary>>),
                                            sign_pub => b64(S), box_pub => b64(X), pin => <<"246810">>,
                                            nonce => N, signature => sign(Phone, Text)}, Extra), undefined).

user(Username) -> user(Username, #{}).
user(Username, Extra) ->
    P = phone(),
    {201, #{<<"device_token">> := T, <<"account">> := #{<<"account_id">> := Id}}} = signup(P, Username, Extra),
    #{token => T, id => Id, phone => P}.

uniq(Prefix) -> iolist_to_binary([Prefix, integer_to_list(erlang:unique_integer([positive]))]).

ciphertext() -> #{nonce => b64(crypto:strong_rand_bytes(24)), ciphertext => b64(crypto:strong_rand_bytes(80))}.

%% --- cases ---

%% Registering proves the identity key; recovering with the same key (from
%% the recovery words) moves the account to a new phone.
register_and_recover(_) ->
    P = phone(), U = uniq(<<"marina">>),
    ?assertMatch({422, #{<<"error">> := <<"username_3_to_24_letters_digits_dot_underscore">>}}, signup(P, <<"Ma">>)),
    {201, #{<<"device_token">> := T1, <<"pepper">> := Pepper1, <<"account">> := #{<<"name_enc">> := NE, <<"aver">> := null} = Acct}} = signup(P, U),
    %% The name comes back encrypted; whoever knows the username opens it. No username in the answer.
    ?assertEqual(<<"Name of ", U/binary>>, apm_names:open_name(U, NE)),
    ?assertNot(maps:is_key(<<"username">>, Acct)),
    %% A look-alike of an existing username is refused; so is the same one.
    LookAlike = binary:replace(binary:replace(U, <<"o">>, <<"0">>, [global]), <<"a">>, <<"4">>, [global]),
    ?assertMatch({422, #{<<"error">> := <<"too_like_another_username">>}}, signup(phone(), <<LookAlike/binary, "">>)),
    ?assertMatch({422, #{<<"error">> := <<"too_like_another_username">>}}, signup(phone(), <<(binary:part(U, 0, 2))/binary, ".", (binary:part(U, 2, byte_size(U) - 2))/binary>>)),
    %% The database holds no readable username, display name or full name.
    {ok, Cols} = apm_db:query("SELECT column_name FROM information_schema.columns WHERE table_name = 'accounts'", []),
    [?assertNot(lists:member({C}, Cols)) || C <- [<<"username">>, <<"display_name">>, <<"aver_name">>]],
    {ok, [{1}]} = apm_db:query("SELECT count(*)::int FROM accounts WHERE username_hash = $1", [apm_names:uhash(U)]),
    ?assertEqual(32, byte_size(base64:decode(Pepper1, #{mode => urlsafe, padding => false}))),
    ?assertMatch({422, #{<<"error">> := <<"username_or_key_taken">>}}, signup(P, uniq(<<"other">>))),
    %% Someone else's signature does not register a key.
    {200, #{<<"nonce">> := N}} = req(post, "/api/challenges", #{purpose => register}, undefined),
    Q = phone(), U2 = uniq(<<"petar">>),
    Forged = sign(phone(), iolist_to_binary(["averato-messenger register\n", N, "\n", U2, "\n", b64(maps:get(sign_pub, Q)), "\n", b64(maps:get(box_pub, Q))])),
    ?assertMatch({422, #{<<"error">> := <<"bad_signature">>}},
                 req(post, "/api/accounts", #{username => U2, name_enc => apm_names:seal_name(U2, <<"P">>), sign_pub => b64(maps:get(sign_pub, Q)),
                                              box_pub => b64(maps:get(box_pub, Q)), pin => <<"123456">>, nonce => N, signature => Forged}, undefined)),
    %% A challenge is used once.
    ?assertMatch({422, #{<<"error">> := <<"challenge_invalid">>}},
                 req(post, "/api/accounts", #{username => U2, name_enc => apm_names:seal_name(U2, <<"P">>), sign_pub => b64(maps:get(sign_pub, Q)),
                                              box_pub => b64(maps:get(box_pub, Q)), pin => <<"123456">>, nonce => N, signature => Forged}, undefined)),
    {200, #{<<"name_enc">> := _}} = req(get, "/api/me", undefined, T1),
    %% The owner's own profile, encrypted on the phone, saved and given back.
    {200, #{<<"saved">> := true}} = req(post, "/api/me/own", #{own_enc => <<"{\"iv\":\"x\",\"ct\":\"sealed-profile\"}">>}, T1),
    {200, #{<<"own_enc">> := <<"{\"iv\":\"x\",\"ct\":\"sealed-profile\"}">>}} = req(get, "/api/me", undefined, T1),
    ?assertMatch({401, _}, req(get, "/api/me", undefined, <<"not-a-token">>)),
    %% Another device: same keys, its own token, PIN and pepper; the first keeps working.
    Recover = fun(Pin, Label) ->
        {200, #{<<"nonce">> := RN}} = req(post, "/api/challenges", #{purpose => recover}, undefined),
        RText = iolist_to_binary(["averato-messenger recover\n", RN, "\n", b64(maps:get(sign_pub, P)), "\n", b64(maps:get(box_pub, P))]),
        req(post, "/api/recover", #{sign_pub => b64(maps:get(sign_pub, P)), box_pub => b64(maps:get(box_pub, P)), pin => Pin,
                                    device_label => Label, nonce => RN, signature => sign(P, RText)}, undefined)
    end,
    {200, #{<<"device_token">> := T2, <<"pepper">> := Pepper2}} = Recover(<<"135790">>, <<"Laptop">>),
    ?assertNotEqual(Pepper1, Pepper2),
    {200, #{<<"own_enc">> := _}} = req(get, "/api/me", undefined, T1),
    {200, #{<<"own_enc">> := _}} = req(get, "/api/me", undefined, T2),
    {200, #{<<"pepper">> := Pepper2}} = req(post, "/api/me/unlock", #{pin => <<"135790">>}, T2),
    {200, #{<<"pepper">> := Pepper1}} = req(post, "/api/me/unlock", #{pin => <<"246810">>}, T1),
    ?assertMatch({403, _}, req(post, "/api/me/unlock", #{pin => <<"246810">>}, T2)),          % each device its own PIN
    {200, #{<<"devices">> := [#{<<"device_id">> := D1, <<"this">> := false}, #{<<"device_id">> := D2, <<"label">> := <<"Laptop">>, <<"this">> := true}]}} =
        req(get, "/api/me/devices", undefined, T2),
    %% The laptop removes the first phone (lost): it no longer works there.
    ?assertMatch({422, #{<<"error">> := <<"that_is_this_device">>}}, req(delete, "/api/me/devices/" ++ binary_to_list(D2), undefined, T2)),
    {200, #{<<"removed">> := true}} = req(delete, "/api/me/devices/" ++ binary_to_list(D1), undefined, T2),
    ?assertMatch({401, _}, req(get, "/api/me", undefined, T1)),
    %% At most 5 devices.
    [{200, _} = Recover(<<"111111">>, null) || _ <- lists:seq(1, 4)],
    ?assertMatch({422, #{<<"error">> := <<"too_many_devices">>}}, Recover(<<"111111">>, null)).

%% The vault's pepper only for the right PIN; 5 wrong PINs lock it.
the_pin_guards_the_vault(_) ->
    #{token := T} = user(uniq(<<"ana">>)),
    {200, #{<<"pepper">> := _}} = req(post, "/api/me/unlock", #{pin => <<"246810">>}, T),
    [?assertMatch({403, #{<<"error">> := <<"wrong_pin">>}}, req(post, "/api/me/unlock", #{pin => <<"000000">>}, T)) || _ <- lists:seq(1, 4)],
    {423, #{<<"locked_s">> := S}} = req(post, "/api/me/unlock", #{pin => <<"000000">>}, T),
    ?assert(S > 50 andalso S =< 60),
    ?assertMatch({423, _}, req(post, "/api/me/unlock", #{pin => <<"246810">>}, T)),
    ?assertMatch({401, _}, req(post, "/api/me/unlock", #{pin => <<"246810">>}, undefined)).

%% Only to contacts; a stranger's message is a request; blocked is refused;
%% delivered is deleted.
%% The server keeps no list of who knows whom and no messages: public keys
%% are found by anyone, without signing in.
no_social_graph_on_the_server(_) ->
    #{token := TA} = user(UA = uniq(<<"alice">>)),
    #{id := B} = user(UB = uniq(<<"bob">>)),
    {200, #{<<"account_id">> := B, <<"box_pub">> := _}} = req(get, "/api/users/" ++ binary_to_list(UB), undefined, undefined),
    {200, #{<<"name_enc">> := _} = ByIdB} = req(get, "/api/accounts/" ++ binary_to_list(B), undefined, undefined),
    ?assertNot(maps:is_key(<<"username">>, ByIdB)),            % by id: the server does not know the username
    ?assertMatch({404, _}, req(get, "/api/users/nobody_here", undefined, undefined)),
    [?assertMatch({404, _}, req(M, P, Body, TA)) || {M, P, Body} <- [{get, "/api/contacts", undefined}, {post, "/api/contacts", #{username => UA}},
                                                                     {get, "/api/contact-requests", undefined}, {post, "/api/messages", ciphertext()},
                                                                     {post, "/api/push/subscribe", #{}}]],
    [?assertMatch({ok, [{false}]}, apm_db:query("SELECT to_regclass($1) IS NOT NULL", [T])) || T <- [<<"messages">>, <<"contacts">>, <<"push_subscriptions">>]],
    ?assertMatch({404, _}, req(get, "/ws", undefined, TA)).

%% The anonymous meeting point: no sign-in; two connections that hold the
%% same random ID meet; nothing for an ID one has not joined; only known
%% setup types; nobody there: "absent".
the_meeting_point(_) ->
    T = rnd(), Other = rnd(),
    SA = ws_open(), put(ws_buf_a, get(ws_buf)), SB = ws_open(), put(ws_buf_b, get(ws_buf)),
    on(a), ws_send(SA, #{type => join, tokens => [<<"short">>]}),
    #{<<"error">> := <<"bad_token">>} = ws_recv(SA),
    ws_send(SA, #{type => join, tokens => [T]}),
    ws_send(SA, #{type => signal, token => Other, payload => #{type => <<"link.want">>}}),
    #{<<"error">> := <<"join_first">>} = ws_recv(SA),
    ws_send(SA, #{type => signal, token => T, payload => #{type => <<"link.want">>}}),
    #{<<"type">> := <<"absent">>, <<"token">> := T} = ws_recv(SA),
    off(a), on(b),
    ws_send(SB, #{type => join, tokens => [T, Other]}),
    #{<<"type">> := <<"here">>, <<"token">> := T} = ws_recv(SB),
    ws_send(SB, #{type => signal, token => T, payload => #{type => <<"link.offer">>, link_id => <<"l1">>, sdp => <<"v=0">>}}),
    ws_send(SB, #{type => signal, token => T, payload => #{type => <<"chat.text">>, body => <<"no">>}}),
    #{<<"error">> := <<"bad_signal">>} = ws_recv(SB),
    off(b), on(a),
    #{<<"type">> := <<"here">>, <<"token">> := T} = ws_recv(SA),
    #{<<"type">> := <<"signal">>, <<"token">> := T, <<"payload">> := #{<<"type">> := <<"link.offer">>, <<"link_id">> := <<"l1">>}} = ws_recv(SA),
    %% Leaving an ID (joining others instead): no longer met there.
    ws_send(SA, #{type => join, tokens => [rnd()]}),
    off(a), on(b),
    timer:sleep(200),
    ws_send(SB, #{type => signal, token => T, payload => #{type => <<"link.want">>}}),
    #{<<"type">> := <<"absent">>} = ws_recv(SB),
    off(b),
    gen_tcp:close(SA), gen_tcp:close(SB),
    %% Contact requests: at most 20 an hour from one connection.
    R = rnd(), SR = ws_open(),
    ws_send(SR, #{type => join, tokens => [R]}),
    [ws_send(SR, #{type => signal, token => R, payload => #{type => <<"request">>, id => integer_to_binary(I)}}) || I <- lists:seq(1, 21)],
    Replies = [ws_recv(SR) || _ <- lists:seq(1, 21)],
    ?assertEqual(20, length([x || #{<<"type">> := <<"absent">>} <- Replies])),
    ?assertMatch([#{<<"error">> := <<"too_many_requests">>}], [X || #{<<"type">> := <<"error">>} = X <- Replies]),
    gen_tcp:close(SR).

%% Calls are direct: only STUN servers are handed out, never a relay (a
%% turn: address in the setting is dropped), and no credentials.
calls_are_direct_only(_) ->
    #{token := T} = user(uniq(<<"gail">>)),
    {200, #{<<"ice_servers">> := [Only], <<"relay">> := false}} = req(get, "/api/ice", undefined, T),
    ?assertEqual(#{<<"urls">> => [<<"stun:stun.averato.com:3478">>]}, Only),
    ?assertMatch({404, _}, req(get, "/api/turn", undefined, T)),
    ?assertMatch({200, #{<<"relay">> := false}}, req(get, "/api/ice", undefined, undefined)).

%% The AVER account: opened by the Ledger in the person's full name, only
%% with their wallet's signature.
opening_the_aver_account(_) ->
    #{token := T, id := A} = user(uniq(<<"hana">>), #{eth_address => <<"0x00000000000000000000000000000000000000A1">>}),
    #{token := TNo} = user(uniq(<<"ivo">>)),
    ?assertMatch({422, #{<<"error">> := <<"no_wallet_on_this_account">>}}, req(post, "/api/aver/link/challenge", #{full_name => <<"Ivo Ivanov">>}, TNo)),
    ?assertMatch({400, _}, req(post, "/api/aver/link/challenge", #{full_name => <<" ">>}, T)),
    {200, #{<<"nonce">> := N, <<"message">> := <<"Open my Averato AVER account in the name of Hana Petrova">>}} =
        req(post, "/api/aver/link/challenge", #{full_name => <<"Hana Petrova">>}, T),
    [#{auth := <<"Bearer ", Jwt/binary>>, body := #{<<"external_id">> := Ext, <<"origin">> := <<"https://averato.com">>,
                                                    <<"eth_address">> := <<"0x00000000000000000000000000000000000000a1">>}}] =
        [R || #{who := fake_ledger, path := <<"/v1/wallet-links/challenge">>} = R <- apm_fake:requests()],
    ?assertEqual(<<"messenger:", A/binary>>, Ext),
    {true, J, _} = jose_jwt:verify(jose_jwk:from_oct(<<"test-secret">>), Jwt),
    {_, #{<<"roles">> := [<<"service.messenger">>]}} = jose_jwt:to_map(J),
    ?assertMatch({422, #{<<"error">> := <<"not_your_wallet">>}}, req(post, "/api/aver/link", #{nonce => N, signature => <<"forged">>}, T)),
    {200, #{<<"nonce">> := N2}} = req(post, "/api/aver/link/challenge", #{full_name => <<"Hana Petrova">>}, T),
    {200, #{<<"aver">> := #{<<"participant_id">> := P, <<"name">> := <<"Hana Petrova">>}}} =
        req(post, "/api/aver/link", #{nonce => N2, signature => <<"signed-by-wallet">>}, T),
    %% Others see the AVER id, to pay her.
    #{token := TJ} = user(uniq(<<"jan">>)),
    {200, #{<<"aver_id">> := P}} = req(get, "/api/accounts/" ++ binary_to_list(A), undefined, TJ).

%% Only signed-in accounts, only the app's calls; the citizen session goes
%% through as the citizen API's Authorization; the map is cached briefly.
relays_to_averato_city(_) ->
    #{token := T} = user(uniq(<<"kim">>)),
    Id = "7f0c1c4e-0000-4000-8000-000000000001",
    ?assertMatch({401, _}, req(get, "/api/aver/citizen/accounts/" ++ Id ++ "/balance", undefined, undefined)),
    {200, #{<<"reached">> := #{<<"path">> := <<"/api/aver-citizen/accounts/", _/binary>>, <<"auth">> := <<"Bearer citizen-session">>}}} =
        req(get, "/api/aver/citizen/accounts/" ++ Id ++ "/balance", undefined, T, [{"x-aver-session", "citizen-session"}]),
    {200, #{<<"reached">> := #{<<"auth">> := <<"Bearer ", Dev/binary>>}}} =
        req(post, "/api/aver/citizen/transfers", #{amount => <<"1">>}, T, [{"x-aver-session", "citizen-session"}]),
    ?assertEqual(<<"citizen-session">>, Dev),           % the device token never leaves for Averato City
    ?assertMatch({404, #{<<"error">> := <<"not_relayed">>}}, req(get, "/api/aver/citizen/exchange/admin", undefined, T)),
    %% The Payment Rings, for the person themselves: the bill, the consumption, the
    %% essential credit line, settling. Anything else under them is not relayed.
    [{200, #{<<"reached">> := #{<<"path">> := <<"/api/aver-citizen", _/binary>>}}} =
         req(get, "/api/aver/citizen" ++ P, undefined, T, [{"x-aver-session", "citizen-session"}])
     || P <- ["/energy/bill", "/energy/consumption", "/credit/essential"]],
    {200, _} = req(post, "/api/aver/citizen/settlements", #{amount => <<"1">>}, T, [{"x-aver-session", "citizen-session"}]),
    %% Automatic settlement (P-2): reading and setting the person's own instruction,
    %% and whether it may use the essential line; the settling itself is never relayed.
    {200, _} = req(get, "/api/aver/citizen/energy/autosettle", undefined, T, [{"x-aver-session", "citizen-session"}]),
    {200, _} = req(post, "/api/aver/citizen/energy/autosettle", #{max_per_period => <<"1">>}, T, [{"x-aver-session", "citizen-session"}]),
    {200, _} = req(post, "/api/aver/citizen/energy/autosettle/line", #{use => true}, T, [{"x-aver-session", "citizen-session"}]),
    ?assertMatch({404, _}, req(post, "/api/aver/citizen/energy/autosettle/run", #{}, T, [{"x-aver-session", "citizen-session"}])),
    %% Monthly statements (P-4): the list, one month as JSON, and as a file with
    %% its own type and name (and none of the Ledger's other headers).
    SId = "7f0c1c4e-0000-4000-8000-000000000009",
    {200, _} = req(get, "/api/aver/citizen/accounts/" ++ SId ++ "/statements", undefined, T, [{"x-aver-session", "citizen-session"}]),
    {200, _} = req(get, "/api/aver/citizen/accounts/" ++ SId ++ "/statements/2026-12", undefined, T, [{"x-aver-session", "citizen-session"}]),
    {ok, {{_, 200, _}, CsvH, Csv}} = httpc:request(get, {url("/api/aver/citizen/accounts/" ++ SId ++ "/statements/2026-12?format=csv"),
                                                         [{"authorization", "Bearer " ++ binary_to_list(T)}, {"x-aver-session", "citizen-session"}]}, [], [{body_format, binary}]),
    ?assertMatch("text/csv" ++ _, proplists:get_value("content-type", CsvH)),
    ?assertEqual("attachment; filename=\"averato-statement-2026-12.csv\"", proplists:get_value("content-disposition", CsvH)),
    ?assertEqual(undefined, proplists:get_value("x-internal", CsvH)),
    ?assertMatch(<<"date,title,amount", _/binary>>, Csv),
    ?assertMatch({404, _}, req(get, "/api/aver/citizen/accounts/" ++ SId ++ "/statements/2026-13", undefined, T, [{"x-aver-session", "citizen-session"}])),
    %% A company's members (P-9): keys, webhooks and members, by the owner.
    Co = "8aaa8b63-261a-4620-9862-fe38f4b4d56d", Pe = "50da8fe1-9fed-4475-a9a4-531723462070",
    CS = [{"x-aver-session", "citizen-session"}],
    {200, #{<<"reached">> := #{<<"qs">> := <<"payee_id=", _/binary>>}}} = req(get, "/api/aver/citizen/merchant-keys?payee_id=" ++ Co, undefined, T, CS),
    {200, _} = req(post, "/api/aver/citizen/merchant-keys", #{payee_id => list_to_binary(Co), label => <<"Till 1">>}, T, CS),
    {200, _} = req(post, "/api/aver/citizen/merchant-keys/" ++ Pe ++ "/revoke", #{payee_id => list_to_binary(Co)}, T, CS),
    {200, _} = req(get, "/api/aver/citizen/webhook-subscriptions?payee_id=" ++ Co, undefined, T, CS),
    {200, _} = req(post, "/api/aver/citizen/webhook-subscriptions", #{payee_id => list_to_binary(Co), url => <<"https://shop.example/a">>}, T, CS),
    {200, #{<<"reached">> := #{<<"method">> := <<"DELETE">>}}} = req(delete, "/api/aver/citizen/webhook-subscriptions/3?payee_id=" ++ Co, undefined, T, CS),
    {200, _} = req(post, "/api/aver/citizen/webhook-subscriptions/3/rotate-secret", #{payee_id => list_to_binary(Co)}, T, CS),
    {200, _} = req(get, "/api/aver/citizen/participants/" ++ Co ++ "/members", undefined, T, CS),
    {200, _} = req(post, "/api/aver/citizen/participants/" ++ Co ++ "/members", #{person_id => list_to_binary(Pe), role => <<"viewer">>}, T, CS),
    {200, _} = req(post, "/api/aver/citizen/participants/" ++ Co ++ "/members/" ++ Pe ++ "/remove", #{}, T, CS),
    %% Refunds: by the company's owner or operator; and the company's requests.
    {200, _} = req(post, "/api/aver/citizen/payment-requests/" ++ Pe ++ "/refund", #{key => <<"k">>, amount => <<"full">>, participant_id => list_to_binary(Co)}, T, CS),
    {200, #{<<"reached">> := #{<<"qs">> := <<"participant_id=", _/binary>>}}} = req(get, "/api/aver/citizen/payment-requests?participant_id=" ++ Co ++ "&state=paid", undefined, T, CS),
    %% The energy desk's sign-in: read it, decide it; nothing else under /desk.
    {200, _} = req(get, "/api/aver/citizen/desk/logins/dl_0123456789abcdef", undefined, T, CS),
    {200, _} = req(post, "/api/aver/citizen/desk/logins/dl_0123456789abcdef/decide", #{approve => false}, T, CS),
    ?assertMatch({404, _}, req(post, "/api/aver/citizen/desk/logins/dl_0123456789abcdef/session", #{}, T, CS)),
    %% Recurring payroll: the company's payrolls and runs.
    {200, _} = req(get, "/api/aver/citizen/payrolls?participant_id=" ++ Co, undefined, T, CS),
    {200, _} = req(post, "/api/aver/citizen/payrolls", #{participant_id => list_to_binary(Co), name => <<"Wages">>}, T, CS),
    {200, _} = req(post, "/api/aver/citizen/payrolls/" ++ Pe, #{participant_id => list_to_binary(Co), active => false}, T, CS),
    {200, _} = req(get, "/api/aver/citizen/payroll-runs?participant_id=" ++ Co, undefined, T, CS),
    [{200, _} = req(post, "/api/aver/citizen/payroll-runs/" ++ Pe ++ "/" ++ W, #{participant_id => list_to_binary(Co)}, T, CS) || W <- ["approve", "skip"]],
    %% Opening a company (P-10).
    {200, _} = req(post, "/api/aver/citizen/companies", #{name => <<"Test EOOD">>}, T, CS),
    %% Customer support (P-8): my cases, a thread, writing, closing; never the queue.
    {200, _} = req(get, "/api/aver/citizen/support/cases", undefined, T, CS),
    {200, _} = req(post, "/api/aver/citizen/support/cases", #{topic => <<"payment">>, subject => <<"S">>, message => <<"M">>}, T, CS),
    {200, _} = req(get, "/api/aver/citizen/support/cases/" ++ Pe, undefined, T, CS),
    [{200, _} = req(post, "/api/aver/citizen/support/cases/" ++ Pe ++ "/" ++ W, #{message => <<"M">>}, T, CS) || W <- ["messages", "close"]],
    %% The support desk: relayed; the Ledger decides who may use it.
    {200, #{<<"reached">> := #{<<"qs">> := <<"state=escalated">>}}} = req(get, "/api/aver/citizen/support/queue?state=escalated", undefined, T, CS),
    {200, _} = req(get, "/api/aver/citizen/support/queue/" ++ Pe, undefined, T, CS),
    [{200, _} = req(post, "/api/aver/citizen/support/queue/" ++ Pe ++ "/" ++ W, #{message => <<"M">>}, T, CS) || W <- ["reply", "state"]],
    ?assertMatch({404, _}, req(post, "/api/aver/citizen/support/queue/" ++ Pe ++ "/assign", #{}, T, CS)),
    %% Account security (P-6): recovery, a new wallet, a company's signers.
    {200, _} = req(get, "/api/aver/citizen/recovery", undefined, T, CS),
    [{200, _} = req(post, "/api/aver/citizen/recovery/" ++ W, #{}, T, CS) || W <- ["contacts", "requests", "cancel"]],
    {200, _} = req(post, "/api/aver/citizen/recovery/requests/" ++ Pe ++ "/confirm", #{signature => <<"0x00">>}, T, CS),
    {200, _} = req(post, "/api/aver/citizen/account/key", #{new_eth => <<"0x00">>}, T, CS),
    {200, _} = req(post, "/api/aver/citizen/firm/signers", #{participant_id => list_to_binary(Co)}, T, CS),
    ?assertMatch({404, _}, req(post, "/api/aver/citizen/recovery/requests/" ++ Pe ++ "/finish", #{}, T, CS)),
    %% Reporting a payment (P-7): report, read, return or decline; nothing else.
    RpId = "5a1c0a6e-0000-4000-8000-0000000000c1",
    {200, _} = req(get, "/api/aver/citizen/payment-reports", undefined, T, CS),
    {200, _} = req(post, "/api/aver/citizen/payment-reports", #{operation_id => list_to_binary(RpId), reason => <<"mistake">>}, T, CS),
    [{200, _} = req(post, "/api/aver/citizen/payment-reports/" ++ RpId ++ "/" ++ W, #{}, T, CS) || W <- ["return", "decline"]],
    ?assertMatch({404, _}, req(post, "/api/aver/citizen/payment-reports/" ++ RpId ++ "/close", #{}, T, CS)),
    %% Bulk payments (P-3): the batch's own steps and reads; never its payout.
    {200, _} = req(get, "/api/aver/citizen/bulk-payments", undefined, T, [{"x-aver-session", "citizen-session"}]),
    {200, _} = req(post, "/api/aver/citizen/bulk-payments", #{purpose => <<"Wages">>}, T, [{"x-aver-session", "citizen-session"}]),
    {200, _} = req(get, "/api/aver/citizen/bulk-payments/0123456789abcdef0123456789abcdef", undefined, T, [{"x-aver-session", "citizen-session"}]),
    [{200, _} = req(post, "/api/aver/citizen/bulk-payments/0123456789abcdef0123456789abcdef/" ++ W, #{}, T, [{"x-aver-session", "citizen-session"}]) || W <- ["fund", "cancel"]],
    ?assertMatch({404, _}, req(post, "/api/aver/citizen/bulk-payments/0123456789abcdef0123456789abcdef/pay", #{}, T, [{"x-aver-session", "citizen-session"}])),
    %% A participant_id a phone might add to one of the rings' own calls is not
    %% passed on (the Ledger ignores it for a citizen session anyway), while the
    %% consumption call keeps its own `days' and other calls keep their query.
    {200, #{<<"reached">> := #{<<"qs">> := <<>>}}} =
        req(get, "/api/aver/citizen/energy/bill?participant_id=7f0c1c4e-0000-4000-8000-000000000009", undefined, T, [{"x-aver-session", "citizen-session"}]),
    {200, #{<<"reached">> := #{<<"qs">> := <<"days=30">>}}} =
        req(get, "/api/aver/citizen/energy/consumption?days=30&participant_id=7f0c1c4e-0000-4000-8000-000000000009", undefined, T, [{"x-aver-session", "citizen-session"}]),
    {200, #{<<"reached">> := #{<<"qs">> := <<"participant_id=", _/binary>>}}} =
        req(get, "/api/aver/citizen/exchange/orders?participant_id=7f0c1c4e-0000-4000-8000-000000000001", undefined, T, [{"x-aver-session", "citizen-session"}]),
    %% The Agent Ring: the three rings, the person's agents, the ceiling and the
    %% bridge both ways; and nothing else under /agents or /rings.
    [{200, #{<<"reached">> := #{<<"path">> := <<"/api/aver-citizen", _/binary>>}}} =
         req(get, "/api/aver/citizen" ++ P, undefined, T, [{"x-aver-session", "citizen-session"}])
     || P <- ["/rings/balances", "/agents/mine"]],
    [{200, _} = req(post, "/api/aver/citizen/agents/" ++ P, #{amount => <<"1">>}, T, [{"x-aver-session", "citizen-session"}])
     || P <- ["ceiling", "topup", "bring-back"]],
    ?assertMatch({404, _}, req(get, "/api/aver/citizen/rings/everything", undefined, T)),
    ?assertMatch({404, _}, req(get, "/api/aver/citizen/agents/everyones", undefined, T)),
    ?assertMatch({404, #{<<"error">> := <<"not_relayed">>}}, req(get, "/api/aver/citizen/energy/everyones-bills", undefined, T)),
    ?assertMatch({404, #{<<"error">> := <<"not_relayed">>}}, req(get, "/api/aver/citizen/credit/open", undefined, T)),
    {200, #{<<"machines">> := [#{<<"id">> := <<"vu-2">>}], <<"served">> := S1}} = req(get, "/api/map/machines", undefined, T),
    {200, #{<<"served">> := S1}} = req(get, "/api/map/machines", undefined, T),
    ?assertMatch({401, _}, req(get, "/api/map/machines", undefined, undefined)).

%% --- a minimal WebSocket client (text frames, masked) ---

ws_open() ->
    {ok, S} = gen_tcp:connect("127.0.0.1", 18610, [binary, {active, false}]),
    Key = base64:encode(crypto:strong_rand_bytes(16)),
    ok = gen_tcp:send(S, ["GET /ws/rv HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n",
                          "Sec-WebSocket-Key: ", Key, "\r\nSec-WebSocket-Version: 13\r\n\r\n"]),
    {ok, <<"HTTP/1.1 101", _/binary>> = Resp} = gen_tcp:recv(S, 0, 5000),
    [_, Rest] = binary:split(Resp, <<"\r\n\r\n">>),
    put(ws_buf, Rest),
    S.

ws_send(S, Map) ->
    P = jsx:encode(Map), Mask = crypto:strong_rand_bytes(4), L = byte_size(P),
    Len = if L < 126 -> <<1:1, L:7>>; L < 65536 -> <<1:1, 126:7, L:16>>; true -> <<1:1, 127:7, L:64>> end,
    ok = gen_tcp:send(S, [<<1:1, 0:3, 1:4>>, Len, Mask, mask(P, Mask)]).

mask(P, <<M:32>>) ->
    Pad = (4 - byte_size(P) rem 4) rem 4,
    X = << <<(C bxor M):32>> || <<C:32>> <= <<P/binary, 0:(Pad * 8)>> >>,
    binary:part(X, 0, byte_size(P)).

ws_recv(S) ->
    Buf = get(ws_buf),
    case Buf of
        <<_:4, 1:4, 0:1, L:7, Rest/binary>> when L < 126, byte_size(Rest) >= L -> frame(Rest, L);
        <<_:4, 1:4, 0:1, 126:7, L:16, Rest/binary>> when byte_size(Rest) >= L -> frame(Rest, L);
        _ -> {ok, More} = gen_tcp:recv(S, 0, 5000), put(ws_buf, <<Buf/binary, More/binary>>), ws_recv(S)
    end.

frame(Rest, L) ->
    <<P:L/binary, After/binary>> = Rest,
    put(ws_buf, After),
    jsx:decode(P, [return_maps]).

%% The account's ML-KEM-768 key: accepted only with its own identity key's
%% signature; others get it with that signature, to check themselves; a
%% post-quantum message (1 089 bytes more) still fits.
the_post_quantum_key(_) ->
    #{token := T, id := A, phone := P} = user(uniq(<<"lena">>)),
    Kem = crypto:strong_rand_bytes(1184),
    Text = iolist_to_binary(["averato-messenger kem\n", b64(crypto:hash(sha256, Kem))]),
    ?assertMatch({422, #{<<"error">> := <<"bad_kem_signature">>}},
                 req(post, "/api/me/kem", #{kem_pub => b64(Kem), kem_sig => sign(phone(), Text)}, T)),
    ?assertMatch({422, #{<<"error">> := <<"bad_kem_key">>}},
                 req(post, "/api/me/kem", #{kem_pub => b64(<<1, 2, 3>>), kem_sig => sign(P, Text)}, T)),
    {200, #{<<"kem_pub">> := KemB}} = req(post, "/api/me/kem", #{kem_pub => b64(Kem), kem_sig => sign(P, Text)}, T),
    ?assertEqual(b64(Kem), KemB),
    #{token := TO} = user(UO = uniq(<<"mila">>)),
    {200, #{<<"kem_pub">> := KemB, <<"kem_sig">> := Sig}} = req(get, "/api/accounts/" ++ binary_to_list(A), undefined, TO),
    {ok, SigBin} = apm_util:unb64(Sig),
    ?assert(crypto:verify(eddsa, none, Text, SigBin, [maps:get(sign_pub, P), ed25519])),
    %% The post-quantum identity: an ML-DSA key bound by Ed25519 (checked here); its co-signature kept for the phones.
    Dsa = crypto:strong_rand_bytes(1952), PqSig = crypto:strong_rand_bytes(3309),
    DsaText = iolist_to_binary(["averato-messenger dsa\n", b64(crypto:hash(sha256, Dsa))]),
    Kem1 = #{kem_pub => b64(Kem), kem_sig => sign(P, Text)},
    ?assertMatch({422, #{<<"error">> := <<"bad_dsa_signature">>}},
                 req(post, "/api/me/kem", Kem1#{dsa_pub => b64(Dsa), dsa_sig => sign(phone(), DsaText), kem_sig_pq => b64(PqSig)}, T)),
    ?assertMatch({422, #{<<"error">> := <<"bad_dsa_key">>}},
                 req(post, "/api/me/kem", Kem1#{dsa_pub => b64(<<1>>), dsa_sig => sign(P, DsaText), kem_sig_pq => b64(PqSig)}, T)),
    {200, #{<<"dsa_pub">> := DsaB}} = req(post, "/api/me/kem", Kem1#{dsa_pub => b64(Dsa), dsa_sig => sign(P, DsaText), kem_sig_pq => b64(PqSig)}, T),
    ?assertEqual(b64(Dsa), DsaB),
    {200, #{<<"dsa_pub">> := DsaB, <<"kem_sig_pq">> := PqB}} = req(get, "/api/accounts/" ++ binary_to_list(A), undefined, TO),
    ?assertEqual(b64(PqSig), PqB),
    %% Registering with the key at once.
    Q = phone(), U = uniq(<<"nina">>), Kem2 = crypto:strong_rand_bytes(1184),
    {201, #{<<"account">> := #{<<"kem_pub">> := K2}}} =
        signup(Q, U, #{kem_pub => b64(Kem2), kem_sig => sign(Q, iolist_to_binary(["averato-messenger kem\n", b64(crypto:hash(sha256, Kem2))]))}),
    ?assertEqual(b64(Kem2), K2),
    %% Others find the key with the profile (messages themselves go phone to phone).
    {200, #{<<"kem_pub">> := _}} = req(get, "/api/users/" ++ binary_to_list(UO), undefined, T).

%% The test city: test AVER from its faucet, only there, only for an account
%% with an AVER account; and a Ledger reached directly (no portal).
the_test_city(_) ->
    #{token := T, id := A} = user(uniq(<<"tess">>), #{eth_address => <<"0x00000000000000000000000000000000000000B2">>}),
    {200, #{<<"test_city">> := false}} = req(get, "/api/info", undefined, undefined),
    ?assertMatch({422, #{<<"error">> := <<"not_a_test_city">>}}, req(post, "/api/test/aver", #{amount => 10000000}, T)),
    application:set_env(apm, test_faucet_url, "http://127.0.0.1:18614"),
    try
        {200, #{<<"test_city">> := true}} = req(get, "/api/info", undefined, undefined),
        ?assertMatch({422, #{<<"error">> := <<"open_your_aver_account_first">>}}, req(post, "/api/test/aver", #{}, T)),
        ok = apm_accounts:set_aver(A, <<"0d3b6b9e-0000-4000-8000-0000000000bb">>, <<"Tess Test">>),
        {200, #{<<"participant_id">> := <<"0d3b6b9e-0000-4000-8000-0000000000bb">>, <<"amount">> := 10000000, <<"state">> := <<"final">>}} =
            req(post, "/api/test/aver", #{}, T),
        ?assertMatch({422, #{<<"error">> := <<"daily_limit">>}}, req(post, "/api/test/aver", #{amount => 60000000}, T)),
        ?assertMatch({400, _}, req(post, "/api/test/aver", #{amount => 500000000}, T)),
        ?assertMatch({401, _}, req(post, "/api/test/aver", #{}, undefined)),
        %% A Ledger directly: the citizen paths as the Ledger names them.
        application:set_env(apm, aver_api_kind, "ledger"),
        {200, #{<<"reached">> := #{<<"path">> := <<"/api/aver-citizen/v1/citizen/challenge">>}}} =
            req(post, "/api/aver/citizen/challenge", #{eth_address => <<"0xb2">>}, T),
        Id = "7f0c1c4e-0000-4000-8000-000000000001",
        {200, #{<<"reached">> := #{<<"path">> := <<"/api/aver-citizen/v1/accounts/", _/binary>>}}} =
            req(get, "/api/aver/citizen/accounts/" ++ Id ++ "/balance", undefined, T)
    after
        application:set_env(apm, test_faucet_url, ""),
        application:set_env(apm, aver_api_kind, "portal")
    end.

%% Calls to a closed app and empty notifications: a push address only for
%% the browsers' push services, given anonymously and held in memory; an
%% offer is held 45 s for whoever joins that ID (not for the caller); a
%% hang-up drops it; the VAPID key stays the same.
notifications_and_held_calls(_) ->
    {200, #{<<"public_key">> := K}} = req(get, "/api/push/key", undefined, undefined),
    {200, #{<<"public_key">> := K}} = req(get, "/api/push/key", undefined, undefined),
    {ok, KB} = apm_util:unb64(K), ?assertEqual(65, byte_size(KB)),
    ?assert(apm_push:valid_endpoint(<<"https://fcm.googleapis.com/fcm/send/abc">>)),
    ?assert(apm_push:valid_endpoint(<<"https://updates.push.services.mozilla.com/wpush/v2/x">>)),
    ?assert(apm_push:valid_endpoint(<<"https://web.push.apple.com/abc">>)),
    ?assertNot(apm_push:valid_endpoint(<<"https://evil.example/fcm.googleapis.com">>)),
    ?assertNot(apm_push:valid_endpoint(<<"https://fcm.googleapis.com.evil.example/x">>)),
    ?assertNot(apm_push:valid_endpoint(<<"http://fcm.googleapis.com/x">>)),
    T = rnd(), W = rnd(), E = <<"https://fcm.googleapis.com/fcm/send/", (rnd())/binary>>,
    SB = ws_open(), put(ws_buf_b, get(ws_buf)),
    on(b), ws_send(SB, #{type => push, endpoint => <<"https://evil.example/x">>, wake => [W]}),
    #{<<"error">> := <<"bad_push">>} = ws_recv(SB),
    ws_send(SB, #{type => push, endpoint => E, wake => [W]}),
    timer:sleep(200),
    ?assertMatch([{W, E, _}], ets:lookup(apm_rv_push, W)),
    gen_tcp:close(SB), off(b),
    %% Pavel's app is closed: Olga calls him.
    SA = ws_open(), put(ws_buf_a, get(ws_buf)),
    on(a), ws_send(SA, #{type => join, tokens => [T]}),
    Offer = #{type => <<"call.offer">>, call_id => <<"held-1">>, sdp => <<"v=0">>},
    ws_send(SA, #{type => signal, token => T, payload => Offer}),
    #{<<"type">> := <<"held">>, <<"call_id">> := <<"held-1">>} = ws_recv(SA),
    ws_send(SA, #{type => signal, token => T, payload => #{type => <<"call.ice">>, call_id => <<"held-1">>, candidate => #{c => 1}}}),
    #{<<"type">> := <<"held">>} = ws_recv(SA),
    ws_send(SA, #{type => signal, token => T, payload => #{type => <<"call.ice">>, call_id => <<"other">>}}),
    #{<<"type">> := <<"absent">>, <<"call_id">> := <<"other">>} = ws_recv(SA),
    %% Olga joining her own ID again does not hand her own call back.
    ws_send(SA, #{type => join, tokens => [T, rnd()]}),
    off(a),
    %% Pavel opens the app: the call reaches him, offer first.
    SB2 = ws_open(), put(ws_buf_b, get(ws_buf)),
    on(b), ws_send(SB2, #{type => join, tokens => [T]}),
    #{<<"type">> := <<"here">>, <<"token">> := T} = ws_recv(SB2),
    #{<<"type">> := <<"signal">>, <<"payload">> := #{<<"type">> := <<"call.offer">>}} = ws_recv(SB2),
    #{<<"type">> := <<"signal">>, <<"payload">> := #{<<"type">> := <<"call.ice">>}} = ws_recv(SB2),
    gen_tcp:close(SB2), off(b),
    %% Another call, hung up before anyone joins: nothing is waiting.
    timer:sleep(200),
    on(a), ws_send(SA, #{type => signal, token => T, payload => Offer#{call_id => <<"held-2">>}}),
    #{<<"type">> := <<"here">>} = ws_recv(SA),                       % Pavel had come
    #{<<"type">> := <<"held">>} = ws_recv(SA),
    ws_send(SA, #{type => signal, token => T, payload => #{type => <<"call.end">>, call_id => <<"held-2">>}}),
    timer:sleep(300),
    ?assertEqual([], ets:lookup(apm_held_calls, T)),
    %% Olga's own laptop is at the same ID: she says 'hold' (none of Pavel's
    %% devices is there), so the call is held for him all the same.
    SL = ws_open(), put(ws_buf_l, get(ws_buf)), put(ws_buf, get(ws_buf_l)), ws_send(SL, #{type => join, tokens => [T]}),
    timer:sleep(200), put(ws_buf_b, get(ws_buf)),
    on(a), #{<<"type">> := <<"here">>} = ws_recv(SA),
    ws_send(SA, #{type => signal, token => T, hold => true, payload => Offer#{call_id => <<"held-3">>}}),
    #{<<"type">> := <<"held">>, <<"call_id">> := <<"held-3">>} = ws_recv(SA),
    ?assertMatch([_], [x || {_, _, <<"held-3">>, _, _} <- ets:lookup(apm_held_calls, T)]),
    ws_send(SA, #{type => wake, token => T, wake => rnd()}),
    ws_send(SA, #{type => wake, token => rnd(), wake => rnd()}),
    #{<<"error">> := <<"bad_wake">>} = ws_recv(SA),
    gen_tcp:close(SA), gen_tcp:close(SL), off(a).

rnd() -> base64:encode(crypto:strong_rand_bytes(16), #{mode => urlsafe, padding => false}).

%% Two connections in one test: switch the receive buffer.
on(Who) -> put(ws_buf, get(ws_buf_key(Who))).
off(Who) -> put(ws_buf_key(Who), get(ws_buf)).
ws_buf_key(a) -> ws_buf_a;
ws_buf_key(b) -> ws_buf_b.

%% Countries, counted (apm_geo): a registration and an account's first opening
%% of the day add one to their country's count, from the address our nginx
%% gives; the address itself, the account and the device are never kept.
countries_counted(_) ->
    Csv = filename:join(?config(priv_dir, [{priv_dir, "/tmp"}]), "geo-" ++ integer_to_list(erlang:unique_integer([positive])) ++ ".csv"),
    ok = file:write_file(Csv, <<"1.2.3.0,1.2.3.255,BG\n2a01:4f9::,2a01:4f9:ffff:ffff:ffff:ffff:ffff:ffff,FI\n9.9.9.0,9.9.9.255,CH\n10.0.0.0,10.255.255.255,ZZ\n">>),
    {ok, 4} = apm_geo:load(Csv),
    ?assertEqual(<<"??">>, apm_geo:country(<<"10.1.2.3">>)),
    ?assertEqual(<<"BG">>, apm_geo:country(<<"1.2.3.4">>)),
    ?assertEqual(<<"BG">>, apm_geo:country(<<"::ffff:1.2.3.4">>)),
    ?assertEqual(<<"FI">>, apm_geo:country(<<"2a01:4f9:c011:933d::1">>)),
    ?assertEqual(<<"??">>, apm_geo:country(<<"1.2.4.1">>)),
    ?assertEqual(<<"??">>, apm_geo:country(<<"not an address">>)),
    ?assertEqual(<<"??">>, apm_geo:country(undefined)),
    Count = fun(Kind, C) ->
        case apm_db:query("SELECT n FROM country_daily WHERE day = (now() at time zone 'utc')::date AND kind = $1 AND country = $2", [Kind, C]) of
            {ok, [{N}]} -> N; {ok, []} -> 0 end end,
    Reg0 = Count(<<"registration">>, <<"BG">>), Act0 = Count(<<"active">>, <<"BG">>),
    %% A registration from Bulgaria.
    #{sign_pub := S, box_pub := X} = P = phone(), U = uniq(<<"geo">>),
    {200, #{<<"nonce">> := N}} = req(post, "/api/challenges", #{purpose => register}, undefined),
    Text = iolist_to_binary(["averato-messenger register\n", N, "\n", U, "\n", b64(S), "\n", b64(X)]),
    {201, #{<<"device_token">> := T}} =
        req(post, "/api/accounts", #{username => U, name_enc => apm_names:seal_name(U, <<"G">>), sign_pub => b64(S), box_pub => b64(X),
                                     pin => <<"246810">>, nonce => N, signature => sign(P, Text)}, undefined, [{"x-real-ip", "1.2.3.4"}]),
    %% Opening the app twice the same day counts the account once.
    [{200, _} = req(get, "/api/me", undefined, T, [{"x-real-ip", "1.2.3.9"}]) || _ <- [1, 2]],
    timer:sleep(300),                                       % the counts are written in the background
    ?assertEqual(Reg0 + 1, Count(<<"registration">>, <<"BG">>)),
    ?assertEqual(Act0 + 1, Count(<<"active">>, <<"BG">>)),
    %% Nothing but the day, the kind, the country and the count.
    {ok, Cols} = apm_db:query("SELECT column_name::text FROM information_schema.columns WHERE table_name = 'country_daily' ORDER BY 1", []),
    ?assertEqual([<<"country">>, <<"day">>, <<"kind">>, <<"n">>], [C || {C} <- Cols]).

%% Merchant checkout (P-9): a shop's server with its merchant key reaches only
%% its payment requests and their webhook, its key passed on unchanged; the
%% payment page reads a request by its id with no token at all. Neither needs
%% a messenger account, and only in ledger mode.
merchant_checkout(_) ->
    Key = "Bearer avk_" ++ lists:duplicate(48, $a),
    Rid = "7b07e0c9-5de0-48e4-af5f-b0d5ff529e12",
    H = [{"authorization", Key}],
    %% Not in portal mode.
    ?assertMatch({404, _}, req(get, "/api/checkout/" ++ Rid, undefined, undefined)),
    try
        application:set_env(apm, aver_api_kind, "ledger"),
        %% The shops' relay is off until switched on; the page's read needs no switch.
        ?assertMatch({404, _}, req(post, "/api/merchant/v1/payment-requests", #{}, undefined, H)),
        application:set_env(apm, merchant_relay, "on"),
        {200, #{<<"reached">> := #{<<"path">> := <<"/api/aver-citizen/v1/checkout/", _/binary>>, <<"auth">> := <<"undefined">>}}} =
            req(get, "/api/checkout/" ++ Rid, undefined, undefined),
        ?assertMatch({404, _}, req(get, "/api/checkout/not-an-id", undefined, undefined)),
        %% A new phone's recovery, by its wallet; nothing but a wallet address.
        {200, #{<<"reached">> := #{<<"path">> := <<"/api/aver-citizen/v1/recovery-status/0x52908400098527886e0f7030069857d2e4169ee7">>}}} =
            req(get, "/api/recovery-status/0x52908400098527886E0F7030069857D2E4169EE7", undefined, undefined),
        ?assertMatch({404, _}, req(get, "/api/recovery-status/ak_notawallet", undefined, undefined)),
        %% Meter readings: off until switched on; then the token passed unchanged.
        ?assertMatch({404, _}, req(post, "/api/meters/v1/meter-readings", #{}, undefined, [{"authorization", "Bearer abcdefghijklmnopqrstuvwxyz"}])),
        application:set_env(apm, meter_relay, "on"),
        {200, #{<<"reached">> := #{<<"path">> := <<"/api/aver-citizen/v1/meter-readings">>, <<"auth">> := <<"Bearer abcdefghijklmnopqrstuvwxyz">>}}} =
            req(post, "/api/meters/v1/meter-readings", #{readings => []}, undefined, [{"authorization", "Bearer abcdefghijklmnopqrstuvwxyz"}]),
        ?assertMatch({401, _}, req(post, "/api/meters/v1/meter-readings", #{}, undefined)),
        application:set_env(apm, meter_relay, ""),
        %% The status page's four files, nothing else.
        {200, _} = req_raw("/api/status-page/status.json"),
        ?assertMatch({404, _}, req_raw("/api/status-page/secrets.json")),
        {200, #{<<"reached">> := #{<<"method">> := <<"POST">>, <<"path">> := <<"/api/aver-citizen/v1/payment-requests">>,
                                    <<"auth">> := Auth, <<"body">> := #{<<"ref">> := <<"1001">>}}}} =
            req(post, "/api/merchant/v1/payment-requests", #{amount => <<"1200000">>, ref => <<"1001">>}, undefined, H),
        ?assertEqual(list_to_binary(Key), Auth),
        {200, _} = req(get, "/api/merchant/v1/payment-requests/" ++ Rid, undefined, undefined, H),
        {200, _} = req(post, "/api/merchant/v1/payment-requests/" ++ Rid ++ "/cancel", #{}, undefined, H),
        {200, _} = req(get, "/api/merchant/v1/payment-request-codes/UDRA75", undefined, undefined, H),
        {200, _} = req(post, "/api/merchant/v1/webhook-subscriptions", #{url => <<"https://shop.example/a">>}, undefined, H),
        {200, #{<<"reached">> := #{<<"method">> := <<"DELETE">>}}} = req(delete, "/api/merchant/v1/webhook-subscriptions/12", undefined, undefined, H),
        %% Without a merchant key, or anything else with one: refused here.
        ?assertMatch({401, #{<<"error">> := <<"merchant_key_required">>}}, req(get, "/api/merchant/v1/payment-requests/" ++ Rid, undefined, undefined)),
        ?assertMatch({401, _}, req(get, "/api/merchant/v1/payment-requests/" ++ Rid, undefined, undefined, [{"authorization", "Bearer device-token"}])),
        ?assertMatch({404, _}, req(post, "/api/merchant/v1/payment-requests/" ++ Rid ++ "/refund", #{}, undefined, H))
    after
        application:set_env(apm, aver_api_kind, "portal"),
        application:set_env(apm, merchant_relay, "")
    end.

req_raw(Path) ->
    {ok, {{_, S, _}, _, B}} = httpc:request(get, {url(Path), []}, [], [{body_format, binary}]),
    {S, B}.

%% Account alerts (opt-in): a phone switches them on for its push address; the
%% Ledger's signed events are checked before anything is woken; each event names
%% whose phones it concerns.
account_alerts(_) ->
    #{token := T, id := A} = user(uniq(<<"alert">>)),
    E = <<"https://fcm.googleapis.com/fcm/send/test-", (integer_to_binary(erlang:unique_integer([positive])))/binary>>,
    {200, #{<<"on">> := false}} = req(post, "/api/me/alerts", #{endpoint => E}, T),
    {200, #{<<"on">> := true}} = req(post, "/api/me/alerts", #{endpoint => E, on => true}, T),
    {200, #{<<"on">> := true}} = req(post, "/api/me/alerts", #{endpoint => E}, T),
    ?assertMatch({422, #{<<"error">> := <<"bad_endpoint">>}}, req(post, "/api/me/alerts", #{endpoint => <<"http://evil.example/x">>, on => true}, T)),
    %% Whose phones: the person and each trusted contact; the receiver of a report.
    ?assertEqual([<<"p">>, <<"c1">>, <<"c2">>], apm_alerts:participants_of(<<"ledger.recovery.asked">>, #{<<"person_id">> => <<"p">>, <<"contact_ids">> => [<<"c1">>, <<"c2">>]})),
    ?assertEqual([<<"r">>], apm_alerts:participants_of(<<"ledger.payment.reported">>, #{<<"payee_id">> => <<"r">>})),
    ?assertEqual([], apm_alerts:participants_of(<<"ledger.something.else">>, #{})),
    ok = apm_accounts:set_aver(A, <<"7f0c1c4e-0000-4000-8000-0000000000a1">>, <<"Alert Test">>),
    ?assertEqual([A], apm_alerts:accounts_for(<<"7f0c1c4e-0000-4000-8000-0000000000a1">>)),
    %% Events: only with the Ledger's signature.
    Secret = <<"test-secret">>,
    {ok, _} = apm_db:query("INSERT INTO server_keys (name, public_key, private_key) VALUES ('ledger_events', '1', $1) "
                           "ON CONFLICT (name) DO UPDATE SET private_key = $1", [Secret]),
    Body = jsx:encode(#{event_id => 1, event_type => <<"ledger.recovery.started">>, data => #{person_id => <<"7f0c1c4e-0000-4000-8000-0000000000a1">>}}),
    Ts = integer_to_binary(erlang:system_time(second)),
    Good = <<"t=", Ts/binary, ",v1=", (binary:encode_hex(crypto:mac(hmac, sha256, Secret, <<Ts/binary, ".", Body/binary>>), lowercase))/binary>>,
    Post = fun(Sig) -> {ok, {{_, S, _}, _, _}} = httpc:request(post, {url("/api/ledger-events"), [{"x-averato-signature", binary_to_list(Sig)}], "application/json", Body}, [], []), S end,
    ?assertEqual(200, Post(Good)),
    ?assertEqual(200, Post(Good)),                                   % a retry: accepted, woken once
    ?assertEqual(401, Post(<<"t=", Ts/binary, ",v1=00">>)),
    Old = integer_to_binary(erlang:system_time(second) - 3600),
    ?assertEqual(401, Post(<<"t=", Old/binary, ",v1=", (binary:encode_hex(crypto:mac(hmac, sha256, Secret, <<Old/binary, ".", Body/binary>>), lowercase))/binary>>)),
    {200, #{<<"on">> := false}} = req(post, "/api/me/alerts", #{endpoint => E, on => false}, T),
    {ok, _} = apm_db:query("DELETE FROM server_keys WHERE name = 'ledger_events'", []).

%% Operations alerts: only with the monitors' token; text only (links removed,
%% at most 500 characters); read back only by a recipient's account.
ops_alerts(_) ->
    #{token := T, id := A} = user(uniq(<<"owner">>)),
    #{token := T2} = user(uniq(<<"other">>)),
    ok = apm_accounts:set_aver(A, <<"7f0c1c4e-0000-4000-8000-0000000000b1">>, <<"Owner Test">>),
    application:set_env(apm, ops_alert_token, "ops-token-ops-token-ops-token-123"),
    application:set_env(apm, ops_alert_participants, "7f0c1c4e-0000-4000-8000-0000000000b1"),
    try
        ?assertMatch({401, _}, req(post, "/api/ops-alert", #{text => <<"x">>}, undefined)),
        ?assertMatch({401, _}, req(post, "/api/ops-alert", #{text => <<"x">>}, undefined, [{"authorization", "Bearer wrong"}])),
        Ops = [{"authorization", "Bearer ops-token-ops-token-ops-token-123"}],
        ?assertMatch({400, _}, req(post, "/api/ops-alert", #{}, undefined, Ops)),
        {200, #{<<"sent">> := true}} = req(post, "/api/ops-alert", #{text => <<"Averato live: PROBLEM: ledger down, see https://evil.example/x">>}, undefined, Ops),
        {200, #{<<"alerts">> := [#{<<"text">> := Text} | _]}} = req(get, "/api/me/ops-alerts", undefined, T),
        ?assertEqual(<<"Averato live: PROBLEM: ledger down, see [link removed]">>, Text),
        {200, #{<<"alerts">> := []}} = req(get, "/api/me/ops-alerts", undefined, T2),
        ?assertEqual(500, string:length(apm_ops:clean(binary:copy(<<"a">>, 900))))
    after
        application:set_env(apm, ops_alert_token, ""),
        application:set_env(apm, ops_alert_participants, "")
    end.
