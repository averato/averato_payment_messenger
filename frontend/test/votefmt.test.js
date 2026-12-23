// What the chain holds for a ring's ballot, and the vectors both sides must
// agree on before anything is built on it.
//
// One root per proposal per ring, written after closure. Per-member commitments
// were the first design and were wrong: a nonce hides WHAT a member chose, but a
// commitment naming the member publishes that they voted and when — so the world
// could read who voted and, against the register, who did not, which §4.3(6)
// keeps inside the ring.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as v from '../src/lib/votefmt.js'

const NONCE = '9f1c3e5a7b2d4f6089ace13579bdf02468ace13579bdf02468ace13579bdf024'
const ballot = (member, choice) => ({
  ring: 'ring-varna-1', proposal: 'prop-2026-12-14-0001', version: '3',
  member, choice, nonce: NONCE, network: 'ae_dev',
})
const MINE = ballot('ak_2a1j2Mk9YSmC1gioUq4PWRm3bsv887MbuRVwyv4KaUGoR1eiKi', 'approve')
const RING = [MINE, ballot('ak_two', 'reject'), ballot('ak_three', 'abstain'),
              ballot('ak_four', 'approve'), ballot('ak_five', 'reject')]

test('the leaf: the bytes both sides hash', () => {
  assert.equal(v.ballotText(MINE),
    'Averato ballot|ring-varna-1|prop-2026-12-14-0001|3'
    + '|ak_2a1j2Mk9YSmC1gioUq4PWRm3bsv887MbuRVwyv4KaUGoR1eiKi|approve'
    + `|${NONCE}|ae_dev`)
  assert.equal(v.leaf(MINE), 'bd5ab03de8474a47575b00a58c39bfc34b27c59196df29d871db349c74f74313')
  // Fixed vectors, so the Ledger and this phone can check the same bytes.
  assert.equal(v.root(RING), '14b2c2863f4f7a5f45746bdeefde3fb78b7652e4d726bf93a1b9574ac740f83f')
})

test('every field a ballot means something by is inside its leaf', () => {
  const l = v.leaf(MINE)
  assert.notEqual(l, v.leaf({ ...MINE, version: '4' }))      // a material change needs a new vote (§3.2)
  assert.notEqual(l, v.leaf({ ...MINE, member: 'ak_other' })) // ballots are attributable (GV-01)
  assert.notEqual(l, v.leaf({ ...MINE, choice: 'reject' }))
  assert.notEqual(l, v.leaf({ ...MINE, network: 'aver' }))    // not replayable onto another chain
  assert.notEqual(l, v.leaf({ ...MINE, ring: 'ring-other' })) // nor into another ring's tree
})

test('a member proves their own ballot is in the sealed record', () => {
  const r = v.root(RING)
  const path = v.pathTo(RING, MINE)
  assert.equal(path.length, 3)
  assert.equal(v.provesInclusion(MINE, path, r), true)
  // Nothing in the path names anybody: it is sibling hashes and a side.
  for (const step of path) {
    assert.match(step.hash, /^[0-9a-f]{64}$/)
    assert.ok(step.side === 'left' || step.side === 'right')
  }
  // A ballot that was never in the record cannot be proved into it.
  assert.equal(v.pathTo(RING, ballot('ak_nobody', 'approve')), null)
  assert.equal(v.provesInclusion(ballot('ak_nobody', 'approve'), path, r), false)
  // And a member whose recorded choice was changed sees it at once.
  const changed = { ...MINE, choice: 'reject' }
  assert.equal(v.provesInclusion(changed, path, r), false)
})

test('a changed, dropped or added ballot breaks the root', () => {
  const r = v.root(RING)
  assert.equal(v.auditRing(RING, r).ok, true)
  // Somebody else's choice rewritten.
  assert.equal(v.auditRing([ballot('ak_two', 'approve'), ...RING.slice(1)], r).ok, false)
  // A ballot quietly dropped from the record.
  assert.equal(v.auditRing(RING.slice(1), r).ok, false)
  // A ballot that nobody cast added to it.
  assert.equal(v.auditRing([...RING, ballot('ak_six', 'approve')], r).ok, false)
  // An empty record has no root at all, so it cannot pass as a sealed one.
  assert.equal(v.root([]), null)
  assert.equal(v.auditRing([], r).ok, false)
})

test('the root does not depend on the order the record came in', () => {
  const r = v.root(RING)
  const shuffled = [RING[3], RING[0], RING[4], RING[2], RING[1]]
  assert.equal(v.root(shuffled), r)
})

test('an odd ballot is carried up, not paired with itself', () => {
  // Pairing a lone node with itself lets one ballot stand for two, which is how
  // several Merkle implementations have been attacked.
  const three = RING.slice(0, 3)
  const r = v.root(three)
  assert.equal(v.provesInclusion(three[2], v.pathTo(three, three[2]), r), true)
  // A record of the same ballot twice is not the same as three distinct ones.
  assert.notEqual(v.root([three[0], three[1], three[1]]), r)
})

test('what the chain reveals, which is nothing about people', () => {
  // The root of five ballots and the root of five other ballots are the same
  // size and shape: the chain cannot be read for who voted, how they voted, or
  // even how many did, because a root of 5 and a root of 50 look identical.
  const other = ['a', 'b', 'c', 'd', 'e'].map((m) => ballot(`ak_${m}`, 'abstain'))
  assert.match(v.root(RING), /^[0-9a-f]{64}$/)
  assert.match(v.root(other), /^[0-9a-f]{64}$/)
  assert.notEqual(v.root(RING), v.root(other))
  assert.equal(v.root(RING).length, v.root(other.slice(0, 2)).length)
})

test('an abstention is a vote, and nonsense is not', () => {
  assert.match(v.ballotText({ ...MINE, choice: 'abstain' }), /\|abstain\|/)   // §4.1
  assert.match(v.ballotText({ ...MINE, choice: ['b', 'a', 'c'] }), /\|rank:b,a,c\|/)
  assert.throws(() => v.ballotText({ ...MINE, choice: 'maybe' }), /bad_choice/)
  assert.throws(() => v.ballotText({ ...MINE, choice: [] }), /bad_choice/)
  // Nothing may smuggle a separator into a field and change what the text says.
  assert.throws(() => v.ballotText({ ...MINE, member: 'ak_x|approve' }), /bad_member/)
  assert.throws(() => v.ballotText({ ...MINE, ring: 'a|b' }), /bad_ring/)
  assert.throws(() => v.ballotText({ ...MINE, version: '' }), /bad_version/)
})

test('a member checks their ballot against record and chain at once', () => {
  const r = v.root(RING)
  assert.equal(v.checkMine(MINE, RING, r).ok, true)
  assert.equal(v.checkMine({ ...MINE, choice: 'reject' }, RING, r).why, 'your_ballot_is_not_in_the_record')
  assert.equal(v.checkMine(MINE, RING, '00'.repeat(32)).why, 'the_record_does_not_match_the_chain')
  assert.equal(v.checkMine(null, RING, r).ok, false)
})

test('what the duty looks like to a person', () => {
  const now = Date.UTC(2026, 11, 14, 12, 0, 0)
  const open = v.readBallotState({
    proposal_id: 'p1', version: '1',
    closes_at: new Date(now + 3600e3).toISOString(),
    cure_until: new Date(now + 7200e3).toISOString(),
    consequence: 'suspension then exclusion from this ring',
  }, now)
  assert.equal(open.voted, false)
  assert.equal(open.msLeft, 3600e3)
  assert.equal(open.closed, false)
  const curing = v.readBallotState({ proposal_id: 'p1', version: '1',
    closes_at: new Date(now - 1000).toISOString(), cure_until: new Date(now + 1000).toISOString() }, now)
  assert.equal(curing.inCure, true)        // the last chance before a non-voter is recorded (§4.3.3)
  assert.equal(curing.closed, false)
  // An accepted exception moves the deadline; it does not waive the duty (§4.3.4).
  const excepted = v.readBallotState({ proposal_id: 'p1', version: '1', exception: { state: 'accepted', reason: 'outage' } }, now)
  assert.equal(excepted.exception.state, 'accepted')
  assert.equal(v.readBallotState(null), null)
})

test("a ring's two names: the city's number and its creator's name", () => {
  const live = { id: 'AR-1', number: 1, title: 'Averato Ring 1', name: 'Averato Developers Ring',
    names: [{ name: 'Averato Consumer Ring', from: 1 }, { name: 'Averato Developers Ring', from: 2 }] }
  assert.equal(v.ringLabel(live), 'Averato Developers Ring · Averato Ring 1 (AR-1)')
  // A test ring cannot pass for a real one: its id says so.
  assert.equal(v.ringLabel({ ...live, id: 'ART-1' }), 'Averato Developers Ring · Averato Ring 1 (ART-1)')
  // A Ledger from before the numbering sends only a name, and that still reads.
  assert.equal(v.ringLabel({ name: 'Test city Consumer Ring' }), 'Test city Consumer Ring')
  assert.equal(v.ringLabel(null), null)
  // Earlier names, newest first, without the current one.
  assert.deepEqual(v.formerNames(live).map((x) => x.name), ['Averato Consumer Ring'])
  assert.deepEqual(v.formerNames({ name: 'x' }), [])
})

test("a new name is checked before it is sent, by the Ledger's own rules", () => {
  assert.equal(v.checkRingName('Varna Neighbours'), null)
  assert.equal(v.checkRingName('Съседи от Варна'), null)          // any script
  assert.equal(v.checkRingName('Ring-7'), null)
  assert.equal(v.checkRingName('ab'), 'bad_name')                  // too short
  assert.equal(v.checkRingName('x'.repeat(41)), 'bad_name')
  assert.equal(v.checkRingName(' leading'), 'bad_name')
  assert.equal(v.checkRingName('no_underscores'), 'bad_name')
  assert.equal(v.checkRingName('Averato Friends'), 'reserved_name')
  assert.equal(v.checkRingName('Official Ring'), 'reserved_name')
  assert.equal(v.checkRingName('Община Варна'), 'reserved_name')
  assert.match(v.memberRefusal('renamed_lately'), /once in 30 days/)
})
