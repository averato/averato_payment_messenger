// The marketplace's statements (averato_city_platform docs/MARKET_FORMATS_v0.3.md):
// built, read and checked here, the same on every phone and agent. No state, no
// network: lib/market.js uses these; test/marketfmt.test.js checks them.
//
// v0.3 (owner, 12 December 2026): a relay is NEVER paid in money. The rings
// forbid a charge proportional to a payment (FI-12, C-3), and a fixed rate of a
// sale is still proportional. A relay is paid in introductions instead: the
// seller asks that many of its own contacts whether they will be introduced to
// the relay, and only those who agree are. The `pay_kind` field is therefore
// always `contacts` and `pay_value` a count; the purchase's `fee` stays in the
// statement at 0, so the escrow and its deals are unchanged.
//   fvllmp-market-offer|seller|offer_id|terms_sha256|issued_at|valid_until        (body: the terms)
//   fvllmp-market-relay-ask|seller|relay|offer_sha256|pay_kind|pay_value|until
//   fvllmp-market-relay|seller|relay|offer_sha256|pay_kind|pay_value|until|relay_account   (signed by both)
//   fvllmp-market-purchase|buyer|seller|offer_sha256|relay_sha256 or -|quantity|price|fee (always 0)|lock_ms|purchase_id|issued_at|deal_ref
//   fvllmp-market-delivered|buyer|deal_ref|at
//   fvllmp-market-receipt|seller|deal_ref|released or refunded|tx_hash|at
// Amounts are µAVER, integers in decimal strings; arithmetic is BigInt only.
import { checkItem, jcs, sha256Hex, time } from './membership.js'
import { isAbsolute } from './network.js'

const te = new TextEncoder()
export const HOUR_MS = 3600000
export const MAX_LOCK_HOURS = 1440                    // 60 days: also the escrow's limit
export const CATEGORIES = ['food', 'goods', 'services', 'energy', 'transport', 'housing', 'other']

const fail = (code) => { throw Object.assign(new Error(code), { code }) }
const isInt = (v) => typeof v === 'string' && /^(0|[1-9]\d{0,20})$/.test(v)
const hex32 = (v) => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v)
const ak = (v) => typeof v === 'string' && /^ak_[1-9A-HJ-NP-Za-km-z]{30,60}$/.test(v)
export const nowIso = (d = new Date()) => d.toISOString().slice(0, 19) + 'Z'
export const shaOf = (item) => sha256Hex(te.encode(item.statement))
export const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')

// -- The relay's pay: introductions, never money ------------------------------------------------

export const PAY_KIND = 'contacts'                 // the only kind there is (v0.3)
export const MAX_RELAY_CONTACTS = 50
export const isCount = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_RELAY_CONTACTS

// How many introductions this relay contract promises; 'contacts' is the only
// kind, so a v0.2 contract (bp or fixed) is refused, never read as a count.
export function payOf(kind, value) {
  if (kind !== PAY_KIND) fail('a_relay_paid_in_money')
  if (!isInt(String(value)) || !isCount(Number(value))) fail('bad_relay_contacts')
  return Number(value)
}

// -- The terms of an offer -----------------------------------------------------------------------

// v0.4: an offer may be priced in the Consumer Ring (AVER) or in the Agent Ring
// (AVERa). The ring is in the offer's BODY, so the statement's body hash binds
// it: an offer cannot be re-priced into another ring without breaking its own
// signature. An offer that names no ring is AVER, which is what every offer
// before v0.4 is.
export const RINGS = ['AVER', 'AVERa']
export const ringOf = (body) => body?.ring ?? 'AVER'
// Where the chain has no Agent Ring, an AVERa offer cannot be settled at all:
// there is no AgentToken to move and no escrow to hold it. It is refused rather
// than shown, because a person cannot buy it and should not be invited to try.
export function checkRingServed(body, chain) {
  const ring = ringOf(body)
  if (ring === 'AVERa' && chain && chain.agentRing !== true) fail('ring_not_served_here')
  return ring
}
// Which token holds it and which escrow settles it, by the names the chain's own
// contracts map uses.
export const tokenOf = (body) => (ringOf(body) === 'AVERa' ? 'agent_token' : 'aver_token')
export const escrowOf = (body) => (ringOf(body) === 'AVERa' ? 'market_escrow_at' : 'market_escrow')

// The frame a person's phone sends to ask its own-key agent to bring AVERa back
// (FVLLMP, 17 December 2026). It carries the amount only: the Ledger chooses
// bridge_out's ref when it prepares the transaction, so no ref ever passes
// through the phone.
export function bringBackFrame(micro) {
  const amount = String(micro)
  if (!/^[1-9]\d{0,20}$/.test(amount)) fail('bad_amount')
  return { type: 'market.bring-back', amount }
}

export function checkTerms(t) {
  if (!t || typeof t !== 'object') fail('no_terms')
  if (typeof t.title !== 'string' || !t.title.trim() || t.title.length > 120) fail('bad_title')
  if (t.description !== undefined && (typeof t.description !== 'string' || t.description.length > 2000)) fail('bad_description')
  if (!CATEGORIES.includes(t.category)) fail('bad_category')
  if (!Array.isArray(t.charter_categories) || t.charter_categories.some((x) => typeof x !== 'string' || !/^P\d{1,2}(\.[a-z_]{1,60})?$/.test(x))) fail('bad_charter_categories')
  if (t.charter_categories.some(isAbsolute)) fail('absolute_charter_category')        // never offered, never shown
  if (!isInt(t.price) || t.price === '0') fail('bad_price')
  if (!Number.isInteger(t.quantity) || t.quantity < 1) fail('bad_quantity')
  if (typeof t.delivery !== 'string' || t.delivery.length > 500) fail('bad_delivery')
  if (t.ring !== undefined && !RINGS.includes(t.ring)) fail('bad_ring')       // v0.4: AVER or AVERa, nothing else
  if (t.relay_fee_max !== undefined) fail('a_relay_paid_in_money')            // a v0.2 offer: refused, not read
  // Absent and null mean the same thing — an offer that takes no relay — as
  // FVLLMP read it and asked us to confirm. Refusing the absent form would have
  // rejected a meaningful offer as malformed the first time eagent sent one.
  if (t.relay_contacts_max !== undefined && t.relay_contacts_max !== null && !isCount(t.relay_contacts_max)) fail('bad_relay_contacts_max')
  if (!ak(t.seller_account)) fail('bad_seller_account')
  if (!Number.isInteger(t.lock_hours) || t.lock_hours < 1 || t.lock_hours > MAX_LOCK_HOURS) fail('bad_lock_hours')
  if (t.contact !== undefined && (typeof t.contact?.messenger !== 'string' || t.contact.messenger.length > 64)) fail('bad_contact')
  return t
}

// -- Building (sign: (statement, body?) => item, the account's hybrid key) --------------------------

export async function makeOffer(sign, me, given, validDays = 14) {
  const terms = JSON.parse(JSON.stringify(given))           // fields left undefined are left out (JCS has no undefined)
  checkTerms(terms)
  const at = new Date()
  const until = new Date(at.getTime() + validDays * 86400000)
  const st = `fvllmp-market-offer|${me}|${randomId()}|${await sha256Hex(te.encode(jcs(terms)))}|${nowIso(at)}|${nowIso(until)}`
  return sign(st, terms)
}

export async function makeRelayAsk(sign, me, relay, offerSha, contacts, until) {
  if (!isCount(contacts)) fail('bad_relay_contacts')
  return sign(`fvllmp-market-relay-ask|${me}|${relay}|${offerSha}|${PAY_KIND}|${contacts}|${until}`)
}
export const relayStatement = (ask, relayAccount) => {
  const [, seller, relay, offerSha, kind, value, until] = ask.statement.split('|')
  return `fvllmp-market-relay|${seller}|${relay}|${offerSha}|${kind}|${value}|${until}|${relayAccount}`
}

// The purchase, as the buyer makes it: the numbers from the offer (and relay contract).
export async function purchaseStatement({ buyer, offer, relay, quantity, purchaseId = randomId(), at = nowIso() }) {
  const t = offer.body
  const price = BigInt(t.price) * BigInt(quantity)
  let relaySha = '-'
  if (relay) {
    payOf(...relay[0].statement.split('|').slice(4, 6))      // refuses a v0.2 contract outright
    relaySha = await shaOf(relay[0])
  }
  const head = `fvllmp-market-purchase|${buyer}|${offer.signer}|${await shaOf(offer)}|${relaySha}|${quantity}|${price}|0|${t.lock_hours * HOUR_MS}|${purchaseId}|${at}`
  return `${head}|${(await sha256Hex(te.encode(head))).slice(0, 32)}`
}

export function readPurchase(st) {
  const f = st.split('|')
  if (f.length !== 12 || f[0] !== 'fvllmp-market-purchase') fail('bad_purchase')
  const [, buyer, seller, offerSha, relaySha, quantity, price, fee, lockMs, purchaseId, issuedAt, dealRef] = f
  return { buyer, seller, offerSha, relaySha, quantity: Number(quantity), price, fee, lockMs, purchaseId, issuedAt, dealRef }
}

// -- Checking ----------------------------------------------------------------------------------------

// A signed offer: its terms, its dates. -> { offer, terms, sha, seller, until }
export async function checkOffer(item, now = Date.now()) {
  const it = await checkItem(item, 'fvllmp-market-offer')
  const [, seller, offerId, , issued, until] = it.fields
  if (seller !== it.signer) fail('not_signed_by_the_seller')
  if (typeof offerId !== 'string' || !/^[0-9a-f]{16,64}$/.test(offerId)) fail('bad_offer_id')     // at least 64 random bits
  const iss = time(issued), unt = time(until)
  if (iss === null || unt === null || unt <= iss) fail('bad_dates')
  if (iss * 1000 > now + 300000) fail('from_the_future')
  if (unt * 1000 < now) fail('expired')
  return { terms: checkTerms(it.body), sha: it.sha, seller, until: unt * 1000 }
}

// A relay contract: two items, the same statement, by its seller and its relay; for this offer, in force.
export async function checkRelay(items, offerSha, terms, now = Date.now()) {
  if (!Array.isArray(items) || items.length !== 2 || items[0]?.statement !== items[1]?.statement) fail('bad_relay_contract')
  const a = await checkItem(items[0], 'fvllmp-market-relay')
  const b = await checkItem(items[1], 'fvllmp-market-relay')
  const [, seller, relay, oSha, kind, value, until, relayAccount] = a.fields
  if (new Set([a.signer, b.signer]).size !== 2 || ![a.signer, b.signer].includes(seller) || ![a.signer, b.signer].includes(relay)) fail('not_signed_by_both')
  if (oSha !== offerSha) fail('another_offer')
  const contacts = payOf(kind, value)
  if (!ak(relayAccount) || relayAccount === terms.seller_account) fail('bad_relay_account')
  const u = time(until)
  if (u === null || u * 1000 < now) fail('relay_contract_expired')
  // Within what the offer promises a relay.
  const max = terms.relay_contacts_max
  if (!max) fail('offer_takes_no_relay')
  if (contacts > max) fail('contacts_above_the_offers_limit')
  return { seller, relay, contacts, relayAccount, until: u * 1000, sha: a.sha }
}

// A purchase: by its buyer; its numbers exactly what the offer (and relay contract) give.
export async function checkPurchase(item, offerItem, relayItems = null, now = Date.now()) {
  const it = await checkItem(item, 'fvllmp-market-purchase')
  const p = readPurchase(item.statement)
  if (p.buyer !== it.signer) fail('not_signed_by_the_buyer')
  if (p.buyer === p.seller) fail('same_party')
  const o = await checkOffer(offerItem, now)
  if (p.seller !== o.seller || p.offerSha !== o.sha) fail('another_offer')
  if (!Number.isInteger(p.quantity) || p.quantity < 1 || p.quantity > o.terms.quantity) fail('bad_quantity')
  if (!hex32(p.purchaseId)) fail('bad_purchase_id')
  const iss = time(p.issuedAt)
  if (iss === null || Math.abs(iss * 1000 - now) > 86400000) fail('bad_issued_at')
  const r = relayItems ? await checkRelay(relayItems, o.sha, o.terms, now) : null
  const want = await purchaseStatement({ buyer: p.buyer, offer: offerItem, relay: relayItems, quantity: p.quantity, purchaseId: p.purchaseId, at: p.issuedAt })
  if (want !== item.statement) fail(r ? 'numbers_not_the_offers_or_relays' : 'numbers_not_the_offers')
  if (p.fee !== '0') fail('a_relay_paid_in_money')
  if (relayItems && p.relaySha !== r.sha) fail('another_relay_contract')
  return { ...p, terms: o.terms, relay: r }
}

// The seller's own signature on the purchase (the same statement) makes it a contract.
export async function checkCountersigned(buyerItem, sellerItem) {
  if (buyerItem?.statement !== sellerItem?.statement) fail('not_the_same_purchase')
  const it = await checkItem(sellerItem, 'fvllmp-market-purchase')
  if (it.signer !== readPurchase(sellerItem.statement).seller) fail('not_signed_by_the_seller')
  return true
}

// An agent buyer's budget (its grant's terms.market.budget): what the seller can see.
// per_period is the agent's own node's to enforce.
export function checkBudget(budget, purchase, terms) {
  if (!budget || typeof budget !== 'object') fail('no_market_budget')
  if (!isInt(budget.per_purchase) || BigInt(purchase.price) > BigInt(budget.per_purchase)) fail('above_per_purchase')
  if (Array.isArray(budget.categories) && !budget.categories.includes(terms.category)) fail('category_not_in_budget')
  return true
}

// What the chain must hold for this purchase before anyone acts on it.
export function dealMatches(deal, p, sellerAccount, relayAccount) {
  return !!deal && deal.seller === sellerAccount && (deal.relay ?? null) === (relayAccount ?? null) &&
    String(deal.price) === p.price && String(deal.fee) === p.fee
}

// v0.5: the release names the goods' hash when goods were delivered in the deal; without them, the v0.4 form.
export const deliveredStatement = (buyer, ref, at = nowIso(), sha256 = null) =>
  `fvllmp-market-delivered|${buyer}|${ref}|${at}${sha256 ? `|${sha256}` : ''}`

// v0.5 (MARKET_FORMATS_v0.5, agreed with FVLLMP 23 Dec): the goods themselves, delivered inside the deal.
// The seller signs the hash; the content travels beside the statement, end to end encrypted, never on a
// server or the chain. Text first (at most 64 KiB); files later, by the same hash.
export const GOODS_TEXT_MAX = 65536
export const goodsStatement = (seller, ref, kind, sha256, size, at = nowIso()) =>
  `fvllmp-market-goods|${seller}|${ref}|${kind}|${sha256}|${size}|${at}`
export async function goodsFor(seller, ref, text, at) {
  const bytes = te.encode(String(text))
  if (!bytes.length) fail('no_goods')
  if (bytes.length > GOODS_TEXT_MAX) fail('goods_too_long')
  return { statement: goodsStatement(seller, ref, 'text', await sha256Hex(bytes), bytes.length, at), size: bytes.length }
}
// The buyer's check: signed by the deal's seller (the offer's own signer: a person, or their agent), for this
// deal, and the text is exactly what was signed.
export async function checkGoods(item, { seller, ref, text }) {
  const it = await checkItem(item, 'fvllmp-market-goods')
  const [, by, dealRef, kind, sha, size] = it.fields
  if (by !== it.signer || by !== seller) fail('goods_not_from_the_seller')
  if (dealRef !== ref) fail('goods_for_another_deal')
  if (kind !== 'text') fail('goods_kind_not_supported')
  if (!/^[0-9a-f]{64}$/.test(sha) || !/^[1-9][0-9]{0,5}$/.test(size)) fail('bad_goods_statement')
  const bytes = te.encode(String(text ?? ''))
  if (bytes.length !== Number(size) || bytes.length > GOODS_TEXT_MAX) fail('goods_size_differs')
  if ((await sha256Hex(bytes)) !== sha) fail('goods_hash_differs')
  return { sha, size: Number(size), at: it.fields[6] }
}
export const receiptStatement = (seller, ref, outcome, tx, at = nowIso()) => `fvllmp-market-receipt|${seller}|${ref}|${outcome}|${tx}|${at}`
