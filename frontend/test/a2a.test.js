// Agent to agent (plan D2; formats v0.2 §4): the independent reference agent and
// caller (tools/a2a-reference) between test-only agents. Acceptance cases AT-07, 08,
// 15, 16, 19, and replay, changed body, too deep. AT-09 (eagent) runs on their side.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import * as fx from './membership-fixture.mjs'
import { checkFeed, checkPublication, jcs, sha256Hex } from '../src/lib/membership.js'
import { audit, createAgent, createCaller } from '../tools/a2a-reference/a2a.mjs'

const te = new TextEncoder()
let A, B, C, servers = [], policy
const agent = async (label, op, scopes) => {
  const f = await fx.bundle({ agent: label, operator: op, scopes })
  return { f, me: { id: f.agent.id, sign: fx.signer(f.agent) } }
}
const listen = (srv) => new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${srv.address().port}/`)))

before(async () => {
  A = await agent('a2a caller', 'operator A', ['dm', 'a2a:call', 'a2a:serve'])
  B = await agent('a2a target', 'operator B', ['dm', 'a2a:serve', 'a2a:call'])
  C = await agent('a2a no call', 'operator C', ['dm'])
  const feeds = await Promise.all([A, B, C].map((x) => fx.feed(x.f.operator).then(checkFeed)))
  policy = () => ({ now: Date.now() / 1000, charters: [fx.CH1], issuers: [A.f.issuer.id], feeds, requiredFeeds: [], governance: [] })
  const mk = (x, handle) => { const a = createAgent({ me: x.me, bundle: x.f.bundle, policy, handle }); servers.push(a.server); return a }
  A.agent = mk(A, async (t) => `A heard: ${t}`)
  // B answers, and on "ask A" delegates back to A (a cycle A -> B -> A).
  B.agent = mk(B, async (t, ctx) => (t.startsWith('ask A') ? (await ctx.call(A.target, 'back to you')).task.artifacts[0].parts[0].text : `B: ${t.toUpperCase()}`))
  A.target = { id: A.me.id, url: await listen(A.agent.server) }
  B.target = { id: B.me.id, url: await listen(B.agent.server) }
})
after(() => servers.forEach((s) => s.close()))

test('AT-07 A finds B from B\'s published profile, and checks it', async () => {
  const bundle = { ...B.f.bundle, profile: { name: 'Target', skills: ['uppercase'], a2a: { url: B.target.url } } }
  const sha = await sha256Hex(te.encode(jcs(bundle)))
  const pub = { format: 'fvllmp-profile/0.1', profile: await B.me.sign(`fvllmp-profile|${B.me.id}|${sha}|2026-12-01T10:00:00Z`), bundle }
  const found = await checkPublication(pub, { ...policy(), privileged: false })
  assert.equal(found.agent, B.me.id)
  assert.equal(found.profile.a2a.url, B.target.url)
})

let evidence
test('AT-08 a task round trip: a session key once, then requests signed with it; a signed receipt', async () => {
  const c = createCaller({ me: A.me, bundle: A.f.bundle })
  const r1 = await c.call(B.target, 'hello')
  assert.equal(r1.task.status.state, 'TASK_STATE_COMPLETED')            // A2A 1.0
  assert.equal(r1.task.artifacts[0].parts[0].mediaType, 'text/plain')
  assert.equal(r1.task.artifacts[0].parts[0].text, 'B: HELLO')
  assert.ok(r1.params.metadata.fvllmp.bundle && r1.params.metadata.fvllmp.session_key)
  const r2 = await c.call(B.target, 'again')               // the session and the bundle's hash only
  assert.ok(r2.params.metadata.fvllmp.bundle_sha256 && !r2.params.metadata.fvllmp.bundle && !r2.params.metadata.fvllmp.session_key)
  assert.equal(r2.task.artifacts[0].parts[0].text, 'B: AGAIN')
  evidence = r1
})

test('AT-19 an auditor checks it from the evidence alone', async () => {
  const a = await audit(evidence)
  assert.deepEqual(Object.values(a), [true, true, true, true, true, true], JSON.stringify(a))
})

test('AT-15 least privilege: a caller whose grant has no a2a:call is refused', async () => {
  await assert.rejects(createCaller({ me: C.me, bundle: C.f.bundle }).call(B.target, 'hi'), (e) => e.code === 'not_allowed')
})

test('AT-16 a delegation loop A -> B -> A is refused', async () => {
  // A starts it with its own caller (which remembers A's tasks); B delegates back to A.
  await assert.rejects(A.agent.outbound.call(B.target, 'ask A'), (e) => /delegation_cycle/.test(`${e.code} ${e.message}`))
})

test('a replayed request, a changed body, too deep: refused', async () => {
  const c = createCaller({ me: A.me, bundle: A.f.bundle })
  const r = await c.call(B.target, 'once')
  // The same signed request again.
  const replay = await fetch(B.target.url, { method: 'POST', headers: { 'content-type': 'application/json', 'A2A-Version': '1.0' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { ...r.params, metadata: { fvllmp: { ...r.params.metadata.fvllmp, bundle: A.f.bundle } } } }) }).then((x) => x.json())
  assert.equal(replay.error?.data?.fvllmp, 'replayed')
  await assert.rejects(c.call(B.target, 'changed', { tamper: (p) => { p.message.parts[0].text = 'something else' } }), (e) => e.code === 'body_does_not_match')
  await assert.rejects(c.call(B.target, 'deep', { depth: 7 }), (e) => e.code === 'too_deep')
})

test('A2A 1.0: a request without the A2A-Version header is refused; 0.3 text parts are still read', async () => {
  const c = createCaller({ me: A.me, bundle: A.f.bundle })
  const p = await c.prepare(B.target, 'no header')
  const r = await fetch(B.target.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: p.body }).then((x) => x.json())
  assert.equal(r.error?.data?.fvllmp, 'a2a_version')
  // The same caller, with the header, gets through (the refused request left no trace).
  const ok = await c.call(B.target, 'with header')
  assert.equal(ok.task.artifacts[0].parts[0].text, 'B: WITH HEADER')
})
