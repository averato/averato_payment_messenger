// AT-09 vectors (FVLLMP's REPLY_PART_D_A2A.md §4): a reference caller's requests to a
// target, exactly as sent, for eagent to check as that target at the vectors' `now`.
// TEST-ONLY keys (test/membership-fixture.mjs: public seeds). Never use them.
//   node tools/a2a-reference/make-vectors.mjs > test/vectors/a2a-at09-v1.json
import * as fx from '../../test/membership-fixture.mjs'
import { checkFeed } from '../../src/lib/membership.js'
import { createAgent, createCaller } from './a2a.mjs'

const NOW = Date.now()
const iso = (t) => new Date(t).toISOString().slice(0, 19) + 'Z'
const A = await fx.bundle({ agent: 'at09 caller', operator: 'at09 operator A', scopes: ['dm', 'a2a:call'] })
const B = await fx.bundle({ agent: 'at09 target', operator: 'at09 operator B', scopes: ['dm', 'a2a:serve'] })
const feeds = [await fx.feed(A.operator, [], 1, 60), await fx.feed(B.operator, [], 1, 60)]
const policy = { now: iso(NOW), charters: [fx.CH1], issuers: [A.issuer.id], privileged: true, required_feeds: [], governance: [] }
const target = { id: B.agent.id, url: 'http://eagent.invalid/a2a' }

const caller = createCaller({ me: { id: A.agent.id, sign: fx.signer(A.agent) }, bundle: A.bundle })
const r1 = await caller.prepare(target, 'hello from the reference caller')
r1.s.sent = true                                           // as if delivered: the next carries bundle_sha256 only
const r2 = await caller.prepare(target, 'second on the same session')
const r4 = await caller.prepare(target, 'this text was signed', { tamper: (p) => { p.message.parts[0].text = 'this text was changed' } })
const cases = [
  { name: 'first request: bundle and session key', headers: r1.headers, body: r1.body, expect: 'admitted' },
  { name: 'second request, same session: bundle_sha256 only', headers: r2.headers, body: r2.body, expect: 'admitted' },
  { name: 'the first request again', headers: r1.headers, body: r1.body, expect: 'replayed' },
  { name: 'a request whose text changed after signing', headers: r4.headers, body: r4.body, expect: 'body_does_not_match' },
]

// Checked here first: our own target, at the vectors' time, in this order.
const checked = await Promise.all(feeds.map(checkFeed))
const agent = createAgent({ me: { id: B.agent.id, sign: fx.signer(B.agent) }, bundle: B.bundle, now: () => NOW,
  policy: () => ({ now: NOW / 1000, charters: policy.charters, issuers: policy.issuers, feeds: checked, requiredFeeds: [], governance: [] }), handle: async (t) => `echo: ${t}` })
for (const c of cases) {
  const r = await agent.rpcReply(c.body, c.headers)
  const got = r.error ? r.error.data?.fvllmp : 'admitted'
  if (got !== c.expect) throw new Error(`${c.name}: ${got}, expected ${c.expect}`)
  if (!r.error) c.our_reply = r.result
}

const pub = (k) => k.pub
console.log(JSON.stringify({
  format: 'fvllmp-a2a-vectors/1', for: 'AT-09', a2a_version: '1.0',
  warning: 'TEST-ONLY keys from public seeds. Never use them.',
  keys_from_seeds: 'ed25519 seed = SHA-256("apm membership fixture|<label>|ed25519"); ML-DSA-65 keygen seed (xi) = SHA-256("apm membership fixture|<label>|ml-dsa")',
  now: iso(NOW),
  policy: { ...policy, feeds },
  caller: { label: 'at09 caller', ...pub(A.agent), bundle: A.bundle },
  target: { label: 'at09 target', ...pub(B.agent), bundle: B.bundle, operator: { label: 'at09 operator B', ...pub(B.operator) } },
  issuer: { label: 'test ledger', ...pub(A.issuer) },
  body_sha256: 'SHA-256 of JCS(params) without metadata.fvllmp (and without metadata, if then empty)',
  cases,
}, null, 1))
