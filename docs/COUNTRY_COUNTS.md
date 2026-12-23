# Countries, counted

The owner asked (19 Dec 2026) where the messenger's people are. The answer is kept as **counts per country per
day**, and nothing else.

| kind | counted when |
|---|---|
| `registration` | an account is created |
| `active` | an account opens the app (`GET /api/me`), once per account per day |

Table `country_daily (day, kind, country, n)` (migration 0009). **No address, account or device is ever stored with
a country**: the address is looked up in memory and dropped. Which accounts were already counted today is held in
memory only (ETS), never with their country, and dropped the next day; after a restart an account may be counted
twice on that day.

Read it with `scripts/country-counts.sh [days] [project]`.

## Where the country comes from

- **The address:** the public proxy passes the visitor's address in `X-Forwarded-For`; our nginx
  trusts that header from the proxy's own address only (`set_real_ip_from`), hands the address to the server as `X-Real-IP`, and
  writes no addresses in its own access log (`log_format apm_noaddr`). The server is reachable only through our
  nginx.
- **The public proxy must add the header**: in its averato.com and test-city.averato.com sites,
  `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`. **Until it does, every request counts as `??`.**
  A visitor can send their own `X-Forwarded-For`; with `real_ip_recursive` the address the proxy itself added is
  used, so only the proxy's own entry counts.
- **The country database:** DB-IP's free *IP to Country Lite* (CC BY 4.0, **attribution: "IP geolocation by
  DB-IP", https://db-ip.com**), a CSV file mounted read-only at `/geoip/dbip-country-lite.csv.gz`
  (`APM_GEOIP_DIR`, default `~/averato/geoip`, a link to the month's file). Nothing is sent to any lookup service.
  Refresh monthly:

      cd ~/averato/geoip && f=dbip-country-lite-$(date +%Y-%m).csv.gz && \
        curl -fsSLO https://download.db-ip.com/free/$f && ln -sf $f dbip-country-lite.csv.gz
      # then restart the server (it reads the file at start)

A country with very few people could point at someone; the counts are for the owner and are not published.
