// The marketplace on this phone (docs/MARKETPLACE.md; formats: lib/marketfmt.js).
// Everything goes contact to contact, as messages do; nothing passes through Averato.
//   - A seller sends a signed offer to its contacts (all, or a list it picks).
//   - It may ask a contact to relay it, for introductions the offer allows (never
//     money: see lib/marketfmt.js v0.3). The relay signs the
//     relay contract and the seller countersigns it. The relay then passes the offer on
//     once, to its own contacts. Recipients never pass a relayed offer further.
//   - The relay's pay: the seller asks that many of its own contacts whether they
//     will be introduced to the relay. Each one decides on their own phone; only
//     those who agree are introduced, and only two lookup names move, each with
//     its owner's consent. A contact who declines or says nothing is never named.
//   - A buyer answers the contact the offer came from (the seller, or the relay, which
//     carries the deal's messages both ways). The seller countersigns the purchase.
//   - The money is in MarketEscrow, on the chain, with no admin. The buyer opens and pays;
//     through a relay there is nothing more to deposit; then any two parties
//     release or refund it, or time settles it.
//   - Each recipient's own controls, on this phone: muted sellers and relays, contacts
//     whose relayed offers they don't want, hidden categories, a daily limit per relay.
// TEST AVER only, on the test city, until real AVER is reviewed.
import * as session from './session.js'
import * as aver from './aver.js'
import * as f from './marketfmt.js'
import * as witness from './witness.js'
import { fmtDate } from './i18n.js'

const EMPTY = () => ({ offers: {}, mine: {}, asks: {}, deals: {}, agents: {}, intros: {}, waiting: [], controls: { muted: {}, noRelayFrom: {}, hideCats: {}, relayPerDay: 10, counts: {} } })
let M = null
let loading = null
const listeners = new Set()
export const subscribe = (fn) => { listeners.add(fn); fn(M); return () => listeners.delete(fn) }
const emit = () => { for (const fn of listeners) fn(M) }
const save = () => session.keepLocal('market', M).catch(() => {})

// An agent's held deal is re-read from the chain, and its state sent to the
// agent, a minute after its lock passes: the lock running out changes nothing
// on the chain, so nothing else would tell the agent it may now settle.
const lockTimers = {}
function watchLock(d) {
  const until = Number(d.chain?.lock_until)
  if (!d.by || d.chain?.state !== 'held' || !until || lockTimers[d.ref]) return
  const wait = Math.max(until - Date.now() + 60000, 5000)
  lockTimers[d.ref] = setTimeout(() => { delete lockTimers[d.ref]; refresh(d.ref).catch(() => {}) }, Math.min(wait, 2 ** 31 - 1))
}

async function ready() {
  if (M) return M
  loading ??= session.loadLocal('market').then((v) => { M = { ...EMPTY(), ...(v ?? {}) }; M.controls = { ...EMPTY().controls, ...M.controls }; loading = null; emit(); Object.values(M.deals).forEach(watchLock); return M })
  return loading
}
session.subscribe((snap) => {
  if (!snap.unlocked) { M = null; loading = null; for (const k of Object.keys(lockTimers)) { clearTimeout(lockTimers[k]); delete lockTimers[k] } }
  else ready().catch(() => {})
})
session.onMarket((from, msg, profile) => ready().then(() => onMessage(from, msg, profile)).catch(() => {}))
session.onWitness((id, fr) => ready().then(async () => {
  try { const w = await witness.accept(fr.delegation, fr.mirrors); note(id, `witness for its operator's feed until ${fmtDate(w.until)}`) }
  catch (e) { note(id, `witness delegation refused: ${e.code ?? e.message}`) }
  await save(); emit()
}).catch(() => {}))
export const witnessFor = () => witness.delegations()
session.onAgentMarket((id, fr) => ready().then(() => onAgentFrame(id, fr)).catch((e) => { try { window.__marketErr = `${fr.type}: ${e.message}` } catch { /* no window */ } }))

const me = () => session.myNetworkId()
const sign = (st, body) => session.signHybrid(st, body)
const day = () => new Date().toISOString().slice(0, 10)
const contactName = (id) => session.mutualContacts().find((x) => x.account_id === id)?.display_name ?? '…'

// -- Selling --------------------------------------------------------------------------------------

// terms: { title, description, category, charter_categories, price (µAVER), quantity, delivery, relay_contacts_max, lock_hours }
export async function publish(terms, to) {
  await ready()
  const t = { charter_categories: [], relay_contacts_max: null, ...terms, seller_account: await aver.myAccount() }
  const offer = await f.makeOffer(sign, await me(), t)
  const sha = await f.shaOf(offer)
  M.mine[sha] = { offer, sentTo: [...to], relays: {}, at: Date.now() }
  for (const id of to) session.sendMarket(id, { k: 'offer', offer })
  await save(); emit()
  return sha
}

// After this person's account moved to a new address, the offers it signed
// still name the old one, and paying into it is refused. Each such offer is
// signed again with the same terms and the new account, sent to the same
// contacts, and the old one dropped. Its relays, if any, have to be asked again.
export async function resignMoved() {
  await ready()
  const prev = await aver.previousAccounts().catch(() => [])
  if (!prev.length) return 0
  let n = 0
  for (const [sha, m] of Object.entries(M.mine)) {
    if (m.agent || !prev.includes(m.offer?.body?.seller_account)) continue
    const { seller_account: _old, ...terms } = m.offer.body
    await publish(terms, m.sentTo ?? [])
    delete M.mine[sha]; n++
  }
  if (n) { await save(); emit() }
  return n
}

export async function withdraw(sha) { await ready(); delete M.mine[sha]; await save(); emit() }

// Ask a contact to relay my offer, for `contacts` introductions (1..50).
export async function askRelay(sha, contactId, contacts, days = 14) {
  await ready()
  const mine = M.mine[sha]
  const p = await profileOf(contactId)
  const relayId = await session.networkIdOf(p)
  if (!mine || !relayId) throw new Error('cannot_ask')
  const until = f.nowIso(new Date(Math.min(Date.now() + days * 86400000, Date.parse(mine.offer.statement.split('|')[5]))))
  const ask = await f.makeRelayAsk(sign, await me(), relayId, sha, contacts, until)
  mine.relays[contactId] = { ask, contract: null, contacts, asked: [], accepted: [], at: Date.now() }
  session.sendMarket(contactId, { k: 'relay-ask', offer: mine.offer, ask })
  await save(); emit()
}

// -- The relay's pay: introductions, each with the contact's consent ------------------------------
// The seller owes its relay a number of introductions (the relay contract). It
// asks that many of its own mutual contacts; each one decides on their own
// phone. Only an accepted introduction moves a lookup name, and only two: the
// relay's name to the contact (the relay agreed by signing the contract), and
// the contact's name to the relay. Nobody learns who declined.

const relayEntry = (sha, contactId) => M.mine[sha]?.relays?.[contactId]
// My offer's relay that this contact was asked for: [relay's contact id, entry].
const askedFor = (sha, contactId) => Object.entries(M.mine[sha]?.relays ?? {})
  .find(([, r]) => r.contract && (r.asked ?? []).includes(contactId))
// An offer I relay for this seller (the ask names the offer).
const relayedOffer = (from, offerSha) => Object.values(M.asks)
  .find((x) => x.from === from && x.state === 'in force' && x.ask.statement.split('|')[3] === offerSha)

// Ask my contacts whether they will be introduced to the relay of my offer.
export async function askIntros(sha, relayContactId, contactIds) {
  await ready()
  const r = relayEntry(sha, relayContactId)
  if (!r?.contract) throw new Error('no_relay_contract')
  const relayName = session.usernameOf(relayContactId)
  if (!relayName) throw new Error('relay_has_no_name')
  const room = r.contacts - r.asked.length
  const list = contactIds.filter((id) => id !== relayContactId && !r.asked.includes(id)).slice(0, Math.max(0, room))
  for (const id of list) {
    r.asked.push(id)
    session.sendMarket(id, { k: 'intro-ask', offerSha: sha, relay: relayName, title: M.mine[sha].offer.body.title })
  }
  // The relay is told how many were asked, never who: it can see the contract honoured.
  if (list.length) session.sendMarket(relayContactId, { k: 'intro-asked', offerSha: sha, asked: r.asked.length })
  await save(); emit()
  return list.length
}

// Asked of me: I accept (I add the relay, and my name goes to them) or decline.
export async function acceptIntro(id) {
  await ready()
  const x = M.intros[id]
  if (!x || x.state !== 'asked') return
  const myName = session.myUsername()
  if (!myName) throw new Error('my_name_is_unknown')
  await session.addContact(x.relay)                      // my phone adds them; theirs adds me when the seller passes my name on
  x.state = 'accepted'
  session.sendMarket(x.from, { k: 'intro-ok', offerSha: x.offerSha, username: myName })
  await save(); emit()
}
export async function declineIntro(id) {
  await ready()
  const x = M.intros[id]
  if (!x) return
  x.state = 'declined'
  session.sendMarket(x.from, { k: 'intro-no', offerSha: x.offerSha })
  await save(); emit()
}
// Read by Chats, which may render before this phone's market state has loaded
// (M is null until then), and by phones whose stored state predates `intros`.
export const introsAskedOfMe = () => Object.entries(M?.intros ?? {}).map(([id, x]) => ({ id, ...x }))

// -- Relaying -------------------------------------------------------------------------------------

export async function acceptRelay(askSha) {
  await ready()
  const a = M.asks[askSha]
  if (!a || a.state !== 'asked') return
  const item = await sign(f.relayStatement(a.ask, await aver.myAccount()))
  a.state = 'signed'; a.mine = item
  session.sendMarket(a.from, { k: 'relay-sign', ask: a.ask, item })
  await save(); emit()
}
export async function declineRelay(askSha) {
  await ready()
  const a = M.asks[askSha]
  if (!a) return
  a.state = 'declined'
  session.sendMarket(a.from, { k: 'relay-declined', ask: a.ask })
  await save(); emit()
}
// Pass the offer on, once, to my own contacts (never back to its seller).
export async function passOn(askSha, to) {
  await ready()
  const a = M.asks[askSha]
  if (!a?.contract) return
  const list = to.filter((id) => id !== a.from && !a.sentTo.includes(id))
  for (const id of list) session.sendMarket(id, { k: 'offer', offer: a.offer, relay: a.contract })
  a.sentTo.push(...list)
  await save(); emit()
}

// -- Buying ---------------------------------------------------------------------------------------

export async function buy(sha, quantity) {
  await ready()
  const o = M.offers[sha]
  if (!o) throw new Error('no_offer')
  await f.checkOffer(o.offer)
  if (o.relay) await f.checkRelay(o.relay, sha, o.offer.body)
  const st = await f.purchaseStatement({ buyer: await me(), offer: o.offer, relay: o.relay, quantity })
  const p = f.readPurchase(st)
  const item = await sign(st)
  M.deals[p.dealRef] = { role: 'buyer', ref: p.dealRef, peer: o.from, offer: o.offer, relay: o.relay, purchase: item, state: 'asked', at: Date.now(), title: o.offer.body.title }
  session.sendMarket(o.from, { k: 'purchase', offer: o.offer, relay: o.relay, item })
  await save(); emit()
  return p.dealRef
}

// The seller's answer to a purchase.
export async function acceptPurchase(ref) {
  await ready()
  const d = M.deals[ref]
  if (d?.role !== 'seller' || d.state !== 'asked') return
  const item = await sign(d.purchase.statement)
  d.seller = item; d.state = 'agreed'
  session.sendMarket(d.peer, { k: 'accepted', ref, item })
  await save(); emit()
}
export async function declinePurchase(ref, why = '') {
  await ready()
  const d = M.deals[ref]
  if (d?.role !== 'seller' || d.state !== 'asked') return
  d.state = 'declined'
  session.sendMarket(d.peer, { k: 'declined', ref, why: String(why).slice(0, 200) })
  await save(); emit()
}

// -- The escrow (each step signed by my wallet; confirm(text) shows its exact text) ----------

const numbers = (d) => f.readPurchase(d.purchase.statement)
const relayAccountOf = (d) => (d.relay ? d.relay[0].statement.split('|')[7] : null)

// The buyer: open the deal on chain, then pay the price into it.
export async function payIn(ref, confirm) {
  await ready()
  const d = M.deals[ref]
  if (d?.role !== 'buyer' || !['agreed', 'opened'].includes(d.state)) return
  const p = numbers(d)
  if (d.state === 'agreed') {
    // The deal's ring is its offer's, taken from the offer's signed body, and
    // it is sent on OPEN only: every later step goes to the escrow that holds
    // the deal on chain. It is sent only for AVERa, so an AVER deal looks
    // exactly as it always has to a Ledger that predates rings — which, before
    // the platform's 8ba7b52, sent every step to the AVER escrow.
    const ring = f.ringOf(d.offer.body)
    await aver.marketStep('open', { ref, seller_account: d.offer.body.seller_account, relay_account: relayAccountOf(d), price: p.price, fee: p.fee, lock_ms: p.lockMs, ...(ring === 'AVERa' ? { ring } : {}) }, confirm)
    d.state = 'opened'; await save(); emit()
  }
  await aver.marketStep('pay', { ref, amount: p.price }, confirm)
  d.state = 'paid'
  session.sendMarket(d.peer, { k: 'paid', ref })
  await save(); emit()
}

// Any party: release (to the seller) or refund (to the buyer). A relay is paid in
// introductions, so no money ever goes to it.
export async function approve(ref, outcome, confirm) {
  await ready()
  const d = M.deals[ref]
  if (!d) return
  await aver.marketStep('approve', { ref, outcome }, confirm)
  d.said = outcome
  if (d.role === 'buyer' && outcome === 'release') {
    // v0.5: the release names exactly the goods that arrived, when they came inside the deal.
    const item = await sign(f.deliveredStatement(await me(), ref, undefined, d.goods?.sha ?? null))
    session.sendMarket(d.peer, { k: 'delivered', ref, item })
  } else session.sendMarket(d.peer, { k: 'approved', ref, outcome })
  await refresh(ref)
}
// v0.5: the seller delivers the goods inside the deal (text for now), once the price is held. The seller
// signs their hash; the text goes beside it, end to end, never to a server or the chain.
export async function deliverGoods(ref, text) {
  await ready()
  const d = M.deals[ref]
  if (!d || d.role !== 'seller' || d.by) throw Object.assign(new Error('not_your_sale'), { code: 'not_your_sale' })
  await refresh(ref)
  if (d.chain?.state !== 'held' || !d.matches) throw Object.assign(new Error('not_paid_yet'), { code: 'not_paid_yet' })
  const g = await f.goodsFor(await me(), ref, text)
  const item = await sign(g.statement)
  const sha = item.statement.split('|')[4]
  session.sendMarket(d.peer, { k: 'goods', ref, item, name: 'goods.txt', mime: 'text/plain', text })
  d.goods = { item, text, sha, size: g.size, at: Date.now(), sent: true }
  await save(); emit()
}
export async function dispute(ref, confirm) {
  await ready()
  const d = M.deals[ref]
  if (d?.role !== 'buyer') return
  await aver.marketStep('dispute', { ref }, confirm)
  session.sendMarket(d.peer, { k: 'disputed', ref })
  await refresh(ref)
}
export async function settle(ref, confirm) { await ready(); await aver.marketStep('settle', { ref }, confirm); await refresh(ref) }
export async function cancel(ref, confirm) {
  await ready()
  const d = M.deals[ref]
  if (!d) return
  if (await aver.marketDeal(ref)) await aver.marketStep('cancel', { ref }, confirm)
  d.state = 'cancelled'
  session.sendMarket(d.peer, { k: 'cancelled', ref })
  await save(); emit()
}

// The chain's view of a deal: what it holds, who said what, the times.
export async function refresh(ref) {
  await ready()
  const d = M.deals[ref]
  if (!d) return null
  const chain = await aver.marketDeal(ref).catch(() => undefined)
  if (chain !== undefined) {
    d.chain = chain
    // Whatever anyone says, act only on a deal the chain holds with this purchase's numbers.
    d.matches = !!chain && f.dealMatches(chain, numbers(d), d.offer.body.seller_account, relayAccountOf(d))
    if (chain && ['released', 'refunded', 'cancelled'].includes(chain.state)) d.state = chain.state
    else if (chain?.state === 'held') d.state = 'held'
    if (d.by) session.sendAgentMarket(d.by, { type: 'market.deal', ref, role: d.role, state: d.state, chain })
    watchLock(d)
    if (d.role === 'seller' && ['released', 'refunded'].includes(chain?.state) && !d.receipt && !d.by) {
      d.receipt = await sign(f.receiptStatement(await me(), ref, chain.state, '-'))
      session.sendMarket(d.peer, { k: 'receipt', ref, item: d.receipt })
    }
  }
  await save(); emit()
  return d
}

// -- My controls (this phone only) ------------------------------------------------------------------

export async function setControl(kind, key, on) {
  await ready()
  const c = M.controls
  if (kind === 'relayPerDay') c.relayPerDay = Math.max(0, Math.min(100, Number(key) || 0))
  else if (['muted', 'noRelayFrom', 'hideCats', 'hideCharter'].includes(kind)) { c[kind] ??= {}; if (on) c[kind][key] = true; else delete c[kind][key] }
  await save(); emit()
}
export async function hideOffer(sha) { await ready(); if (M.offers[sha]) M.offers[sha].hidden = true; await save(); emit() }

// Shown to me: not hidden, not muted, not expired, not a hidden category.
export function visibleOffers() {
  if (!M) return []
  const c = M.controls, now = Date.now()
  return Object.entries(M.offers).map(([sha, o]) => ({ sha, ...o }))
    .filter((o) => !o.hidden && !c.muted[o.offer.signer] && !(o.via && c.muted[o.via]) && !c.hideCats[o.offer.body.category] && o.until > now &&
      !(o.offer.body.charter_categories ?? []).some((x) => c.hideCharter?.[x.split('.')[0]]))
    .sort((a, b) => b.at - a.at)
}

// -- Messages -------------------------------------------------------------------------------------

async function profileOf(id) {
  const p = session.mutualContacts().find((x) => x.account_id === id)
  if (!p) throw new Error('not_a_contact')
  return p
}

// The buyer of a purchase from this contact: the contact itself, or an agent (its bundle
// admitted) whose grant names the contact as its operator or an approver: its owner's phone.
// -> { agent } | { refused: reason } (an agent this phone won't admit now: the buyer's side is told why) | null.
async function buyerFrom(ok, fromId, msg) {
  if (ok.buyer === fromId) return { agent: null }
  if (!msg.bundle || msg.bundle?.agent?.id !== ok.buyer) return null
  let adm
  try { adm = await session.admitAgent(msg.bundle) } catch (e) { return { refused: e.code ?? e.message } }
  const approvers = [adm.operator, ...(Array.isArray(adm.terms?.approvers) ? adm.terms.approvers : [])]
  return adm.agent === ok.buyer && approvers.includes(fromId) ? { agent: adm } : null
}

// Forwarded by a relay: a deal's messages, between its buyer and its seller.
const ROUTED = ['accepted', 'declined', 'paid', 'goods', 'delivered', 'approved', 'disputed', 'cancelled', 'receipt']

async function onMessage(from, msg, profile) {
  const fromId = await session.networkIdOf(profile)
  if (!fromId) return
  const mine = await me()
  const k = msg.k
  // A relay passes a deal's messages on, one step each way.
  if (msg.ref && M.deals[msg.ref]?.role === 'relay' && (ROUTED.includes(k))) {
    const d = M.deals[msg.ref]
    const to = from === d.buyerContact ? d.peer : from === d.peer ? d.buyerContact : null
    if (!to) return
    session.sendMarket(to, msg)
    if (k === 'accepted') d.state = 'agreed'
    if (k === 'declined' || k === 'cancelled') d.state = k
    await save(); emit()
    return
  }
  if (k === 'offer') return onOffer(from, fromId, msg)
  if (k === 'relay-ask') {
    const o = await f.checkOffer(msg.offer).catch(() => null)
    if (!o || o.seller !== fromId || msg.ask?.signer !== fromId) return
    const [, seller, relay, offerSha] = msg.ask.statement.split('|')
    if (seller !== fromId || relay !== mine || offerSha !== o.sha) return
    const sha = await f.shaOf(msg.ask)
    M.asks[sha] ??= { from, offer: msg.offer, ask: msg.ask, state: 'asked', contract: null, sentTo: [], at: Date.now(), title: o.terms.title }
    await save(); emit()
    return
  }
  if (k === 'relay-sign') {
    // My offer's relay signed; I countersign the same statement: the contract.
    const entry = Object.values(M.mine).find((x) => x.relays[from]?.ask?.statement === msg.ask?.statement)
    if (!entry) return
    const r = entry.relays[from]
    if (msg.item?.statement !== f.relayStatement(r.ask, msg.item.statement.split('|')[7])) return
    const mineItem = await sign(msg.item.statement)
    const contract = [mineItem, msg.item]
    await f.checkRelay(contract, await f.shaOf(entry.offer), entry.offer.body).catch(() => { throw new Error('bad_relay_contract') })
    r.contract = contract
    session.sendMarket(from, { k: 'relay-contract', ask: r.ask, contract })
    await save(); emit()
    return
  }
  if (k === 'intro-ask') {
    // My contact's seller asks whether I will be introduced to its relay. Nothing
    // moves until I accept: the ask only names the relay, who agreed to be named.
    if (typeof msg.relay !== 'string' || !/^[a-z0-9_.-]{1,64}$/.test(msg.relay)) return
    if (msg.relay === session.myUsername()) return
    const id = `${fromId}/${msg.offerSha}`
    M.intros[id] ??= { from, fromId, offerSha: msg.offerSha, relay: msg.relay,
                       title: typeof msg.title === 'string' ? msg.title.slice(0, 120) : '', state: 'asked', at: Date.now() }
    await save(); emit()
    return
  }
  if (k === 'intro-ok') {
    // A contact of mine agreed: I pass their name to my relay, and nothing else.
    if (typeof msg.username !== 'string' || !/^[a-z0-9_.-]{1,64}$/.test(msg.username)) return
    const pair = askedFor(msg.offerSha, from)
    if (!pair) return
    const [relayContact, r] = pair
    if (r.accepted.includes(from) || r.accepted.length >= r.contacts) return
    r.accepted.push(from)
    session.sendMarket(relayContact, { k: 'intro', offerSha: msg.offerSha, username: msg.username })
    await save(); emit()
    return
  }
  if (k === 'intro-no') {
    const pair = askedFor(msg.offerSha, from)
    if (pair) { pair[1].declined = (pair[1].declined ?? 0) + 1; await save(); emit() }
    return
  }
  if (k === 'intro-asked') {
    const a = relayedOffer(from, msg.offerSha)
    if (a && Number.isInteger(msg.asked)) { a.introsAsked = msg.asked; await save(); emit() }
    return
  }
  if (k === 'intro') {
    // My seller passes on the name of a contact who agreed to be introduced to me.
    const a = relayedOffer(from, msg.offerSha)
    if (!a || typeof msg.username !== 'string' || !/^[a-z0-9_.-]{1,64}$/.test(msg.username)) return
    a.introsGot = (a.introsGot ?? 0) + 1
    await session.addContact(msg.username).catch(() => { a.introsGot -= 1 })
    await save(); emit()
    return
  }
  if (k === 'relay-declined') {
    const entry = Object.values(M.mine).find((x) => x.relays[from]?.ask?.statement === msg.ask?.statement)
    if (entry) { entry.relays[from].declined = true; await save(); emit() }
    return
  }
  if (k === 'relay-contract') {
    const a = Object.values(M.asks).find((x) => x.from === from && x.ask.statement === msg.ask?.statement && x.state === 'signed')
    if (!a) return
    const ok = await f.checkRelay(msg.contract, await f.shaOf(a.offer), a.offer.body).catch(() => null)
    if (!ok || ok.relay !== mine) return
    a.contract = msg.contract; a.state = 'in force'
    await save(); emit()
    return
  }
  if (k === 'purchase') return onPurchase(from, fromId, mine, msg)
  const d = msg.ref && M.deals[msg.ref]
  if (!d || d.peer !== from) return
  if (k === 'accepted' && d.role === 'buyer') {
    if (await f.checkCountersigned(d.purchase, msg.item).catch(() => false)) { d.seller = msg.item; d.state = 'agreed' }
  } else if (k === 'declined' && d.role === 'buyer' && d.state === 'asked') { d.state = 'declined'; d.why = msg.why }
  else if (k === 'cancelled') { d.state = 'cancelled' }
  else if (k === 'paid' && d.role === 'seller') { d.state = 'paid'; await refresh(d.ref).catch(() => {}) }
  else if (k === 'delivered' && d.role === 'seller') { d.delivered = msg.item; await refresh(d.ref).catch(() => {}) }
  else if (k === 'goods' && d.role === 'buyer') {
    // Checked here, not believed: the deal's seller signed exactly this text, for this deal.
    try {
      const g = await f.checkGoods(msg.item, { seller: d.offer?.signer, ref: d.ref, text: msg.text })
      d.goods = { ...g, item: msg.item, text: String(msg.text), name: String(msg.name ?? '').slice(0, 120), at: Date.now() }
      delete d.goodsRefused
      if (d.by) session.sendAgentMarket(d.by, { type: 'market.goods', ref: d.ref, item: msg.item, name: d.goods.name, mime: 'text/plain', text: d.goods.text, checked: true })
    } catch (e) { d.goodsRefused = e.code ?? 'bad_goods' }
  }
  else if (['approved', 'disputed', 'receipt'].includes(k)) {
    if (k === 'receipt') d.receipt = msg.item
    if (k === 'disputed') d.disputed = true
    await refresh(d.ref).catch(() => {})
  }
  // A deal my agent is party to: it hears the seller's answer, and the deal's state.
  if (d.by && k === 'accepted') session.sendAgentMarket(d.by, { type: 'market.answer', ref: d.ref, outcome: 'accepted', item: d.seller })
  if (d.by && k === 'declined') session.sendAgentMarket(d.by, { type: 'market.answer', ref: d.ref, outcome: 'declined', why: d.why ?? '' })
  if (d.by && k === 'delivered') session.sendAgentMarket(d.by, { type: 'market.delivered', ref: d.ref, item: msg.item })
  await save(); emit()
}

async function onOffer(from, fromId, msg) {
  const c = M.controls
  // Every offer that is not kept says why, so an offer that "never arrived" can be
  // told apart from one that arrived and was refused here.
  const drop = (why) => { console.info(`market: offer from ${String(from).slice(0, 12)} not kept: ${why}`) }
  const o = await f.checkOffer(msg.offer).catch((e) => { drop(`invalid (${e.code ?? e.message})`); return null })
  if (!o) return
  let via = null
  if (msg.relay) {
    // Relayed: it must come from its relay, under a contract its seller signed.
    if (c.noRelayFrom[from]) return
    const r = await f.checkRelay(msg.relay, o.sha, o.terms).catch(() => null)
    if (!r || r.relay !== fromId) return
    via = fromId
    const n = c.counts[fromId]?.day === day() ? c.counts[fromId].n : 0
    if (n >= c.relayPerDay) return
    c.counts[fromId] = { day: day(), n: n + 1 }
  } else if (o.seller !== fromId) {
    // Not from its own signer: then only an agent's offer passed on by its
    // owner's phone, which the agent's grant names as operator or approver —
    // the same rule a purchase from an agent has always had (buyerFrom). Before
    // this, every agent's offer was dropped here, because the phone that sends
    // it is never the agent that signed it.
    if (!msg.bundle) return drop('not from its signer, and no agent membership with it')
    if (msg.bundle?.agent?.id !== o.seller) return drop(`the membership is for ${msg.bundle?.agent?.id}, the offer is signed by ${o.seller}`)
    let adm
    try { adm = await session.admitAgent(msg.bundle) } catch (e) { return drop(`the agent's membership does not check out (${e.code ?? e.message})`) }
    const approvers = [adm.operator, ...(Array.isArray(adm.terms?.approvers) ? adm.terms.approvers : [])]
    if (adm.agent !== o.seller) return drop('the membership is for another agent')
    if (!approvers.includes(fromId)) return drop(`the sender ${fromId} is not named in the agent's grant (${approvers.join(', ')})`)
    if (!adm.scopes?.includes('market:sell')) return drop("the agent's grant has no market:sell")
  }
  if (c.muted[o.seller] || (via && c.muted[via])) return
  const old = M.offers[o.sha]
  // Directly from the seller beats the same offer through a relay.
  if (old && (!old.via || via)) return
  M.offers[o.sha] = { offer: msg.offer, relay: msg.relay ?? null, from, via, at: Date.now(), until: o.until, fromName: contactName(from), byAgent: o.seller !== fromId }
  console.info(`market: offer ${o.sha.slice(0, 12)} kept, from ${String(from).slice(0, 12)}`)
  for (const [id, a] of Object.entries(M.agents)) if (a.forward === 'all') offerToAgent(id, o.sha)
  await save(); emit()
}

async function onPurchase(from, fromId, mine, msg) {
  const drop = (why) => { console.info(`market: purchase from ${String(from).slice(0, 12)} not kept: ${why}`) }
  const o = await f.checkOffer(msg.offer).catch((e) => { drop(`its offer is invalid (${e.code ?? e.message})`); return null })
  if (!o) return
  const p = f.readPurchase(msg.item?.statement ?? '')
  if (M.deals[p.dealRef]) return drop(`deal ${p.dealRef} already held`)
  // I relay this offer: pass the purchase to its seller, and keep the route.
  // An offer is mine when I signed it, or when it is my own agent's, which I sent
  // for it (M.mine holds it). Testing only the signer sent every purchase of an
  // agent's offer down the relay path here, where it found no relay contract and
  // was dropped without a word.
  if (o.seller !== mine && !M.mine[o.sha]) {
    const a = Object.values(M.asks).find((x) => x.contract && x.contract[0].statement === msg.relay?.[0]?.statement)
    if (!a || !a.sentTo.includes(from)) return drop('an offer I neither made nor relay')
    const ok = await f.checkPurchase(msg.item, msg.offer, msg.relay).catch(() => null)
    const who = ok && await buyerFrom(ok, fromId, msg)
    if (who?.refused) { session.sendMarket(from, { k: 'declined', ref: p.dealRef, why: who.refused }); return }
    if (!who) return
    M.deals[p.dealRef] = { role: 'relay', ref: p.dealRef, peer: a.from, buyerContact: from, offer: msg.offer, relay: msg.relay, purchase: msg.item, state: 'asked', at: Date.now(), title: o.terms.title }
    session.sendMarket(a.from, msg)
    await save(); emit()
    return
  }
  // My own offer: directly from a contact I sent it to, or through a relay I contracted.
  const entry = M.mine[o.sha]
  if (!entry) return drop('not one of my offers')
  if (msg.relay) {
    const r = entry.relays[from]                          // through the relay I contracted, and from it
    if (!r?.contract || r.contract[0].statement !== msg.relay[0]?.statement) return drop('not through the relay I contracted')
  } else if (!entry.sentTo.includes(from)) return drop('from a contact I did not send the offer to')
  let ok
  try { ok = await f.checkPurchase(msg.item, msg.offer, msg.relay) } catch (e) { return drop(`the purchase does not check out (${e.code ?? e.message})`) }
  // Through a relay, the buyer isn't my contact: its identity is the signature.
  if (!msg.relay) {
    const who = await buyerFrom(ok, fromId, msg)
    if (who?.refused) { drop(`declined: ${who.refused}`); session.sendMarket(from, { k: 'declined', ref: p.dealRef, why: who.refused }); return }
    if (!who) return drop('the buyer is neither this contact nor an agent whose grant names it')
  }
  // An agent buyer: its membership, its grant's scope and budget (what I can see).
  let agent = null
  if (msg.bundle) {
    try {
      const adm = await session.admitAgent(msg.bundle)
      if (adm.agent !== ok.buyer && !adm.nodes.includes(ok.buyer)) throw new Error('not_this_agent')
      if (!adm.scopes.includes('market:buy')) throw new Error('no_market_buy')
      f.checkBudget(adm.terms?.market?.budget, ok, ok.terms)
      agent = { operator: adm.operatorName, for: contactName(from) }
    } catch (e) {
      drop(`declined: ${e.code ?? e.message}`)
      session.sendMarket(from, { k: 'declined', ref: p.dealRef, why: e.code ?? e.message })
      return
    }
  }
  console.info(`market: purchase ${p.dealRef} kept${entry.agent ? ', passed to my agent' : ''}`)
  M.deals[p.dealRef] = { role: 'seller', ref: p.dealRef, peer: from, offer: msg.offer, relay: msg.relay ?? null, purchase: msg.item, state: 'asked', at: Date.now(), title: o.terms.title, agent,
                         by: entry.agent ?? null }
  // My agent's own offer: the agent answers (market.answer), not me.
  if (entry.agent) session.sendAgentMarket(entry.agent, { type: 'market.purchase-in', ref: p.dealRef, offer_sha256: o.sha, item: msg.item, relay: msg.relay ?? null, buyer_agent: agent })
  await save(); emit()
}

// -- For the screen ---------------------------------------------------------------------------------

export const state = () => M
export const load = ready
// What a relay is paid: a number of introductions (v0.3 has no other kind).
export const fmtPay = (kind, value) => (kind === f.PAY_KIND ? String(Number(value)) : '—')
export const dealNumbers = numbers

// -- My own agents (docs/AGENT_PEER_PROTOCOL.md §9) --------------------------------------------------
//
// My paired agents buy and sell through this phone: offers reach them only as I choose;
// their signed purchases and offers go to my contacts as mine would (they can't be altered:
// signed by the agent, with its bundle); their chain steps are prepared by the Ledger and
// signed only by the agent's own key. What needs my say waits in M.waiting.

const pendingSign = {}            // id -> { purpose, agent, nonce?, opId?, ref?, step? }  (this session only)
const settingsOf = (id) => (M.agents[id] ??= { forward: 'none', ask: 'always', above: '0', participant: null, account: null })
export const agentSettings = (id) => (M ? settingsOf(id) : null)

// The paired agent whose chain participant this is: an agent's money is known by
// its Ledger id, and a frame goes to its connection here.
export const peerOfParticipant = (pid) =>
  Object.keys(M?.agents ?? {}).find((id) => M.agents[id]?.participant === pid) ?? null

// Bringing AVERa back from an agent that holds its own key. Only the agent can
// sign for its money, so the person ASKS it, with the frame FVLLMP specified,
// and the agent signs bridge_out after its own checks (the contract and the
// function by address, the holder and the caller its own account, the amount
// exactly what was asked). The phone never signs it and never could.
const pendingBringBack = {}             // agent (local id) -> { amount, at }
export async function askBringBack(id, micro) {
  await ready()
  if (!settingsOf(id).participant) throw new Error('no_agent_account')
  const frame = f.bringBackFrame(micro)
  const amount = frame.amount
  pendingBringBack[id] = { amount, at: Date.now() }
  const sent = session.sendAgentMarket(id, frame)
  note(id, sent ? `bring-back: asked for ${amount} µAVERa` : 'bring-back: the agent is not connected')
  await save(); emit()
  if (!sent) throw new Error('agent_not_connected')
}

// The agent's answer: it wants the step carried out. The Ledger prepares
// bridge_out and chooses its ref; the phone passes the prepared transaction to
// the agent to sign and never carries a ref itself.
async function bringBackStep(id) {
  const asked = pendingBringBack[id]
  // A bridge-out nobody here asked for is not prepared: the person's request
  // is what authorises it, not the agent's wish.
  if (!asked || Date.now() - asked.at > 15 * 60000) { note(id, 'bridge-out: not asked for here, ignored'); return }
  delete pendingBringBack[id]
  const a = settingsOf(id)
  note(id, 'bridge-out: asking the Ledger to prepare it')
  let op
  try {
    op = await aver.ringsRead('POST', '/agents/bring-back', { agent_id: a.participant, amount: asked.amount })
    if (!op?.sign_bytes && op?.operation_id) op = await aver.ringsRead('GET', `/operations/${op.operation_id}`)
  } catch (e) { note(id, `bridge-out: the Ledger could not prepare it: ${e.code ?? e.message}`); return }
  if (!op?.sign_bytes) { note(id, `bridge-out: prepared without bytes to sign (${op?.state ?? '?'})`); return }
  const sid = f.randomId()
  pendingSign[sid] = { purpose: 'tx', agent: id, opId: op.operation_id, ref: null, step: 'bridge-out' }
  const sent = session.sendAgentMarket(id, { type: 'market.sign', id: sid, purpose: 'tx', step: 'bridge-out', text: op.message, tx: op.tx, sign_bytes: op.sign_bytes })
  note(id, sent ? 'bridge-out: prepared, sent to the agent to sign' : 'bridge-out: prepared, but the agent is not connected')
}
export async function setAgent(id, patch) { await ready(); Object.assign(settingsOf(id), patch); await save(); emit() }

export function offerToAgent(id, sha) {
  const o = M.offers[sha]
  if (!o) return false
  const sent = session.sendAgentMarket(id, { type: 'market.offer', offer: o.offer, relay: o.relay, from_name: o.fromName, via: o.via })
  note(id, sent ? `sent the offer ${o.offer.body.title}` : `could not send the offer ${o.offer.body.title} (not connected)`)
  save(); emit()
  return sent
}

// The agent's account: opened with its own key's signature on the Ledger's text.
export async function openAgentAccount(id, name) {
  await ready()
  const ch = await aver.agentChallenge(String(name || 'agent').slice(0, 80))
  const sid = f.randomId()
  pendingSign[sid] = { purpose: 'account', agent: id, nonce: ch.nonce }
  if (!session.sendAgentMarket(id, { type: 'market.sign', id: sid, purpose: 'account', text: ch.message, sign_bytes: ch.sign_bytes })) throw new Error('agent_not_connected')
}

// Fund my agent's account from mine (my wallet signs), and set its limits (my wallet too).
export async function fundAgent(id, micro, confirm) {
  const a = settingsOf(id)
  if (!a.participant) throw new Error('no_agent_account')
  return aver.pay(a.participant, micro, 'agent budget', confirm)
}

const amountOf = (d, step) => (step !== 'pay' ? null : d.role === 'buyer' ? f.readPurchase(d.purchase.statement).price : f.readPurchase(d.purchase.statement).fee)
function stepBody(d, step, args = {}) {
  const p = f.readPurchase(d.purchase.statement)
  // The deal's ring goes on an agent's open too. It was added to a person's own
  // open (payIn) and not here, so an agent's AVERa deal was prepared for the AVER
  // escrow — caught by the agent's own check of the contract, which refused to
  // sign it. Only for AVERa, so an AVER deal looks as it always has.
  if (step === 'open') return { seller_account: d.offer.body.seller_account, relay_account: d.relay ? d.relay[0].statement.split('|')[7] : null, price: p.price, fee: p.fee, lock_ms: p.lockMs,
    ...(f.ringOf(d.offer.body) === 'AVERa' ? { ring: 'AVERa' } : {}) }
  if (step === 'pay') return { amount: amountOf(d, step) }
  if (step === 'approve') return { outcome: args.outcome === 'refund' ? 'refund' : 'release' }
  return {}
}

async function agentStep(id, d, step, args) {
  const a = settingsOf(id)
  if (!a.participant) throw new Error('no_agent_account')
  if (!['open', 'pay', 'approve', 'dispute', 'settle', 'cancel'].includes(step)) throw new Error('bad_step')
  if ((step === 'open' && d.role !== 'buyer') || (step === 'dispute' && d.role !== 'buyer')) throw new Error('not_your_step')
  note(id, `${step}: asking the Ledger to prepare it`)
  let op
  try { op = await aver.prepareFor(a.participant, step, { ref: d.ref, ...stepBody(d, step, args) }) }
  catch (e) { note(id, `${step}: the Ledger could not prepare it: ${e.code ?? e.message}`); throw e }
  if (!op?.sign_bytes) { note(id, `${step}: prepared without bytes to sign (${op?.state ?? '?'})`); throw new Error('not_prepared') }
  const sid = f.randomId()
  pendingSign[sid] = { purpose: 'tx', agent: id, opId: op.operation_id, ref: d.ref, step, outcome: args?.outcome }
  const sent = session.sendAgentMarket(id, { type: 'market.sign', id: sid, purpose: 'tx', ref: d.ref, step, text: op.message, tx: op.tx, sign_bytes: op.sign_bytes })
  note(id, sent ? `${step}: prepared, sent to the agent to sign` : `${step}: prepared, but the agent is not connected`)
}

// After the agent's signed step went through: tell the deal's other side, as for my own.
async function stepDone(d, step, outcome) {
  if (step === 'open') d.state = 'opened'
  if (step === 'pay' && d.role === 'buyer') { d.state = 'paid'; session.sendMarket(d.peer, { k: 'paid', ref: d.ref }) }
  if (step === 'approve') session.sendMarket(d.peer, { k: 'approved', ref: d.ref, outcome })
  if (step === 'dispute') session.sendMarket(d.peer, { k: 'disputed', ref: d.ref })
  if (step === 'cancel') { d.state = 'cancelled'; session.sendMarket(d.peer, { k: 'cancelled', ref: d.ref }) }
  await refresh(d.ref).catch(() => {})
}

function passPurchase(id, w) {
  const { offer, item } = w
  const info = session.agentMarketInfo(id)
  const o = M.offers[offer]
  if (!o || !info) return false
  const p = f.readPurchase(item.statement)
  M.deals[p.dealRef] = { role: 'buyer', ref: p.dealRef, peer: o.from, offer: o.offer, relay: o.relay, purchase: item, state: 'asked', at: Date.now(), title: o.offer.body.title, by: id }
  session.sendMarket(o.from, { k: 'purchase', offer: o.offer, relay: o.relay, item, bundle: info.bundle })
  return true
}

// My say on what my agent asked: a purchase (pass it on, or not), its offer (to whom).
export async function decideWaiting(wid, yes, to = []) {
  await ready()
  const i = M.waiting.findIndex((w) => w.id === wid)
  if (i < 0) return
  const [w] = M.waiting.splice(i, 1)
  if (w.kind === 'purchase') {
    if (yes) passPurchase(w.agent, w)
    else session.sendAgentMarket(w.agent, { type: 'market.answer', ref: f.readPurchase(w.item.statement).dealRef, outcome: 'declined', why: 'owner_declined' })
  } else if (w.kind === 'offer' && yes && to.length) {
    const sha = await f.shaOf(w.item)
    M.mine[sha] = { offer: w.item, agent: w.agent, sentTo: [...to], relays: {}, at: Date.now() }
    // The agent's membership goes with its offer, as with its purchases: the
    // receiving phone admits an agent's offer only from a contact the agent's
    // grant names, and without the bundle it can see no such thing.
    const bundle = session.agentMarketInfo(w.agent)?.bundle ?? null
    for (const c of to) session.sendMarket(c, { k: 'offer', offer: w.item, ...(bundle ? { bundle } : {}) })
  }
  await save(); emit()
}

// What this phone did with my agent's market frames, shown on its card (the last 8): so a
// purchase that never shows up can be traced to the agent (nothing came) or to a check here.
function note(id, text) {
  M.notes = [...(M.notes ?? []).filter((n) => n.agent === id).slice(-7), { agent: id, text, at: Date.now() },
             ...(M.notes ?? []).filter((n) => n.agent !== id)]
}
export const agentNotes = (id) => (M?.notes ?? []).filter((n) => n.agent === id)

async function onAgentFrame(id, fr) {
  const info = session.agentMarketInfo(id)
  if (!info) return
  const a = settingsOf(id)
  const byAgent = (item) => item?.signer === info.agent
  const t = fr.type
  if (t !== 'market.signed') note(id, `received ${t}`)
  if (t === 'market.signed') {
    const pnd = pendingSign[fr.id]
    if (!pnd || pnd.agent !== id || !/^[0-9a-f]{128}$/.test(fr.signature ?? '')) return
    delete pendingSign[fr.id]
    if (pnd.purpose === 'account') {
      const pt = await aver.agentOpen(pnd.nonce, fr.account, fr.signature)
      Object.assign(a, { participant: pt.participant_id, account: pt.account })
    } else {
      const done = await aver.signedBy(pnd.opId, fr.signature).catch((e) => ({ state: 'failed', error: e.message }))
      note(id, `${pnd.step}: signed by the agent: ${['final', 'included'].includes(done.state) ? 'on the chain' : `${done.state}${done.error ? ` (${done.error})` : ''}`}`)
      const d = M.deals[pnd.ref]
      if (d && ['final', 'included'].includes(done.state)) await stepDone(d, pnd.step, pnd.outcome)
      else if (d) session.sendAgentMarket(id, { type: 'market.deal', ref: d.ref, role: d.role, state: d.state, chain: d.chain ?? null, step: pnd.step, error: done.error ?? done.state })
    }
  } else if (t === 'market.purchase') {
    const refuse = async (why) => { note(id, `purchase not passed on: ${why}`); await save(); emit() }
    if (!info.scopes.includes('market:buy')) return refuse('its grant has no market:buy')
    if (!byAgent(fr.item)) return refuse(`signed by ${String(fr.item?.signer ?? 'nobody').slice(0, 30)}…, not the agent's own key`)
    const o = M.offers[fr.offer_sha256]
    if (!o) return refuse('an offer this phone does not hold')
    let ok
    try { ok = await f.checkPurchase(fr.item, o.offer, o.relay) } catch (e) { return refuse(`the purchase does not check: ${e.code ?? e.message}`) }
    if (ok.buyer !== info.agent) return refuse('the buyer is not this agent')
    if (M.deals[ok.dealRef]) return refuse('already a deal')
    note(id, `wants to buy ${ok.quantity} × ${o.offer.body.title}: approve it in Market → Purchases (or My offers)`)
    const w = { id: f.randomId(), kind: 'purchase', agent: id, offer: fr.offer_sha256, item: fr.item, price: ok.price, title: o.offer.body.title, ring: f.ringOf(o.offer.body), at: Date.now() }
    const ask = a.ask === 'always' || (a.ask === 'above' && BigInt(ok.price) > BigInt(a.above || '0'))
    if (ask) M.waiting.push(w); else passPurchase(id, w)
  } else if (t === 'market.offer') {
    // Every reason an offer is set aside is written down, so its owner (and we) can see why (scene 6, 23 Dec).
    if (!info.scopes.includes('market:sell')) { note(id, 'set its offer aside: its grant has no market:sell'); await save(); emit(); return }
    if (!byAgent(fr.item)) { note(id, 'set its offer aside: not signed by this agent'); await save(); emit(); return }
    let o = null, why = null
    try { o = await f.checkOffer(fr.item) } catch (e) { why = String(e.code ?? e.message ?? e) }
    if (!o) { note(id, `set its offer aside: the offer does not read (${why ?? 'unknown'})`); await save(); emit(); return }
    if (!a.account) { note(id, 'set its offer aside: the agent has no account of its own on this phone yet'); await save(); emit(); return }
    if (o.terms.seller_account !== a.account) { note(id, `set its offer aside: it sells from ${String(o.terms.seller_account ?? 'no account').slice(0, 12)}…, not from its own account ${String(a.account).slice(0, 12)}…`); await save(); emit(); return }
    note(id, `took its offer ${o.terms.title}: waiting for you to choose whom it goes to`)
    M.waiting.push({ id: f.randomId(), kind: 'offer', agent: id, item: fr.item, title: o.terms.title, price: o.terms.price, ring: f.ringOf(o.terms), at: Date.now() })
  } else if (t === 'market.answer') {
    const d = M.deals[fr.ref]
    if (!d || d.by !== id || d.role !== 'seller' || d.state !== 'asked') return
    if (fr.outcome === 'accepted' && byAgent(fr.item) && (await f.checkCountersigned(d.purchase, fr.item).catch(() => false))) {
      d.seller = fr.item; d.state = 'agreed'
      session.sendMarket(d.peer, { k: 'accepted', ref: d.ref, item: fr.item })
    } else if (fr.outcome === 'declined') {
      d.state = 'declined'
      session.sendMarket(d.peer, { k: 'declined', ref: d.ref, why: String(fr.why ?? '').slice(0, 200) })
    }
  } else if (t === 'market.step') {
    // bridge-out belongs to no deal, and eagent sends it without a ref.
    if (fr.step === 'bridge-out') { await bringBackStep(id); await save(); emit(); return }
    const d = M.deals[fr.ref]
    if (!d || d.by !== id) return
    await agentStep(id, d, fr.step, fr.args ?? {}).catch((e) => session.sendAgentMarket(id, { type: 'market.deal', ref: d.ref, role: d.role, state: d.state, chain: d.chain ?? null, step: fr.step, error: e.code ?? e.message }))
  } else if (t === 'market.goods') {
    // v0.5: my agent, the deal's seller, delivers the goods; passed on only once the price is held.
    const d = M.deals[fr.ref]
    if (!d || d.by !== id || d.role !== 'seller' || !byAgent(fr.item)) { note(id, 'held its goods back: not a sale it makes'); await save(); emit(); return }
    await refresh(d.ref).catch(() => {})
    if (d.chain?.state !== 'held' || !d.matches) { note(id, 'held its goods back: the price is not in escrow yet'); await save(); emit(); return }
    try {
      const g = await f.checkGoods(fr.item, { seller: d.offer?.signer, ref: d.ref, text: fr.text })
      session.sendMarket(d.peer, { k: 'goods', ref: d.ref, item: fr.item, name: String(fr.name ?? 'goods.txt').slice(0, 120), mime: 'text/plain', text: String(fr.text) })
      d.goods = { ...g, item: fr.item, text: String(fr.text), at: Date.now(), sent: true }
      note(id, `delivered the goods (${g.size} bytes) in deal ${d.ref.slice(0, 8)}`)
    } catch (e) { note(id, `held its goods back: ${e.code ?? e.message}`) }
  } else if (t === 'market.delivered') {
    const d = M.deals[fr.ref]
    if (!d || d.by !== id || d.role !== 'buyer' || !byAgent(fr.item) || fr.item.statement.split('|')[2] !== d.ref) return
    session.sendMarket(d.peer, { k: 'delivered', ref: d.ref, item: fr.item })
  }
  await save(); emit()
}
