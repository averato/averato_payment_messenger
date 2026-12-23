// The Payment Rings, as the phone sees them (Averato Payment Rings v0.0.6;
// averato_payment_rings docs/LEDGER_MAPPING.md and docs/OPERATION_TEXTS.md).
//
// The owner's order of work (OD-6): first the electricity bill and settling it
// with the essential credit line, essential first; then the three rings in the
// wallet and agents in AT.
//
// Everything here is read for the signed-in person only (citizen scope, C3):
// what they owe, what they consumed, their interest-free essential credit line
// and whether they are blocked. Nothing of it is kept on our server; it comes
// from the Ledger through the same relayed citizen API as the wallet
// (lib/aver.js), and the exact text of every operation is shown before the
// wallet signs it.
//
// The Ledger does not serve these yet. Until it does, `available()` is false
// and the screens say so rather than failing: this ships before the Ledger
// side and must not disturb the AVER tab.
import * as aver from './aver.js'
import { readContracts } from './ringsfmt.js'
import * as txcheck from './txcheck.js'
export * from './ringsfmt.js'

export const MICRO = 1000000n

// -- What the Ledger is asked for -----------------------------------------------------------------
// The shapes agreed with the rings session (its items 1-2). Each is read with
// the person's own citizen session; a 404 means this site's Ledger has no
// rings support yet.

let supported = null                       // null: not asked yet

export const available = () => supported === true

const ask = async (path) => {
  // The site says whether its Ledger carries the rings (/api/info -> rings), so
  // nothing is asked where they are not served. A 404 is still handled below,
  // for a site that says yes before its Ledger is ready.
  if (typeof window !== 'undefined' && window.__rings === false) return null
  if (supported === false) return null                 // only where the site says it serves no rings
  try {
    const r = await aver.ringsRead('GET', path)
    supported = true
    if (unavailable) clearChainTrouble()             // it answered: whatever it was has passed
    // The first call that works is the first moment there is a session, so it
    // is when to learn this chain's contracts: before that, asking cannot
    // succeed, and the signing screen needs them to tell AVER from AT.
    if (chain === null && path !== '/chain/contracts') contracts().catch(() => {})
    return r
  } catch (e) {
    // "You are not a consumer here" is about this person, not about this
    // Ledger: it becomes false the day they get a meter (C2), so it is not
    // remembered — nothing is shown now, and the next visit asks again.
    if (e.code === 'not_a_consumer' || e.code === 'no_essential_credit') return null
    if (e.status === 503 || e.code === 'CHAIN_UNAVAILABLE') {
      unavailable = Date.now()
      watchers.forEach((fn) => fn(true))
      throw e
    }
    if (e.status === 404 || e.code === 'not_found') return null
    throw e
  }
}

// This cycle's electricity: what is owed now, what is still expected, the due
// date, and whether new issuance and credit are blocked.
export const bill = () => ask('/energy/bill')

// The cycle's consumption, by day (kWh), matched and unmatched.
export const consumption = (days = 30) => ask(`/energy/consumption?days=${Number(days) || 30}`)

// The household's essential credit line: interest-free, drawn by the Ledger
// only to settle electricity (S-13, P-118).
export const credit = () => ask('/credit/essential')

// How much of their own money a household may put into the Investment Ring
// now: electricity and any credit owed come first (readHeadroom works the same
// sum out, so the two can be compared). Nothing in the app spends it yet — the
// Investment eAgent's own screens wait on the owner's decisions (OD-9).
export const headroom = () => ask('/investment/headroom')

// -- The Agent Ring (docs/AGENT_RING.md) ----------------------------------------------------------
// A person never holds AT: it is held by their agents. The bridge moves value
// 1:1 — topping up burns the person's CT and mints the agent's AT, bringing it
// back does the reverse — and a top-up never takes what the electricity bill
// needs (essential first).

// This chain's contract addresses, asked once and kept for the session: the
// signing screen needs them to tell AVER from AT (lib/txcheck.js).
let chain = null
// When the chain last failed to answer, and who wants to know. Absence of data
// and a chain that did not answer are different things, and only one of them is
// worth asking again about.
let unavailable = null
const watchers = new Set()
export const chainUnavailable = () => unavailable
export function onChainTrouble(fn) { watchers.add(fn); return () => watchers.delete(fn) }
export const clearChainTrouble = () => { unavailable = null; watchers.forEach((fn) => fn(false)) }
export async function contracts() {
  if (chain !== null) return chain
  const a = await ask('/chain/contracts').catch(() => null)
  chain = readContracts(a)                         // null on an older Ledger: then there is no Agent Ring
  txcheck.useChain(chain)                          // so the signing screen can tell AVER from AT
  return chain
}
export const chainKnown = () => chain
txcheck.useChainRefresher(() => { chain = null; return contracts() })

// The chain's own top height. A purse certificate says which height it was
// signed at, so this is how a payee learns how stale it is.
export const chainTop = async () => {
  const c = await ask('/chain').catch(() => null)
  const h = c?.height ?? c?.top_height ?? c?.top?.height ?? null
  return h === null ? null : Number(h)
}

// -- Metered sessions (M-6) --
export const sessions = (agentId) => ask(`/agents/sessions${agentId ? `?agent_id=${encodeURIComponent(agentId)}` : ''}`)

export async function openSession({ agent, provider, max, durationMs, graceMs, maxUnvouchered }, confirm) {
  const participant_id = await aver.participantIdOf()
  const body = { participant_id, provider_id: provider, max: String(max) }
  if (agent) body.agent_id = agent
  if (durationMs) body.duration_ms = durationMs
  if (graceMs) body.grace_ms = graceMs
  if (maxUnvouchered) body.max_unvouchered = String(maxUnvouchered)
  // Opening does not move money; paying into the escrow is the next step, and
  // the Ledger gives the session's reference with the operation.
  return aver.ringsOp('POST', '/agents/sessions', body, confirm)
}
export async function paySession({ agent, ref }, confirm) {
  const participant_id = await aver.participantIdOf()
  return aver.ringsOp('POST', '/agents/sessions/pay', { participant_id, ...(agent ? { agent_id: agent } : {}), ref }, confirm)
}
export async function cancelSession({ agent, ref }, confirm) {
  const participant_id = await aver.participantIdOf()
  return aver.ringsOp('POST', '/agents/sessions/cancel', { participant_id, ...(agent ? { agent_id: agent } : {}), ref }, confirm)
}
export async function reclaimSessions({ agent, refs }, confirm) {
  const participant_id = await aver.participantIdOf()
  return aver.ringsOp('POST', '/agents/sessions/reclaim', { participant_id, ...(agent ? { agent_id: agent } : {}), refs }, confirm)
}

// The person's three rings at once: their own CT, their agents' AT, their IT.
export const balances = () => ask('/rings/balances')

// The person's own agents, with the ceiling over all of them and how much may
// be topped up now.
export const myAgents = () => ask('/agents/mine')

// One ceiling over all of a person's agents.
export async function setCeiling(micro, confirm) {
  return aver.ringsOp('POST', '/agents/ceiling', { ceiling: String(micro) }, confirm)
}

// Into the Agent Ring and back out of it. Both are prepared by the Ledger and
// signed, so the person reads what moves before it moves.
export async function topUp(agentId, micro, confirm) {
  return aver.ringsOp('POST', '/agents/topup', { agent_id: agentId, amount: String(micro) }, confirm)
}
export async function bringBack(agentId, micro, confirm) {
  return aver.ringsOp('POST', '/agents/bring-back', { agent_id: agentId, amount: String(micro) }, confirm)
}

// Repay what was drawn on the interest-free line (the AVER is burned). A
// household signs each draw itself — the owner decided against a standing
// permission (C4) — so this is the only way money goes back onto a line from
// the phone.
export async function repay(micro, confirm) {
  const participant_id = await aver.participantIdOf()
  return aver.ringsOp('POST', '/credit/repay', { participant_id, amount: String(micro) }, confirm)
}

// Settle the bill, in whole or in part (TR-030; partial settlement allowed,
// oldest debts first). The Ledger prepares the operation and its text, which
// names what comes from the person's money and what is drawn from the
// essential line; the wallet signs that text.
// Bulk payments (P-3): a person paying many signs twice whatever the number
// of payees, preparing the batch (every payee and amount in the words) and then
// funding it with exactly its total; the Ledger pays out, all or none.
// items: [{ participant_id | account, amount (µAVER) }], 1–100 payees.
export const bulkPayments = () => ask('/bulk-payments')
export const bulkPayment = (id) => ask(`/bulk-payments/${encodeURIComponent(id)}`)
export async function prepareBulk(purpose, items, confirm) {
  return aver.ringsOp('POST', '/bulk-payments', { purpose, items: items.map((x) => ({ ...x, amount: String(x.amount) })) }, confirm)
}
export const fundBulk = (id, confirm) => aver.ringsOp('POST', `/bulk-payments/${encodeURIComponent(id)}/fund`, {}, confirm)
export const cancelBulk = (id, confirm) => aver.ringsOp('POST', `/bulk-payments/${encodeURIComponent(id)}/cancel`, {}, confirm)

// Automatic settlement (P-2): the person's own standing instruction that the
// Ledger settles each closed cycle's bill from their AVER, at most so much per
// 30 days (0 stops it). The token enforces the limit; the settling itself is
// the Ledger's (EnergyMint.autosettle) and appears in the history as such.
// { supported, max_per_period, room, uses_line }; supported false on a chain without it.
export const autosettle = () => ask('/energy/autosettle')
export async function setAutosettle(micro, confirm) {
  return aver.ringsOp('POST', '/energy/autosettle', { max_per_period: String(micro) }, confirm)
}
// Households only: whether it may also draw on the essential credit line for
// what the AVER does not cover.
export async function setAutosettleLine(use, confirm) {
  return aver.ringsOp('POST', '/energy/autosettle/line', { use: !!use }, confirm)
}

export async function settle(micro, confirm) {
  return aver.ringsOp('POST', '/settlements', { amount: String(micro) }, confirm)
}

