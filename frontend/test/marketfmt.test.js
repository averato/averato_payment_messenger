// The marketplace's statements (lib/marketfmt.js; MARKET_FORMATS_v0.3.md), with
// real hybrid signatures from the test-only fixture keys. v0.3: a relay is paid
// in introductions, never in money, so no statement carries a fee.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/lib/marketfmt.js'
import { key, signer } from './membership-fixture.mjs'

const SELLER_AK = 'ak_2a1j2Mk9YSmC1gioUq4PWRm3bsv887MbuRVwyv4KaUGoR1eiKi'
const RELAY_AK = 'ak_11111111111111111111111111111111273Yts'
const terms = (o = {}) => ({ title: 'Bread, 1 kg', category: 'food', charter_categories: [], price: '2500000', quantity: 20, delivery: 'pick-up',
                              relay_contacts_max: 8, seller_account: SELLER_AK, lock_hours: 336, ...o })
const people = async () => {
  const [S, R, B] = [await key('market seller'), await key('market relay'), await key('market buyer')]
  return { S, R, B, s: signer(S), r: signer(R), b: signer(B) }
}
const code = async (p) => { try { await p; return 'ok' } catch (e) { return e.code ?? e.message } }

test('the relay\'s pay is a count of introductions; money in any form is refused', () => {
  assert.equal(m.payOf('contacts', '5'), 5)
  assert.throws(() => m.payOf('bp', '500'), /a_relay_paid_in_money/)        // v0.2: a share of the sale
  assert.throws(() => m.payOf('fixed', '200000'), /a_relay_paid_in_money/)  // v0.2: µAVER per purchase
  assert.throws(() => m.payOf('contacts', '0'), /bad_relay_contacts/)
  assert.throws(() => m.payOf('contacts', '51'), /bad_relay_contacts/)
  assert.throws(() => m.payOf('contacts', '1.5'), /bad_relay_contacts/)
  // An offer that still names a fee is a v0.2 offer: refused, never read as a count.
  assert.throws(() => m.checkTerms(terms({ relay_fee_max: { kind: 'bp', value: '800' } })), /a_relay_paid_in_money/)
  assert.throws(() => m.checkTerms(terms({ relay_contacts_max: 0 })), /bad_relay_contacts_max/)
})

test('an offer: signed by its seller, its terms checked, its dates', async () => {
  const { S, s, B, b } = await people()
  const o = await m.makeOffer(s, S.id, terms())
  const c = await m.checkOffer(o)
  assert.equal(c.seller, S.id)
  assert.equal(c.terms.price, '2500000')
  // Its terms changed after signing; signed by someone else; past its date.
  assert.equal(await code(m.checkOffer({ ...o, body: { ...o.body, price: '1' } })), 'body_does_not_match')
  assert.equal(await code(m.checkOffer(await b(o.statement, o.body))), 'not_signed_by_the_seller')
  assert.equal(await code(m.checkOffer(o, Date.now() + 15 * 86400000)), 'expired')
  // A field left undefined (no details given) is left out, not refused.
  assert.equal((await m.makeOffer(s, S.id, terms({ description: undefined }))).body.description, undefined)
  await assert.rejects(m.makeOffer(s, S.id, terms({ lock_hours: 2000 })), /bad_lock_hours/)
  await assert.rejects(m.makeOffer(s, S.id, terms({ seller_account: 'nope' })), /bad_seller_account/)
  await assert.rejects(m.makeOffer(s, S.id, terms({ category: 'weapons' })), /bad_category/)
  // Charter principles: named ones pass; what the Charter forbids absolutely is never an offer.
  assert.deepEqual((await m.makeOffer(s, S.id, terms({ charter_categories: ['P7', 'P11'] }))).body.charter_categories, ['P7', 'P11'])
  await assert.rejects(m.makeOffer(s, S.id, terms({ charter_categories: ['P3'] })), /absolute_charter_category/)
  await assert.rejects(m.makeOffer(s, S.id, terms({ charter_categories: ['P3.forced_labour'] })), /absolute_charter_category/)
  await assert.rejects(m.makeOffer(s, S.id, terms({ charter_categories: ['P1.weapons_mass_casualty'] })), /absolute_charter_category/)
  await assert.rejects(m.makeOffer(s, S.id, terms({ charter_categories: ['anything'] })), /bad_charter_categories/)
  void B
})

test('a direct purchase: deal_ref from all fields before it, unique per purchase; the numbers must be the offer\'s', async () => {
  const { S, s, B, b } = await people()
  const o = await m.makeOffer(s, S.id, terms())
  const st = await m.purchaseStatement({ buyer: B.id, offer: o, quantity: 2 })
  const p = m.readPurchase(st)
  assert.equal(p.price, '5000000')
  assert.equal(p.fee, '0')
  assert.equal(p.lockMs, String(336 * 3600000))
  assert.match(p.dealRef, /^[0-9a-f]{32}$/)
  // Bread again next week: a new deal.
  const again = m.readPurchase(await m.purchaseStatement({ buyer: B.id, offer: o, quantity: 2 }))
  assert.notEqual(again.dealRef, p.dealRef)
  const item = await b(st)
  const ok = await m.checkPurchase(item, o)
  assert.equal(ok.dealRef, p.dealRef)
  // The seller countersigns the same statement.
  assert.equal(await m.checkCountersigned(item, await s(st)), true)
  assert.equal(await code(m.checkCountersigned(item, await b(st))), 'not_signed_by_the_seller')
  // A lower price, a larger quantity than offered, the deal_ref not its own.
  const f = st.split('|')
  const forged = async (i, v) => { const g = [...f]; g[i] = v; return b(g.join('|')) }
  assert.equal(await code(m.checkPurchase(await forged(6, '1'), o)), 'numbers_not_the_offers')
  assert.equal(await code(m.checkPurchase(await forged(5, '21'), o)), 'bad_quantity')
  assert.equal(await code(m.checkPurchase(await forged(11, '0'.repeat(32)), o)), 'numbers_not_the_offers')
  assert.equal(await code(m.checkPurchase(await s(st), o)), 'not_signed_by_the_buyer')
})

test('through a relay: the contract signed by both; its introductions within the offer\'s limit; the purchase pays no fee', async () => {
  const { S, s, R, r, B, b } = await people()
  const o = await m.makeOffer(s, S.id, terms())
  const oSha = await m.shaOf(o)
  const until = m.nowIso(new Date(Date.now() + 7 * 86400000))
  const ask = await m.makeRelayAsk(s, S.id, R.id, oSha, 5, until)
  const st = m.relayStatement(ask, RELAY_AK)
  const contract = [await s(st), await r(st)]
  const rc = await m.checkRelay(contract, oSha, o.body)
  assert.equal(rc.relayAccount, RELAY_AK)
  assert.equal(rc.contacts, 5)
  assert.equal(await code(m.checkRelay([contract[0], contract[0]], oSha, o.body)), 'not_signed_by_both')
  assert.equal(await code(m.checkRelay([await s(st), await b(st)], oSha, o.body)), 'not_signed_by_both')
  // Above the offer's limit (8); an offer that takes no relay; a v0.2 contract paid in money.
  const greedy = m.relayStatement(await m.makeRelayAsk(s, S.id, R.id, oSha, 9, until), RELAY_AK)
  assert.equal(await code(m.checkRelay([await s(greedy), await r(greedy)], oSha, o.body)), 'contacts_above_the_offers_limit')
  assert.equal(await code(m.checkRelay(contract, oSha, { ...o.body, relay_contacts_max: null })), 'offer_takes_no_relay')
  const inMoney = `fvllmp-market-relay|${S.id}|${R.id}|${oSha}|bp|500|${until}|${RELAY_AK}`
  assert.equal(await code(m.checkRelay([await s(inMoney), await r(inMoney)], oSha, o.body)), 'a_relay_paid_in_money')
  const pst = await m.purchaseStatement({ buyer: B.id, offer: o, relay: contract, quantity: 3 })
  const p = await m.checkPurchase(await b(pst), o, contract)
  assert.equal(p.price, '7500000')
  assert.equal(p.fee, '0')                      // nothing of the price goes to the relay
  assert.equal(p.relay.relayAccount, RELAY_AK)
  assert.equal(p.relay.contacts, 5)
  // A fee put back into a relayed purchase: refused, both as a changed number and on its own.
  const withFee = pst.split('|'); withFee[7] = '375000'
  assert.equal(await code(m.checkPurchase(await b(withFee.join('|')), o, contract)), 'numbers_not_the_offers_or_relays')
})

test('an agent buyer\'s budget: what the seller can see', async () => {
  const t = terms()
  assert.equal(m.checkBudget({ per_purchase: '5000000', categories: ['food'] }, { price: '5000000' }, t), true)
  assert.throws(() => m.checkBudget({ per_purchase: '4999999' }, { price: '5000000' }, t), /above_per_purchase/)
  assert.throws(() => m.checkBudget({ per_purchase: '9000000', categories: ['services'] }, { price: '5000000' }, t), /category_not_in_budget/)
  assert.throws(() => m.checkBudget(null, { price: '1' }, t), /no_market_budget/)
})

test('the chain\'s deal must be the purchase\'s', () => {
  const p = { price: '7500000', fee: '375000' }
  assert.ok(m.dealMatches({ seller: SELLER_AK, relay: RELAY_AK, price: '7500000', fee: '375000' }, p, SELLER_AK, RELAY_AK))
  assert.ok(!m.dealMatches({ seller: SELLER_AK, relay: null, price: '7500000', fee: '375000' }, p, SELLER_AK, RELAY_AK))
  assert.ok(!m.dealMatches({ seller: SELLER_AK, relay: RELAY_AK, price: '7500001', fee: '375000' }, p, SELLER_AK, RELAY_AK))
})

test('v0.5 goods: signed by the deal\'s seller, for this deal, exactly this text', async () => {
  const { S, B, s, b } = await people()
  const ref = '0123456789abcdef0123456789abcdef'
  const text = 'Good morning, Varna. (from: Добро утро, Варна.)'
  const g = await m.goodsFor(S.id, ref, text, '2026-12-23T16:00:00Z')
  assert.match(g.statement, /^fvllmp-market-goods\|did:fvllmp:[0-9a-f]{64}\|0123456789abcdef0123456789abcdef\|text\|[0-9a-f]{64}\|\d+\|2026-12-23T16:00:00Z$/)
  const item = await s(g.statement)
  const ok = await m.checkGoods(item, { seller: S.id, ref, text })
  assert.equal(ok.size, new TextEncoder().encode(text).length)
  assert.equal(await code(m.checkGoods(item, { seller: S.id, ref, text: text + '!' })), 'goods_size_differs')
  assert.equal(await code(m.checkGoods(item, { seller: S.id, ref, text: text.replace('Good', 'Gold') })), 'goods_hash_differs')
  assert.equal(await code(m.checkGoods(item, { seller: B.id, ref, text })), 'goods_not_from_the_seller')     // the buyer's deal names another seller
  assert.equal(await code(m.checkGoods(await b(g.statement), { seller: S.id, ref, text })), 'goods_not_from_the_seller')   // names the seller, signed by someone else
  assert.equal(await code(m.checkGoods(item, { seller: S.id, ref: 'ffffffffffffffffffffffffffffffff', text })), 'goods_for_another_deal')
  assert.equal(await code(m.goodsFor(S.id, ref, 'x'.repeat(65537))), 'goods_too_long')
  assert.equal(await code(m.goodsFor(S.id, ref, '')), 'no_goods')
  // the release names the goods (v0.5), or not (v0.4); both read
  assert.equal(m.deliveredStatement(B.id, ref, '2026-12-23T16:05:00Z', ok.sha).split('|').length, 5)
  assert.equal(m.deliveredStatement(B.id, ref, '2026-12-23T16:05:00Z').split('|').length, 4)
})

test('v0.5 goods: the shared vectors (test/vectors/market-goods-v0.5.json) check out', async () => {
  const fs = await import('node:fs')
  const v = JSON.parse(fs.readFileSync(new URL('./vectors/market-goods-v0.5.json', import.meta.url), 'utf8'))
  for (const c of v.cases) {
    const ok = await m.checkGoods(c.goods_item, { seller: c.goods_item.signer, ref: c.deal_ref, text: c.text })
    assert.equal(ok.sha, c.sha256)
    assert.equal(ok.size, c.text_utf8_bytes)
    assert.equal(c.release_item.statement.split('|')[4], c.sha256)      // the release names these goods
  }
})
