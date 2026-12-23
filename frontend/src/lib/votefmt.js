// What the chain holds for a ring's ballot, so that nothing can be altered or
// dropped, while the ballot itself stays inside its ring (GV-01, §3.3 of
// Averato_Democratic_Governance_Public_Mandatory_Voting v0.1.1).
//
// ONE VALUE PER PROPOSAL PER RING: the root of a tree over the ring's ballot
// records, written after the ballot closes. The chain then says only that this
// ring's record was sealed, and when.
//
// It was per-member commitments first, and that was wrong: a nonce hides WHAT a
// member chose, but a commitment naming the member still publishes that they
// voted and at what time — so the whole world could read who voted, when, and
// by subtraction from the register who did not. §4.3(6) keeps the non-voter
// list inside the ring, and the timing alone says a great deal. The rings
// session caught it before anything was built on it.
//
// A member verifies their own ballot inside the ring: their leaf, a path of
// sibling hashes, and the root the chain holds. Any member can rebuild the whole
// tree from the ring-local record and compare it with the chain, so a
// substituted, dropped or added ballot is detectable by any member — and nobody
// outside the ring learns a choice, a name, or even how many people voted.
//
// THE NONCE IS NOT DECORATION. A binary ballot has three possible choices, so a
// commitment over (proposal, version, member, choice) alone could be brute-forced
// by anyone who sees the chain: three guesses per member. The nonce makes that
// impossible from outside while leaving it trivial inside, because the nonce is
// part of the ring-local record that members can already read.
//
// The format is a proposal to the rings session, in the shape its own voucher
// text uses, and the vectors in test/votefmt.test.js are there for both sides to
// check the same bytes before anything is built on it.
//
// BLAKE2b-256, as the rest of this app and the chain use. It was briefly
// changed to SHA-256 because the messenger's own Erlang server cannot compute
// BLAKE2b-256 (OTP gives 512 only, and a truncated 512 is a different hash) —
// but the ring-local record and the sealing live in the Ledger, which already
// computes this and has verified it against a real chain, so there is no second
// implementation to keep in step and no reason to move.
import { blake2b } from '@noble/hashes/blake2.js'

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')

// Approve, reject, or an explicit abstention — which is a vote and discharges
// the duty to participate (§4.1), unlike doing nothing. A ranked ballot is the
// option ids in the member's order, so the text says what was actually chosen.
export const CHOICES = ['approve', 'reject', 'abstain']
export function choiceText(choice) {
  if (typeof choice === 'string') {
    if (!CHOICES.includes(choice)) throw new Error('bad_choice')
    return choice
  }
  if (Array.isArray(choice)) {
    if (choice.length === 0) throw new Error('bad_choice')
    if (choice.some((o) => typeof o !== 'string' || o.includes(',') || o.includes('|'))) throw new Error('bad_choice')
    return `rank:${choice.join(',')}`
  }
  throw new Error('bad_choice')
}

// The exact bytes both sides hash. Every field that a ballot's meaning depends
// on is in it: the proposal AND its version, because a material change requires
// a new vote (§3.2); the member, because ballots are attributable (GV-01); and
// the network, so a ballot cannot be replayed onto another chain.
export function ballotText({ ring, proposal, version, member, choice, nonce, network }) {
  for (const [name, v] of Object.entries({ ring, proposal, version, member, nonce, network })) {
    if (typeof v !== 'string' || v === '' || v.includes('|')) throw new Error(`bad_${name}`)
  }
  return `Averato ballot|${ring}|${proposal}|${version}|${member}|${choiceText(choice)}|${nonce}|${network}`
}

// A leaf: one ballot, hashed with its own domain tag so that no internal node
// of the tree can ever be mistaken for a ballot (a tree without separated tags
// lets a crafted pair of hashes stand in for a leaf).
const H = (b) => blake2b(b, { dkLen: 32 })
const cat = (...p) => { const o = []; for (const x of p) for (const b of x) o.push(b); return Uint8Array.from(o) }
export function leaf(ballot, hash = H) {
  return hex(hash(cat([0x00], new TextEncoder().encode(ballotText(ballot)))))
}
const pair = (a, b, hash = H) => hex(hash(cat([0x01], unhex(a), unhex(b))))
const unhex = (h) => Uint8Array.from(String(h).match(/../g).map((p) => parseInt(p, 16)))

// A leaf from the text the Ledger composed. The phone does not rebuild the
// words — it hashes exactly what it was shown and signed, which is the only way
// the check means anything.
export function leafOfText(text, hash = H) {
  return hex(hash(cat([0x00], new TextEncoder().encode(String(text)))))
}

// The root over a ring's ballots for one proposal. Leaves are sorted by their
// own hash, so the root does not depend on the order a record happens to be in
// and both sides compute the same value from the same set. An odd node is
// carried up unchanged rather than paired with itself, which would let one
// ballot stand for two.
export function root(ballots, hash = H) {
  let level = (ballots ?? []).map((b) => (typeof b === 'string' ? b : leaf(b, hash))).sort()
  if (level.length === 0) return null
  while (level.length > 1) {
    const next = []
    for (let i = 0; i < level.length; i += 2) {
      next.push(i + 1 < level.length ? pair(level[i], level[i + 1], hash) : level[i])
    }
    level = next
  }
  return level[0]
}

// The path a member needs to prove their own ballot is in the sealed record,
// and the check that it is. The path is sibling hashes from the leaf upwards;
// nothing in it names anybody.
export function pathTo(ballots, mine, hash = H) {
  let level = (ballots ?? []).map((b) => (typeof b === 'string' ? b : leaf(b, hash))).sort()
  let want = typeof mine === 'string' ? mine : leaf(mine, hash)
  if (!level.includes(want)) return null
  const path = []
  while (level.length > 1) {
    const next = []
    for (let i = 0; i < level.length; i += 2) {
      const l = level[i], r = i + 1 < level.length ? level[i + 1] : null
      const up = r === null ? l : pair(l, r, hash)
      if (want === l && r !== null) path.push({ side: 'right', hash: r })
      else if (want === r) path.push({ side: 'left', hash: l })
      if (want === l || want === r) want = up
      next.push(up)
    }
    level = next
  }
  return path
}
export function provesInclusion(mine, path, inRoot, hash = H) {
  if (!inRoot) return false
  let h = typeof mine === 'string' ? mine : leaf(mine, hash)
  for (const step of path ?? []) {
    h = step.side === 'left' ? pair(step.hash, h, hash) : pair(h, step.hash, hash)
  }
  return h === String(inRoot).toLowerCase()
}

// A member checking their own ballot inside the ring: the record says what it
// recorded, and the chain's root says the record was not changed afterwards.
// This recomputes both here rather than believing either (§3.2).
export function checkMine(row, ballots, inRoot, hash = H) {
  if (!row || !inRoot) return { ok: false, why: 'nothing_to_check' }
  let mine
  try { mine = leaf(row, hash) } catch (e) { return { ok: false, why: e.message } }
  const path = pathTo(ballots, mine, hash)
  if (path === null) return { ok: false, why: 'your_ballot_is_not_in_the_record' }
  if (!provesInclusion(mine, path, inRoot, hash)) return { ok: false, why: 'the_record_does_not_match_the_chain' }
  return { ok: true, leaf: mine, path }
}

// The whole ring record against the chain's root: either the record is exactly
// what was sealed, or it is not, and a member can tell which without asking
// anybody. It cannot say WHICH ballot differs — that is the price of putting one
// value on the chain instead of one per member — so when it disagrees the ring
// compares records with each other, which the document's audit function exists
// for (§10.1).
export function auditRing(ballots, inRoot, hash = H) {
  const built = root(ballots, hash)
  return {
    counted: (ballots ?? []).length,
    root: built,
    ok: built !== null && inRoot !== null && built === String(inRoot).toLowerCase(),
  }
}

// A ring is the community its creator invites, with two names (platform
// cc5f17f): a permanent number from the city — "Averato Ring 1", AR-1 on live
// and ART-1 on a test chain, so a test ring is never taken for a real one —
// and a name its creator chooses, which may change, every earlier one kept.
// Shown together, the chosen name first: "Averato Developers Ring · Averato
// Ring 1 (AR-1)". A Ledger from before the numbering sends only a name, and
// that still reads.
export function ringLabel(r) {
  if (!r) return null
  const official = r.title && r.id ? `${r.title} (${r.id})` : (r.title ?? r.id ?? null)
  if (r.name && official) return `${r.name} · ${official}`
  return r.name ?? official ?? null
}
// Its earlier names, newest first, without the one it has now.
export function formerNames(r) {
  const all = Array.isArray(r?.names) ? r.names.filter((x) => x && typeof x.name === 'string') : []
  return all.filter((x) => x.name !== r.name).reverse()
}
// The rules a new name must meet before it is even sent, as the Ledger states
// them, so a person is told at once rather than after a round trip.
export function checkRingName(name) {
  const n = String(name ?? '')
  if (n !== n.trim() || n.length < 3 || n.length > 40 || !/^[\p{L}\p{N} -]+$/u.test(n)) return 'bad_name'
  if (/averato|official|bank|state|government|municipality|община|държава|банка|официал/i.test(n)) return 'reserved_name'
  return null
}

// Why the Ledger refused something about a ring's membership, in words that say
// what it means rather than what the status code was.
export const MEMBER_REFUSALS = {
  // The owner's decision: a ring's creator is fixed for as long as the ring
  // exists, because the creator is who vouches for every member in it.
  creator_fixed: 'The person who created this ring cannot be removed from it.',
  not_the_creator: 'Only the person who created this ring can admit or suspend its members.',
  already_a_member: 'They are already in this ring.',
  not_a_member: 'They are not in this ring.',
  // Renaming the ring (POST /ring/name):
  bad_name: 'A name is 3 to 40 letters, digits, spaces or hyphens, with no space at either end.',
  reserved_name: 'That name is kept for the platform: a name with Averato, official, bank, state, government or municipality in it cannot be chosen.',
  renamed_lately: 'A ring can be renamed once in 30 days.',
  name_taken: 'Another ring in the city already has that name.',
}
export const memberRefusal = (code) => MEMBER_REFUSALS[code] ?? null

// Who still has to vote, and how long they have. Doing nothing is not a vote
// (§4.1), so this is what the duty actually looks like to a person.
export function readBallotState(p, now = Date.now()) {
  if (!p) return null
  const closes = p.closes_at ? Date.parse(p.closes_at) : null
  const cure = p.cure_until ? Date.parse(p.cure_until) : null
  return {
    proposal: p.proposal_id ?? null,
    version: p.version ?? null,
    closes, cure,
    // An exception the ring accepted for this member: an outage, a verified
    // access failure or incapacity (§4.3.4). It does not waive the duty; it
    // moves the deadline or opens another way to vote.
    exception: p.exception ?? null,
    mine: p.my_ballot ?? null,                     // the member's own recorded ballot
    voted: !!p.my_ballot,
    // The consequence is the Charter's, not this screen's: it is shown, never
    // decided here (§4.4, GV-03).
    consequence: p.consequence ?? null,
    msLeft: closes === null ? null : closes - now,
    inCure: closes !== null && cure !== null && now > closes && now <= cure,
    closed: closes !== null && now > (cure ?? closes),
  }
}
