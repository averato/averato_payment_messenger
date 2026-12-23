// The AT-09 vectors given to FVLLMP (test/vectors/a2a-at09-v1.json, made by
// tools/a2a-reference/make-vectors.mjs): our own target reaches the same outcomes,
// in order, at the vectors' own time.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as fx from './membership-fixture.mjs'
import { checkFeed, time } from '../src/lib/membership.js'
import { createAgent } from '../tools/a2a-reference/a2a.mjs'

const V = JSON.parse(readFileSync(new URL('./vectors/a2a-at09-v1.json', import.meta.url), 'utf8'))

test('AT-09 vectors: admitted, admitted, replayed, body_does_not_match', async () => {
  const now = time(V.now) * 1000
  const B = await fx.key(V.target.label)
  assert.equal(B.id, V.target.id)                          // the target's key, from its public seed
  const feeds = await Promise.all(V.policy.feeds.map(checkFeed))
  const agent = createAgent({ me: { id: B.id, sign: fx.signer(B) }, bundle: V.target.bundle, now: () => now, handle: async (t) => `echo: ${t}`,
    policy: () => ({ now: now / 1000, charters: V.policy.charters, issuers: V.policy.issuers, feeds, requiredFeeds: [], governance: [] }) })
  for (const c of V.cases) {
    const r = await agent.rpcReply(c.body, c.headers)
    assert.equal(r.error ? r.error.data?.fvllmp : 'admitted', c.expect, c.name)
  }
})
