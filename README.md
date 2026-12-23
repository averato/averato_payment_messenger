# Averato Messenger

A messenger with a wallet, for a city whose currency is electricity: **1 AVER = 1 kWh** of electricity used in the
city. Messages and calls go **directly between phones**, encrypted with **post-quantum** keys. The same phone holds the
person's **AVER** account, and signs every payment itself after reading what the transaction really does.

It is a **web app** (an installable PWA for any phone) with a small **Erlang** server. It is one part of the Averato
payment system; the **Averato Ledger** (a separate repository) holds the accounts and talks to the chain.

## What it does

- **Accounts from 12 words** made on the phone (BIP-39). They are the messenger identity and the AVER wallet. A PIN
  opens the phone's encrypted vault; the server never sees the words or a private key.
- **Messages, files and calls, phone to phone:**
  - the cryptography: ML-KEM-768 + X25519 (hybrid), Ed25519 + ML-DSA-65 identities, and a post-quantum double ratchet
    for forward secrecy;
  - calls over WebRTC, each frame also AES-256-GCM under post-quantum keys;
  - no media or message relay. The server only introduces phones under daily anonymous IDs, and stores no messages,
    contacts or locations ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)).
- **The AVER wallet:**
  - balance, history, payments and payment requests, monthly statements;
  - paying several people at once, offline payment notes, reporting a payment;
  - recovery through trusted contacts, and companies with several signers.

  Every signature is described from the transaction itself, never from the server's description.
- **The Payment Rings:** AVER (people), AVERa (their AI agents) and AVERi (investment), never added together; an
  agent's own limits; voting inside a ring ([docs/RINGS.md](docs/RINGS.md), [docs/VOTING.md](docs/VOTING.md)).
- **A marketplace between contacts:** signed offers, escrow on the chain, relays paid in introductions (never money),
  goods delivered inside the deal ([docs/MARKETPLACE.md](docs/MARKETPLACE.md)).
- **AI agents**, on a computer the person keeps or hosted, each within a grant it was given
  ([docs/AI_AGENTS_API.md](docs/AI_AGENTS_API.md), [docs/AGENT_PEER_PROTOCOL.md](docs/AGENT_PEER_PROTOCOL.md)).
- **A map** with the way to places, and five languages: English, Bulgarian, Russian, German, Romanian.

What is built, what is proved and what is not is listed honestly in [docs/FUNCTIONALITY.md](docs/FUNCTIONALITY.md).

## What it is not

- **Not a bank, and it holds nobody's money.** Accounts live on the chain, as accounts only their owner's wallet can
  move. The server cannot move AVER.
- **Not standalone for payments.** Payments need an Averato Ledger and its chain. Messages, calls and the map work
  without them.
- **No relay for calls.** Two phones behind networks that block direct connections fail to connect rather than route
  through a server.

## Running it locally

Requirements: Erlang/OTP 27 and rebar3, Node 22, PostgreSQL 16.

```sh
rebar3 ct                                     # the server's tests (needs a local PostgreSQL, config/test.config)
rebar3 shell                                  # the server on :8590 (config/sys.config)
cd frontend && npm install && npm test        # the app's tests: cryptography, formats, test vectors
npm run dev                                   # the app on :5195, with /api and /ws proxied to the server
```

To deploy, start from [deploy/compose.example.yml](deploy/compose.example.yml) and
[deploy/nginx.example.conf](deploy/nginx.example.conf). Every secret comes from the environment
(`MESSENGER_DB_PASSWORD`, `JWT_SECRET`, `APM_NAME_KEY`, …); none belongs in the repository.

## The formats it speaks

- **Signed statements** for the marketplace, memberships and agents: hybrid Ed25519 + ML-DSA-65, with test vectors
  in `frontend/test/vectors/`.
- **Transactions it signs**: read against pinned contract interfaces (`frontend/src/lib/txcheck.js`).
- **Releases**: every file of the app listed with its hash, signed with the release key. Anyone can check a running
  site with `scripts/verify-release.mjs`, and an independent rebuild of a release gives the same bytes
  ([docs/RELEASES.md](docs/RELEASES.md)).

## Limits, stated plainly

- **No external security audit yet.**
- **Contacts and chats** live on the phone. A lost phone without its 12 words loses them, though its AVER account can
  be recovered through trusted contacts.
- **The username's keyed hash** depends on a server key that cannot yet be rotated in place.

## Security

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md), not in public issues.

## Licence

**Apache-2.0** ([LICENSE](LICENSE)); see also [NOTICE](NOTICE). "Averato" and its logo are not licensed: a fork uses
its own name. The dependencies' licences are in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). Contributions:
[CONTRIBUTING.md](CONTRIBUTING.md) (DCO sign-off) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
