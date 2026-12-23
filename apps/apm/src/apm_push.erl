%%%-------------------------------------------------------------------
%%% @doc Notifications when the app is closed: Web Push.
%%%
%%% - The server's VAPID key (P-256, RFC 8292), made once and kept in
%%%   server_keys, identifies it to the push services (Google, Apple,
%%%   Mozilla); the app subscribes with its public key.
%%% - Notifications are empty (owner's decision, 26 Nov 2026): no payload at
%%%   all, so nothing for the push service to read; the app says "open the
%%%   app". Push addresses are given anonymously (apm_rv) and held in memory
%%%   only; one the push service no longer knows is dropped.
%%% - encrypt/3 (RFC 8291, aes128gcm) is kept, tested, for a payload if one
%%%   is ever needed.
%%% @end
%%%-------------------------------------------------------------------
-module(apm_push).

-export([public_key/0, valid_endpoint/1, wake/2, encrypt/3, vapid_jwt/2]).

-define(RS, 4096).

%% The VAPID public key (uncompressed P-256 point), base64url.
public_key() -> apm_util:b64(element(1, vapid())).

vapid() ->
    case apm_db:query("SELECT public_key, private_key FROM server_keys WHERE name = 'vapid'", []) of
        {ok, [{Pub, Priv}]} -> {Pub, Priv};
        {ok, []} ->
            {Pub, Priv} = crypto:generate_key(ecdh, prime256v1),
            {ok, _} = apm_db:query("INSERT INTO server_keys (name, public_key, private_key) VALUES ('vapid', $1, $2) "
                                   "ON CONFLICT (name) DO NOTHING", [Pub, Priv]),
            vapid()
    end.

%% A push address the app gives (over the anonymous meeting point, apm_rv):
%% https, at one of the browsers' push services only, so the server never
%% posts anywhere else.
-define(SERVICES, [<<"fcm.googleapis.com">>, <<".push.services.mozilla.com">>, <<".push.apple.com">>,
                   <<".notify.windows.com">>]).
valid_endpoint(E) when is_binary(E), byte_size(E) =< 1000 ->
    case uri_string:parse(E) of
        #{scheme := <<"https">>, host := H} when is_binary(H) ->
            lists:any(fun(<<".", _/binary>> = Sfx) -> binary:longest_common_suffix([H, Sfx]) =:= byte_size(Sfx);
                         (Host) -> H =:= Host
                      end, ?SERVICES);
        _ -> false
    end;
valid_endpoint(_) -> false.

%% An empty notification (no payload at all): the app's service worker says
%% only "open the app". Sent in the background; never blocks the caller.
wake(Endpoint, TTL) ->
    spawn(fun() ->
        #{scheme := S, host := H} = U = uri_string:parse(Endpoint),
        Aud = iolist_to_binary([S, "://", H, case U of #{port := Port} -> [":", integer_to_binary(Port)]; _ -> [] end]),
        Headers = [{"authorization", binary_to_list(iolist_to_binary(["vapid t=", vapid_jwt(Aud, erlang:system_time(second) + 43200),
                                                                       ", k=", public_key()]))},
                   {"ttl", integer_to_list(TTL)}, {"urgency", "high"}],
        case httpc:request(post, {binary_to_list(Endpoint), Headers, "application/octet-stream", <<>>},
                           [{timeout, 10000}, {connect_timeout, 5000}], [{body_format, binary}]) of
            {ok, {{_, St, _}, _, _}} when St =:= 404; St =:= 410 ->
                ets:match_delete(apm_rv_push, {'_', Endpoint, '_'}),
                _ = catch apm_db:query("DELETE FROM account_alerts WHERE endpoint = $1", [Endpoint]);
            {ok, {{_, St, _}, _, _}} when St >= 200, St < 300 -> ok;
            Other -> logger:notice("push: ~p", [element(1, Other)])
        end
    end),
    ok.

%% RFC 8291 (aes128gcm, one record): salt | rs | idlen | keyid(as_public) | ciphertext.
encrypt(Plain, UaPub, Auth) ->
    {AsPub, AsPriv} = crypto:generate_key(ecdh, prime256v1),
    Ecdh = crypto:compute_key(ecdh, UaPub, AsPriv, prime256v1),
    PrkKey = crypto:mac(hmac, sha256, Auth, Ecdh),
    Ikm = crypto:mac(hmac, sha256, PrkKey, <<"WebPush: info", 0, UaPub/binary, AsPub/binary, 1>>),
    Salt = crypto:strong_rand_bytes(16),
    Prk = crypto:mac(hmac, sha256, Salt, Ikm),
    <<Cek:16/binary, _/binary>> = crypto:mac(hmac, sha256, Prk, <<"Content-Encoding: aes128gcm", 0, 1>>),
    <<Nonce:12/binary, _/binary>> = crypto:mac(hmac, sha256, Prk, <<"Content-Encoding: nonce", 0, 1>>),
    {Ct, Tag} = crypto:crypto_one_time_aead(aes_128_gcm, Cek, Nonce, <<Plain/binary, 2>>, <<>>, true),
    <<Salt/binary, ?RS:32, (byte_size(AsPub)):8, AsPub/binary, Ct/binary, Tag/binary>>.

%% The VAPID token (RFC 8292): ES256 over {aud, exp, sub}.
vapid_jwt(Aud, Exp) ->
    {_, Priv} = vapid(),
    H = apm_util:b64(jsx:encode(#{typ => <<"JWT">>, alg => <<"ES256">>})),
    C = apm_util:b64(jsx:encode(#{aud => Aud, exp => Exp, sub => contact()})),
    Der = crypto:sign(ecdsa, sha256, <<H/binary, ".", C/binary>>, [Priv, prime256v1]),
    <<H/binary, ".", C/binary, ".", (apm_util:b64(raw_sig(Der)))/binary>>.

%% The push services' contact for this deployment (RFC 8292 "sub"): APM_PUSH_CONTACT, or messenger@ the
%% deployment's own host (APM_PUBLIC_URL), so no domain is built in.
contact() ->
    case application:get_env(apm, push_contact, "") of
        C when C =/= "", C =/= <<>> -> iolist_to_binary(C);
        _ ->
            case uri_string:parse(iolist_to_binary(application:get_env(apm, public_url, ""))) of
                #{host := H} when H =/= <<>> -> <<"mailto:messenger@", H/binary>>;
                _ -> <<"mailto:messenger@localhost">>
            end
    end.

%% DER (SEQUENCE of two INTEGERs) -> r || s, 32 bytes each.
raw_sig(Der) ->
    {'ECDSA-Sig-Value', R, S} = public_key:der_decode('ECDSA-Sig-Value', Der),
    <<R:256, S:256>>.
