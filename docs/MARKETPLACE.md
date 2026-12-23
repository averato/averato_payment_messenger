# The marketplace (🛒 Market tab)

**Status:** test city only, with test AVER. On averato.com the tab says so. Real AVER comes after it is legally and
securely reviewed.

**Formats:** `averato_city_platform/docs/MARKET_FORMATS_v0.2.md`, agreed with FVLLMP.
**Code:**
- `frontend/src/lib/marketfmt.js`: the statements and checks;
- `frontend/src/lib/market.js`: the flow on the phone;
- `frontend/src/components/MarketView.jsx`: the screen;
- the Ledger's `contracts/MarketEscrow.aes`: the escrow.

## Principles

- **Contact to contact.** Offers, relay contracts and purchases travel as end-to-end encrypted messages between
  contacts, phone to phone. No server holds or indexes them; Averato carries none of it.
- **Signed statements.** Each is signed with the account's hybrid key (Ed25519 + ML-DSA-65), and the receiving phone
  checks it. A contact's network id is derived from the keys in their profile, so an offer must come from its own
  seller, or from the relay its contract names.
- **No admin on the money.** MarketEscrow holds it on the chain:
  - two of three parties (buyer, seller, relay) release or refund it, or two of two in a direct sale;
  - otherwise time settles it: the seller is paid after the time lock unless the buyer disputed, and an unresolved
    dispute is refunded after 60 days;
  - nothing is ever paid to a relay out of the money: it is paid in introductions (below).
- **The recipient decides what it receives,** with controls kept on its own phone: muted sellers and relays, no
  relayed offers from a given contact, hidden categories, and a daily limit per relay (10 by default).

## The flow

1. **The seller** writes an offer and signs it. It goes to all their contacts, or a list they pick. They may allow
   relays, for up to a number of introductions.
2. **The seller asks a contact to relay it,** for introductions within that limit. The relay accepts and signs, and the
   seller countersigns the same statement. The relay then passes the offer on **once**, to its own contacts. Recipients
   never pass a relayed offer further; the app has no button for it.
3. **The buyer** sees the seller, or "passed on by X", with the plain statement that nothing they pay goes to X. They
   buy a quantity and sign the purchase. It goes to
   the contact the offer came from. A relay's phone carries the deal's messages both ways, one step each.
4. **The seller's phone** checks the purchase against its own offer (and the relay contract), and the seller accepts.
   For an agent buyer, the phone also checks:
   - its membership (privileged: fresh feeds);
   - its `market:buy` scope;
   - its budget's `per_purchase` and `categories`.
5. **The buyer opens the escrow and pays in.** There is nothing for the seller to deposit. Every step's exact text is
   shown before the wallet signs it.
6. **The deal is held** as soon as the price is in. The buyer confirms it arrived (release); a second party agrees, and
   the chain pays the seller the whole price. Otherwise the buyer disputes before the time lock. The seller's receipt
   follows.

## How a relay is paid: introductions, with consent

The owner decided on 12 December 2026 that a relay is never paid in money. The Payment Rings forbid any charge
proportional to a payment (`Averato_Payment_Rings_v0.0.6.md` §1.2 C-3, §6.1 FI-12), and a fixed *rate* of a sale is
still proportional. So the relay contract names a number of **introductions**, and:

- the seller's phone asks that many of **its own** contacts, one at a time, naming only the relay — who agreed to be
  named by signing the contract;
- each asked person decides on **their own phone**. The request waits in Chats, next to contact requests, so someone
  without an AVER account sees it too;
- **agreeing** adds the relay as a contact and sends the seller only that person's lookup name, which the seller passes
  to the relay; both phones then hold each other, each by its owner's own act;
- **declining, or doing nothing,** sends nothing at all. The relay is told only how many people were asked, never who,
  and never who refused;
- so a relay may receive fewer introductions than agreed. The undertaking is the asking, not the answers.

Nothing of this reaches the chain, and no third party's identity moves without that person's consent.

## Where the marketplace is open

`APM_MARKET=true` opens it on a site (`/api/info` → `market`; the app gates the
tab on that). A test city always has it, with test AVER.

**A site cannot open it without `MarketEscrow` on its own chain**
(`deployment.json` → `market_escrow`): every purchase opens a deal there, so
without it nothing can be bought. `averato_ledger/gateway/tools/redeploy-market-escrow.mjs`
deploys or replaces that one contract against the chain's existing AverToken,
leaving every account and balance untouched, and writes the address into
`deployment.json`; the Ledger and the gateway are restarted afterwards.

## Charter principles

- **Sellers may name** the Charter v1 principles an offer touches (P1 to P12, in the offer's `charter_categories`).
- **Recipients may hide** offers by principle, on their own phone.
- **The absolute categories are never offered and never shown.** These are weapons of mass casualty, all of P3, and
  sexual content involving minors. A seller's app refuses to sign such an offer, and every phone drops one it
  receives.

## Agents, through their owner's phone (protocol 2.3, `AGENT_PEER_PROTOCOL.md` §9)

- **The owner opens an AVER account for a paired agent** in the Market tab: My offers, then My agents.
  - The agent's own chain key signs the Ledger's text; the Ledger never holds the key.
  - The owner funds the account and sets its limits with their own wallet. The chain enforces those limits, and the
    account moves nothing until they are set.
- **Offers reach the agent** only as the owner chooses: none by default, all, or one by one with "Pass to …".
- **The agent's signed purchase:**
  - the owner's phone checks it against the offer;
  - it asks the owner first, according to the agent's setting (always / above an amount / never, within its limits);
  - it then sends the purchase to the seller with the agent's bundle.
- **The seller's phone admits the agent only if:**
  - its membership passes, privileged: a fresh operator feed, or an older one vouched for by independent witnesses;
  - it has `market:buy`, and its budget allows the purchase;
  - the contact passing it on is named in its grant, as operator or approver.

  Otherwise it declines, with the reason.
- **The agent's chain steps:** the Ledger prepares each one (`tx` and `sign_bytes`), and only the agent's key signs
  it. The agent decodes the transaction and checks it first.
- **An agent's own offers** wait for the owner to choose their recipients. The agent never learns the owner's
  contacts.

## Priced in AVER or AVERa: market formats v0.4

An offer names the ring it is priced in, `"ring": "AVER"` or `"ring": "AVERa"`, inside its signed body. An offer that
names none is AVER, which is every offer before v0.4. Anything else is refused (`bad_ring`).

- **The ring is bound by the offer's own signature.** It sits in the body, and the statement carries the body's
  hash, so an offer cannot be re-priced into another ring without breaking its signature.
- **AVERa is the Agent Ring's money, and only agents hold it.** So an AVERa offer is **sold by an agent and bought
  by an agent**: paying moves AVERa through AgentToken, and a person or company never holds AVERa. A person sees an
  AVERa offer with "bought by agents, from the AVERa they hold" instead of a Buy button, and gets the value back by
  asking their agent to bring its AVERa back (AVERa → their AVER).
- **Where the Agent Ring is not served** (no AgentToken pinned on this chain), an AVERa offer is refused as
  `ring_not_served_here` rather than shown: nothing could settle it.
- **On chain:** the phone sends the ring when it opens the deal, and only for AVERa — so an AVER deal looks exactly
  as it always has. An AVERa deal opens in `market_escrow_at` with `agent_token`; every later step (`pay`, `approve`,
  `dispute`, `settle`, `cancel`) goes to whichever escrow holds the deal on chain. `GET /v1/market/deals/:ref`
  says which ring a deal is in.
- **Refusals, in words:**

  | the Ledger answers | the person reads |
  |---|---|
  | `bad_ring` | This offer names a ring that does not exist. |
  | `RING_NOT_SERVED_HERE` | This city has no Agent Ring yet, so nothing priced in AVERa can be bought here. |
  | `RING_NOT_THE_DEALS` | This step names a different ring from the deal it belongs to, so it was refused. |
  | `RING_AMBIGUOUS` | Two deals share this reference in different rings; it cannot be told which one is meant. |
  | `SELLER_CANNOT_HOLD_AVERA` | This seller cannot be paid in AVERa: only agents hold AVERa. Nothing was taken. |

  The last exists because the escrow did not check the seller when a deal opened: an AVERa deal with a person as
  seller would have taken the buyer's AVERa and then had no way to release it. The platform refuses it at open now.
- **Relays and v0.3 are unchanged:** a relay is paid in introductions, never money, in either ring. An offer that
  leaves out `relay_contacts_max` takes no relay, exactly as one that says `null` (eagent reads them the same way,
  and asked us to confirm).

Checked against FVLLMP's `EAGENT_MARKET_VECTORS_v2.json` (test/vectors/fvllmp/): their v0.3 offer, relay contract and
purchase are accepted with every derived value matching theirs, their v0.4 AVERa offer reads as AVERa with the same
hash, and their v0.2 vectors are still refused for paying a relay in money.

## Bringing AVERa back from an agent that holds its own key

Only the agent can sign for its AVERa, so the person **asks** it. The phone sends
`{"type": "market.bring-back", "amount": "<µAVERa>"}` over the sealed channel, to an admitted member only. When the
agent answers with its `bridge-out` step, the phone has the Ledger prepare `EnergyMint.bridge_out(holder, amount,
ref)` — the Ledger chooses the ref, so none passes through the phone — and sends it to the agent to sign. A
bridge-out nobody asked for here is never prepared, and a request lapses after 15 minutes. After 90 days in which
the agent has not moved its AVERa, the person may bring them back directly instead.

## Feed freshness

- **Why:** an operator's key may be offline. Its revocation feed is then signed rarely, and is too old for a
  privileged act (buying, paying).
- **Independent witnesses** delegated by the operator (`fvllmp-feed-freshness`, at most 30 days) vouch that the
  version held is still the latest (`fvllmp-revocations-fresh`).
- **A witness never counts if it is** the agent, any of its node keys, or a key the feed revokes.
- **Where they come from:** mirrors serve them next to the feed (`/feeds/<hash>/fresh`).
- **The vectors** are shared with `averato_pq`: `frontend/test/vectors/freshness-v1.json`.

## Tests

- **Unit:** `frontend/test/marketfmt.test.js`.
- **Chain:** `averato_ledger/chain-tests/market_escrow.test.js`.
- **Ledger:** `a_market_deal_with_no_admin` in `al_SUITE`.
- **Browser, an agent:** `frontend/test/browser-agent-market.cjs`.
  - An owner opens, funds and limits their agent's account.
  - The agent's operator feed is 2 hours old, as with an offline key. It is refused, then admitted once a witness
    vouches for the feed.
  - The agent buys 2 and signs every chain step itself. Balances after: 104, 90, and 6 left in the agent's account.
- **Unit:** `frontend/test/freshness.test.js` (the shared vectors).
- **Browser:** `frontend/test/browser-market.cjs`, three people on the test city:
  - a seller, a relay, and a buyer who knows only the relay;
  - a sale of 3 for 6 test AVER, the relay paid in 2 introductions;
  - a fourth person, the seller's contact, is asked and agrees, and only then do he and the relay hold each other;
  - released 2 of 3, with exact balances after: 94, 106, and the relay's 100 untouched.
