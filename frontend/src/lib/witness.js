// This phone as a WITNESS for an operator's revocation feed (feed freshness: the operator's key
// is offline, so its feed is signed rarely; an independent witness vouches, every few minutes,
// that the version the mirrors hold is still the latest -- docs/AGENT_PEER_PROTOCOL.md §8.5).
// - The operator's delegation (fvllmp-feed-freshness, naming THIS account's network id as
//   witness) reaches the phone from the paired agent (`feed.witness'), with the mirrors to use.
// - While the phone is unlocked, every 5 minutes: the freshest feed from those mirrors; a signed
//   `fvllmp-revocations-fresh|issuer|seq|feed_sha256|me|at' (the account's hybrid key); PUT to
//   each mirror's /feeds/<hash>/fresh. Mirrors and every verifier check it again.
// Kept on this phone (encrypted). It never vouches for a version it did not just read.
import * as session from './session.js'
import { checkItem, freshestFeed, sha256Hex, time } from './membership.js'

const EVERY_MS = 5 * 60 * 1000
let list = null                 // [{ delegation, issuer, until, mirrors, last }]
let timer = null
const te = new TextEncoder()
const iso = (d = new Date()) => d.toISOString().slice(0, 19) + 'Z'

async function load() { list ??= (await session.loadLocal('witness')) ?? []; return list }
const save = () => session.keepLocal('witness', list).catch(() => {})
export const delegations = () => list ?? []

// A delegation from my paired agent: kept if it is an operator's, naming me, in force.
export async function accept(delegation, mirrors) {
  await load()
  const it = await checkItem(delegation, 'fvllmp-feed-freshness')
  const [, issuer, witness, from, until] = it.fields
  if (it.signer !== issuer) throw new Error('not_by_its_issuer')
  if (witness !== await session.myNetworkId()) throw new Error('not_naming_this_phone')
  const f = time(from), u = time(until)
  if (f === null || u === null || u <= f || u - f > 30 * 86400 || u * 1000 < Date.now()) throw new Error('not_in_force')
  const ms = (Array.isArray(mirrors) ? mirrors : []).filter((m) => typeof m === 'string' && /^https:\/\/[^\s]+$/.test(m)).slice(0, 4)
  if (!ms.length) throw new Error('no_mirrors')
  list = [...list.filter((x) => x.issuer !== issuer), { delegation, issuer, until: u * 1000, mirrors: ms, last: null }]
  await save()
  vouchAll().catch(() => {})
  return { issuer, until: u * 1000 }
}

// One round: for every delegation in force, vouch for the freshest version the mirrors hold.
export async function vouchAll() {
  await load()
  if (!session.keys()) return
  const me = await session.myNetworkId()
  list = list.filter((x) => x.until > Date.now())
  for (const x of list) {
    const best = await freshestFeed(x.issuer, x.mirrors).catch(() => null)
    if (!best) { x.last = { at: Date.now(), error: 'no feed on the mirrors' }; continue }
    const st = `fvllmp-revocations-fresh|${x.issuer}|${best.f.seq}|${await sha256Hex(te.encode(best.item.statement))}|${me}|${iso()}`
    const statement = await session.signHybrid(st)
    const hash = x.issuer.replace('did:fvllmp:', '')
    const put = await Promise.all(x.mirrors.map((m) => fetch(`${m.replace(/\/+$/, '')}/feeds/${hash}/fresh`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ delegation: x.delegation, statement }), credentials: 'omit' })
      .then((r) => r.ok).catch(() => false)))
    x.last = { at: Date.now(), seq: best.f.seq, published: put.filter(Boolean).length, of: x.mirrors.length }
  }
  await save()
}

// Runs while unlocked; stops when locked.
session.subscribe((snap) => {
  if (snap.unlocked && !timer) { load().then(() => vouchAll()).catch(() => {}); timer = setInterval(() => vouchAll().catch(() => {}), EVERY_MS) }
  if (!snap.unlocked && timer) { clearInterval(timer); timer = null; list = null }
})
