%%%-------------------------------------------------------------------
%%% @doc Accounts, the phone's device token, and the PIN guard of the
%%% phone's vault (docs/ARCHITECTURE.md).
%%%
%%% An account is its public keys: Ed25519 (identity, signing) and X25519
%%% (messages), both derived on the phone from the person's recovery
%%% words. Registering and recovering prove the identity key with a
%%% signature over a one-time challenge; the server answers with a device
%%% token (only its hash is kept) and the vault's pepper. The pepper is
%%% released later only for the right PIN (PBKDF2-SHA256), with a lockout:
%%% after 5 wrong PINs 1 minute, doubling with each further wrong PIN up
%%% to a day. One phone per account: a new token replaces the old.
%%%
%%% Post-quantum (migration 0002): the account's ML-KEM-768 public key, with
%%% the identity key's signature over "averato-messenger kem\n" and the
%%% key's SHA-256 (base64url). Checked here, and by every phone that writes
%%% to the account.
%%% @end
%%%-------------------------------------------------------------------
-module(apm_accounts).

-export([set_own/2, challenge/1, register/1, recover/1, by_token/1, device_of/1, devices/2, remove_device/3, unlock/2, me/1, profile/1, lookup/1, set_aver/3, set_kem/2]).

-define(ITER, 200000).
-define(FREE_TRIES, 5).
-define(MAX_LOCK_S, 86400).
-define(CHALLENGE_S, 300).

%% A one-time challenge: register | recover.
challenge(Purpose) when Purpose =:= <<"register">>; Purpose =:= <<"recover">> ->
    Nonce = apm_util:b64(crypto:strong_rand_bytes(18)),
    {ok, 1} = apm_db:query("INSERT INTO challenges (nonce, purpose, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))",
                           [Nonce, Purpose, ?CHALLENGE_S]),
    {ok, #{nonce => Nonce, expires_in => ?CHALLENGE_S}};
challenge(_) -> {error, bad_purpose}.

%% What the phone signs: the purpose, the nonce, and what is being claimed.
signed_text(<<"register">>, Nonce, #{username := U, sign_pub := S, box_pub := B}) ->
    iolist_to_binary(["averato-messenger register\n", Nonce, "\n", U, "\n", apm_util:b64(S), "\n", apm_util:b64(B)]);
signed_text(<<"recover">>, Nonce, #{sign_pub := S, box_pub := B}) ->
    iolist_to_binary(["averato-messenger recover\n", Nonce, "\n", apm_util:b64(S), "\n", apm_util:b64(B)]).

%% The username is used here to check its shape, the signature and that no
%% other account has it (or a look-alike), and then kept only as hashes
%% (apm_names). The display name comes encrypted by the phone (name_enc), the
%% owner's own profile encrypted with their recovery words (own_enc).
register(B) ->
    U = string:lowercase(string:trim(maps:get(<<"username">>, B, <<>>))),
    NameEnc = maps:get(<<"name_enc">>, B, null),
    case {keys(B), re:run(U, "^[a-z0-9_.]{3,24}$") =/= nomatch, blob(NameEnc, 512),
          pin(maps:get(<<"pin">>, B, null)), eth(maps:get(<<"eth_address">>, B, null))} of
        {error, _, _, _, _} -> {error, bad_keys};
        {_, false, _, _, _} -> {error, username_3_to_24_letters_digits_dot_underscore};
        {_, _, false, _, _} -> {error, display_name_required};
        {_, _, _, error, _} -> {error, pin_6_to_12_digits};
        {_, _, _, _, error} -> {error, bad_eth_address};
        {{ok, Keys}, true, true, {ok, Pin}, {ok, Eth}} ->
            with_challenge(<<"register">>, B, Keys#{username => U}, fun() ->
              case apm_db:query("SELECT (SELECT count(*) FROM accounts WHERE username_hash = $1), (SELECT count(*) FROM accounts WHERE skeleton_hash = $2)",
                                [apm_names:uhash(U), apm_names:shash(U)]) of
                {ok, [{0, 0}]} ->
                Id = apm_util:uuid(),
                Own = case blob(maps:get(<<"own_enc">>, B, null), 2048) of true -> maps:get(<<"own_enc">>, B); false -> null end,
                case apm_db:query("INSERT INTO accounts (account_id, username_hash, skeleton_hash, name_enc, own_enc, sign_pub, box_pub, eth_address) "
                                  "VALUES ($1::text::uuid, $2, $3, $4, $5, $6, $7, $8)",
                                  [Id, apm_names:uhash(U), apm_names:shash(U), NameEnc, Own, maps:get(sign_pub, Keys), maps:get(box_pub, Keys), Eth]) of
                    {ok, 1} ->
                        _ = case maps:is_key(<<"kem_pub">>, B) of true -> set_kem(Id, B); false -> ok end,
                        {ok, Token, Pepper} = add_device(Id, Pin, label(B)),
                        {ok, #{account => me(Id), device_token => Token, pepper => apm_util:b64(Pepper)}};
                    {error, {error, error, _, unique_violation, _, _}} -> {error, username_or_key_taken};
                    {error, E} -> {error, E}
                end;
                {ok, [{0, _}]} -> {error, too_like_another_username};
                _ -> {error, username_or_key_taken}
              end
            end)
    end.

%% Another device (or a new phone): the recovery words give the same identity
%% key; this device gets its own token, PIN guard and pepper (its own vault).
%% The others keep working; one can be removed from another (remove_device).
recover(B) ->
    case {keys(B), pin(maps:get(<<"pin">>, B, null))} of
        {error, _} -> {error, bad_keys};
        {_, error} -> {error, pin_6_to_12_digits};
        {{ok, #{sign_pub := S} = Keys}, {ok, Pin}} ->
            with_challenge(<<"recover">>, B, Keys, fun() ->
                case apm_db:query("SELECT account_id::text, box_pub FROM accounts WHERE sign_pub = $1", [S]) of
                    {ok, [{Id, Box}]} when Box =:= map_get(box_pub, Keys) ->
                        case add_device(Id, Pin, label(B)) of
                            {ok, Token, Pepper} ->
                                _ = case maps:is_key(<<"kem_pub">>, B) of true -> set_kem(Id, B); false -> ok end,
                                {ok, #{account => me(Id), device_token => Token, pepper => apm_util:b64(Pepper)}};
                            {error, _} = E -> E
                        end;
                    _ -> {error, no_such_account}
                end
            end)
    end.

-define(MAX_DEVICES, 5).

add_device(Id, Pin, Label) ->
    {ok, [{N}]} = apm_db:query("SELECT count(*) FROM devices WHERE account_id = $1::text::uuid", [Id]),
    case N >= ?MAX_DEVICES of
        true -> {error, too_many_devices};
        false ->
            Token = apm_util:token(), Pepper = crypto:strong_rand_bytes(32), Salt = crypto:strong_rand_bytes(16),
            {ok, 1} = apm_db:query("INSERT INTO devices (device_id, account_id, token_hash, label, pin_salt, pin_hash, pin_iter, pepper) "
                                   "VALUES ($1::text::uuid, $2::text::uuid, $3, $4, $5, $6, $7, $8)",
                                   [apm_util:uuid(), Id, apm_util:hash(Token), Label, Salt, pin_hash(Pin, Salt, ?ITER), ?ITER, Pepper]),
            {ok, Token, Pepper}
    end.

label(B) ->
    case maps:get(<<"device_label">>, B, null) of
        L when is_binary(L), byte_size(L) >= 1, byte_size(L) =< 60 -> L;
        _ -> null
    end.

%% The account's devices (this one marked).
devices(Id, This) ->
    {ok, Rows} = apm_db:query("SELECT device_id::text, label, added_at, seen_at FROM devices WHERE account_id = $1::text::uuid ORDER BY added_at",
                              [Id]),
    [#{device_id => D, label => L, added_at => apm_util:ts(A), seen_at => case S of null -> null; _ -> apm_util:ts(S) end, this => D =:= This}
     || {D, L, A, S} <- Rows].

%% Remove another of the account's devices: its token and pepper are gone,
%% so its vault can no longer be opened there.
remove_device(Id, This, Dev) when Dev =/= This ->
    {ok, N} = apm_db:query("DELETE FROM devices WHERE account_id = $1::text::uuid AND device_id::text = $2", [Id, Dev]),
    case N of 1 -> ok; 0 -> {error, no_such_device} end;
remove_device(_, _, _) -> {error, that_is_this_device}.

keys(B) ->
    case {apm_util:unb64(maps:get(<<"sign_pub">>, B, null)), apm_util:unb64(maps:get(<<"box_pub">>, B, null))} of
        {{ok, S}, {ok, X}} when byte_size(S) =:= 32, byte_size(X) =:= 32 -> {ok, #{sign_pub => S, box_pub => X}};
        _ -> error
    end.

pin(P) when is_binary(P), byte_size(P) >= 6, byte_size(P) =< 12 ->
    case re:run(P, "^[0-9]+$") of {match, _} -> {ok, P}; nomatch -> error end;
pin(_) -> error.

eth(null) -> {ok, null};
eth(A) when is_binary(A) ->
    case re:run(A, "^0x[0-9a-fA-F]{40}$") of {match, _} -> {ok, string:lowercase(A)}; nomatch -> error end;
eth(_) -> error.

%% The challenge used once, and the identity key's signature over the text.
with_challenge(Purpose, B, Claim, Then) ->
    Nonce = maps:get(<<"nonce">>, B, null),
    case is_binary(Nonce) andalso apm_db:query("UPDATE challenges SET used_at = now() WHERE nonce = $1 AND purpose = $2 "
                                              "AND used_at IS NULL AND expires_at > now() RETURNING nonce", [Nonce, Purpose]) of
        {ok, [_]} ->
            case apm_util:unb64(maps:get(<<"signature">>, B, null)) of
                {ok, Sig} when byte_size(Sig) =:= 64 ->
                    Text = signed_text(Purpose, Nonce, Claim),
                    case crypto:verify(eddsa, none, Text, Sig, [maps:get(sign_pub, Claim), ed25519]) of
                        true -> Then();
                        false -> {error, bad_signature}
                    end;
                _ -> {error, bad_signature}
            end;
        _ -> {error, challenge_invalid}
    end.

%% The account a device token belongs to.
by_token(<<"Bearer ", T/binary>>) -> by_token(T);
by_token(T) ->
    case device_of(T) of {ok, Id, _} -> {ok, Id}; none -> none end.

%% The account and the device a token belongs to.
device_of(<<"Bearer ", T/binary>>) -> device_of(T);
device_of(T) when is_binary(T), T =/= <<>> ->
    %% "Last seen" by the day only.
    case apm_db:query("UPDATE devices SET seen_at = date_trunc('day', now()) WHERE token_hash = $1 RETURNING account_id::text, device_id::text", [apm_util:hash(T)]) of
        {ok, [{Id, Dev}]} -> {ok, Id, Dev};
        _ -> none
    end;
device_of(_) -> none.

%% The PIN: the vault's pepper, or wrong / locked.
unlock(Dev, Pin) ->
    apm_db:tx(fun(Q) ->
        {ok, [{Salt, Hash, Iter, Pepper, F, Locked}]} =
            Q("SELECT pin_salt, pin_hash, pin_iter, pepper, pin_failed, GREATEST(0, extract(epoch FROM locked_until - now()))::int "
              "FROM devices WHERE device_id = $1::text::uuid FOR UPDATE", [Dev]),
        case Locked of
            N when is_integer(N), N > 0 -> {error, locked, N};
            _ ->
                case is_binary(Pin) andalso crypto:hash_equals(pin_hash(Pin, Salt, Iter), Hash) of
                    true ->
                        {ok, 1} = Q("UPDATE devices SET pin_failed = 0, locked_until = NULL WHERE device_id = $1::text::uuid", [Dev]),
                        {ok, #{pepper => apm_util:b64(Pepper)}};
                    false ->
                        F2 = F + 1,
                        Lock = case F2 >= ?FREE_TRIES of true -> min(?MAX_LOCK_S, 60 bsl (F2 - ?FREE_TRIES)); false -> 0 end,
                        {ok, 1} = Q("UPDATE devices SET pin_failed = $2, locked_until = CASE WHEN $3 > 0 THEN now() + make_interval(secs => $3) "
                                    "ELSE NULL END WHERE device_id = $1::text::uuid", [Dev, F2, Lock]),
                        case Lock of 0 -> {error, wrong_pin}; _ -> {error, locked, Lock} end
                end
        end
    end).

pin_hash(Pin, Salt, Iter) -> crypto:pbkdf2_hmac(sha256, Pin, Salt, Iter, 32).

%% The account as its owner sees it: their own profile comes encrypted
%% (own_enc, with the key from their recovery words), the display name as
%% others get it (name_enc).
me(Id) ->
    {ok, [{N, O, S, X, E, AP, K, KS, DP, DS, KQ}]} =
        apm_db:query("SELECT name_enc, own_enc, sign_pub, box_pub, eth_address, aver_participant, kem_pub, kem_sig, "
                     "dsa_pub, dsa_sig, kem_sig_pq FROM accounts WHERE account_id = $1::text::uuid", [Id]),
    (maps:merge(kem(K, KS), pq(DP, DS, KQ)))#{account_id => Id, name_enc => N, own_enc => O, sign_pub => apm_util:b64(S), box_pub => apm_util:b64(X),
                  eth_address => E, aver => case AP of null -> null; _ -> #{participant_id => AP} end}.

%% The owner's own profile, encrypted on their phone (accounts made before
%% get it from their first device that opens).
set_own(Id, Own) ->
    case blob(Own, 2048) of
        true -> {ok, 1} = apm_db:query("UPDATE accounts SET own_enc = $2 WHERE account_id = $1::text::uuid", [Id, Own]), {ok, #{saved => true}};
        false -> {error, bad_own}
    end.

blob(B, Max) -> is_binary(B) andalso byte_size(B) >= 16 andalso byte_size(B) =< Max.

%% As others see it: the encrypted name (whoever knows the username opens
%% it), the public keys (to write to them, to check the safety number), the
%% AVER id (to pay them). No username: the server does not know it.
profile(Id) ->
    case apm_db:query("SELECT name_enc, sign_pub, box_pub, aver_participant, kem_pub, kem_sig, dsa_pub, dsa_sig, kem_sig_pq "
                      "FROM accounts WHERE account_id = $1::text::uuid", [Id]) of
        {ok, [{N, S, X, AP, K, KS, DP, DS, KQ}]} -> (maps:merge(kem(K, KS), pq(DP, DS, KQ)))#{account_id => Id, name_enc => N, sign_pub => apm_util:b64(S),
                                                     box_pub => apm_util:b64(X), aver_id => AP};
        _ -> none
    end.

pq(null, _, _) -> #{dsa_pub => null, dsa_sig => null, kem_sig_pq => null};
pq(P, S, Q) -> #{dsa_pub => apm_util:b64(P), dsa_sig => apm_util:b64(S), kem_sig_pq => apm_util:b64(Q)}.

kem(null, _) -> #{kem_pub => null, kem_sig => null};
kem(K, S) -> #{kem_pub => apm_util:b64(K), kem_sig => apm_util:b64(S)}.

%% By the exact username (its hash); the answer names the username asked for.
lookup(Username) when is_binary(Username) ->
    U = string:lowercase(string:trim(Username)),
    case re:run(U, "^[a-z0-9_.]{3,24}$") =/= nomatch andalso apm_db:query("SELECT account_id::text FROM accounts WHERE username_hash = $1", [apm_names:uhash(U)]) of
        {ok, [{Id}]} -> (profile(Id))#{username => U};
        _ -> none
    end;
lookup(_) -> none.

%% The account's ML-KEM-768 key, signed by its own identity key; with it,
%% optionally, its ML-DSA-65 key (bound by an Ed25519 signature, checked
%% here) and the ML-DSA co-signature of the ML-KEM key (checked by phones:
%% this OTP has no ML-DSA).
set_kem(Id, B) ->
    case {apm_util:unb64(maps:get(<<"kem_pub">>, B, null)), apm_util:unb64(maps:get(<<"kem_sig">>, B, null)), dsa(B)} of
        {{ok, K}, {ok, Sig}, Dsa} when byte_size(K) =:= 1184, byte_size(Sig) =:= 64, Dsa =/= error ->
            {ok, [{S}]} = apm_db:query("SELECT sign_pub FROM accounts WHERE account_id = $1::text::uuid", [Id]),
            Text = iolist_to_binary(["averato-messenger kem\n", apm_util:b64(crypto:hash(sha256, K))]),
            DsaOk = case Dsa of
                none -> true;
                {DP, DS, _} -> crypto:verify(eddsa, none, iolist_to_binary(["averato-messenger dsa\n", apm_util:b64(crypto:hash(sha256, DP))]),
                                             DS, [S, ed25519])
            end,
            case {crypto:verify(eddsa, none, Text, Sig, [S, ed25519]), DsaOk} of
                {true, true} ->
                    {ok, 1} = apm_db:query("UPDATE accounts SET kem_pub = $2, kem_sig = $3 WHERE account_id = $1::text::uuid", [Id, K, Sig]),
                    case Dsa of
                        none -> ok;
                        {P2, S2, Pq} -> {ok, 1} = apm_db:query("UPDATE accounts SET dsa_pub = $2, dsa_sig = $3, kem_sig_pq = $4 "
                                                                "WHERE account_id = $1::text::uuid", [Id, P2, S2, Pq])
                    end,
                    {ok, me(Id)};
                {false, _} -> {error, bad_kem_signature};
                {_, false} -> {error, bad_dsa_signature}
            end;
        {_, _, error} -> {error, bad_dsa_key};
        _ -> {error, bad_kem_key}
    end.

dsa(B) ->
    case maps:is_key(<<"dsa_pub">>, B) of
        false -> none;
        true ->
            case {apm_util:unb64(maps:get(<<"dsa_pub">>, B, null)), apm_util:unb64(maps:get(<<"dsa_sig">>, B, null)),
                  apm_util:unb64(maps:get(<<"kem_sig_pq">>, B, null))} of
                {{ok, P}, {ok, S}, {ok, Q}} when byte_size(P) =:= 1952, byte_size(S) =:= 64, byte_size(Q) =:= 3309 -> {P, S, Q};
                _ -> error
            end
    end.

%% The AVER account's id only: its holder's full name stays at the Ledger
%% (and on the person's phones), not here.
set_aver(Id, Participant, _Name) ->
    {ok, 1} = apm_db:query("UPDATE accounts SET aver_participant = $2 WHERE account_id = $1::text::uuid", [Id, Participant]),
    ok.

%%--------------------------------------------------------------------
%% Contacts: only an account's contacts may write to it (a stranger's first
%% message waits as a request) and call it.

