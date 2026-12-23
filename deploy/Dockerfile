# The messenger's server (apps/apm). Build context: the repository root.
FROM erlang:27 AS build
RUN curl -fsSL -o /usr/local/bin/rebar3 https://s3.amazonaws.com/rebar3/rebar3 && chmod +x /usr/local/bin/rebar3
WORKDIR /src
COPY rebar.config rebar.lock* ./
COPY apps ./apps
COPY config ./config
RUN rebar3 as docker release

FROM erlang:27
WORKDIR /app
COPY --from=build /src/_build/docker/rel/averato_messenger ./rel
COPY db/migrations ./db/migrations
EXPOSE 8590
# The release applies the migrations at start (apm_migrate).
CMD ["/app/rel/bin/averato_messenger", "foreground"]
