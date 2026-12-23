# Averato Messenger: architecture

A messenger for Averato City with **payments** and a **map**:
- end-to-end encrypted text messages and calls;
- the person's own **AVER** wallet: Averato City's currency, 1 AVER = 1 kWh of electricity used in the city;
- a map of the vending machines and game points, with the way to them.

It is a **separate system**: it does not connect to Averato's vending phones.

**Web only.** It is an installable web app (a PWA) for any phone or computer; there are no Android or iOS apps. An incoming call rings while the app is open. When it is closed, the person gets a push notification (Android; iPhone with iOS 16.4+ once the app is added to the home screen).

## Parts

| Part | What it is |
|---|---|
| `apps/apm` | The server: Erlang/OTP 27 + Nova + PostgreSQL, like the platform's other services. Holds accounts, public keys, encrypted messages until they are delivered, call signalling, the PIN guard, and relays to Averato City. |
| `frontend` | The web app: React + Vite, installable (manifest + service worker), in Bulgarian and English. |
| STUN | coturn (our own) as a STUN server only: it tells each phone its public address for a direct call. It relays nothing. |

## One set of recovery words for everything

The person's **12 recovery words** (BIP-39) are made on their phone, and everything is derived from them:
- **the AVER wallet:** an Ethereum key on the standard path, as in MetaMask;
- **the messenger identity:** an Ed25519 key for signing and an X25519 key for encryption, both derived from the same seed (HKDF-SHA256 with their own labels).

- **the post-quantum key:** an ML-KEM-768 key (FIPS 203), derived from the same seed (HKDF-SHA256, 64 bytes, its own label). The identity key signs it.

So the words bring back the person's messenger account, their post-quantum key and their AVER on a new phone. The server never sees the words or any private key.

## Keys on the phone: the vault and the PIN

The private keys live in the phone's browser storage (IndexedDB) as one encrypted **vault**:
- AES-GCM, with a key from scrypt over `PIN:pepper`;
- the **pepper** is 32 random bytes per account, held by the server;
- the server releases the pepper only for the right PIN, checked with PBKDF2-SHA256 and a lockout: after 5 wrong PINs the vault locks for 1 minute, doubling with each further wrong PIN, up to a day.

So the vault alone is useless, and guessing the PIN is slow. This is the same scheme as Averato's vending phone wallet.

- **Locking:** the app locks itself after 5 minutes without use.
- **Reloading:** the key that opens the vault is kept in the browser's session storage. It belongs to this tab or installed app only, is erased when it closes, and expires 5 minutes after the last use. So a reload does not ask for the PIN again.
- **While sharing my location:** the app stays unlocked, because it needs the keys to encrypt each position for the chosen contacts.
- **Lock:** erases the key at once.

## Accounts and sign-in

- **Registering:** the person picks a username (unique, and not a look-alike of another: `mar1a` or `mar.ia` next to `maria` is refused) and a display name. The phone sends the public keys with an Ed25519 signature over a one-time challenge, proving it holds the identity key. The server answers with a **device token**: 32 random bytes; only its hash is stored.
- **Calling the server:** every call carries the device token. The token alone only allows PIN attempts and reading what the account may read.
- **A new phone:** the person enters the recovery words. The phone derives the identity key, signs a challenge, and gets a new device token; the old one stops working. One phone per account in this version.

## Messages: end-to-end encrypted, post-quantum

- **Encrypting:** each message is a small JSON document (text, an AVER payment request, an AVER payment receipt, a location share), encrypted on the phone. Version 2, **post-quantum hybrid**:
  - the sender encapsulates a fresh **ML-KEM-768** secret to the recipient's key;
  - it computes the **X25519** secret between the two accounts;
  - both go through HKDF-SHA256, bound to the nonce and both accounts' keys, and the result is the key of XSalsa20-Poly1305;
  - the message carries the 1 088-byte ML-KEM ciphertext.

  Reading it requires both secrets. Someone who records the traffic now and later breaks X25519 with a quantum computer still lacks the ML-KEM secret. The recipient knows who sent it (X25519 between the two accounts), and nobody else can read it.
- **Checking the key:** a phone uses a contact's ML-KEM key only if the contact's own identity key signed it, and it pins the key the first time it sees it. If the key later changes, goes missing (a downgrade to classical) or is not signed, nothing is sent and the chat says why.
- **Older accounts:** an account without an ML-KEM key gets version 1 (NaCl `box`, X25519 only), marked "classical" in the chat. Accounts made before this change publish their key the next time they unlock. Post-quantum messages are marked "PQ".
- **Delivery: phone to phone** (owner's decision, 26 Nov 2026: no text, voice, video or location kept on our server).
  - Messages go over a **WebRTC data channel** directly between the two phones (STUN only, never a relay), already encrypted as above, inside DTLS (`frontend/src/lib/link.js`).
  - **Our server only introduces the phones, anonymously** (`apm_rv`, `/ws/rv`, no sign-in):
    - Two contacts meet under an ID only they can compute: an HMAC, under the X25519 key they share (never sent), of the UTC day. It changes every day; the server cannot tell whose it is. A connection joins its contacts' IDs; two connections holding the same ID are told so and pass each other the link or call setup. Nothing is stored; IDs live in memory while a connection holds them, and each new day uses fresh connections.
    - **Contacts live on the phones only** (encrypted under the history key). The server has no contact list, no messages and no push subscriptions (migrations 0005, 0006); its tables are accounts, sign-in challenges and its own keys.
    - **Contact requests** go to an ID made from the recipient's public key (so the server can tell that *someone* asks them, never who), sealed to them and signed by the sender; they travel on a separate anonymous connection, so the server cannot tie a phone's contact IDs to its public identity. The request waits on the sender's phone until the recipient's phone confirms it.
    - **Looking someone up** (public keys, by username or id) needs no sign-in, so the server does not learn who looks up whom.
  - **When the other person is away,** the message waits **on the sender's phone** (the outbox, encrypted under the history key) and goes out when both apps are open; then it is only on the two phones. The sender's phone sees ✓✓ when the recipient's phone confirms.
  - **Empty notifications:** a phone gives the server, over the anonymous connection, its browser push address for its wake IDs (one per contact per day, which only that contact can compute), held in memory for at most 3 days. A contact trying to reach it adds the wake ID; the server sends a push with **no payload at all**: no sender, no type, no content ("someone is trying to reach you: open the app").
  - **Online status** is visible only to a contact, while both apps are open (both hold their meeting ID).
  - **Several devices per account** (up to 5; a phone and a laptop): each device has its own PIN guard and pepper on the server (`devices` table, migration 0007) and a random device id that only the person's contacts and their own devices see. Encryption sessions (the ratchet) run per pair of devices. A message waits on the sender's device until **any** of the recipient's devices confirms it.
    - **A person's own devices** meet under an ID only they can compute (the account's X25519 key with itself), link directly and keep the same contacts and chats: what one has and the other lacks, then each new or deleted message, encrypted under the key from the recovery words, inside DTLS.
    - **A call** rings on all of the callee's devices; answered on one, the others stop.
    - A device can be removed from another one (a lost phone): its token and pepper are gone, so its vault no longer opens.
    - Each setup message carries which side it is from (a tag only the pair can compute), so a person's own devices at a contact's ID are told apart from the contact's; since the server cannot tell them apart, the device itself asks to **hold** a call setup, or to **wake** the other side, when none of their devices is known to be there.
  - **IPv6:** STUN on the public server over IPv4 and IPv6, so a phone with IPv6 learns its public IPv6 address too and can connect directly past mobile CGNAT.
  - **Groups (up to 8):** a group message is signed by its author and passed phone to phone: each member sends it to the members they know (duplicates dropped), so members need not all know each other. Pair by pair it is end-to-end encrypted as above.
  - **Group calls (up to 4):** each group has its own key (only members have it); members meet under a daily ID from it, with member tags only members can map to people. Each participant connects directly to each other one (a mesh, STUN only); every offer and answer is signed by the member over the call, both people and the DTLS fingerprint, so only members can take part and nobody can sit in between. Media: DTLS-SRTP per pair (the post-quantum frame layer of 1:1 calls is not used in group calls yet).
  - **What the server can still see:** IP addresses and timing (that two anonymous connections met, when), and which push address was woken. It cannot see accounts behind the IDs, contact lists or anything said.
  - **The limits that come with this:** a message arrives only when both apps are open at the same time; and two phones that cannot reach each other directly (about 1 in 10 pairs on mobile networks, as for calls) cannot exchange messages. A live location is sent only while the link is open, never queued.
  - **The server could interfere with the link setup** (it passes it on), but it cannot read or forge a message: each one is tied to the contact's verified keys by the ratchet.
  - The history lives only on the phones.
- **What the server sees:** who writes to whom, when, and how much. It never sees what is said.
- **Forward secrecy** (format v3, `lib/ratchet.js`): a **post-quantum double ratchet**.
  - **Each turn** of a conversation steps both phones to a new X25519 key pair **and** a new ML-KEM-768 encapsulation, both mixed into the root key (HKDF).
  - **Within a turn,** each message has its own key from a one-way chain (HMAC), forgotten after use. The secrets that opened a turn are erased once read.
  - **The result:** someone who later steals a phone, or even its recovery words, cannot read past messages; the keys that sealed them no longer exist.
  - **A session's start** (until the reply) comes from both accounts' keys, a fresh ephemeral X25519 key and an ML-KEM encapsulation, as in Signal without one-time prekeys. Full forward secrecy starts with the reply, and the chat header then says "forward secrecy".
  - **The header** is authenticated (it is part of the message key). A changed byte makes a message unreadable, never breaks the session.
  - **Out of order and late messages** are read (up to 500 kept keys). **Both starting at once** settles on one session on both phones. **A restored phone** starts a new session, and the message it could not read says so.
  - **The state** is kept on the phone encrypted under the history key, and used one operation at a time per contact.
  - **Tested:** `test/ratchet.test.js` (7 cases, including "a stolen current state reads nothing of the past") and `test/browser-ratchet.cjs` (a conversation continuing across reloads).
- **Not in this version:** several devices per account.
- **Checking a contact:** each contact has a **safety number**, the fingerprint of both identity keys. Two people can compare it, for example by scanning each other's QR code.

## Notifications when the app is closed

Web Push (RFC 8030, 8291, 8292). The server's VAPID key (P-256, made once, in `server_keys`) identifies it to the push services. The app subscribes once notifications are allowed (the Me tab).

- **Encrypted for one browser:** each notification is encrypted for that browser alone (aes128gcm: ECDH P-256, the browser's auth secret, HKDF, AES-128-GCM). The push service (Google, Apple, Mozilla) relays it and cannot read it. Both the encryption and the VAPID signature were checked against independent implementations (`http_ece`, Node's crypto).
- **What it says:** "New message from Ana" or "Ana is calling", never what was written. Messages stay end-to-end encrypted, and the app opens them. At most one notice per sender per 30 s.
- **A call to a closed app:** it rings the phone with a notice. The server holds that call's setup for 45 s and hands it to the app when it connects, in order. A hang-up drops it. The caller sees "Ringing their phone…", then "No answer".
- **On iPhone:** notifications work once the app is added to the home screen (iOS 16.4+).

## Calls: direct between the phones, end-to-end encrypted

**Calls never pass through our servers (owner's decision, 26 Nov 2026).** There is no media relay (TURN).

- WebRTC **directly** between the two browsers. Media is DTLS-SRTP, encrypted end to end.
- The server only relays the call setup (offer, answer, ICE candidates, hang-up) over the WebSocket, between two accounts that are each other's contacts. That is a few kilobytes per call.
- Our **STUN** server only tells each phone its public address, so the two can find each other through home routers. It sees a few hundred bytes per call and no media.
- **The limit:** when the two phones cannot reach each other directly, the call does not connect. This happens on some mobile networks (carrier-grade NAT) and on strict company or hotel Wi-Fi; typically 10–20 % of attempts. Both phones are then told "A direct connection is not possible on this network" (after at most 25 seconds), and the person can try again on Wi-Fi, or write.
- **What the two phones learn:** each other's internet address, which a direct connection needs.
- The fingerprints of the call's encryption are shown so the two people can compare them.

**The post-quantum layer of calls.** Browsers do not offer post-quantum DTLS, so the app adds its own layer on top:
- **The keys:** the caller puts a fresh ML-KEM-768 encapsulation for the callee's (signed) key into the call request. With the X25519 secret between the two accounts and the call id, both phones derive one AES-256 key per direction and track (audio, video). The secret never crosses the server; the encapsulation does, and it is useless without the callee's key.
- **The frames:** every encoded audio and video frame is encrypted with AES-256-GCM before WebRTC sends it (WebRTC Encoded Transform; `lib/frame-crypto.js`). The first bytes stay clear for the packetiser (VP8: 10 of a key frame, 3 of others; audio: 1) and are authenticated. A frame that does not decrypt is dropped, never played. DTLS-SRTP still runs underneath.
- **The browser routes:** Chrome uses Insertable Streams; Safari and Firefox use `RTCRtpScriptTransform` in a worker. Both produce the same frames: a Chrome-to-Firefox call was tested.
- **Without it:** if either browser cannot add the layer, the call is DTLS-SRTP only, and the call screen says "classical".
- **Tested in real browsers** (`frontend/test/browser-call.cjs`): every frame sealed on one side and opened on the other, none dropped, video decoded on both sides.

## Encryption levels

| What | How | Against a quantum computer |
|---|---|---|
| Messages | a post-quantum double ratchet: ML-KEM-768 + X25519 each turn → HKDF → XSalsa20-Poly1305; forward secrecy | protected (ML-KEM) |
| Calls | AES-256-GCM frames under ML-KEM-768 + X25519 keys, over DTLS-SRTP | protected (ML-KEM) |
| Keys on the phone | AES-256-GCM, scrypt over PIN + a 256-bit server pepper | AES-256: protected |
| Identity | Ed25519 **and ML-DSA-65** (FIPS 204): the ML-DSA key bound by Ed25519, co-signing the ML-KEM key and signing each session's start; both in the safety number and the QR fingerprint | protected (both must be broken) |
| Connection to the server | TLS 1.3 with **X25519MLKEM768** (hybrid post-quantum key exchange; OpenSSL 3.5 on the public server; checked in Chrome for messenger, test-city and portal) | protected |
| AVER payments | secp256k1 (Averato Chain and the Ledger) | the chain's question, not the messenger's |

## AVER

- **The wallet:** derived from the recovery words; it signs on the phone.
- **The account:** the server, as an Averato platform service (`service.messenger`), opens the person's AVER account at the Averato Ledger with their **full name**, using the Ledger's wallet link. The person's wallet signs a text naming them, so no account is bound to a wallet that is not the person's.
- **Using it:** balance, history and payments go through Averato City's citizen API (the portal's `/api/aver-citizen`), relayed by the server. The person signs in with the wallet and signs each payment's exact text.
- **In chats:** "Pay" and "Ask to be paid". The request and the receipt travel as encrypted messages.

## The map

- **What it shows:** the vending machines and game points from **Averato GeoGame** (its public API, relayed): busy or free, prizes and sponsors.
- **The way there:** the direction arrow and distance come from the phone's own GPS and compass, and are sent nowhere.
- **Later:** walking routes from our own routing server (OSRM or Valhalla with OpenStreetMap data on a DGX).
- **Other people:** shown only when someone **shares their location** with a contact, by choice, for a set time. It travels as an encrypted message, so the server never sees it.

## What the server stores

Checked against the live database, 23 Dec 2026 (tables and columns only):

| Table | What |
|---|---|
| `accounts` | public keys (Ed25519, X25519, ML-KEM-768, ML-DSA-65, and the signatures binding them), the wallet's public address, the AVER account id once open, the username only as two keyed hashes, the display name encrypted (**no readable names**, section "Names the server cannot read") |
| `devices` | per device: a token hash, the PIN hash and salt, the pepper, the lockout counters |
| `challenges` | one-time texts for registering, signing in and recovering |
| `server_keys` | the server's own keys |
| `account_alerts` | for people who switched on Account alerts: their push address (the alert carries no content) |
| `country_daily` | per day, how many registrations and sign-ins came from each country (no addresses, no accounts) |

**Never stored:** messages, call content, contact lists (migrations 0005, 0006 removed them), recovery words, private keys, locations.

## Settings

| Setting | What |
|---|---|
| `APM_LEDGER_URL` | the Averato Ledger (opening AVER accounts) |
| `APM_AVER_API_URL` | the citizen API, default `https://city.averato.com/api/aver-citizen` |
| `APM_GEOGAME_URL` | GeoGame, default `https://geogame.averato.com` |
| `JWT_SECRET` | the platform's shared secret (the server's `service.messenger` token for the Ledger) |
| `APM_STUN_URLS` | our STUN server(s), e.g. `stun:stun.averato.com:3478` (any `turn:` address is ignored) |
| `APM_PUBLIC_URL` | where the app is served (for the wallet's sign-in text) |

## Serving a city: Varna

Varna has about 330 000 people. Because calls are direct, the servers carry **no audio or video at all**. Per person, they carry only:
- messages, each at most 64 KB and deleted once delivered;
- a few kilobytes to set up each call;
- one open WebSocket while the app is open.

| Part | Load | How it grows |
|---|---|---|
| Live connections | one Erlang process per open app (a few KB each); 100 000 open at once is ordinary for one BEAM node | more nodes behind the load balancer; `pg` groups span nodes, so delivery and call setup reach an account on any node |
| Messages | one insert and one delete per message; waiting messages only | PostgreSQL with the `messages_waiting` index; a hot table stays small because delivered messages are deleted |
| STUN | a few UDP packets per call | negligible; a second STUN server for redundancy |
| The map | GeoGame's data, cached 15 s on the server | negligible |
| AVER | relayed to the citizen API | the Ledger's and the chain's capacity, not the messenger's |

**Before a city-wide launch:**
- several server nodes, connected as one Erlang cluster;
- PostgreSQL with a replica;
- rate limits per account (messages per minute, contact additions per day);
- Web Push, so closed apps still get messages and calls.


## Names the server cannot read

Owner's decision, 29 November 2026. A copy of the database (a backup, a stolen disk) holds no list of who is registered.

| What | Kept as | Who can read it |
|---|---|---|
| Username | `username_hash`: HMAC-SHA256 under the server's **name key** (`APM_NAME_KEY`, in `deploy/.env`, never in the database or its backups) | nobody; enough to find an account by its *exact* username and keep usernames unique |
| Look-alikes | `skeleton_hash`: the same, of the username's skeleton (`0→o`, `1/i→l`, `3→e`, `4→a`, `5→s`, `7→t`, `8→b`, `9→g`, `rn→m`, `vv→w`, without `.` and `_`), also unique | nobody |
| Display name | `name_enc`: encrypted **on the phone**, AES-256-GCM with HKDF-SHA256(username, salt `averato-messenger`, info `apm-display-name`) | whoever knows the username (a contact) |
| My own profile (username, display name) | `own_enc`: encrypted on the phone with the key from the recovery words | only the owner's devices; a recovered phone gets its username back from it |
| AVER account holder's full name | not kept; the Ledger has it, and the owner's phones (in their encrypted contacts state) | |
| A device's "last seen" | the day only | |

- `GET /api/users/{username}` works as before: the answer names the username asked for, and the phone opens the name with it.
- `GET /api/accounts/{id}` gives no username, because the server does not know it. The phone uses the username it already knows from its contacts, requests or groups.
- Accounts made before were converted once at start (`apm_names:convert_old/0`, migration 0008). Their own profile is saved the first time one of their devices opens. A phone recovered before that asks for the username once, and checks it.
- **Keep a copy of `APM_NAME_KEY` off the machine.** Without it nobody can be found by username. It is not in the database backups, on purpose.
- What the name key does *not* stop: someone holding both the database and the key can test guessed usernames one at a time. Without the key, nothing can be tested.

**Backups** (`averato_city_platform/deploy/backup-db.sh`, nightly, for the platform, messenger and GeoGame) are encrypted on their way from the database to the file once the owner has made the backup key (`deploy/backup-key.sh`, in a terminal, passphrase-protected). The private key is kept off this machine.

**The disk:** `docs/SERVER_DISK_ENCRYPTION.md`.
