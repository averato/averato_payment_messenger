# Voting in the messenger

**For:** `Averato_Democratic_Governance_Public_Mandatory_Voting_v0.1.1` (14 December 2026).
**Status: built and live on averato.com** (signed release 4dd1657, 17 December 2026), and driven end to end on the
test city: a member voted, corrected their vote, and checked the sealed record against the chain themselves. The
sections below from §1 onwards were written before any of it existed and are kept as the reasoning; §0 says where it
actually stands.

---

## 0. Where it stands, and how to run a vote

**What exists.** The ring's register, with the creator admitting and verifying members; the ballot, whose words the
Ledger composes and the person's own wallet signs; the duty and its notices; the result with non-voters recorded;
and the member's own check that their ballot is in the root the chain holds. Four languages. Nothing votes on
anybody's behalf.

**The owner's decisions, as built.** Members are verified people holding AVER — one person, one vote; companies and
agents never vote. **The ring's creator admits and verifies its members**, so anybody may start a ring and whoever
starts it is the one who vouches for who is in it. A non-voter is **recorded and reminded — not suspended and not
excluded**. Nothing touches accounts, electricity or credit.

**To run a vote on averato.com**

1. **The ring exists.** "Averato Consumer Ring", created by the owner — **permanently**. The owner's decision (17
   December) is that a ring's creator is fixed for as long as the ring exists: the database refuses any change of
   creator, any deletion of a ring, and any suspension, exit or removal of the creator from its own ring (409
   `creator_fixed`). A ring can still be renamed. The creator is the only one who admits and verifies members, so
   this is the account every member's verification ultimately rests on.
2. **Admit the members.** From the creator's own phone: the AVER tab → the ring's card → *Open* → *Show* → their
   AVER id or the account their phone shows, and **how you checked they are real**, in your own words. That
   sentence is kept beside them in the register and is what anybody relies on afterwards.
3. **Open a proposal.** `POST /v1/votes` with the Ledger's admin token, so today the platform session does it on
   the owner's instruction. It needs: title, body, options (at least approve / reject / abstain), `closes_at`, the
   rule (`majority` or `two_thirds`), and `ballots_visible` (`after_close` or `live`). The version starts at 1 and
   is carried. §7.1's dossier fields are **not** carried, so a dossier goes in the body as text.
   Whether the messenger should have a screen for this is the owner's decision: it is a question of **who may put a
   question to a real ring**, not an implementation detail.
4. **Members vote.** Each member signs the Ledger's exact ballot text with their own wallet, may correct it until
   the vote closes, and sees what was recorded for them.
5. **After closing**, the ring sees the ballots (if the proposal says so), the result, who did not vote, and the
   root. **The screen distinguishes a root from a seal**: "Sealed on the chain" only when the chain holds it in a
   final block, and otherwise "Written to the chain, not yet final. Until it is, this record could still change."

**Cautions.**

- A seal is only as good as the chain's finality. Live's finality stalled twice in December; a vote closed during
  such a stall shows as not final, and the Ledger re-anchors and re-checks until it is. That is why the screen
  never claims a record is settled before it is.
- The register's verification text is the record. If no identity check was done — as with the test accounts on
  live — it should say so in those words, or the first real member joins a register whose earlier entries claim
  more than happened.
- Ring-**Group** voting still needs the sealed aggregation of §3.3, which exists nowhere yet. Ring-level voting
  does not prejudice it.

---

## 0a. The voting process, step by step

Everything here is what the messenger and the Ledger actually do today, on the test city and on averato.com.

### Who takes part

- **Members of a ring vote.** A member is a verified person holding AVER: one person, one vote. **Companies and agents
  never vote**, and nothing an agent is allowed to do can cast, change or withhold a ballot for anyone.
- **The ring's creator admits its members.** Whoever creates a ring is the one who vouches for who is in it, and stays
  its creator for as long as the ring exists (the Ledger refuses any change, and refuses to suspend or remove the
  creator from their own ring).
- **Admins open proposals.** Today a proposal is opened through the Ledger's admin side, on the owner's instruction;
  there is no screen for it in the messenger, because who may put a question to a real ring is the owner's decision.

### 1. A ring and its register

1. The creator opens the AVER tab. Their ring's card names the ring, and says either that decisions are waiting or
   that nothing is being decided just now — the card is there for every member, even before any proposal exists.
2. **Open → Show** lists the members, each with how they were checked.
3. The creator admits a person by their AVER id or the account their phone shows (it can be scanned), and writes
   **how they checked that this person is real**, in their own words. That sentence is kept beside the person in the
   register, permanently: it is what everyone relies on afterwards. If no identity check was done, it should say so.
4. The creator may suspend a member; never themselves.
5. Every member sees the register, read-only. Nobody outside the ring sees it.

### 2. A proposal is opened

An admin opens it with: a **title** and **body** (any dossier goes into the body as text), the **options** — at
least approve, reject and abstain — the **closing time**, the **rule** (`majority` or `two_thirds`), and whether the
ring sees the **ballots after closing or live**. It is version 1; a material change would be a new version and a new
vote.

### 3. Every member is told, and keeps being told

The ring's card turns into **"You must vote on one decision"** (or *n* decisions) until the member has voted. The
proposal itself says, plainly:

- **You must vote on this.** Every member votes on every decision put to the ring.
- **Choosing to abstain is a vote and counts; not voting at all does not.**
- How long is left, and when it closes, in the reader's own language with the month named.
- **What happens to a non-voter**: the ring records who has not voted, and reminds them. Not suspension, not
  exclusion — that is the owner's decision, and the screen states it as such.

The Ledger sends notices at stages — the opening, two reminders, and a final one — and the phone shows each.

### 4. Casting a ballot

1. The member picks an option: approve, reject, or abstain, each an equal choice.
2. **The Ledger composes the exact words of the ballot**, and the phone shows them before anything is signed:

   ```
   Averato ballot|<ring>|<proposal>|<version>|<member's account>|<choice>|<nonce>|<network>
   ```

   The ring is inside so a ballot cannot count in another ring; the version so it cannot count for a changed
   proposal; the network so it cannot be replayed on another chain; and a random nonce so nobody outside the ring
   can work out a choice by trying the three possibilities.
3. **The member's own wallet signs those words**, and the signature goes back. The text is valid for 15 minutes and
   can be used once. Nothing signs on the member's behalf: an agent cannot, and the phone does not.
4. The screen then shows **what was recorded for them**: their choice and when.

### 5. Changing one's mind

Until the vote closes, a member may change their ballot, the same way: new words composed by the Ledger, signed again
by them. The last ballot before closing is the one that counts.

### 6. Who can see what

- **A ballot is public only inside its ring** (GV-01): the other members can see how each member voted — when the
  proposal says so, either live or after closing — and the screen tells every member that their own vote is equally
  visible to them. **Nobody outside the ring can see any of it.**
- **The chain holds nothing readable about anyone**: after closing it holds one value per proposal per ring (§1),
  from which nobody can tell who voted, how, or even how many did.

### 7. Closing and the result

When the closing time passes, the Ledger closes the vote on the next read and the ring sees:

- the **counts** for each option, the **outcome** under the proposal's rule, how many members were registered and how
  many voted;
- **who did not vote** — recorded, and reminded;
- the **ballots**, if the proposal makes them visible after closing.

### 8. The seal, and a member's own check

At closing the Ledger writes the ring's **root** to the chain: one hash over every ballot in the record (leaves sorted
by their own hash, a lone node carried up, separate tags for leaves and nodes so one cannot pass for the other).

- **A root is not yet a seal.** The screen says **"Sealed on the chain"** only when the chain holds it in a block that
  is final. Until then it says *"Written to the chain, not yet final. Until it is, this record could still change."*
  If a reorganisation drops it, the Ledger writes the same root again from the same ballots and checks again.
- **Any member can check, without asking anyone**, that their own ballot is in what was sealed and that the record
  was not changed afterwards: the phone rebuilds the root from the ring's ballots and compares it with the chain's.
  On the test city a member did exactly that, and the two matched byte for byte.

### What voting never does

- It never touches anyone's money, electricity or credit. A member's bill, their interest-free essential credit and
  the promise that a household is never cut off are untouched by anything that happens in a vote.
- A vote is never cast for anyone, and how somebody voted never has a consequence: only not voting is recorded, and
  only reminded.
- Ring-**Group** voting — rings deciding together — does not exist yet: it needs a sealed way to combine rings'
  results that no one outside can read, which must be chosen and independently tested first (§1).

## 1. What "public" means here, settled

The owner has clarified: **a vote is public only in the context of its ring.** So the document stands as written
and there is nothing to reconcile —

> **GV-01** — There are no secret ballots; every member ballot is attributable and public **to eligible members of
> the originating Ring only**.

> **§3.3** — No cross-Ring search, shared dashboard, **public blockchain explorer** or administrative interface
> may expose the member-level choice or internal tally.

Our chain is readable by anyone who can reach a node, so **a ballot is never written to it in readable form**.
What the chain is for is integrity — nothing altered, nothing dropped, the order fixed — and what the ring's own
record is for is attributability. Two shapes do that; the first is the one being built.

### What the chain holds: one root per proposal per ring *(chosen, after a correction)*

**First attempt, and it was wrong:** one commitment per ballot, `hash(proposal, version, member, choice, nonce)`.
The nonce hides *what* a member chose — without it, three guesses per member would read a binary ballot off the
chain — but a per-member commitment still publishes **that this member voted, and when**. Against the register
that gives the world the non-voter list, which §4.3(6) keeps inside the ring, and the timing alone says a great
deal about a person. The rings session caught this before anything was built on it.

**What is built instead:** after a ballot closes, the ring writes **one value**: the root of a tree over its
ballot records. The chain then says only that this ring's record was sealed, and when.

- A **leaf** is one ballot:
  `Averato ballot|<ring>|<proposal>|<version>|<member>|<choice>|<nonce>|<network_id>`, hashed BLAKE2b-256 with a
  leaf tag. The ring is in it so a leaf cannot be replayed into another ring's tree; the network so it cannot be
  replayed onto another chain; the version because a material change requires a new vote (§3.2).
- **Leaves are sorted by their own hash**, so the root does not depend on the order a record happens to be in and
  both sides compute the same value from the same set.
- **An odd node is carried up unchanged**, never paired with itself — pairing a lone node with itself lets one
  ballot stand for two.
- **Internal nodes have their own tag**, so no pair of hashes can be passed off as a ballot.

A member verifies their own ballot with their leaf, a path of sibling hashes and the root: nothing in the path
names anybody. Any member can rebuild the whole tree from the ring-local record and compare it with the chain, so
a changed, dropped or added ballot is detectable inside the ring. Outside it, a root over five ballots and a root
over fifty are the same 32 bytes: the chain cannot be read for who voted, how, or even how many.

What this costs, stated plainly: the root says *that* the record differs, not *which* ballot differs. When it
disagrees, the ring compares records among its members — which is what the document's audit function is for
(§10.1). That is the price of putting one value on the chain instead of one per member, and it is the right
trade.

### The alternative that was rejected

Each ballot encrypted to the ring and stored on the chain as ciphertext. It keeps the ballot itself on the chain,
but needs a ring key re-issued on every admission, suspension, exit and removal (§2.1), and leaves a permanent
record that any future key leak opens retroactively — a ballot encrypted today is readable by anyone who obtains
that key in ten years. A governance record is meant to outlive its keys.

### What neither shape solves

Ring-**Group** decisions need the sealed aggregation of §3.3: each ring submits a collective choice that no one
outside can read, and only the final group result is released. That is a cryptographic mechanism the document
itself says must be "selected and independently tested" before deployment, and it does not exist in the Ledger or
here. **Ring-level voting can be built now; Ring-Group voting cannot**, and building ring-level voting first does
not prejudice the choice of mechanism later.

## 2. What the messenger did not have (all of this now exists — see §0)

Voting is not primarily a screen. Three things must exist before a screen means anything, and none is ours:

1. **A ring membership register** with admission, suspension, exit and removal, and an **eligibility cut-off per
   proposal** (§2.1). The Ledger today knows participants, consumers, agents and companies — it has no notion of a
   person being a *member of a ring*, and no register to snapshot.
2. **Proposals** with versions, options, a dossier (§7.1) and published thresholds (§6).
3. **The ballot record and tally**, ring-local, append-only, with correction history (§3.2).

Until the Ledger has those, a voting screen in the messenger would be a form with nothing behind it.

## 3. What the messenger would then do

The part that genuinely belongs here:

- **Notice**: the opening notice and at least two reminders (§4.3), and the final notice naming the consequence
  and the cure window. The messenger is the one channel that reaches a person directly, so this is its central
  job, not a detail.
- **The ballot**: the proposal text and its exact version, the options including an explicit abstention —
  abstaining is a vote and satisfies the duty (§4.1) — and the member's own signature on their choice.
- **Verification by the voter**: showing the member what was recorded, and that it matches what they chose
  (§3.2), by recomputing the commitment on the phone rather than trusting the Ledger's word. This is the same
  discipline as the signing screen: the phone reads what it is about to sign and says so in words.
- **The ring-local record**: every member's ballot, the register snapshot, the non-voter list and the tally,
  visible to eligible members of that ring and marked plainly as being so — because a person who can see their
  neighbour's vote should be told that their own is equally visible (§3 risk note).
- **The duty, honestly stated**: that the vote is mandatory, what happens if it is not cast, how much time is
  left, and how to report a technical failure that prevented voting (§4.2, §4.3.4).
- **Nothing for an agent to press.** GV-06: an agent may not vote in place of a member. No agent scope may cast,
  change or withhold a ballot, and the signing path must refuse a ballot operation presented to an agent — the
  same refusal already used where only an agent may sign for its own money, in reverse.

## 4. Mandatory voting, and the part that needs care

The duty is the document's, and the messenger must not soften it. But three of its own safeguards are
load-bearing and easy to omit in an implementation:

- **A documented outage or verified access failure triggers an alternative or an extension** (§4.3.4). A person
  whose phone was broken has not refused to vote. The messenger must make reporting that trivial, and must show
  the member that the exception was accepted or refused, with a reason.
- **Exclusion is for not voting, never for how one voted** (§4.4). A "no", an unpopular option and an explicit
  abstention all discharge the duty.
- **Exclusion must never deny emergency rescue, life-critical measures or essential survival support** (GV-10,
  §4.5), and must not confiscate what a person already owns. In this app that has a concrete meaning worth
  stating: **it must not interact with the electricity screens**. A household excluded from a ring still has its
  bill, its interest-free essential credit line and C8's promise that a household is never cut off. Any
  implementation that let a governance exclusion touch the essential-credit path would contradict both documents
  at once.

## 5. What would be asked of the Ledger *(the sketch from before it was built; the real API is in §0)*

Sketched here so the request is concrete, not so the design is settled:

| | |
|---|---|
| `GET /v1/rings/:ring/members` | the register, and this person's eligibility |
| `GET /v1/governance/proposals` | open and closed proposals, with version, options, dossier, thresholds, deadline |
| `GET /v1/governance/proposals/:id/ballots` | the ring-local record: ballots, register snapshot, non-voters, tally, correction history — refused to anyone outside the ring |
| `POST /v1/governance/ballots` | cast or correct a ballot; prepared as the member's own signed operation |
| `GET /v1/governance/proposals/:id/root` | the root the chain holds for this ring, and when it was sealed |
| `POST /v1/governance/exceptions` | report a technical failure that prevented voting, and read its outcome |

Every amount in a proposal's dossier is in kWh-e (GV-07), which is AVER's own unit, so the existing formatting
applies unchanged.

## 6. Open questions for the owner *(answered: members are verified people with AVER; the creator keeps the register; non-voters are recorded and reminded; Ring-Group voting waits)*

1. **Who is a member of a ring**, and who maintains the register? Nothing in the Ledger answers this today, and it
   is a Charter question before it is a database one.
2. **Ring-Group voting** needs the sealed-aggregation mechanism chosen and tested (§3.3). Ring-level first?
3. **Where the exclusion decision is made.** The messenger can show it; it must not be the thing that decides it.
