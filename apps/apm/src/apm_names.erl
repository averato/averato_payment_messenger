%%%-------------------------------------------------------------------
%%% @doc Names the server cannot read (owner's decision, 29 Nov 2026).
%%%
%%% - A username is kept only as a keyed hash (HMAC-SHA256 under the server's
%%%   name key, APM_NAME_KEY, kept outside the database): enough to find an
%%%   account by its exact username and to keep usernames unique, but a copy
%%%   of the database (a backup, a stolen disk) holds no list of who is
%%%   registered.
%%% - Look-alikes are refused: a second hash of the username's skeleton
%%%   (0->o, 1/i->l, 3->e, 4->a, 5->s, 7->t, 8->b, 9->g, rn->m, vv->w; no
%%%   '.' or '_') is unique too, so 'mar1a' or 'mar.ia' cannot sit next to
%%%   'maria'.
%%% - A display name is encrypted on the phone with a key derived from the
%%%   username (seal_name/2 here does the same, once, for accounts made
%%%   before): whoever knows a username sees the name, the server does not.
%%% @end
%%%-------------------------------------------------------------------
-module(apm_names).

-export([uhash/1, shash/1, skeleton/1, seal_name/2, open_name/2, convert_old/0]).

key() ->
    case application:get_env(apm, name_key, "") of
        K when K =:= ""; K =:= <<>> -> error(no_name_key);
        K -> {ok, B} = apm_util:unb64(iolist_to_binary(K)), 32 = byte_size(B), B
    end.

uhash(U) -> crypto:mac(hmac, sha256, key(), <<"apm-username|", U/binary>>).
shash(U) -> crypto:mac(hmac, sha256, key(), <<"apm-skeleton|", (skeleton(U))/binary>>).

skeleton(U0) ->
    U1 = binary:replace(binary:replace(string:lowercase(U0), <<"rn">>, <<"m">>, [global]), <<"vv">>, <<"w">>, [global]),
    Map = #{$0 => $o, $1 => $l, $i => $l, $3 => $e, $4 => $a, $5 => $s, $7 => $t, $8 => $b, $9 => $g},
    << <<(maps:get(C, Map, C))>> || <<C>> <= U1, C =/= $., C =/= $_ >>.

%% The phone's display-name encryption (frontend lib/crypto.js sealName):
%% key = HKDF-SHA256(the username, salt "averato-messenger", info
%% "apm-display-name"), AES-256-GCM; base64url(iv | ciphertext | tag).
name_key(U) ->
    Prk = crypto:mac(hmac, sha256, <<"averato-messenger">>, U),
    binary:part(crypto:mac(hmac, sha256, Prk, <<"apm-display-name", 1>>), 0, 32).
seal_name(U, Name) ->
    Iv = crypto:strong_rand_bytes(12),
    {Ct, Tag} = crypto:crypto_one_time_aead(aes_256_gcm, name_key(U), Iv, Name, <<>>, 16, true),
    apm_util:b64(<<Iv/binary, Ct/binary, Tag/binary>>).
open_name(U, Blob) ->
    {ok, <<Iv:12/binary, Rest/binary>>} = apm_util:unb64(Blob),
    N = byte_size(Rest) - 16,
    <<Ct:N/binary, Tag:16/binary>> = Rest,
    crypto:crypto_one_time_aead(aes_256_gcm, name_key(U), Iv, Ct, <<>>, Tag, false).

%% Once, after migration 0008: accounts made before get their hashes and an
%% encrypted name, then the readable columns (and the full names kept for
%% AVER) are dropped.
convert_old() ->
    case apm_db:query("SELECT 1 FROM information_schema.columns WHERE table_name = 'accounts' AND column_name = 'username'", []) of
        {ok, []} -> ok;
        {ok, [_]} ->
            ok = apm_db:tx(fun(Q) ->
                {ok, Rows} = Q("SELECT account_id::text, username, display_name FROM accounts", []),
                [{ok, 1} = Q("UPDATE accounts SET username_hash = $2, skeleton_hash = $3, name_enc = $4 WHERE account_id = $1::text::uuid",
                             [Id, uhash(U), shash(U), seal_name(U, N)]) || {Id, U, N} <- Rows],
                {ok, _} = Q("ALTER TABLE accounts DROP COLUMN username, DROP COLUMN display_name, DROP COLUMN aver_name", []),
                {ok, _} = Q("ALTER TABLE accounts ALTER COLUMN username_hash SET NOT NULL, ALTER COLUMN skeleton_hash SET NOT NULL, "
                            "ALTER COLUMN name_enc SET NOT NULL", []),
                {ok, _} = Q("CREATE UNIQUE INDEX IF NOT EXISTS accounts_username_hash ON accounts (username_hash)", []),
                {ok, _} = Q("CREATE UNIQUE INDEX IF NOT EXISTS accounts_skeleton_hash ON accounts (skeleton_hash)", []),
                logger:notice("messenger: ~b accounts' names are no longer readable on the server", [length(Rows)]),
                ok
            end)
    end.
