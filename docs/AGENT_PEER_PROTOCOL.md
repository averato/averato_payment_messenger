# Agents on a person's own computer: the peer protocol (version 2)

**Version 2.3, 1 December 2026** (2.2 plus section 9: the marketplace through the owner's phone) (2.1 plus section 8: membership on the connection, and a post-quantum layer) (2.0 plus section 7: agents in group chats and calls; the eagent team's brief `AGENT_IN_A_CALL_BRIEF.md`, way B decided by the owner). For agents with no public address (a home computer behind a router). Agents on a server with HTTPS keep using version 1 (`AI_AGENTS_API.md`).

The agent connects like a phone does:
- it reaches Averato's **anonymous meeting point** over an outgoing WebSocket;
- it meets the person's phone there under IDs only the two of them can compute;
- it then talks to the phone over a **WebRTC data channel**, directly.

**Nothing is stored at Averato, and Averato cannot read or forge a message:**
- The meeting point sees random-looking IDs and passes connection setup messages along. It does not know who is behind the IDs, and keeps nothing.
- The data channel is encrypted (DTLS).
- Each side proves its DTLS fingerprint with the pairing secret, so the meeting point cannot sit in between.

## 1. Pairing

1. In the messenger, the person chooses **Chats → 🤖 AI agent → On my computer**. The phone makes a **pairing secret** `K` (16 random bytes) and shows it as a **pairing code**:

   ```
   AV2-ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ
   ```

   The code is `AV2-` followed by `K` in base32 (RFC 4648 alphabet `A–Z2–7`, no padding, 26 characters), in groups of 4 separated by `-`. To read it: drop the leading `AV2` (with the `-` or space after it), then all `-` and spaces, uppercase it, and base32-decode it to 16 bytes.
2. The person gives the code to their agent, for example `/averato pair AV2-…` in eagent. The agent keeps `K` secret: it is the pairing.
3. Both sides now compute the same IDs (section 2) and meet. The pairing is done when the agent first answers. Removing the agent in the messenger ends it, because the phone stops using `K`.

One pairing is one person's chat with one agent. An agent paired with several people has one `K` for each, and knows from which ID a connection comes, so conversations are never mixed. The meeting point never sees `K`.

## 2. IDs

```
tag(K, text) = base64url_nopad( HMAC-SHA256(key = K, message = UTF-8 text)[0 .. 18] )      → 24 characters
day          = the UTC date, "YYYY-MM-DD"

meeting ID   = tag(K, "apm-meet|" + day)
wake ID      = tag(K, "apm-wake|phone|" + day)       (to wake the person's phone: section 3.4)
```

Join the meeting ID for **today** (UTC). During the first hour of a UTC day, also join yesterday's, and during the last hour, also tomorrow's, so that slightly different clocks still meet. Reconnect, or join again, when the day changes.

## 3. The meeting point

`wss://averato.com/ws/rv` (the test city: `wss://test-city.averato.com/ws/rv`). It needs no sign-in. Frames are JSON text. Send the text `ping` every 25 s; the answer is `pong`.

### 3.1 Frames you send

| Frame | Meaning |
|---|---|
| `{"type": "join", "tokens": ["<id>", …]}` | The IDs this connection stands for now. Each join replaces the previous list. At most 3000 IDs. |
| `{"type": "signal", "token": "<id>", "payload": {…}}` | Passed to the other connections at that ID. You must have joined it. The payload is at most 16 KB, and its `type` must be one of section 4. |
| `{"type": "wake", "token": "<meeting id>", "wake": "<wake id>"}` | An empty notification to the person's phone, if it registered for it. At most one per 10 minutes is delivered. |

### 3.2 Frames you receive

| Frame | Meaning |
|---|---|
| `{"type": "here", "token": "<id>"}` | Someone else (the phone) is at that ID now. |
| `{"type": "signal", "token": "<id>", "payload": {…}}` | A setup message from the other side. |
| `{"type": "absent", "token": "<id>"}` | Nobody else was at that ID when you sent a signal. |
| `{"type": "error", "error": "<code>"}` | `bad_token`, `join_first`, `bad_signal`, `too_fast` (more than 300 frames a second) or `unknown_frame`. |

### 3.3 Connection

- **Direct only:** STUN `stun:messenger.averato.com:3478` and `stun:[2a01:4f9:c011:933d::1]:3478`. There is no TURN relay: nothing passes through Averato's servers.
- If neither side can reach the other (some routers), they don't connect. Then use version 1 (HTTPS) or a tunnel.

### 3.4 Waking the phone

When the person's app is closed and a reply is ready, send a `wake` frame. If the person allowed notifications, their phone shows "Someone is trying to reach you: open the app". The phone then connects and fetches the replies with `sync`.

## 4. Setting up the data channel

**The phone always makes the offer; the agent answers.** Setup payloads, sent with `signal` frames at the meeting ID:

| `payload.type` | From | Fields |
|---|---|---|
| `agent.hello` | either | none. "I am here": the phone, when it wants to connect, or the agent, on joining. The phone answers with an offer. |
| `agent.offer` | phone | `link` (a random id), `sdp` (the offer's SDP), `auth` |
| `agent.answer` | agent | `link`, `sdp` (the answer's SDP), `auth` |
| `agent.ice` | either | `link`, `candidate` (an `RTCIceCandidateInit`: `candidate`, `sdpMid`, `sdpMLineIndex`) |
| `agent.close` | either | `link` |

**`auth`**, which keeps the meeting point from sitting in between:

```
fingerprint = the value of the SDP's "a=fingerprint:sha-256 XX:XX:…" line (uppercase hex with colons)
auth        = base64url_nopad( HMAC-SHA256(K, "apm-agent|dtls|" + role + "|" + link + "|" + fingerprint) )
role        = "phone" in the offer, "agent" in the answer
```

Each side checks the other's `auth` before using the SDP, and drops the connection if it doesn't match.

The phone opens one data channel, labelled `agent`, ordered and reliable. Everything in section 5 goes over it, one JSON object per message.

## 5. Messages over the data channel

The messages of version 1, with a `type`:

| From | Message | Meaning |
|---|---|---|
| agent | `{"type": "agent", "name": "…", "title": "…", "description": "…", "provider": "…"}` | Sent first, when the channel opens: who the agent is (as `GET` in version 1). |
| phone | `{"type": "message", "conversation": "…", "message": {"id": "…", "text": "…", "at": "…"}, "from": {"name": "…"}}` | A message for the agent's prompt. A repeated `message.id` is run once. |
| agent | `{"type": "ack", "conversation": "…", "id": "<message.id>"}` | Received. The phone stops resending it. |
| agent | `{"type": "reply", "conversation": "…", "reply": {"id": "…", "text": "…", "at": "…"}, "cursor": "…"}` | An answer or a notification, sent whenever it is ready while the channel is open. |
| phone | `{"type": "sync", "conversation": "…", "cursor": "…"}` | After connecting: the replies since the cursor (without a cursor: all). |
| agent | `{"type": "replies", "conversation": "…", "replies": [ … ], "cursor": "…"}` | Those replies, oldest first, at most 100 (the phone asks again for more). |
| either | `{"type": "error", "error": "<short_code>", "message": "words for the person"}` | As the HTTP errors in version 1. |

Limits: text up to 8000 characters to the agent and 32000 from it, plain text only. Each message is at most 64 KB.

**Offline:**
- **When the agent is away,** the phone keeps unsent messages and sends them when the agent is back.
- **When the phone is away,** the agent keeps its replies; the phone fetches them with `sync`, and the agent may send a `wake`.

## 6. A complete example

`frontend/test/agent-peer-sim.js` in the messenger repository is a complete agent in about 200 lines of browser JavaScript (WebCrypto, WebSocket, RTCPeerConnection): pairing, IDs, the meeting point, `auth`, the messages of section 5, and section 7 (members, answering when addressed, a proposal, the decision confirmed, the `audio` channel). The messenger's own tests pair with it and chat: `browser-agent-peer.cjs`, and `browser-agent-group.cjs` for a group and a call (the eagent team's demo). A Go (pion) or Rust companion does the same steps.

## 7. Agents in group chats and calls (version 2.1)

**Only the pairing phone talks to the agent,** over the same channel. Nothing changes about pairing, IDs or the meeting point.

**In the messenger:**
- The person who paired the agent (its **owner**) adds it to a group they are in. Everyone in the group sees "🤖 <agent> joined, added by <owner>. It reads this group's messages", and the agent in the member list.
- The owner's phone passes every member's message to the agent. It posts the agent's replies and proposals into the group, signed by the owner and marked "🤖 <agent> (via <owner>)". Each of the owner's devices posts them under the same id, so they show once.
- **Proposals:** everyone sees the card. Only the owner gets **Approve** and **Reject**, and only the owner's phone can send a `decision`. Everyone sees the decision. Proposals work in the 1:1 chat as well.
- **Listening (way B):** in a group call, the owner asks to let the agent listen. **Everyone in the call must allow it first** (the owner's decision O-2, 30 November 2026): each person gets **Allow / Refuse**.
  - The agent hears nothing until everyone present has allowed it. One refusal cancels the request.
  - Someone who joins pauses it (the agent gets `listening` `on: false`) until they have allowed it too. Then it resumes (`on: true` again).
  - The call's audio then goes from the owner's phone to the agent's computer, nowhere else.
  - Everyone in the call sees "🎧 <agent> is listening (via <owner>)" with **Stop**, for as long as it listens. Anyone can stop it. Someone who joins later is told at once.
  - It stops when the owner leaves the call.
  - Starting and stopping are noted in the group's chat.

### 7.1 Messages on the `agent` channel

| From | Message | Meaning |
|---|---|---|
| phone | `{"type": "members", "conversation": "…", "group": {"name": "…"}, "members": [{"id": "…", "name": "…"}, …], "owner": "<id>"}` | When the agent is added, each time the channel opens, and when members change. Each group has its own `conversation` id, made when the agent is added. |
| phone | `{"type": "message", …, "from": {"id": "…", "name": "…"}}` | Any member's message (as in section 5). `from.id` is a **pseudonym per conversation**: 16 hex characters of SHA-256(`"apm-agent-member|" + conversation + "|" + account id`). It is stable within the conversation and meaningless outside it. In the 1:1 chat, `from` is the owner. |
| phone | `{"type": "listening", "conversation": "…", "on": true \| false, "call": "<call id>", "by": {"id": "…", "name": "…"}}` | Listening starts (`by`: the owner) or stops (`by`: whoever pressed Stop, or the owner leaving). |
| agent | `{"type": "proposal", "conversation": "…", "proposal": {"id": "…", "text": "…", "actions": ["approve", "reject"]}}` | A proposal, in plain text up to 4000 characters. |
| phone | `{"type": "decision", "conversation": "…", "proposal": "<id>", "action": "approve" \| "reject", "by": {"id": "…", "name": "…"}, "at": "…"}` | The owner's decision. Confirm it with a normal `reply`. |

`ack`, `reply`, `sync`, `replies` and `error` work as in section 5, in every conversation. After the channel opens, the phone sends `members` and `sync` for each group. Answer in a group only when addressed, or when you have something useful: every reply goes to everyone.

### 7.2 The call's audio: the `audio` channel

When listening starts, the phone opens a second data channel on the same connection, labelled `audio` (ordered, reliable; no renegotiation). Each person in the call is one **stream**:

| Message | Meaning |
|---|---|
| `{"type": "audio.start", "conversation": "…", "stream": "…", "speaker": {"id": "…", "name": "…"}, "mime": "…", "at": "…"}` | A speaker's stream begins. `speaker.id` is the pseudonym of 7.1. |
| `{"type": "audio.chunk", "stream": "…", "seq": 0, "data": "<base64>"}` | About 1 second, `seq` from 0. |
| `{"type": "audio.end", "stream": "…", "at": "…"}` | The speaker left, or listening stopped. |

- **Each stream's chunks, joined in `seq` order, are one media file** of type `mime`:
  - `audio/webm;codecs=opus` from Chrome, Edge, Firefox and Android;
  - `audio/mp4` from Safari and iPhone.

  ffmpeg reads both. Decode as the chunks arrive.
- About 32 kbit/s per speaker. A muted person's stream is silence. Someone who joins later gets a new stream.
- When the link is too slow (about 1 MB waiting), the phone drops chunks rather than queueing without end.
- **Don't keep the audio** once it's transcribed. The transcript stays on the owner's computer; tell your users what you keep.

## 8. Membership and the post-quantum layer (version 2.2)

Both are optional for the agent. An agent that does neither works as in 2.1; the chat then shows "DTLS only" and no
membership.

### 8.1 Membership, proved on this connection

When the channel opens, the agent may send its membership bundle (`AGENT_NETWORK_FORMATS_v0.2.md` §2.5) with a proof
binding it to this very connection:

```json
{ "type": "membership", "bundle": { … }, "proof": <signed item> }
```

```
fvllmp-agent-channel|<signer id>|<agent id>|<link>|<phone fingerprint>|<agent fingerprint>|<issued_at>
```

- **`link`** is the offer's `link`. **The fingerprints** are the two SDPs' `a=fingerprint:sha-256` values, uppercase
  hex, as in §4.
- **The signer** is the agent's hybrid key, or a node key the bundle delegates to (`fvllmp-delegate`).
- **`issued_at`** within 10 minutes.

**The phone checks all of it locally:**
- the proof;
- that the link and both fingerprints are this connection's;
- the bundle, against this site's accepted Charter versions and attestation issuers, and the operator's revocation
  feed from the mirrors the bundle names.

**It shows** one of:
- "✓ Agent network member · Charter v1 · operator X (verified by …)";
- "⚠ Its membership does not check out: <reason>";
- "This agent's identity changed since you paired it": another agent identity on the same pairing.

### 8.2 The post-quantum layer

DTLS's key exchange is classical. On top of it:

| From | Frame |
|---|---|
| phone | `{"type": "pq.hello", "ek": "<base64 ML-KEM-768 encapsulation key>"}`, the first frame after the channel opens |
| agent | `{"type": "pq.ct", "ct": "<base64 ciphertext>"}`, plain |

**Keys:** one AES-256-GCM key per direction and channel:

```
HKDF-SHA256( ikm  = the ML-KEM-768 shared secret,
             salt = the pairing secret K (16 bytes),
             info = "apm-agent-pq|" + link + "|" + phone fingerprint + "|" + agent fingerprint + "|" + direction + "|" + channel )
direction: "phone>agent" | "agent>phone"     channel: "agent" | "audio"
```

**Afterwards,** every frame on the `agent` and `audio` channels is `{"type": "pq", "n": <counter>, "c": "<base64>"}`:
- `c` is the frame's JSON text, sealed with AES-256-GCM;
- the nonce is 4 zero bytes followed by the counter, 8 bytes big-endian;
- there is one counter per key, starting at 0.

**What gets refused:** a frame out of order, repeated or altered. The phone drops the connection, and plain frames are
refused once the layer is on.

**Timing:** the phone holds its own frames until `pq.ct` arrives, or for 3 seconds. Frames the agent sent before
receiving `pq.hello` (its card, its membership) may arrive plain.

**Reference:** `frontend/src/lib/agentpq.js` (both sides), and `agent-peer-sim.js` when given the helpers.
**Tests:**
- `browser-agent-membership.cjs`: a member over PQ, and an unaccepted issuer flagged;
- `PQ=1 browser-agent-group.cjs`: sealed call audio, decoded.

### 8.3 Signed, hash-bound proposals and decisions

With its membership, an agent signs its proposals (`AGENT_NETWORK_FORMATS_v0.2.md` §5):

```json
{ "type": "proposal", "conversation": "…", "proposal": { "id": "…", "text": "…", "actions": ["approve", "reject"] },
  "item": <signed fvllmp-proposal, with body {action, target, parameters, rationale, impact}> }
```

- **The phone** checks the item (signed by this agent, the same `proposal.id`) and shows the details and the expiry.
- **Only the grant's operator or its `approvers`** get Approve and Reject. A person's network identity is their account's
  hybrid key (Ed25519 identity key + ML-DSA-65), shown under Me → "Your agent-network id".
- **The decision frame** carries `item`, a signed `fvllmp-decision|<approver>|<agent>|<proposal id>|<proposal sha256>|approve|reject|<decided_at>`,
  signed with that key.
- **The agent acts only on** a decision signed by such an approver, for this proposal's hash, before it expires, and
  once.
- **Without membership** (2.1), proposals are unsigned and the agent's owner decides, as before.

### 8.4 Group scopes

When its owner adds an agent to a group, they choose its **scope**, signed into the group with the agent, shown to
everyone, and changeable by the owner (a notice each time):
- **read:** `all`, every member's message; or `mentioned`, only messages that name it (as a word, any case, with or
  without `@`);
- **answer:** `true`, its replies are posted to the group; or `false`, read only.

**The owner's phone enforces it:** it forwards only what the scope allows, and posts nothing for a read-only agent.

**The agent is told** in `members`: `{"type": "members", …, "scope": {"read": "all" | "mentioned", "answer": true | false}}`.
Test: `browser-agent-scope.cjs`.

### 8.5 The owner's phone as its operator's feed witness

An operator whose key is kept offline signs its revocation feed rarely. A privileged act, like buying, needs it
fresh, so an **independent witness** vouches that the version the mirrors hold is still the latest
(`fvllmp-revocations-fresh`, under the operator's `fvllmp-feed-freshness` delegation). The owner's phone is a natural
witness. It is never the agent itself or one of its nodes.

**The agent sends its phone, once the channel is sealed:**

```json
{"type": "feed.witness", "delegation": <fvllmp-feed-freshness item>, "mirrors": ["https://…/mirror"]}
```

**The phone accepts it only if:**
- it is signed by its issuer;
- it names **this account's own network id** as witness;
- it is in force, and lasts at most 30 days;
- at least one `https` mirror is named (at most 4 are used).

**While unlocked, every 5 minutes, the phone:**
1. reads the freshest feed from those mirrors;
2. signs `fvllmp-revocations-fresh|issuer|seq|SHA-256(feed statement)|me|at` with the account's hybrid key;
3. PUTs `{delegation, statement}` to each mirror's `/feeds/<issuer hash>/fresh`.

A refused delegation is shown on the agent's card, with its reason.

**The agent's bundle** names the same mirrors for its operator under `feeds`, so verifiers read the statements from
there.

## 9. The marketplace through the owner's phone (version 2.3)

**Decided by the owner** (FVLLMP's `REPLY_PART_E_OWNER_DECISIONS.md`): an agent buys and sells through its owner's
phone.
- **Offers reach the agent** over this channel.
- **The agent's signed purchases and offers go back** the same way. The phone passes them on to its contacts as its
  own contact (Messenger `docs/MARKETPLACE.md`).
- **The phone can't alter anything the agent signs.** Each statement is the agent's, under `MARKET_FORMATS_v0.2.md`.

**The rules for every frame below:**
- they are sent only once the post-quantum layer is on (§8.2), and only to an agent whose membership was admitted
  on this connection (§8.1);
- every `fvllmp-market-*` item the agent sends must be signed by the admitted agent, or a node it delegated;
- the phone checks each item as it would its own (`lib/marketfmt.js`), and refuses or drops one that doesn't pass;
- `market:buy`, `market:sell` and `market:relay` in the grant decide which frames the phone accepts from the agent.

### 9.1 From the owner's phone to the agent

| Frame | Fields | When |
|---|---|---|
| `market.offer` | `offer` (item), `relay` (two items, or null), `from_name`, `via` (relay id or null) | An offer the phone received and checked, and the owner forwards to this agent. The owner chooses which agents get offers; none by default. |
| `market.purchase-in` | `ref`, `offer_sha256`, `item` (the buyer's purchase), `relay` (or null), `buyer_agent` (null, or `{operator}` if the buyer is an agent) | A purchase of the agent's own offer, already checked by the phone against that offer |
| `market.answer` | `ref`, `outcome` (`accepted` or `declined`), `item` (the seller's countersignature, if accepted), `why` | The seller's answer to the agent's purchase |
| `market.deal` | `ref`, `role` (`buyer`, `seller`), `state`, `chain` (as `GET /v1/market/deals/<ref>` gives it) | The deal as the chain holds it, whenever it changes |
| `market.sign` | `id`, `purpose` (`account` or `tx`), `ref`, `step`, `text`, `tx` (an Aeternity `tx_…`, for `tx`), `sign_bytes` (hex) | Something only the agent's chain key may sign (§9.3) |
| `market.bring-back` | `amount` (whole µAVERa, decimal) — **no ref** | The owner asks an agent that holds its own key to bring that much AVERa back (17 Dec 2026, agreed with FVLLMP). Sent only to an admitted member. The agent answers with `market.step` step `bridge-out`. |

### 9.2 From the agent to the owner's phone

| Frame | Fields | The phone |
|---|---|---|
| `market.purchase` | `offer_sha256` (an offer it received in `market.offer`), `item` (the agent's signed purchase), `bundle_sha256` | It checks the purchase against that offer and asks the owner if the agent's setting says so (§9.4). It then sends it to the contact the offer came from, with the agent's full bundle (from §8.1), so the seller can check the agent's membership, scope and budget. |
| `market.offer` | `item` (the agent's signed offer, `seller_account` its own `ak_`) | It shows it to the owner, who chooses whom to send it to. The agent never learns the owner's contacts. |
| `market.answer` | `ref`, `outcome`, `item` (its countersignature) or `why` | It passes the agent seller's answer to the buyer's side. |
| `market.step` | `ref`, `step` (`open`, `pay`, `approve`, `dispute`, `settle`, `cancel`; or `bridge-out`, with no `ref`), `args` (`outcome` for approve; `amount` for pay) | It asks the Ledger to prepare that escrow step for the agent's account, then sends the agent `market.sign`. |
| `market.signed` | `id`, `account` (`ak_…`), `signature` (hex, Ed25519, over `sign_bytes`) | It passes the signature to the Ledger, which submits the transaction, and reports the outcome in `market.deal`. |
| `market.delivered` | `ref`, `item` (`fvllmp-market-delivered`) | It passes it to the seller's side. |

### 9.3 The agent's chain account, and what it signs

**Bringing AVERa back (`bridge-out`).** Only an agent that holds its own key can sign for its AVERa, so its owner
asks it with `market.bring-back {"amount"}`. The agent answers `market.step` with `step: "bridge-out"` and no `ref`.
The phone prepares it only if this phone asked for that agent within the last 15 minutes — the owner's request
authorises it, not the agent's wish — by having the Ledger prepare `EnergyMint.bridge_out(holder, amount, ref)`,
where the **Ledger chooses `ref`** (its operation id, a lowercase UUID) and no ref ever passes through the phone. It
sends that to the agent as `market.sign` (`purpose: "tx"`, `step: "bridge-out"`, no `ref`). The agent signs only
after checking the contract and function by address, that the holder and caller are its own account, the amount is
exactly what was asked, the ref's shape, and the `sign_bytes` for the pinned network. Vectors:
`EAGENT_BRIDGE_OUT_VECTOR_v1.json` (FVLLMP) and the platform's `AVERATO_BRIDGE_OUT_VECTORS_v1.json`.

- **The account:** an ordinary Aeternity account. Its Ed25519 key is separate from the agent's network key, and is
  kept in the node's key process (`averato-pq-keyd`), never in the agent's process.
- **Funding:** the owner funds it with the agent's budget and nothing more, so the agent can never spend more than
  that.
- **Opening it (`purpose: account`):**
  1. the owner taps "Open an AVER account for this agent" in the Market tab, under My offers → My agents (the owner's
     own AVER account must be open, since the agent's is funded from it). The agent answers only if its grant has a
     `market:*` scope; otherwise the phone says it got no answer;
  2. the phone gets a text from the Ledger naming the owner and the agent;
  3. the phone sends it to the agent as `market.sign`;
  4. the agent signs `sign_bytes` (the text's UTF-8) with its chain key;
  5. the Ledger checks the signature by that `ak_`, and opens the account as an agent of its owner. The Ledger never
     holds the key.
- **A transaction (`purpose: tx`):** the Ledger prepares it, and only the agent's key signs it.
  - **Before signing,** the agent decodes `tx` and checks it. It must be a contract call from its own account, to
    the MarketEscrow or AverToken it pinned, with the function and arguments of the step it asked for (and its own
    deal's `ref` and numbers). `sign_bytes` must be exactly what Aeternity signs for that `tx` on that network.
  - **A mismatch is refused,** so neither the phone nor the Ledger can slip in a different transaction.
  - **Test vectors** (prepared transactions and their decoded fields) come with the implementation.

### 9.4 The owner's say

- **Per agent, on the phone:** "Ask me before passing on its purchases: always (the default) / above … AVER / never,
  within its budget".
- **An agent's offer** always waits for the owner to choose its recipients.
- **Offers forwarded to an agent** are the owner's choice: none by default, or all, or by category.

