# Running the Messenger in a local installation

The Averato installer (`averato_install`, in the platform's repository) starts a chain, the contracts, the gateway
and the Ledger. With `--with messenger` it adds this repository's `deploy/compose.install.yml` on the same Docker
network:

| Service | What |
|---|---|
| `messenger-db` | PostgreSQL 16, the Messenger's own database |
| `messenger` | the server (built from `deploy/Dockerfile`); talks to the Ledger at `http://ledger:8783` |
| `messenger-web` | the app behind nginx (`deploy/Dockerfile.frontend` with `deploy/nginx.install.conf`), on `127.0.0.1:8103` |

**Settings** (the installer writes them to `state/secrets.env`, 0600):
- `JWT_SECRET`: the installation's own, the same as the Ledger's.
- `APM_NAME_KEY`: 32 random bytes in base64url, without padding: `openssl rand 32 | basenc --base64url | tr -d '=\n'`.
- `MESSENGER_DB_PASSWORD`: any long random string.

**Not needed locally:**
- **map files:** without them the map uses OpenStreetMap's own tiles, which needs an internet connection;
- **walking routes and GeoIP:** a route simply isn't drawn, and countries count as unknown;
- **STUN:** calls between two browsers on the same machine connect without it.

**Open it** at `http://127.0.0.1:8103`. Browsers treat `127.0.0.1` and `localhost` as secure, so the service worker,
the cryptography and the camera work over plain http there. Over a network address, use https (a reverse proxy in
front of `messenger-web`).

**With a faucet** (`APM_TEST_FAUCET_URL`), the app shows "TEST CITY" and offers test AVER, so you can try payments.
