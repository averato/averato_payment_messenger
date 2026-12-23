// Feed freshness by independent witnesses: the shared vectors (test/vectors/freshness-v1.json,
// made by test/make-freshness-vectors.mjs), checked at their own time. averato_pq checks the same file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkBundle, checkFeed, checkFreshness, time } from '../src/lib/membership.js'

const V = JSON.parse(readFileSync(new URL('./vectors/freshness-v1.json', import.meta.url), 'utf8'))
const P = V.policy
for (const c of V.cases) {
  test(c.name, async () => {
    const feeds = await Promise.all(c.feeds.map(checkFeed))
    const fresh = []
    for (const x of c.fresh) { try { fresh.push(await checkFreshness(x.delegation, x.statement)) } catch { /* ignored */ } }
    let got
    try { await checkBundle(V.bundle, { now: time(P.now), charters: P.charters, issuers: P.issuers, governance: P.governance, requiredFeeds: P.required_feeds, privileged: P.privileged, feeds, fresh, freshnessQuorum: c.quorum }); got = 'admitted' } catch (e) { got = e.code ?? e.message }
    assert.equal(got, c.expect)
  })
}
for (const c of V.fresh_checks) {
  test(`item: ${c.name}`, async () => {
    let got
    try { await checkFreshness(c.delegation, c.statement); got = 'ok' } catch (e) { got = e.code ?? e.message }
    assert.equal(got, c.expect)
  })
}
