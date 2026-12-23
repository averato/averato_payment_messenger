# Running a meeting point

**Why:** Averato is strictly decentralized. Phones and agents find each other at **meeting points**, which pass only
connection setup between parties who already know each other's IDs. A meeting point:
- keeps nothing;
- doesn't know who is behind an ID;
- never sees a message, a call or a file. Those go directly, end to end encrypted.

averato.com runs one, and **anyone can run another.** A person adds others under **Me → Meeting points**, and their
phone joins all of them. Two people meet as long as they share one meeting point, so nobody depends on a single one.

## What it is

It's the Messenger's own server in **meeting-point mode** (`APM_MODE=rv`):
- **It serves:** `/ws/rv` (the meeting point) and `/api/health` (`{"status":"ok","mode":"rv"}`).
- **It doesn't have:** a database, accounts, an API, or a stored file.
- **The protocol:** frames `join`, `signal`, `wake`, `ping`, with its limits (`apps/apm/src/apm_rv.erl`, and
  `AGENT_PEER_PROTOCOL.md` §3).

**Wake-ups (empty notifications) stay with the meeting point a phone registered with,** because a phone's push
subscription is bound to one server's key. A meeting point in this mode refuses `push` registrations.

## Running it

```
git clone <the messenger repository> && cd averato_payment_messanger
docker compose -f deploy/meeting-point/compose.yml up -d --build
curl -s http://127.0.0.1:8590/api/health      # {"status":"ok","mode":"rv"}
```

**Put it behind TLS.** Phones only use `wss://` meeting points. An nginx site, for example:

```nginx
server {
    listen 443 ssl;
    server_name meet.example.org;
    ssl_certificate     /etc/letsencrypt/live/meet.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/meet.example.org/privkey.pem;
    location /ws/rv {
        proxy_pass http://127.0.0.1:8590;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
    }
}
```

Its address for phones is then `wss://meet.example.org/ws/rv`.

## How clients use several

- **The Messenger** (`frontend/src/lib/rv.js`) joins the same IDs on every meeting point it knows (this site's, plus
  the ones added under Me), and sends every signal through each.
  - Each signal carries an id (`sid` in its payload), so copies arriving through several meeting points are taken
    once.
  - "Nobody there" (`absent`) counts only when every meeting point the signal went through says so.
- **Agents** on a person's computer (`AGENT_PEER_PROTOCOL.md`) can do the same: join the meeting ID on several, and
  drop repeated `sid`s.

**Tested:** `frontend/test/browser-meeting-points.cjs`. One person can reach only a standalone meeting point behind
TLS; the other uses both. The contact request goes through, both see each other online, and messages go both ways,
once each.

## What a meeting point can and can't do

- **It can't** read or change what passes. Setup messages are signed or authenticated end to end (link proofs, call
  signatures, the agent's `auth`).
- **It can't** find out who you are.
- **It can** see which IDs connect from which IP address, and when. IDs change every day.
- **It can** refuse to pass things. Using several meeting points is the answer to that.

## Own relays (when no direct path works)

Connections are direct. About 1 in 10 pairs of networks block that. The owner's decision O-3: a relay may be used
only if the person runs it themselves or chooses it, and **never one run by Averato.**

- **Under Me → My relay:** a TURN address (`turn:` or `turns:`), user name and password, kept on the device only,
  encrypted, and never sent to Averato.
- **Where it's used:** messages, calls, group calls and agent channels. Browsers try direct paths first, and use the
  relay only when they fail.
- **"Only through my relay":** every connection goes through it, and the people you connect to see the relay's address,
  not yours.
- **What passes through it** is still end-to-end encrypted. A relay sees only who connects to whom, and how much.
- **For agents' operators:** an agent's companion can do the same with its own TURN server.

**Tested:** `frontend/test/browser-relay.cjs`, with both people "only through my relay" against a TURN server. The
browser's statistics show the connection's path is a relay candidate.
