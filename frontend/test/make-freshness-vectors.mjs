// Feed freshness by independent witnesses (REPLY_FRAMES_FRESHNESS_A2A.md §3): shared
// vectors for both verifiers (lib/membership.js here, averato_pq in Rust). TEST-ONLY keys.
//   node test/make-freshness-vectors.mjs > test/vectors/freshness-v1.json
import * as fx from './membership-fixture.mjs'
import { checkBundle, checkFeed, checkFreshness, jcs, sha256Hex, time } from '../src/lib/membership.js'

const te = new TextEncoder()
const NOW = Math.floor(Date.now() / 1000)
const iso = (s) => new Date(s * 1000).toISOString().slice(0, 19) + 'Z'
const H = 3600, D = 86400

const base = await fx.bundle({ agent: 'fresh agent', operator: 'fresh operator', scopes: ['dm', 'market:buy'] })
const { agent: A, operator: O } = base
const [N, W1, W2, X] = await Promise.all(['fresh node', 'fresh witness 1', 'fresh witness 2', 'someone else'].map(fx.key))
// The same bundle, with a node delegation (its key must never vouch for its own operator's feed).
const bundle = { ...base.bundle, delegations: [await fx.signer(A)(`fvllmp-delegate|${A.id}|${N.id}|${iso(NOW - D)}|${iso(NOW + 300 * D)}`)] }

async function feedAt(seq, issuedAt, validUntil, entries = [], previous = null) {
  const body = { issuer: O.id, seq, ...(previous ? { previous_sha256: previous } : {}), entries: entries.map((e, i) => ({ n: i + 1, ...e })) }
  const h = await sha256Hex(te.encode(jcs(body)))
  return fx.signer(O)(`fvllmp-revocations|${O.id}|${seq}|${h}|${iso(issuedAt)}|${iso(validUntil)}`, body)
}
const shaOf = (item) => sha256Hex(te.encode(item.statement))
const delegate = (w, from = NOW - D, until = NOW + 29 * D, by = O) => fx.signer(by)(`fvllmp-feed-freshness|${O.id}|${w.id}|${iso(from)}|${iso(until)}`)
async function vouch(w, feed, at = NOW - 60, seq = null, deleg = null) {
  return { delegation: deleg ?? await delegate(w), statement: await fx.signer(w)(`fvllmp-revocations-fresh|${O.id}|${seq ?? feed.statement.split('|')[2]}|${await shaOf(feed)}|${w.id}|${iso(at)}`) }
}

const old = await feedAt(1, NOW - 2 * H, NOW + 30 * D)                       // signed offline 2 hours ago
const two = await feedAt(2, NOW - H, NOW + 30 * D, [{ subject: X.id, kind: 'key' }], (await checkFeed(old)).sha)
const long = await feedAt(1, NOW - 2 * H, NOW + 120 * D)
const revokesW1 = await feedAt(1, NOW - 2 * H, NOW + 30 * D, [{ subject: W1.id, kind: 'key' }])
const NO = 'no_fresh_revocation_feed'
const cases = [
  { name: 'an old feed alone: not fresh enough for a privileged act', feeds: [old], fresh: [], expect: NO },
  { name: 'the old feed, vouched for by an independent witness', feeds: [old], fresh: [await vouch(W1, old)], expect: 'admitted' },
  { name: 'vouched for by the agent\'s own node key: refused', feeds: [old], fresh: [await vouch(N, old)], expect: NO },
  { name: 'vouched for by the agent\'s own key: refused', feeds: [old], fresh: [await vouch(A, old)], expect: NO },
  { name: 'a statement older than 15 minutes', feeds: [old], fresh: [await vouch(W1, old, NOW - 16 * 60)], expect: NO },
  { name: 'a statement for seq 1 while seq 2 is held', feeds: [old, two], fresh: [await vouch(W1, old)], expect: NO },
  { name: 'a statement for the newest held (seq 2)', feeds: [old, two], fresh: [await vouch(W1, two)], expect: 'admitted' },
  { name: 'a feed spanning more than 90 days', feeds: [long], fresh: [await vouch(W1, long)], expect: NO },
  { name: 'a witness the feed itself revokes', feeds: [revokesW1], fresh: [await vouch(W1, revokesW1)], expect: NO },
  { name: 'quorum 2, one witness', feeds: [old], fresh: [await vouch(W1, old)], quorum: 2, expect: NO },
  { name: 'quorum 2, the same witness twice', feeds: [old], fresh: [await vouch(W1, old), await vouch(W1, old, NOW - 30)], quorum: 2, expect: NO },
  { name: 'quorum 2, two witnesses', feeds: [old], fresh: [await vouch(W1, old), await vouch(W2, old)], quorum: 2, expect: 'admitted' },
  { name: 'a delegation longer than 30 days (ignored)', feeds: [old], fresh: [await vouch(W1, old, NOW - 60, null, await delegate(W1, NOW - D, NOW + 40 * D))], expect: NO },
  { name: 'a young feed needs no witness', feeds: [await feedAt(1, NOW - 60, NOW + 30 * D)], fresh: [], expect: 'admitted' },
]
// Single freshness items: the outcome of checkFreshness(delegation, statement).
const fresh_checks = [
  { name: 'valid', ...await vouch(W1, old), expect: 'ok' },
  { name: 'a delegation signed by someone other than the issuer', ...await vouch(W1, old, NOW - 60, null, await (async () => fx.signer(X)(`fvllmp-feed-freshness|${O.id}|${W1.id}|${iso(NOW - D)}|${iso(NOW + 29 * D)}`))()), expect: 'delegation_not_by_its_issuer' },
  { name: 'a statement by a witness the delegation does not name', delegation: await delegate(W2), statement: (await vouch(W1, old)).statement, expect: 'not_by_the_delegated_witness' },
  { name: 'a statement made before the delegation began', ...await vouch(W1, old, NOW - 2 * D), expect: 'outside_the_delegation' },
  { name: 'a delegation longer than 30 days', ...await vouch(W1, old, NOW - 60, null, await delegate(W1, NOW - D, NOW + 40 * D)), expect: 'bad_delegation_period' },
]

const policy = { now: iso(NOW), charters: [fx.CH1], issuers: [base.issuer.id], governance: [], required_feeds: [], privileged: true }
for (const c of cases) {                                        // checked here first, as the phone's verifier decides
  const feeds = await Promise.all(c.feeds.map(checkFeed))
  const fresh = []
  for (const x of c.fresh) { try { fresh.push(await checkFreshness(x.delegation, x.statement)) } catch { /* ignored, as the NIF does */ } }
  let got
  try { await checkBundle(bundle, { now: time(policy.now), charters: policy.charters, issuers: policy.issuers, governance: [], requiredFeeds: [], privileged: true, feeds, fresh, freshnessQuorum: c.quorum ?? 1 }); got = 'admitted' } catch (e) { got = e.code ?? e.message }
  if (got !== c.expect) throw new Error(`${c.name}: ${got}, expected ${c.expect}`)
}
for (const c of fresh_checks) {
  let got
  try { await checkFreshness(c.delegation, c.statement); got = 'ok' } catch (e) { got = e.code ?? e.message }
  if (got !== c.expect) throw new Error(`${c.name}: ${got}, expected ${c.expect}`)
}
console.log(JSON.stringify({ format: 'fvllmp-freshness-vectors/1', warning: 'TEST-ONLY keys from public seeds. Never use them.',
  rule: 'fresh = a feed younger than 15 min (privileged); or the newest held version, valid, spanning <= 90 days, vouched for within 15 min by >= quorum distinct witnesses, none of them the agent or any node key its bundle delegates, none revoked by the feed (subject = witness), each under an operator delegation of <= 30 days',
  policy, bundle, cases: cases.map((c) => ({ ...c, quorum: c.quorum ?? 1 })), fresh_checks }, null, 1))
