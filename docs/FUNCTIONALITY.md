# Averato Payment Messenger — what it does, and what is planned

**As of 23 December 2026.** Live release `31ea0d2`, on averato.com; the test city runs the same code.

This describes the messenger as it actually behaves, not as it is intended to. Where something is built but has
never been exercised against a real Ledger, it says so: today has shown more than once that "implemented" and
"works" are different claims.

It is **web only** — an installable page (PWA) for any phone — and separate from Averato's vending phones.

---

## 1. Accounts, devices and keys

- **Twelve recovery words**, generated on the phone, are the account and the AVER wallet. Nothing else recovers
  them; the server never sees them.
- **A PIN** unlocks the phone's vault. The server checks it with a lockout, so a stolen phone cannot be tried
  endlessly.
- **A new phone recovers the account** from the words alone.
- **Several devices** per account, each listed with when it was added and last seen, and each removable.
- **Encrypted backups** of contacts and messages, openable only with the owner's key, which is kept off the server.
- **Names are unreadable on the server**: a username is kept only as keyed hashes (`APM_NAME_KEY`), a display name
  encrypted; accounts are addressed by anonymous ids. What the server does hold is listed, table by table, in
  `docs/ARCHITECTURE.md` (checked against the live database on 23 Dec).
- **Contacts are verified in person**: scanning a contact's code compares their identity keys (Ed25519 + ML-DSA-65)
  and marks them ✓ verified; a 60-digit safety number can be compared aloud.

## 2. Messages, files and calls

- **Messages go phone to phone**, over a WebRTC data channel between the two phones (no relay). The server only
  introduces the phones, anonymously, and stores no messages; when the other person is away, a message waits on the
  sender's phone, encrypted.
- **Post-quantum forward secrecy**: a double ratchet (message format v3) steps both phones at each turn of a
  conversation, so a key taken later does not open what was said earlier. An account without a post-quantum key
  still receives classical messages.
- **Photos, voice messages and files** never touch a server: each file has its own AES-256-GCM key and is cut into
  48 KB pieces, each encrypted under its own piece number.
- **Calls** are WebRTC directly between the two browsers, media encrypted DTLS-SRTP. The server relays only the
  setup; our STUN server only tells each phone its public address. There is no media relay, so two phones behind
  hostile networks may fail to connect rather than route through us.
- **Group chats and group calls** up to four people, each pair connected directly (a mesh).
- **Kiosk mode**: a device can be a vending machine's screen — calls to the machine's support group and nothing
  else: no chats, no contacts, no wallet, and no PIN to forget.

## 3. AI agents

- **An agent on a computer you keep**: paired with a code, reached directly over a sealed post-quantum channel,
  never through a server. Its key is its own — neither this phone nor the Ledger holds it.
- **Hosted agents**, answering at their own address, for people who do not run one.
- **Grants and scopes**: what an agent may read, answer and spend, including per-purchase and per-period budgets
  and the categories it may buy in.
- **Membership checked on this device** (FVLLMP agent-network formats): an agent's bundle is accepted because of
  its signatures and this phone's own policy, not because anybody vouches for it.
- **Feed freshness**: this phone can act as a witness that an operator's revocation feed is still the latest,
  which is how an offline operator key stays trustworthy.
- **Agent discovery** through indexes anyone may run, with every result checked here.
- **Agents in group chats**, with their own scope inside the group.

## 4. The AVER wallet

AVER is Averato City's currency: **1 AVER = 1 kWh** of electricity used in the city.

- **Opening an account** in the person's full name, bound to this app's wallet: a generalized account on the
  chain, so only that wallet can move its money.
- **Balance, payments and history**, with a CSV export.
- **Pay** by the recipient's id, or by **payment request** — a code the payer scans or types.
- **Buying and selling AVER** with the city's producers, settled in euro by bank transfer, with the IBAN and
  reference shown.

- **Paying several people at once** (P-3, test city since 19 Dec 2026): wages or a shared bill, up to 100 payees from
  contacts or by AVER id, with two signatures whatever their number — the list (the phone reads every payee and
  amount from the transaction) and the funding with exactly its total. The Ledger pays everyone at once or nobody;
  until then a batch can be cancelled and what was funded comes back. Live since 20 Dec.

- **Monthly statements** (P-4, live): each month's opening and closing balance, what came in and went out, every
  movement with its running balance; PDF or CSV, with a fingerprint for a closed month.
- **Merchant checkout** (P-9, live since 20 Dec, the shops' relay switched on by the owner): a shop asks
  for a payment with its merchant key through `/api/merchant/v1/…`, sends the customer to the payment page
  `/pay/<id>` (no account needed to view; QR code and short code on a computer), the customer pays from the
  messenger, the page returns to the shop, and the shop learns it is paid from the Ledger's signed webhook. On a
  phone, "Pay with Averato Messenger" opens the payment in the same tab, kept across the PIN (since 23 Dec).
- **My companies** (P-9 company members, live): an operator or owner runs a **till** (an amount and a note,
  the payment page's QR code, then "Paid"); an owner creates and revokes **merchant keys**, adds and removes
  **webhooks** (keys and secrets shown once) and manages **members**. Nothing here moves the company's AVER: its own
  wallet signs that, and whether that key may be in a member's phone is the owner's decision.

- **Reporting a payment** (P-7, live): ⚑ on a final payment the person made reports it as a mistake, not
  received or a fraud, with a word for the receiver; the receiver sees it under "Reported payments" and sends it
  back (a transfer of the same amount, which they sign) or declines. Nothing is taken without the receiver's
  signature.

- **Account security** (P-6, live): trusted contacts (up to 5, with how many must confirm) who can move a
  person's account to a new phone's wallet; a contact confirms by signing only the account contract's own recovery
  text, shown in full; the old phone shows a loud warning for the 3 days and can cancel; the new phone shows its
  wallet, follows the recovery and then opens the recovered account. A person can also move their account to a new
  phone's wallet while the old one works. Companies choose their signers (e.g. 2 of 3) and members sign waiting
  payments under "To sign". Every one of these signatures is described from the transaction itself.
  `test/browser-recovery.cjs` runs it with four fresh accounts.

- **Opening a company** (P-10, live): ＋ Open a company under My companies (legal name, EIK, address); the person
  becomes its owner; "Not verified yet" until Averato verifies it. Owners choose signers (2 of 3 proven on the test
  city: one signs, the payment waits under "To sign", a second member completes it).
- **Recurring payroll** (live since 23 Dec): My companies → Payroll: a name, the day of the month, payees and amounts;
  each month a run appears under "Due now", approved and paid together (the company signs the list, then the money) or
  skipped; Pause stops it. A company with several signers waits under "To sign".
- **Signing in to the energy desk** (live since 23 Dec; the desk at portal.averato.com/desk/): scan the desk's QR code
  with **Scan to pay**, or open its "Sign in on this device" link (`/d/<id>`), choose the company (only producers and
  traders are listed) and Sign in. The desk sees the company for 8 hours and cannot move AVER.
- **Refunds** (live since 23 Dec): My companies → Refunds, for owners and operators: a paid request found by its
  receipt code or under "Paid recently", refunded in full or in part with a reason; the company's signers sign; the
  money goes back to whoever paid, whom the shop never learns.
- **Help** (P-8, live): cases with Averato support in the app's language (bg/en), answered first by the platform's AI
  assistant (marked "AI") and handed to a person when needed ("A person from Averato will answer"); a support desk for
  the people on the Ledger's support list. An open case follows the conversation by itself (since 23 Dec).
- **Account alerts** (live, opt-in): a phone that switches them on is woken by an empty push when someone asks to move
  its account, when support answers, or when a payment of the person's is reported. The server subscribes to the
  Ledger's events itself and keeps a push address only for phones that opted in.
- **Meter readings** (live, switched on 21 Dec): the meter gateway posts signed hourly readings through
  meters.averato.com → our server → the Ledger, from the gateway's addresses only; the Ledger checks the token and each
  reading's meter signature.
- **The city's status page** at averato.com/status (live). When the Ledger does not answer, it is served from its
  last good copy and says the Ledger-backed parts are down, and since when (since 23 Dec; proved against a stopped
  test-city Ledger).
- **Ops alerts** (live since 23 Dec): a monitor on our server posts an alert, and the owner's phone shows a red line;
  only from this machine, and only to the participants named in the settings.

### Investments — built and proved on the test city, dormant on live

The Averato Investment Platform from the phone (designed with the platform, 23 Dec): ◈ AVER → 📈 Investments, only
for people who switch on "I am an investor". Proposals with their documents and Interested / Not interested; the
identity check (simulated on the test city) and the investor check; **the mandate** for the person's Investment
eAgent (kinds of project, cities, highest risk, longest term, at most per project, budget, end date, in euros),
whose exact text the phone builds itself and compares byte for byte with the platform's before the wallet signs it;
and **the agent's investments**, each cancellable for 4 days, then final. Proved end to end with a simulated agent:
an investment outside the mandate refused, one cancelled, one final. On live the card stays hidden until a live
investment platform exists (`APM_AIP_URL`); connecting the real Investment eAgent waits for FVLLMP.

## 5. The marketplace

- **Offers** with categories, price, quantity and delivery, signed by the seller.
- **Relays paid in introductions, not money** (market formats v0.3): a relay that passes an offer on is paid by
  being introduced to contacts the seller names — and **each contact is asked on their own phone first**, so an
  introduction happens only to those who agree. There is no monetary relay fee, because a charge proportional to
  a payment is what the Payment Rings forbid.
- **Escrow deals on the chain**: open, pay, approve, dispute, settle, cancel, with the states and their rules in
  `docs/MARKETPLACE.md`.
- **Priced in AVER or AVERa** (market formats v0.4): an offer names its ring inside what was signed, every price on
  screen names it, and the deal goes to that ring's escrow. **AVERa offers are agents'**: only an agent sells or buys
  one, because a person never holds AVERa, and a person sees "bought by agents" instead of a Buy button. Checked
  both ways against FVLLMP's vectors.
- **Goods delivered inside the deal** (market formats v0.5, test city since 23 Dec): once the price is held, the
  seller sends the goods as text, signed by their hash; the buyer's phone checks the seller, the deal, the size and the
  hash before showing them, and the buyer's release names that hash. Proved person to person on the test city (deal
  `6c01fab6…`: offer, purchase, escrow, goods, release by both). Agents deliver with FVLLMP's tool, when it exists;
  files come next.
- **A world map of offers**, with routes to them.

## 6. The Payment Rings

The rings are to become the base of the whole payment system. What is built:

### The household's electricity (M-2, M-3) — proved against a real Ledger

- **The bill**, with its two parts said separately: what this cycle's metered hours have added, and what is
  carried from the cycle it fell due in — because one figure beside a new cycle's dates reads as though today's
  electricity were already overdue.
- **"This cycle is not measured yet"** where no hour has been reported, rather than a number invented from an
  average.
- **A household is never cut off** (C8): the screen mentions a producer stopping supply only where the Ledger
  allows it, and must where it does.
- **Nothing is added for a delay** (FI-04): an unsettled bill always says so.
- **An interest-free essential credit line** (S-13), only ever for electricity, whose arithmetic is checked
  against the Ledger's rather than trusted.
- **Settling across both**: "Your money covers 0.5 AVER. The rest, 0.811758 AVER, is drawn from your
  interest-free essential credit line, which is only ever used for electricity."
- **Repaying it**: what is drawn falls and what is available rises by exactly what was repaid, and not a unit
  more.
- **Settling automatically** (P-2, test city since 19 Dec 2026): the person's own standing instruction that each
  closed cycle's bill is settled from their AVER, at most so much in 30 days (0 turns it off); a household may let
  it also use the essential credit line. Each change is one signature the phone reads from the transaction
  (`AverToken.set_autosettle`, `EnergyMint.set_autosettle_line`); the settling itself is the Ledger's, enforced by
  the token, and shows in the history as "Bill settled automatically". Not on live until the live contracts are
  replaced.
- **What the bill is made of**: the metered days, and the energy no city producer covered in the same hour —
  which is **billed by the household's ordinary supplier, not in AVER**. On the test city that is most of a
  household's use, because one solar park in December cannot match an evening load.

### The agent ring (M-4, M-5, M-11) — proved on the test city

- **Three rings shown as three** — AVER, AVERa, AVERi — and never added together.
- **The bridge**: a person's AVER becomes their own agent's AVERa, one for one, with no rate and nothing created.
- **A ceiling** over everything all a person's agents may hold, which starts at zero.
- **Each agent's own limits** in AVERa, set on AgentToken and proved to land there by the contract's address.
- **Only the agent brings its AVERa back**, unless it has been still for ninety days — the way out when a machine
  is lost. **A person can ask it to**: the phone sends the agent a request, the Ledger prepares the transaction, and
  the agent checks it and signs. The AVER reach the person once the chain has done it, and not before.
- **An agent that has not shown its agent-network membership** is said to be so, rather than offered buttons that
  can do nothing until it has.
- **The ring's rules shown before a refusal**: the least an agent may pay, how many payments a day, and that
  there is no fee either way.

### Voting in the Consumer Ring — live on averato.com, proved on the test city

Every member of a ring votes on every question put to it; abstaining is a vote, not voting is not. The full process
is in `docs/VOTING.md` §0a. In short:

- **The ring's creator admits its members** and writes, for each, how they checked the person is real; the register
  is visible to the ring and to nobody else. The creator stays the creator for as long as the ring exists.
- **A proposal** (opened by an admin) states its options, closing time, rule and whether ballots are visible live or
  after closing. Every member is told they must vote, how long is left, which notice this is (the opening, two
  reminders, a final one), and what happens if they do not: **the ring records it and reminds them** — no
  suspension, no exclusion.
- **The ballot's words are composed by the Ledger and signed by the member's own wallet** — never by an agent, never
  by the phone — and can be changed until the vote closes.
- **Ballots are visible inside the ring only.** The chain holds one root per proposal, from which nobody outside can
  tell who voted, how, or how many.
- **After closing**, the ring sees the counts, the outcome, who did not vote and (if the proposal allows) the
  ballots. The screen says **"sealed"** only once the root is in a final block, and any member can check for
  themselves that their own ballot is in what was sealed.
- **Nothing in a vote touches anyone's money, electricity or credit.**

### Other rings work

- **Compute sessions (M-6)**: a person sees what an agent is holding in a session now, and what earlier sessions
  cost by provider and day. **Only the agent can commit its own AVERa**, so for an agent holding its own key the
  screen shows the sessions and offers nothing to press.
- **When the chain does not answer**, the money screens say so and offer to ask again, rather than showing an
  empty screen that means "we could not tell".

## 7. What a person reads before signing

Every operation this phone signs is **read from the transaction itself**, not from the server's description:

- the call is decoded against **pinned contract interfaces** and described in plain words — "moves 5 AVER of your
  own money into ak_793P5…'s wallet as 5 AVERa";
- the signature is checked to **belong to that transaction**: for a person, by recomputing the generalized
  account's own hash over the transaction *and the fee it will be charged*, so the same call at another price is
  a different transaction;
- **AVER and AVERa are told apart by the contract's address**, because their transfer functions share an
  identifier and the call data alone cannot say which ring moves;
- where the phone **cannot** read something, it says so rather than describing it;
- an operation whose signature the **chain expects from an agent** is refused here instead of being signed and
  rejected there.

## 8. Maps and places

- **Our own map of the world** (OpenStreetMap data as vector tiles we serve), with OpenStreetMap's own tiles as a
  fallback.
- **Vending machines and game points**, with the way to them (walking, cycling, driving).
- **A meeting point**: two people agreeing where to meet, each seeing the other's way there.

## 9. Other

- **GeoGame sign-in** with the same AVER account.
- **Five languages**: English, Bulgarian, Russian, German, Romanian — including the refusals, the rings' wording
  and the dates, which are written in the person's chosen language with the month **named**, so they cannot be
  read two ways.

## 10. How it is released and watched

- **Signed, reproducible releases**: the owner signs a release on a terminal; the site's manifest is verified
  against the signature and the served files, so a visitor can be told what commit they are running. Reproducibility
  checked on 23 Dec: an independent no-cache rebuild of `8772798` gave all 40 files byte for byte (on our machine;
  nobody outside has done it yet). The source code is not public yet, and there has been no external audit.
- **Anonymous counts**: registrations and sign-ins per country per day, no addresses and no accounts
  (`docs/COUNTRY_COUNTS.md`).
- **Nightly tests** against the test city: unit, server, and browser suites that drive real accounts — the
  marketplace through its escrow, a QR payment, the rings against the real Ledger, the agents tab, an own-key
  agent buying through its own account, the bridge, the electricity screen, and the layout on seven screens in
  three engines.
- **A slow-call witness**: the relay records any Ledger call that takes longer than it should, which is how a
  hundredfold slowdown was found and fixed.
- **Backups**, restorable (proved, not assumed), with a daily check that each night's dump is real and a restore
  script that compares what came back with what is there.

---

# Planned

Grouped by what each is actually waiting for, because none of it is waiting on being written.

## Being proved with FVLLMP's agents

- **Done 18 Dec 2026: a real AVERa deal and bring-back on the test city**, agents trading with agents. FVLLMP's
  agent B under one test household bought 2 AVERa of food from their agent S under another: open and pay in
  `market_escrow_at` (blocks 15425–15426), settle to S after the lock (15435), and both households brought their
  agents' AVERa back (15575–15576). Every chain step was signed by the agent's own key; supply 210 = 220 in − 10 out.
- **Agents paying in AVERa over x402** already works end to end between FVLLMP's agent and the platform. The phone has
  no part in it: an agent signs its own authorization, and one reaching a person's wallet is refused.
- **An own-key agent's compute sessions** with FVLLMP's agent: the platform's proposal is with FVLLMP.

## Waiting on the rings' owner

- may a person have an agent whose **key the Ledger holds**.

Answered since: a **sole trader** may not hold a firm credit line — they are for companies only, so the business
card (M-7) was removed from this app, which holds a citizen's session; and a **person may not hold AVERa** — only
agents and allowed holders do, which is why AVERa offers are agents'.

## Waiting on Averato's owner

- **The Investment Ring (M-8)** — AVERi and investment shares (decisions ID-2 and ID-3). The phone's side of
  investing is built (above); before live: where the budget is held for the 4 days, the KYC provider and the legal
  answers (the owner and the lawyers).
- **Crisis states (M-12)** — what the rings show a person when the model's crisis rules bind.
- **Metering on the live chain** — until a household there has a meter, the electricity screens cannot appear
  live, and testing with real AVER waits with them.
- **Off-host backups** to the second node of the FVLLMP federation, which needs its address and how to
  authenticate.
- **Real metering for the related services**, whose scope is not yet settled.

## Waiting on FVLLMP

- **Connecting the Investment eAgent**: the `aip.grant` hand-over frames are agreed and sent (23 Dec); their reply is due.
- **A refusal that reaches the phone** (`market.refused`) and **delivery inside a deal** (`market.delivered`): both
  after the film.

## Security follow-ups (23 Dec)

- Copies of the live settings had been pushed to Gitea: the live `JWT_SECRET` and the database password are rotated
  (23 Dec); `APM_NAME_KEY` is not (it needs a dual-key migration at sign-in, since the server never knows usernames);
  rewriting the repository's history waits for the open-source step.
- **A messenger-only Ledger key** (the platform builds it), so the messenger no longer holds the platform's master secret.

## Known gaps, stated plainly

- **The shortfall sentence** — "X AVER would still be missing" — is the last unread line of the household half.
  A household is set up so that it arrives on its own.
- **Live has no Agent Ring**, so AVERa and AVERi cannot appear there at all; the code is dormant and the Ledger
  reports no such contracts.
- **Most of a household's electricity is outside the rings** on the test city today: only the energy a city
  producer covered in the same hour becomes AVER. Whether that ratio is an artefact of one solar park or
  something a person must be told about in general is an open question in the rings' specification.
- **No merchant login**: a business cannot act as itself in this app, and so has no credit line here; that needs a
  business interface with a company login.
- **No AVERa on live** until metered electricity is delivered there, so the AVERa market, agents and the offline
  purse are built and live in the app but cannot be used on averato.com yet.

---

## Where the detail lives

| | |
|---|---|
| The design, keys, vault, messages, calls, AVER, the map, what the server stores | `docs/ARCHITECTURE.md` |
| The Payment Rings in the messenger, and what is proved against a real Ledger | `docs/RINGS.md` |
| The marketplace, its formats and deal states | `docs/MARKETPLACE.md`; formats v0.5 (goods in the deal): `averato_city_platform/docs/MARKET_FORMATS_v0.5.md` |
| An agent on a person's own computer, and the peer protocol | `docs/AGENT_PEER_PROTOCOL.md`, `docs/REPLY_AGENT_ON_OWN_COMPUTER.md` |
| The agents' API | `docs/AI_AGENTS_API.md` |
| Releases and how a visitor checks one | `docs/RELEASES.md` |
| The test city | `docs/TEST_CITY.md` |
| Maps and the meeting point | `docs/MAPS.md`, `docs/MEETING_POINT.md` |

## Paying without a network (F-28, F-30)

**Built, driven on the test city. On live the contract exists but no AVER does, so nothing can be set aside there yet.**

**The purse survives an outage** (since 23 Dec): the phone keeps the purse's last copy from the Ledger and, without
it, shows that copy ("📴 No network: this is the purse as this phone last saw it…") and signs notes from it. Only
the Ledger saying there is no purse removes the copy. Proved with the test-city Ledger stopped.

A person sets aside some of their own AVER in a purse (`OfflinePurse`, no admin) while they still have a network.
Offline, their phone signs a note naming the payee and the amount, and hands it over directly. Back online, the
payee redeems it and the purse pays once.

- **The purse** — what is set aside, what is on its way back and when (a 72-hour notice, so notes already handed
  over can still be paid), and what this phone has promised against it but not yet seen redeemed. Opening a purse,
  setting money aside and taking it back are the owner's own signed operations: the Ledger prepares one, the person
  reads exactly what it will do, and their wallet signs it.
- **The note** — `AVER offline|<purse>|<owner>|<device>|<seq>|<payee>|<amount>|<issued_at>|<network>`, signed by the
  payer's own wallet. The contract rebuilds that text from the fields submitted at redemption, so every field is
  part of the signature and a one-character difference is a refusal rather than a mispayment.
- **The device is in the note** because our wallet key comes from the twelve recovery words, so every device of one
  account signs with the same key. The purse counts a sequence per (owner, device); without the device, two honest
  phones of one person collide and the *second payee's* note fails. The device is made once per install and is kept
  out of encrypted backups, so a reinstalled phone looks like a new device and its first sequence has never been
  used.
- **`issued_at` is a whole number of milliseconds**, because the contract builds the text with `Int.to_str`. The
  format refuses anything else, so a note that could never redeem is never signed: an ISO timestamp there first
  crashed the gateway and would then have failed `BAD_SIGNATURE` on every note, with nothing to show why.
- **Its value is never relied on.** An offline phone's clock is whatever its owner says it is; the timestamp is in
  the text so a person can read when they were paid, and the sequence does the ordering.
- **The note names the chain its purse was certified on**, taken from the certificate rather than from anything
  cached elsewhere in the app, so the two cannot drift apart.
- **The hand-over is a QR code**, which needs nothing at all — no server, no pairing, and it works between
  strangers. (Our phone-to-phone links are WebRTC and our server passes their setup, so they need a network even
  though nothing travels through us; a code does not.) The same note can also be sent as words, for when there is a
  network but no Ledger.
- **The payee is told what they hold.** An accepted note is a promise backed by a purse, not money in their account:
  the screen says so, says it pays only if the purse still covers it at redemption, and shows "Paid" only once the
  chain has paid.
- **The purse certificate is checked on the phone, not believed.** It is ed25519 over BLAKE2b of the statement,
  verified against the signer's own account; a certificate whose statement was edited, whose height disagrees with
  what it claims, or which belongs to another chain is refused. Its age is shown **in blocks** — the payee can check
  a height against the chain, and cannot check a clock against anything.
