%%%-------------------------------------------------------------------
%%% @doc Calls: WebRTC directly between the two browsers, media encrypted end
%%% to end (DTLS-SRTP). The server only relays the setup (offer, answer, ICE
%%% candidates, hang-up) through the anonymous meeting point (apm_rv), by
%%% the two contacts' random ID. Media never passes through our servers: there is
%%% no TURN relay (owner's decision, 26 Nov 2026). `ice/0' gives only STUN
%%% servers, which tell each phone its public address and see no media. A
%%% call between phones that cannot reach each other directly does not
%%% connect, and the app says so.
%%% @end
%%%-------------------------------------------------------------------
-module(apm_calls).

-export([ice/0]).

%% The STUN servers (`stun_urls', comma-separated stun: addresses); any
%% turn: address in the setting is left out, so no media is ever relayed.
ice() ->
    Urls = [list_to_binary(U) || U <- string:lexemes(to_list(application:get_env(apm, stun_urls, "")), ", "),
                                 lists:prefix("stun:", U) orelse lists:prefix("stuns:", U)],
    #{ice_servers => case Urls of [] -> []; _ -> [#{urls => Urls}] end, relay => false}.

to_list(B) when is_binary(B) -> binary_to_list(B);
to_list(L) -> L.
