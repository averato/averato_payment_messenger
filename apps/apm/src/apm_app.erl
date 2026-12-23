-module(apm_app).
-behaviour(application).
-export([start/2, stop/1]).

start(_Type, _Args) -> apm_sup:start_link().

stop(_State) -> ok.
