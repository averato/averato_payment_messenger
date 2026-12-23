# The Payment Rings in the messenger

The Averato Payment Rings (github.com/averato/averato_payment_rings, specification v0.0.6) are to be the base of the whole
payment system, on the Averato Ledger this app already uses (the owner's decision OD-8). This is the phone's half:
what is built, what it talks to, and the rules it holds itself to.

**Nothing of it is live.** The test city carries it with `APM_RINGS` unset, so the app asks for nothing and shows
nothing until a site's Ledger serves the endpoints.

## What is built

| | |
|---|---|
| **M-2, my electricity** | `components/ElectricityView.jsx`, from a card in the AVER tab: the cycle, what is owed now and still expected, the due date, the supplier, the interest-free essential credit line, and the cycle's consumption by day |
| **M-3, settling it** | In whole or in part, as one signed operation whose text names what comes from the person's own money and what is drawn from the line |
| **The words** | The rings' refusal vocabulary and the operation texts, in Bulgarian, English, Russian, German and Romanian (`lib/i18n-rings.js`) |
| **What am I signing** | `lib/txcheck.js`: the phone reads the prepared transaction itself and refuses a signature that would not belong to it |

Built since, in the owner's order (OD-6): the three rings in the wallet (M-4) and agents in AVERa with the bridge (M-5),
proved end to end with FVLLMP's agents on the test city on 18 Dec 2026 (`MARKETPLACE.md`). The Investment eAgent (OD-9) waits on the owner's open decisions.

## What it talks to

Citizen scope throughout: the Ledger serves these for the signed-in person alone, this server only relays them, and
nothing of them is kept here. The shapes are agreed with the rings specification
(`averato_payment_rings` `docs/LEDGER_MAPPING.md`, `docs/MESSENGER_AND_RINGS.md` §7).

| Call | What it answers |
|---|---|
| `GET /energy/bill` | `cycle`, `cycle_from`, `cycle_to`, `due`, `owed`, `expected_rest`, `settled`, `status`, `blocked`, `household`, `supply_stop`, `producer`, `meter` |
| `GET /energy/consumption` | `days: [{ day, kwh, kwh_matched, kwh_unmatched }]` — only matched energy becomes AVER and debt |
| `GET /credit/essential` | `limit`, `drawn`, `days`, `only_for` — interest-free, drawn only for electricity |
| `POST /settlements` | An operation to sign, answering with `from_balance` and `from_credit`: what it really did |
| `GET /investment/headroom` | `balance`, `essential_cover`, `credit_drawn`, `investable_pct`, `period`, `used_this_period`, `headroom` |

Amounts are µAVER in decimal strings, and arithmetic is BigInt only: 1 AVER = 1 kWh = 1,000,000 µAVER.

**`essential_cover` is one figure.** The Ledger computes it in one place — the electricity owed now plus what is
still expected this cycle — and every call that returns it gives the same value at the same moment: the investment
headroom, the agent top-up cap and the settlement preview. So the phone checks instead of assuming, and two
different values are an error to show the person rather than two legitimate figures (`coverDisagreement`). Nobody
should ever be offered a choice of how much their electricity comes to.

**Adding a call needs three lines, not one:** the route in `apm_router.erl`, the allow-list in `apm_relay.erl`, and
the client in `lib/rings.js`. Without the first the router answers 404 before the allow-list is ever consulted.

## Checking it against the Ledger

| | |
|---|---|
| `frontend/test/rings.test.js` | The numbers and the words, on their own: a bill, the credit line, a day of the cycle, the split, the household rule, the headroom, the refusals |
| `frontend/test/browser-rings.cjs` | The screens, in a browser, against the shapes that were **agreed**: the test answers the four calls itself, so the phone's half can be checked before the Ledger serves them |
| `frontend/test/browser-rings-live.cjs` | The same endpoints **for real**, with no stubbing: whatever the Ledger answers is parsed by the app's own code, and the script fails if a body stops fitting, if a refusal is one the app does not expect, or if our own server refuses to relay it. It says which endpoints it could not observe and why, so a gap is never mistaken for cover |

The live check needs `APM_RINGS` on that site. It strengthens by itself: today a person is not a consumer, so only the bill is asked; when a household has a meter the electricity screen opens and the credit line and the consumption are checked too, with no change to the script.

## Rules this app holds itself to

- **A rule is advice until it is enforced.** The phone states a rule as a fact only where the chain or the Ledger
  actually refuses. Everything else is said as advice, and never as a guarantee (the rings' enforcement map is in
  `docs/INVESTMENT_AGENT.md` §3a; today every investment rule is still advice).
- **Nothing is claimed that was not read.** Where the app cannot read what a transaction does, it says so rather than
  describing it from the server's text; where the Ledger's own figure disagrees with the same sum worked out here,
  both are shown.
- **The wording rules of FI-04:** never *fee*, *charge*, *penalty* or *late*; credit always says *interest-free*;
  lateness is only ever "no new credit or issuance until it is settled". A test asserts this of every refusal.
- **A household is never told its power can be cut** (the owner's decision C8). The supply-stop sentence appears only
  where the Ledger says a supply stop applies, and so never for a household, nor where the Ledger has said nothing.
- **A new contract's ACI belongs in `lib/aci`** as soon as the Ledger starts using it. Without it the operation is
  still bound to its transaction and still signable, but it shows without words.

## Where the rings are served

`APM_RINGS=true` says that a site's Ledger carries them (`/api/info` → `rings`). Set it in that site's environment
file — `deploy/staging.env` for the test city, `deploy/.env` for averato.com — and recreate the `messenger`
container, which reads it at boot. A test city does **not** imply the rings, as it does the marketplace: they depend on
what the Ledger serves, not on the money being test AVER. Where it is unset the app asks
nothing at all, rather than finding out with a failing request — so this ships safely before the Ledger side does.
`APM_MARKET` is the same idea for the marketplace, and needs `MarketEscrow` on that site's chain.

## Where the integration stands

Read against the test city's real Ledger, not reasoned about. Each line says how
it was proved, because "implemented" and "works" turned out to be different
things more than once.

**The household (M-2, M-3).** Done, and exercised with two metered households.
- the bill, with its two halves said separately: what this cycle's metered hours
  added, and what is carried from the cycle it fell due in (`this_cycle`,
  `overdue`, `overdue_cycle`);
- **C8**, a household is never cut off: the screen mentions a producer stopping
  supply only where the Ledger allows it, and must where it does;
- **FI-04**: an unsettled bill always says that nothing is added for the delay;
- **S-13**: the essential line is interest-free and only ever for electricity,
  and its arithmetic is checked against the Ledger's rather than trusted;
- the settlement across both: "Your money covers 0.5 AVER. The rest, 0.811758
  AVER, is drawn from your interest-free essential credit line";
- repaying it: drawn falls and room rises by exactly what was repaid, and not a
  unit more.
Unread: the shortfall sentence, which needs a debt above money plus line. It
arrives on its own as cycles accumulate.

**The agent (M-4, M-5).** Done on the test city.
- the three rings shown as three and never summed (AVER, AVERa, AVERi);
- the bridge: 5 AVER became exactly 5 AVERa, nothing created;
- the ceiling over all of a person's agents, which starts at 0;
- limits on AgentToken rather than AverToken, proved by the contract address;
- an own-key agent's AVERa is never brought back by the phone signing for it. The person **asks the agent**
  (FVLLMP's frame `{"type": "market.bring-back", "amount"}`, no ref through the phone), the Ledger prepares
  `bridge_out(holder, amount, ref)` and chooses the ref, and the agent signs it. After 90 still days the person may
  bring it back directly instead. The request is checked against FVLLMP's vector; the round trip with their agent
  is the real run below.

**What a person reads before signing.** Every operation is decoded from the
transaction itself, against pinned ACIs, and described in words; the phone
refuses to sign where the signature would not belong to the transaction, and
says so plainly where it cannot read one.

**A business's credit line (M-7): removed.** The owner decided firm lines are for companies only, and the Ledger
now refuses one for a person (`firm_line_for_companies`). This app holds a citizen's session and no merchant token,
so the card could never have been drawn. Business credit needs a business interface with a company login, later.

**Compute sessions (M-6).** The screen, the parser and the refusals are proved;
the chain steps are not, from here. A session holds the AGENT's AVERa, so only
the agent can commit it: the phone shows an own-key agent's sessions and offers
nothing to press, and `signOp` refuses outright to sign an operation whose
signature the chain expects from the agent. The mechanism itself is proved on a
real chain by the rings session, with a company's hosted agent.

**When the chain does not answer.** The Ledger says 503 where a failed chain read
used to look like absence; the money tab says so and offers to ask again, rather
than showing a person an empty screen that means "we could not tell".

**The AVERa marketplace (market formats v0.4).** Built; checked both ways against FVLLMP's vectors.
- An offer names its ring, `AVER` or `AVERa`, inside its signed body, so it cannot be re-priced into another ring
  without breaking its own signature; an offer that names none is AVER.
- The phone sends the ring on `open` only, and only for AVERa; every later step goes to the escrow that holds the
  deal on chain (platform 8ba7b52). Before that change every step went to the AVER escrow, so an AVERa purchase
  would have been silently misrouted — which is why the phone waited rather than guessed.
- **Only an agent buys an AVERa offer** (paying moves AVERa through AgentToken), and **only an agent sells one**: a
  person never holds AVERa, so an AVERa deal with a person as seller could never pay out. The platform refuses that
  at open (`SELLER_CANNOT_HOLD_AVERA`); before it did, the buyer's AVERa would have been taken and held for good.
  The screen says who buys, and every ring refusal says what it means.

**Agents paying in AVERa (x402).** Works end to end on the test city, between FVLLMP's agent and the platform's
facilitator: 9 AVERa settled in three payments, and every refusal held — a replay, the agent's own signer limits,
and the chain's limits per payment and per day. **The phone has no part in it, and refuses one:** an agent signs
its own authorization, and an authorization reaching a person's wallet is refused. The separate §9.3 step it used
to wait for is withdrawn on both sides.

**The real run (17 December, in progress).** A real AVERa deal and bring-back on the test city, agents trading with
agents: FVLLMP's agent B under household 1 (buyer) and agent S under household 2 (seller), both paired and online.
**Waiting on FVLLMP:** neither agent has yet shown its agent-network membership, and the market — including opening
an agent's own account — is exchanged only with an admitted member. Then: open and register both, household 1
tops B up with 10 AVERa, S offers 2 AVERa of food, B buys, release, settle, and both people bring their AVERa back.

**Waiting on someone else.**
- the real run above: FVLLMP's agents' membership;
- compute sessions with FVLLMP's agent (MPP on SessionEscrow): the platform's proposal is with FVLLMP;
- one question to the rings' owner still open: may a person have an agent whose key the Ledger holds. (Answered
  since: a sole trader may not hold a firm line — companies only; and a person may not hold AVERa — only agents and
  allowed holders);
- the Investment Ring (M-8) and crisis states (M-12): the owner's decisions;
- AVERa on live: none exists there until metered electricity is delivered, so nothing above can run on live yet.
