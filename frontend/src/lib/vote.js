// Voting in the Consumer Ring: the network half (lib/votefmt.js is the maths).
//
// The Ledger holds the ring's register and its votes (platform 0c633f4). Every
// active member votes on every proposal put to the ring, an explicit abstention
// is a vote and doing nothing is not (§4.1), and a ballot is attributable and
// visible to the other members of that ring and to nobody outside it (GV-01).
// The chain gets one root per proposal at closure and nothing else.
//
// The owner's decisions, which this must not overstate: members are verified
// people with AVER, one person one vote; companies and agents never vote; and a
// non-voter is RECORDED AND REMINDED, not suspended or excluded. So nothing here
// threatens a consequence the owner has not set.
import * as aver from './aver.js'
export * from './votefmt.js'

let served = null
const ask = async (path) => {
  if (served === false) return null
  try {
    const r = await aver.ringsRead('GET', path)
    served = true
    return r
  } catch (e) {
    // "The chain did not answer" is not "there is nothing here": a 503 must
    // reach the caller, so a person is told rather than shown emptiness.
    if (e.status === 503 || e.code === 'CHAIN_UNAVAILABLE') throw e
    if (e.status === 404 || e.code === 'not_found') return null
    if (e.status === 403 || e.code === 'not_in_register') return null
    throw e
  }
}

// The Ledger puts this member's own part under `you` and the ring's part at the
// top level. One place lifts it, so no screen has to know.
function normalise(p) {
  if (!p) return p
  const you = p.you ?? {}
  return {
    ...p,
    ballot: you.ballot ?? p.ballot ?? null,
    notice: you.notice ?? p.notice ?? null,
    in_register: you.in_register ?? p.in_register ?? true,
    my_ballot: you.ballot ?? p.ballot ?? null,     // what readBallotState() reads
  }
}

// What the ring is deciding, and what this member still owes a ballot on.
export async function votes() {
  const r = await ask('/votes')
  if (!r) return r
  const list = r.proposals ?? r.votes ?? []
  return { ...r, votes: list.map(normalise), proposals: list.map(normalise) }
}
export async function one(id) {
  const r = await ask(`/votes/${encodeURIComponent(id)}`)
  return r ? normalise(r.proposal ?? r) : r
}

// The ring itself: its name, and who created it — the person who admits and
// verifies its members.
export const ring = () => ask('/ring')

// Admitting a person. `verification` is the creator's own account of HOW they
// checked that this person is real, and it is written into the register beside
// them, so it must be what the creator actually did and not a tick-box.
// Renaming the ring: its creator's own session. The city's number never changes;
// only the name its creator chose does, and the Ledger keeps every earlier one.
export const rename = (name) => aver.ringsRead('POST', '/ring/name', { name })

export async function admit(who, verification) {
  const id = String(who ?? '').trim()
  const body = /^ak_[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(id)
    ? { account: id, verification }
    : { participant_id: id, verification }
  return aver.ringsRead('POST', '/ring/members', body)
}
export async function setMemberState(participantId, state, reason) {
  return aver.ringsRead('POST', '/ring/members/state', { participant_id: participantId, state, reason })
}

// Who is in the ring. A member may read it; everyone else is refused.
export const members = () => ask('/ring/members')

// Casting is two steps, because the ballot's words are the Ledger's to compose
// and the signature is the person's alone. First the Ledger says exactly what
// will be signed; then the person's own wallet signs those bytes and the
// signature goes back. Nothing signs on the person's behalf (GV-06).
export async function cast(id, choice, confirm) {
  const asked = await aver.ringsRead('POST', `/votes/${encodeURIComponent(id)}/ballot`, { choice })
  const { nonce, text } = asked
  if (!text || !nonce) throw Object.assign(new Error('no_ballot_text'), { code: 'no_ballot_text' })
  // The person reads the exact words before signing them, as for every other
  // signature in this app. The text is the leaf the chain's root is built from,
  // so lib/votefmt.js can check it against what the Ledger says it recorded.
  if (confirm && !(await confirm(text, null))) throw Object.assign(new Error('cancelled'), { code: 'cancelled' })
  const signature = await aver.signAccountText(text)
  return aver.ringsRead('POST', `/votes/${encodeURIComponent(id)}/ballot/sign`, { nonce, signature })
}

// Everything a screen needs about one proposal, with the record and the chain
// checked against each other where both exist.
export async function mine(id) {
  const p = await one(id)
  if (!p) return null
  const closes = p.closes_at ? Date.parse(p.closes_at) : null
  const ballots = p.ballots ?? null                 // after closure, or live if the proposal says so
  const result = p.result ?? null
  return {
    id: p.proposal_id ?? id,
    ring: p.ring ?? 'AVER',
    title: p.title ?? null,
    body: p.body ?? null,
    version: String(p.version ?? '1'),
    options: p.options ?? ['approve', 'reject', 'abstain'],
    rule: p.rule ?? null,
    closes,
    closed: p.closed === true || (closes !== null && Date.now() > closes),
    msLeft: closes === null ? null : closes - Date.now(),
    inRegister: p.in_register !== false,
    state: p.state ?? null,
    notice: p.notice ?? null,                       // opening | reminder_1 | reminder_2 | final
    mine: p.ballot ?? null,                         // this member's own, with its text and nonce
    voted: !!p.ballot,
    ballots,                                        // every member's, when the ring may see them
    visible: p.ballots_visible ?? 'after_close',
    result,
    root: p.root ?? null,
    // Whether the chain actually holds this ring's record: "none" (nothing
    // written), "pending" (written but its block is not finalized, or being
    // written again after a reorganisation dropped it), "final". A root on the
    // screen is not the same as a sealed record, and the difference matters for
    // a governance record more than for a payment.
    seal: p.seal ?? (p.root ? 'pending' : 'none'),
    anchorTx: p.anchor_tx ?? null,
    network: p.network_id ?? null,
  }
}

// Does the ballot the Ledger says it recorded for this member actually hash into
// the root the chain holds? The phone checks rather than believes (§3.2).
export function verifyMine(p, votefmt) {
  if (!p?.root || !p?.mine?.text) return null
  const leaf = votefmt.leafOfText(p.mine.text)
  if (!p.ballots) return { leaf, checked: false, why: 'the_ring_record_is_not_visible_yet' }
  const leaves = p.ballots.map((b) => votefmt.leafOfText(b.text))
  if (!leaves.includes(leaf)) return { leaf, ok: false, why: 'your_ballot_is_not_in_the_record' }
  const path = votefmt.pathTo(leaves, leaf)
  return { leaf, ok: votefmt.provesInclusion(leaf, path, p.root), path }
}
