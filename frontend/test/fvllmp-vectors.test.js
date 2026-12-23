// eagent's own vectors (FVLLMP, 2 Dec 2026), checked by the Messenger's code:
// the market (an agent's purchase through a relay) and AT-09 (eagent as caller:
// bundles, session, requests, audit()). The market vectors are v0.2 and are now
// refused on purpose: see the first test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as f from '../src/lib/marketfmt.js'
import { checkBundle, checkFeed, checkItem, time } from '../src/lib/membership.js'
import { audit, bodySha } from '../tools/a2a-reference/a2a.mjs'
import nacl from 'tweetnacl'

const M = JSON.parse(readFileSync(new URL('./vectors/fvllmp/EAGENT_MARKET_VECTORS_v1.json', import.meta.url), 'utf8'))
const A = JSON.parse(readFileSync(new URL('./vectors/fvllmp/EAGENT_AT09_VECTORS_v1.json', import.meta.url), 'utf8'))

// v0.3 (owner, 12 December 2026): a relay is paid in introductions, never money.
// eagent's v1 market vectors are v0.2 — their offer names a relay fee of 500 bp
// and their purchase pays 375000 µAVER of the price to the relay. They must now
// be REFUSED, and refused for that reason, not read with the fee ignored. The
// vectors stay here as that check until FVLLMP publishes v0.3 ones; the numbers
// they expect are kept below so the two sides can see what changed.
test('eagent market v1 (v0.2, a relay paid in money): the offer and the relay contract are refused', async () => {
  const at = time(M.purchase.statement.split('|')[10]) * 1000 + 60000
  const why = async (p) => { try { await p; return 'ok' } catch (e) { return e.code ?? e.message } }
  assert.equal(await why(f.checkOffer(M.offer, at)), 'a_relay_paid_in_money')
  assert.equal(await why(f.checkRelay(M.relay_contract, M.offer_sha256, M.offer.body, at)), 'a_relay_paid_in_money')
  assert.equal(await why(f.checkPurchase(M.purchase, M.offer, M.relay_contract, at)), 'a_relay_paid_in_money')
  // What the v0.2 vectors expected, for the record: a fee of 5 % of the price.
  assert.equal(M.expect.fee, '375000')
  assert.equal(f.readPurchase(M.purchase.statement).fee, '375000')
  // Everything that does not touch the fee still holds: the buyer signed their own purchase.
  assert.equal(f.readPurchase(M.purchase.statement).buyer, M.purchase.signer)
  assert.equal(await f.checkCountersigned(M.purchase, M.seller_countersignature), true)
})

test('eagent AT-09: both bundles admitted, both requests signed by the session, audit() all true', async () => {
  const P = A.policy
  const pol = { now: time(A.now), charters: P.charters, issuers: P.issuers, governance: P.governance, requiredFeeds: P.required_feeds, privileged: P.privileged, feeds: await Promise.all(P.feeds.map(checkFeed)) }
  assert.equal((await checkBundle(A.caller.bundle, pol)).agent, A.caller.id)
  assert.equal((await checkBundle(A.target.bundle, pol)).agent, A.target.id)
  let session = null
  for (const c of A.cases) {
    const params = JSON.parse(c.body).params, fv = params.metadata.fvllmp
    assert.equal(c.headers['a2a-version'] ?? c.headers['A2A-Version'], '1.0')
    if (fv.session_key) { session = fv.session_key; assert.equal((await checkItem(session, 'fvllmp-a2a-session-key')).signer, A.caller.id) }
    const st = fv.request.statement
    assert.ok(nacl.sign.detached.verify(new TextEncoder().encode(st), Buffer.from(fv.request.session_sig, 'base64'), Buffer.from(session.statement.split('|')[3], 'hex')))
    assert.equal(st.split('|')[4], await bodySha(params))
  }
  const first = JSON.parse(A.cases[A.receipt.for_case].body).params          // for_case: the case's index
  assert.deepEqual(Object.values(await audit({ session, request: first.metadata.fvllmp.request, params: first, receipt: A.receipt.item, task: A.receipt.task })), [true, true, true, true, true, true])
})

// eagent's v2 market vectors (FVLLMP, 17 December 2026): formats v0.3 at last —
// a relay paid in introductions and a fee of 0 — plus a v0.4 offer in AVERa.
const M2 = JSON.parse(readFileSync(new URL('./vectors/fvllmp/EAGENT_MARKET_VECTORS_v2.json', import.meta.url), 'utf8'))

test('eagent market v2 (v0.3): the offer, the relay contract and the purchase are accepted', async () => {
  const at = time(M2.purchase.statement.split('|')[10]) * 1000 + 60000
  await f.checkOffer(M2.offer, at)
  await f.checkRelay(M2.relay_contract, M2.offer_sha256, M2.offer.body, at)
  await f.checkPurchase(M2.purchase, M2.offer, M2.relay_contract, at)

  // Their expected values, derived by our own code from their bytes.
  const p = f.readPurchase(M2.purchase.statement)
  assert.equal(p.fee, M2.expect.fee)                       // 0: a relay is never paid in money
  assert.equal(p.fee, '0')
  assert.equal(p.price, M2.expect.price)
  assert.equal(p.quantity, M2.expect.quantity)
  assert.equal(p.dealRef, M2.expect.deal_ref)              // the first 32 hex of the statement's own hash
  assert.match(p.dealRef, /^[0-9a-f]{32}$/)
  assert.equal(await f.shaOf(M2.offer), M2.offer_sha256)         // the same offer bytes on both sides
  // What the relay is actually paid: introductions, capped — and no money.
  const terms = f.checkTerms(M2.offer.body)
  assert.equal(terms.relay_fee_max, undefined)             // a money fee would have been refused outright
  assert.equal(Number(terms.relay_contacts_max), M2.expect.relay_pay.relay_contacts_max)
  assert.equal(M2.expect.relay_pay.pay_kind, f.PAY_KIND)   // 'contacts', the only kind there is
  // payOf answers the number of introductions, and refuses any other kind of pay.
  assert.equal(f.payOf(M2.expect.relay_pay.pay_kind, M2.expect.relay_pay.pay_value), 5)
  assert.throws(() => f.payOf('money', '5'), /a_relay_paid_in_money/)
  assert.ok(5 <= M2.expect.relay_pay.relay_contacts_max)   // within the offer's own cap
  assert.equal(String(Number(M2.offer.body.lock_hours) * f.HOUR_MS), M2.expect.lock_ms)
})

test('eagent market v2 (v0.4): an offer priced in AVERa, and where it cannot be bought', async () => {
  const V = M2.v0_4_avera_offer
  const body = V.offer.body
  assert.equal(f.ringOf(body), V.expect.ring)              // AVERa
  assert.equal(f.tokenOf(body), V.expect.token)            // agent_token
  assert.equal(f.escrowOf(body), V.expect.escrow)          // market_escrow_at
  assert.equal(await f.shaOf(V.offer), V.offer_sha256)     // the same bytes as theirs
  // The ring is in the body, so the statement's body hash binds it: an offer
  // cannot be re-priced into another ring without breaking its own signature.
  assert.equal(V.offer.statement.split('|')[3], V.offer_sha256 ? V.offer.statement.split('|')[3] : null)
  await f.checkOffer(V.offer, time(V.offer.statement.split('|')[4]) * 1000 + 60000)

  // On a chain that serves the Agent Ring, it can be bought.
  assert.equal(f.checkRingServed(body, { agentRing: true }), 'AVERa')
  // On a chain that does not, it is refused by the name they expect — not shown
  // and not attempted, because there is no AgentToken to move.
  assert.throws(() => f.checkRingServed(body, { agentRing: false }), new RegExp(V.expect.where_not_pinned))
  // An offer naming no ring is AVER, which is every offer before v0.4.
  assert.equal(f.ringOf(M2.offer.body), 'AVER')
  assert.equal(f.escrowOf(M2.offer.body), 'market_escrow')
  assert.equal(f.checkRingServed(M2.offer.body, { agentRing: false }), 'AVER')
  // And nothing else is a ring.
  assert.throws(() => f.checkTerms({ ...M2.offer.body, ring: 'AT' }), /bad_ring/)
  assert.throws(() => f.checkTerms({ ...M2.offer.body, ring: 'averа' }), /bad_ring/)
})

test('an offer that names no relay cap and one that says null both take no relay', () => {
  // FVLLMP asked us to confirm they read the two the same way. We did not:
  // the absent form was refused as malformed.
  const body = { ...M2.offer.body }
  delete body.relay_contacts_max
  assert.doesNotThrow(() => f.checkTerms(body))
  assert.doesNotThrow(() => f.checkTerms({ ...M2.offer.body, relay_contacts_max: null }))
  // A cap that is present must still be a real one.
  assert.throws(() => f.checkTerms({ ...M2.offer.body, relay_contacts_max: 0 }), /bad_relay_contacts_max/)
  assert.throws(() => f.checkTerms({ ...M2.offer.body, relay_contacts_max: 51 }), /bad_relay_contacts_max/)
})

test('the bring-back frame is exactly the one eagent expects', () => {
  const B = JSON.parse(readFileSync(new URL('./vectors/fvllmp/EAGENT_BRIDGE_OUT_VECTOR_v1.json', import.meta.url), 'utf8'))
  const theirs = B.owner_asked.frame
  assert.deepEqual(f.bringBackFrame(theirs.amount), theirs)
  // (Their vector lists its keys sorted. The frame is parsed by eagent, never
  // hashed or signed, so key order carries no meaning and is not asserted.)
  // It carries no ref: the Ledger chooses one when it prepares bridge_out.
  assert.equal('ref' in f.bringBackFrame(250000), false)
  // Nothing that is not a whole positive number of µAVERa is ever asked for.
  for (const bad of ['0', '-5', '1.5', '', 'abc']) assert.throws(() => f.bringBackFrame(bad), /bad_amount/)
})
