-module(apm_util).
-export([uuid/0, ts/1, b64/1, unb64/1, token/0, hash/1]).

uuid() ->
    <<A:32, B:16, _:4, C:12, _:2, D:62>> = crypto:strong_rand_bytes(16),
    iolist_to_binary(io_lib:format("~8.16.0b-~4.16.0b-4~3.16.0b-~4.16.0b-~12.16.0b",
                                   [A, B, C, 2#10 bsl 14 bor (D bsr 48), D band 16#ffffffffffff])).

ts(null) -> null;
ts({{Y, Mo, D}, {H, Mi, S}}) ->
    iolist_to_binary(io_lib:format("~4..0B-~2..0B-~2..0BT~2..0B:~2..0B:~2..0BZ", [Y, Mo, D, H, Mi, trunc(S)])).

%% Keys, nonces and ciphertext travel as base64url without padding.
b64(B) -> base64:encode(B, #{mode => urlsafe, padding => false}).
unb64(B) when is_binary(B) -> try {ok, base64:decode(B, #{mode => urlsafe, padding => false})} catch _:_ -> error end;
unb64(_) -> error.

token() -> b64(crypto:strong_rand_bytes(32)).
hash(T) -> crypto:hash(sha256, T).
