// AVER: Averato City's currency (1 AVER = 1 kWh of electricity used in the
// city), in the person's own wallet (from their recovery words).
//   - Opening the account: the server asks the Averato Ledger for a text
//     naming the person; the wallet signs it; the Ledger opens the account
//     in their full name, bound to this wallet.
//   - Using it: the citizen API (relayed by our server): sign in with the
//     wallet, then balance, history, payments; each payment's exact text is
//     shown and signed by the wallet.
import { api, request, download } from './api.js'
import * as txcheck from './txcheck.js'
import { readRecoveryText } from './recoveryfmt.js'
import { buildMandate, readMandate } from './mandatefmt.js'
import { language } from './i18n.js'
import * as session from './session.js'

let citizen = null          // { token, participant }

const call = (method, path, body) =>
  request(method, `/api/aver/citizen${path}`, body,
          { ...(citizen ? { 'X-Aver-Session': citizen.token } : {}), ...(method === 'POST' ? { 'Idempotency-Key': crypto.randomUUID() } : {}) })

// For GeoGame's sign-in only (components/GameView.jsx checks the text first).
export const walletAddress = () => wallet().address
export const signAccountText = (text) => wallet().signMessage(text)

const wallet = () => {
  const k = session.keys()
  if (!k) throw new Error('locked')
  session.touch()
  return k.wallet
}

export async function open(fullName) {
  const { nonce, message } = await api.averLinkChallenge(fullName)
  const signature = await wallet().signMessage(message)
  return api.averLink(nonce, signature)
}

// One sign-in at a time. Every screen asks for the session as it loads, and
// until the first sign-in finished each of them started its own: opening the app
// on averato.com made seven challenges, seven wallet signatures and seven Ledger
// sessions in the same second. Callers now share the sign-in already under way;
// if it fails, the next caller starts afresh.
let signingIn = null
async function signedIn() {
  if (citizen) return citizen
  signingIn ??= (async () => {
    const w = wallet()
    const c = await call('POST', '/challenge', { eth_address: w.address })
    const s = await call('POST', '/session', { nonce: c.nonce, signature: await w.signMessage(c.message) })
    citizen = { token: s.token, participant: s.participant }
    return citizen
  })().finally(() => { signingIn = null })
  return signingIn
}

export const forget = () => { citizen = null }

export async function balance() {
  const c = await signedIn()
  return call('GET', `/accounts/${c.participant.participant_id}/balance`)
}

// Monthly statements (P-4): the months with movements (and the current one,
// provisional), one month's statement, and the same as a CSV or PDF file whose
// fingerprint (SHA-256 of the CSV) lets whoever receives it compare.
export async function statements() {
  const c = await signedIn()
  return call('GET', `/accounts/${c.participant.participant_id}/statements`)
}
export async function statement(month) {
  const c = await signedIn()
  return call('GET', `/accounts/${c.participant.participant_id}/statements/${month}`)
}
export async function statementFile(month, format) {
  const c = await signedIn()
  if (!['csv', 'pdf'].includes(format)) throw new Error('bad_format')
  return download(`/api/aver/citizen/accounts/${c.participant.participant_id}/statements/${month}?format=${format}`,
                  citizen ? { 'X-Aver-Session': citizen.token } : {})
}

export async function activity() {
  const c = await signedIn()
  return call('GET', `/accounts/${c.participant.participant_id}/activity`)
}

// Pay an AVER id: prepared by Averato, its text shown (confirm(text) ->
// true/false), signed by the wallet.
export async function pay(to, micro, purpose, confirm) {
  const c = await signedIn()
  const op = await call('POST', '/transfers', { from: c.participant.participant_id, to, amount: String(micro), purpose })
  const has = (o) => o.message && (o.tx || o.sign_bytes)
  let full = has(op) ? op : await call('GET', `/operations/${op.operation_id}`)
  // A transaction may be a moment behind its text, so give it a short chance
  // rather than describing nothing. Three tries, a quarter of a second apart.
  for (let i = 0; i < 3 && full.message && !full.tx && !full.sign_bytes; i++) {
    await new Promise((r) => setTimeout(r, 250))
    full = await call('GET', `/operations/${op.operation_id}`)
  }
  // Read from the transaction itself, as every other signature is (signOp): a plain payment was the one
  // that showed only the server's text (found in testing, 24 Dec). One whose signature would not belong to
  // it is refused here, before anyone is asked.
  await txcheck.refreshIfUnknown(full.tx)
  const checked = txcheck.check({ tx: full.tx, message: full.message, sign_bytes: full.sign_bytes, auth: full.auth, claimed: full })
  if (checked.ok === false) {
    await call('POST', `/operations/${op.operation_id}/cancel`, {}).catch(() => {})
    throw Object.assign(new Error(checked.why), { code: checked.why })
  }
  if (!(await confirm(full.message, checked))) {
    await call('POST', `/operations/${op.operation_id}/cancel`, {}).catch(() => {})
    throw new Error('cancelled')
  }
  const done = await call('POST', `/operations/${op.operation_id}/signature`, { signature: await wallet().signMessage(full.message) })
  if (done.state === 'final' || done.state === 'included') return done
  throw new Error(done.error ?? done.state)
}

// -- Buying AVER from a producer, and selling it back (the Ledger's exchange) --
export const exchangePrice = async () => { await signedIn(); return (await call('GET', '/exchange/price')).price }
export const producers = async () => { await signedIn(); return (await call('GET', '/exchange/producers')).producers ?? [] }
export async function myOrders() {
  const c = await signedIn()
  return (await call('GET', `/exchange/orders?participant_id=${c.participant.participant_id}`)).orders ?? []
}
export async function buy(producerId, micro) {
  const c = await signedIn()
  return call('POST', '/exchange/buy', { participant_id: c.participant.participant_id, producer_id: producerId, amount: String(micro) })
}
// Selling back: the seller's wallet signs the AVER into the escrow (confirm(text)).
export async function sell(producerId, micro, payout, confirm) {
  const c = await signedIn()
  const op = await call('POST', '/exchange/sell', { participant_id: c.participant.participant_id, producer_id: producerId, amount: String(micro), payout })
  return signOp(op, confirm)
}
// The euros arrived: the seller releases the AVER to the producer.
export async function confirmEuros(orderId, confirm) {
  return signOp(await call('POST', `/exchange/orders/${orderId}/confirm`, {}), confirm)
}
async function signOp(op, confirm) {
  const full = op.message ? op : await call('GET', `/operations/${op.operation_id}`)
  // What is really being signed, read from the transaction itself and not from
  // the server's text (lib/txcheck.js; Payment Rings X-6). A transaction whose
  // signature would not belong to it is refused here, before anyone is asked.
  // AverToken and AgentToken share their function ids, so only this chain's
  // addresses say whether AVER or AT moves. lib/rings.js tells txcheck them
  // once per session; until it has, nothing is assumed (no Agent Ring, no AT).
  // `auth` comes with a person's own operation: the fee and gas price its
  // generalized account will be charged, which are part of the hash its text
  // names. Without it (an agent's operation, or an older Ledger) the check
  // falls back to the plain transaction hash, as before.
  // Whose signature the chain is waiting for. sign_bytes is the own-key shape
  // (the agent signs network_id || BLAKE2b(tx) itself); a person's operation
  // carries CompanyAuth's text and its fee data instead. Signing the wrong one
  // produces a signature the chain refuses, so this refuses first and says why.
  if (full.sign_bytes && !full.auth) {
    await call('POST', `/operations/${op.operation_id}/cancel`, {}).catch(() => {})
    throw Object.assign(new Error('the_agent_signs_this_one'), { code: 'the_agent_signs_this_one' })
  }
  await txcheck.refreshIfUnknown(full.tx)
  const checked = txcheck.check({ tx: full.tx, message: full.message, sign_bytes: full.sign_bytes, auth: full.auth, claimed: full })
  if (checked.ok === false) {
    await call('POST', `/operations/${op.operation_id}/cancel`, {}).catch(() => {})
    throw Object.assign(new Error(checked.why), { code: checked.why })
  }
  // A company account signed by several members (FirmAuth, e.g. 2 of 3): one
  // member declining leaves it for the others instead of cancelling it, and
  // after a signature it may still be waiting for the next member.
  const shared = Number(full.needed ?? 1) > 1 || (Array.isArray(full.signers) && full.signers.length > 1)
  // A company operation this phone's wallet doesn't sign for (it isn't one of
  // the company's signers): nobody here is asked to sign; it waits for them.
  const signers = Array.isArray(full.signers) ? full.signers.map((x) => String(x).toLowerCase()) : null
  if (signers && !signers.includes(wallet().address.toLowerCase())) {
    return { ...full, state: 'awaiting_signature', waiting_for_others: true, not_my_signature: true, operation_id: op.operation_id }
  }
  if (!(await confirm(full.message, checked))) {
    if (!shared) await call('POST', `/operations/${op.operation_id}/cancel`, {}).catch(() => {})
    throw new Error('cancelled')
  }
  const done = await call('POST', `/operations/${op.operation_id}/signature`, { signature: await wallet().signMessage(full.message) })
  if (done.state === 'final' || done.state === 'included') return done
  // A signature accepted and the operation still waiting: other signers come next.
  if (done.state === 'awaiting_signature') return { ...done, waiting_for_others: true }
  throw new Error(done.error ?? done.state)
}

// -- The Payment Rings' own endpoints (lib/rings.js) --
// The same citizen session and the same signing: the Ledger prepares an
// operation with its exact text, the person reads it, the wallet signs it.
export const ringsRead = async (method, path, body) => { await signedIn(); return call(method, path, body) }
// The prepared operation and the signed outcome are both answered: the Ledger
// names what it will do when it prepares the operation (a settlement's
// from_balance and from_credit), and whether it went through when it is signed.
export async function ringsOp(method, path, body, confirm) {
  await signedIn()
  const prepared = await call(method, path, body)
  const done = await signOp(prepared, confirm)
  return { ...prepared, ...done }
}

// -- The marketplace's escrow (MarketEscrow, no admin; lib/market.js) --
// My account on the chain (ak_…): the one offers name, and the escrow pays.
export const myAccount = async () => (await signedIn()).participant.account
export const myParticipantId = async () => (await signedIn()).participant.participant_id
// A step of a deal, signed by my wallet: open, pay, approve, dispute, settle, cancel.
export async function marketStep(step, body, confirm) {
  const c = await signedIn()
  return signOp(await call('POST', `/market/${step}`, { participant_id: c.participant.participant_id, ...body }), confirm)
}
// The deal as the chain holds it (null: not opened yet).
export async function marketDeal(ref) {
  await signedIn()
  try { return await call('GET', `/market/deals/${ref}`) } catch (e) { if (e.status === 404) return null; throw e }
}

// -- My own agent's account: its key is the agent's alone (protocol 2.3 §9.3) --
// The text the agent signs to open its account: { nonce, message, sign_bytes }.
export const agentChallenge = async (name) => { await signedIn(); return call('POST', '/agents/challenge', { name }) }
// Open it with the agent's signature: the agent's participant (owner: me).
export const agentOpen = async (nonce, account, signature) => { await signedIn(); return call('POST', '/agents', { nonce, account, signature }) }
// A step for my agent's account: prepared by the Ledger -> { operation_id, sign_bytes, tx, message }; only the agent signs it.
export async function prepareFor(participantId, step, body) {
  await signedIn()
  const op = await call('POST', `/market/${step}`, { participant_id: participantId, ...body })
  return op.sign_bytes ? op : call('GET', `/operations/${op.operation_id}`)
}
export async function transferFor(from, to, micro, purpose) {
  await signedIn()
  return call('POST', '/transfers', { from, to, amount: String(micro), purpose })
}
export const signedBy = async (opId, signature) => { await signedIn(); return call('POST', `/operations/${opId}/signature`, { signature }) }
export const participantIdOf = async () => (await signedIn()).participant.participant_id
// My agent's limits, set by me, its owner, with my wallet: until then it moves
// nothing. A ring of 'at' sets what it may spend of its OWN AT (AgentToken);
// the default 'ct' sets what it may spend of my AVER (AverToken). They are
// separate numbers on separate tokens, so the ring is never guessed.
const RING_ON_THE_WIRE = { AVER: 'AVER', AVERa: 'AVERa' }   // every deployed Ledger takes the names and refuses the unknown; see above
const RING_NAMED = { ct: 'AVER', at: 'AVERa', aver: 'AVER', avera: 'AVERa' }   // older words still answer
export async function setLimits(participantId, perTx, perDay, perPeriod, confirm, ring = 'AVER') {
  await signedIn()
  const r = RING_NAMED[String(ring).toLowerCase()] ?? ring
  if (r !== 'AVER' && r !== 'AVERa') throw new Error('bad_ring')
  const wire = RING_ON_THE_WIRE[r]
  return signOp(await call('POST', '/limits', {
    participant_id: participantId, per_tx: String(perTx), per_day: String(perDay), per_period: String(perPeriod),
    ...(wire === 'ct' ? {} : { ring: wire }),         // the consumer ring is the Ledger's default
  }), confirm)
}

// -- Payment requests: a shop asks, the payer scans (or types the code) and pays --

// What a QR or a typed code points to: { id } | { code } | null.
// "averato-pay:<id>" (the app's own), "https://…/r/<id>" (a vending machine's), or a 6-character code.
export function parsePayCode(text) {
  const t = (text ?? '').trim()
  // A shop's payment page (/pay/<id>, merchant checkout) is a payment link too.
  let m = /^averato-pay:([0-9a-f-]{36})$/.exec(t) ?? /^https:\/\/[a-z0-9.-]+\/(?:r|pay)\/([0-9a-f-]{36})(?:[?#].*)?$/.exec(t)
  if (m) return { id: m[1] }
  m = /^[A-Za-z0-9]{6}$/.exec(t)
  return m ? { code: t.toUpperCase() } : null
}
export const payCode = (id) => `averato-pay:${id}`

export async function requestPayment(micro, purpose) {
  const c = await signedIn()
  return call('POST', '/payment-requests', { payee_id: c.participant.participant_id, amount: String(micro), purpose: purpose || undefined, expires_in: 600 })
}
export const getRequest = async (ref) => { await signedIn(); return ref.id ? call('GET', `/payment-requests/${ref.id}`) : call('GET', `/payment-request-codes/${ref.code}`) }
export const cancelRequest = async (id) => { await signedIn(); return call('POST', `/payment-requests/${id}/cancel`, {}) }

// -- Customer support (P-8) ----------------------------------------------------------------------
// The person's own cases with Averato support: open one (about a payment of
// theirs, if it is), read the thread, write again (which reopens a resolved
// one), close it. Support never asks for recovery words or keys and cannot
// move or reverse a payment; each case carries that notice.
// Support answers in Bulgarian or English, as the app's own language is set.
const supportLang = () => (language() === 'bg' ? 'bg' : 'en')
export async function openCase(topic, subject, message, operationId) {
  await signedIn()
  return call('POST', '/support/cases', { topic, subject, message, operation_id: operationId || undefined, language: supportLang() })
}
export const myCases = async () => { await signedIn(); const r = await call('GET', '/support/cases'); return r?.cases ?? [] }
export const supportCase = async (id) => { await signedIn(); return call('GET', `/support/cases/${id}`) }
export const writeCase = async (id, message) => { await signedIn(); return call('POST', `/support/cases/${id}/messages`, { message, language: supportLang() }) }
// The support desk, for the people on the Ledger's support list (403 for anyone else).
export const supportQueue = async (state) => { await signedIn(); const r = await call('GET', `/support/queue${state ? `?state=${encodeURIComponent(state)}` : ''}`); return r?.cases ?? r?.queue ?? (Array.isArray(r) ? r : []) }
export const queueCase = async (id) => { await signedIn(); return call('GET', `/support/queue/${id}`) }
export const replyCase = async (id, message) => { await signedIn(); return call('POST', `/support/queue/${id}/reply`, { message }) }
export const setCaseState = async (id, state) => { await signedIn(); return call('POST', `/support/queue/${id}/state`, { state }) }
export const closeCase = async (id) => { await signedIn(); return call('POST', `/support/cases/${id}/close`, {}) }

// -- Account security (P-6) ----------------------------------------------------------------------
// Recovery through trusted contacts: the person names 1–5 other people and how
// many must confirm; any of them can ask for a recovery to a new wallet, each
// confirms by signing the contract's own text, and after 3 days (which the old
// phone can stop) the account answers to the new wallet. Nothing of Averato's
// can move an account by itself.
// The energy desk's sign-in (a producer's or trader's web desk, P-12): the QR
// code "averato-desk:<login_id>"; reading the request and deciding it, for one
// of the person's companies. The desk can't move AVER.
export function parseDeskCode(text) {
  const m = /^averato-desk:([A-Za-z0-9_-]{8,64})$/.exec(String(text ?? '').trim())
  return m ? m[1] : null
}
export const deskLogin = async (id) => { await signedIn(); return call('GET', `/desk/logins/${id}`) }
export const deskDecide = async (id, company, approve) => { await signedIn(); return call('POST', `/desk/logins/${id}/decide`, approve ? { participant_id: company, approve: true } : { approve: false }) }
export const myWallet = () => wallet().address
export { readRecoveryText }
export const recovery = async () => { await signedIn(); return call('GET', '/recovery') }
export const setTrustedContacts = (ids, needed, confirm) => ringsOp('POST', '/recovery/contacts', { contacts: ids, needed }, confirm)
export async function askRecovery(personId, newEth) {
  await signedIn()
  if (!/^0x[0-9a-fA-F]{40}$/.test(newEth)) throw Object.assign(new Error('bad_wallet'), { code: 'bad_wallet' })
  return call('POST', '/recovery/requests', { person_id: personId, new_eth: newEth.toLowerCase() })
}
// Confirming a recovery: the phone signs only a text that IS a recovery text,
// for the wallet the contact was shown, and nothing else.
export async function confirmRecovery(req, expectWallet) {
  await signedIn()
  const r = readRecoveryText(req.text)
  if (!r) throw Object.assign(new Error('not_a_recovery_text'), { code: 'not_a_recovery_text' })
  if (expectWallet && r.newWallet !== String(expectWallet).toLowerCase()) throw Object.assign(new Error('another_wallet'), { code: 'another_wallet' })
  return call('POST', `/recovery/requests/${req.request_id}/confirm`, { signature: await wallet().signMessage(req.text) })
}
export const cancelRecovery = (confirm) => ringsOp('POST', '/recovery/cancel', {}, confirm)
// A new phone while the old one still works: the account answers to the new wallet.
export async function changeMyWallet(newEth, confirm) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(newEth)) throw Object.assign(new Error('bad_wallet'), { code: 'bad_wallet' })
  return ringsOp('POST', '/account/key', { new_eth: newEth.toLowerCase() }, confirm)
}
// A company's signers (FirmAuth): which members sign, and how many must.
export const setFirmSigners = (company, members, threshold, confirm) =>
  ringsOp('POST', '/firm/signers', { participant_id: company, members, threshold }, confirm)
// A company's history, as one of its members (the company's operations waiting
// for its signers show there, state awaiting_signature).
export const companyActivity = async (co) => { await signedIn(); return call('GET', `/accounts/${co}/activity?participant_id=${encodeURIComponent(co)}`) }
// A company operation waiting for my signature as one of its signers.
export async function signWaiting(company, operationId, confirm) {
  await signedIn()
  return signOp({ operation_id: operationId }, confirm)
}

// -- Reporting a payment (P-7) -------------------------------------------------------------------
// The payer reports a final payment (a mistake, fraud, or not received); the
// receiver returns it, a transfer back of the same amount that they sign, or
// declines. Both see the reports; nothing is taken from anyone without their
// own signature.
export async function reportPayment(operationId, reason, message) {
  await signedIn()
  return call('POST', '/payment-reports', { operation_id: operationId, reason, message: message || undefined })
}
export async function paymentReports() {
  const c = await signedIn()
  const r = await call('GET', '/payment-reports')
  const mine = c.participant.participant_id
  return (Array.isArray(r) ? r : r?.reports ?? []).map((x) => ({ ...x, iPaid: x.payer?.participant_id === mine }))
}
export const returnReported = (id, confirm) => ringsOp('POST', `/payment-reports/${id}/return`, {}, confirm)
export const declineReported = async (id, message) => { await signedIn(); return call('POST', `/payment-reports/${id}/decline`, { message: message || undefined }) }

// -- A company's members (P-9) -----------------------------------------------------------------
// A person who is a company's owner, operator or viewer acts for it by naming
// its participant_id; the Ledger honours it with that role and ignores it for
// anyone else. What moves a company's AVER is still signed by the company's
// own wallet, so none of these moves money: the till only asks for payments.
const enc = encodeURIComponent
// The addresses this person's account had before it moved to new account
// contracts (the Ledger lists them), so the phone can re-sign what named them.
export async function previousAccounts() {
  await signedIn()
  const r = await call('GET', '/me/participants')
  return r?.previous_accounts ?? r?.participants?.flatMap((p) => p.previous_accounts ?? []) ?? []
}
export async function myCompanies() {
  await signedIn()
  const r = await call('GET', '/me/participants')
  return r?.companies ?? []
}
// Opening a company (P-10): its legal name and, if it has one, its EIK (9 or 13
// digits). The person becomes its owner, and its account is signed by the
// person's own wallet (1 of 1) until the owner names its signers. Not verified
// until an Averato admin verifies it.
export async function openCompany(name, eik, address) {
  await signedIn()
  return call('POST', '/companies', { name, eik: eik || undefined, address: address || undefined })
}
// The till: a payment request to the company, and reading or withdrawing it.
export async function tillRequest(company, micro, purpose) {
  await signedIn()
  return call('POST', '/payment-requests', { payee_id: company, amount: String(micro), purpose: purpose || undefined, expires_in: 600 })
}
export const tillRead = async (company, id) => { await signedIn(); return call('GET', `/payment-requests/${id}?participant_id=${enc(company)}`) }
// Refunds (merchant checkout §6): the company's paid requests, one found by its
// 6-character code or its id, and a refund of it, full or partial, which the
// company's wallet signs (its owner's own, or its signers in turn). "key" makes
// a retry the same refund, so one is kept per refund. The AVER goes back to
// whoever paid; the company never learns who that was.
const enc2 = encodeURIComponent
export const companyRequests = async (co) => { await signedIn(); const r = await call('GET', `/payment-requests?participant_id=${enc2(co)}&state=paid`); return r?.requests ?? r?.items ?? (Array.isArray(r) ? r : []) }
export async function companyRequest(co, ref) {
  await signedIn()
  const q = `participant_id=${enc2(co)}`
  return /^[A-Za-z0-9]{6}$/.test(ref) ? call('GET', `/payment-request-codes/${ref.toUpperCase()}?${q}`) : call('GET', `/payment-requests/${ref}?${q}`)
}
// The Ledger answers with the operation nested ({request_id, key, amount,
// result, operation}), or, for the same key again, only its operation_id.
export async function refund(co, id, key, amount, reason, confirm) {
  await signedIn()
  const r = await call('POST', `/payment-requests/${id}/refund`, { participant_id: co, key, amount: amount === 'full' ? 'full' : String(amount), reason })
  const op = r?.operation ?? (r?.operation_id ? { operation_id: r.operation_id } : null)
  if (!op) return r                                  // nothing left to refund
  return { ...r, ...(await signOp(op, confirm)) }
}
// Recurring payroll (a company's): a saved list of payees and amounts with a
// day of the month; each month a run is due, which the company approves (it
// becomes a bulk payment: the list is signed, then funded with its total) or
// skips. Signed by the company's signers, as any company payment.
export const payrolls = async (co) => { await signedIn(); const r = await call('GET', `/payrolls?participant_id=${enc2(co)}`); return r?.payrolls ?? [] }
export const savePayroll = async (co, name, day, items) => { await signedIn(); return call('POST', '/payrolls', { participant_id: co, name, day_of_month: day, items: items.map((x) => ({ ...x, amount: String(x.amount) })) }) }
export const updatePayroll = async (co, id, patch) => { await signedIn(); return call('POST', `/payrolls/${id}`, { participant_id: co, ...patch }) }
export const payrollRuns = async (co) => { await signedIn(); const r = await call('GET', `/payroll-runs?participant_id=${enc2(co)}`); return r?.runs ?? [] }
export const skipRun = async (co, id) => { await signedIn(); return call('POST', `/payroll-runs/${id}/skip`, { participant_id: co }) }
// Approving: the batch's list is signed now; its funding is prepared once that
// is on the chain, and signed next (the same operation however often asked).
export const approveRun = (co, id, confirm) => ringsOp('POST', `/payroll-runs/${id}/approve`, { participant_id: co }, confirm)
export const companyBatch = async (co, id) => { await signedIn(); return call('GET', `/bulk-payments/${id}?participant_id=${enc2(co)}`) }
export const fundCompanyBatch = (co, id, confirm) => ringsOp('POST', `/bulk-payments/${id}/fund`, { participant_id: co }, confirm)
export const tillCancel = async (company, id) => { await signedIn(); return call('POST', `/payment-requests/${id}/cancel`, { participant_id: company }) }
// The owner's: merchant keys (each shown once), webhooks (the secret shown once), members.
export const merchantKeys = async (co) => { await signedIn(); return call('GET', `/merchant-keys?payee_id=${enc(co)}`) }
export const createMerchantKey = async (co, label) => { await signedIn(); return call('POST', '/merchant-keys', { payee_id: co, label }) }
export const revokeMerchantKey = async (co, id) => { await signedIn(); return call('POST', `/merchant-keys/${id}/revoke`, { payee_id: co }) }
export const webhooks = async (co) => { await signedIn(); return call('GET', `/webhook-subscriptions?payee_id=${enc(co)}`) }
export const addWebhook = async (co, url) => { await signedIn(); return call('POST', '/webhook-subscriptions', { payee_id: co, url }) }
export const removeWebhook = async (co, id) => { await signedIn(); return call('DELETE', `/webhook-subscriptions/${id}?payee_id=${enc(co)}`) }
export const rotateWebhook = async (co, id) => { await signedIn(); return call('POST', `/webhook-subscriptions/${id}/rotate-secret`, { payee_id: co }) }
export const members = async (co) => { await signedIn(); return call('GET', `/participants/${co}/members`) }
export const addMember = async (co, person, role) => { await signedIn(); return call('POST', `/participants/${co}/members`, { person_id: person, role }) }
export const removeMember = async (co, person) => { await signedIn(); return call('POST', `/participants/${co}/members/${person}/remove`, {}) }

// Pay a request: exactly its amount, to its payee, naming it.
export async function payRequest(req, confirm) {
  const c = await signedIn()
  const op = await call('POST', '/transfers', { from: c.participant.participant_id, to: req.payee.participant_id, amount: req.amount,
                                                request_id: req.request_id, purpose: req.purpose ?? undefined })
  const full = op.message ? op : await call('GET', `/operations/${op.operation_id}`)
  if (!(await confirm(full.message))) {
    await call('POST', `/operations/${op.operation_id}/cancel`, {}).catch(() => {})
    throw new Error('cancelled')
  }
  const done = await call('POST', `/operations/${op.operation_id}/signature`, { signature: await wallet().signMessage(full.message) })
  if (done.state === 'final' || done.state === 'included') return done
  throw new Error(done.error ?? done.state)
}

export const fmt = (micro) => (Number(micro ?? 0) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 6 })
export function toMicro(v) {
  const m = String(v ?? '').trim().replace(',', '.').match(/^(\d+)(?:\.(\d{1,6}))?$/)
  return m ? Number(m[1]) * 1e6 + Number((m[2] ?? '').padEnd(6, '0')) : null
}

// The Averato Investment Platform (relayed: /api/invest/*), signed in with the
// person's own Ledger session (its "citizen" mode). The wallet signs only the
// mandate, whose text the phone builds itself and compares byte for byte with
// the platform's (lib/mandatefmt.js).
const inv = async (method, path, body) => { await signedIn(); return request(method, `/api/invest${path}`, body, { 'X-Aver-Session': citizen.token }) }
export const investMe = () => inv('GET', '/me')
export async function investEnroll() { const c = await signedIn(); return inv('POST', '/me/enroll', { name: c.participant.display_name ?? c.participant.name }) }
export const investLeave = () => inv('POST', '/me/leave', {})
export const investProposals = () => inv('GET', '/me/proposals')
export const investProject = (slug) => inv('GET', `/projects/${encodeURIComponent(slug)}`)
export const investNotices = () => inv('GET', '/notices')
export const investAction = (type, data = {}) => inv('POST', '/actions', { type, ...data })
export async function investSignMandate(form, confirm) {
  const c = await signedIn()
  const body = { kinds: form.kinds, cities: form.cities, max_risk: form.risk, max_term_months: form.term,
                 max_per_project: form.perProject, budget: form.budget, valid_until: form.until }
  const r = await inv('POST', '/me/mandate/text', body)
  const mine = buildMandate({ investor: c.participant.participant_id, mandate: r?.mandate_id, ...form })
  if (r?.text !== mine || !readMandate(r.text)) throw Object.assign(new Error('mandate_text_differs'), { code: 'mandate_text_differs' })
  if (!(await confirm(readMandate(r.text)))) throw Object.assign(new Error('cancelled'), { code: 'cancelled' })
  const signature = await wallet().signMessage(r.text)
  return investAction('mandate_set', { mandate_id: r.mandate_id, ...body, signature })
}
