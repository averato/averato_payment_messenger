// The membership cases made by averato_pq (Rust), checked by the Messenger's own
// verifier (lib/membership.js): both must reach exactly the same outcome.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkBundle, checkFeed, feedExtends, jcs, time } from '../src/lib/membership.js'

const V = JSON.parse(readFileSync(new URL('./vectors/membership-v0.1.json', import.meta.url), 'utf8'))

for (const c of V.cases) {
  test(c.name, async () => {
    const feeds = await Promise.all(c.feeds.map(checkFeed))
    const p = { now: time(V.policy.now), charters: V.policy.charters, issuers: V.policy.issuers, governance: V.policy.governance, requiredFeeds: V.policy.required_feeds, feeds, privileged: c.privileged }
    let got
    try { const a = await checkBundle(c.bundle, p); got = c.expect.includes('nodes=') ? `admitted:nodes=${a.nodes.length}` : 'admitted' } catch (e) { got = e.code ?? e.message }
    assert.equal(got, c.expect)
  })
}

test('feeds only grow', async () => {
  const one = V.cases.find((c) => c.name.startsWith('AT-01 ')).feeds[0]
  const two = V.cases.find((c) => c.name.startsWith('AT-05c')).feeds[0]
  const [a, b] = [await checkFeed(one), await checkFeed(two)]
  assert.ok(feedExtends(a, b))
  assert.ok(!feedExtends(b, a))
})

test('JCS: sorted keys, no whitespace, integers only', () => {
  assert.equal(jcs({ b: 1, a: [true, null, 'x'], é: 'ü' }), '{"a":[true,null,"x"],"b":1,"é":"ü"}')
  assert.throws(() => jcs({ x: 1.5 }))
})

test('the freshest valid feed from several mirrors', async () => {
  const v1 = V.cases.find((c) => c.name.startsWith('AT-01 ')).feeds[0]
  const v2 = V.cases.find((c) => c.name.startsWith('AT-05c')).feeds[0]
  const { freshestFeed } = await import('../src/lib/membership.js')
  const tampered = JSON.parse(JSON.stringify(v2)); tampered.body.entries = []
  const answers = { 'https://m1': v1, 'https://m2': v2, 'https://m3': tampered, 'https://m4': null }
  const fetcher = async (url) => { const a = answers[url.split('/feeds/')[0]]; return a ? { ok: true, json: async () => a } : { ok: false } }
  const best = await freshestFeed(V.operator, Object.keys(answers), null, fetcher)
  assert.equal(best.f.seq, 2)
  // Holding version 2, a mirror offering only version 1 changes nothing (no rollback).
  const kept = await freshestFeed(V.operator, ['https://m1'], best, fetcher)
  assert.equal(kept.f.seq, 2)
})
