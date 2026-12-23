// What the messenger agrees to sign for GeoGame (lib/gamesign.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import { accountTextOk } from '../src/lib/gamesign.js'

const ADDR = '0x8ba1f109551bD432803012645Ac136ddd64DBA72'
const text = (host = 'geogame.averato.com', addr = ADDR, body = 'Open my Averato AVER account in the name of Ivan Petrov, bound to this wallet, for geogame. This signature costs nothing and moves nothing.') =>
  `${host} wants you to sign in with your Ethereum account:\n${addr}\n\n${body}\n\nURI: https://${host}\nVersion: 1\nChain ID: 1\nNonce: 3f2a9c0b1d2e3f4a5b6c7d8e\nIssued At: 2026-11-27T10:00:00Z\nExpiration Time: 2026-11-27T10:10:00Z`

test('The Ledger\'s account text for this wallet at the game\'s address: signed', () => {
  assert.ok(accountTextOk(text(), 'geogame.averato.com', ADDR))
  assert.ok(accountTextOk(text(undefined, ADDR.toLowerCase()), 'geogame.averato.com', ADDR))
})
test('Anything else: refused', () => {
  assert.ok(!accountTextOk(text('evil.example'), 'geogame.averato.com', ADDR), 'another site')
  assert.ok(!accountTextOk(text(undefined, '0x0000000000000000000000000000000000000001'), 'geogame.averato.com', ADDR), 'another wallet')
  assert.ok(!accountTextOk(text(undefined, ADDR, 'Averato AVER Transaction: pay 100 AVER to 0xabc. This signature costs nothing and moves nothing.'), 'geogame.averato.com', ADDR), 'a payment')
  assert.ok(!accountTextOk('Averato AVER Transaction: 5f1e…\nNetwork: aver', 'geogame.averato.com', ADDR), 'a transaction text')
  assert.ok(!accountTextOk(text().replace(/Nonce: .*/, 'Nonce: x'), 'geogame.averato.com', ADDR), 'no nonce')
  assert.ok(!accountTextOk(undefined, 'geogame.averato.com', ADDR))
})

import { gameNews } from '../src/lib/gamesign.js'
test('Game news for the team: only known kinds, codes and times checked, text kept short', () => {
  assert.deepEqual(gameNews({ kind: 'relay_code', relay: 'Sea garden', code: 'AB12CD', next: 'Fermato-02', until: '2026-11-27T10:30:00Z' }),
    { t: 'game', kind: 'relay_code', machine: undefined, name: undefined, relay: 'Sea garden', next: 'Fermato-02', won: false, credits: undefined, code: 'AB12CD', until: '2026-11-27T10:30:00Z', machines: undefined })
  assert.equal(gameNews({ kind: 'transfer', amount: 100 }), null)
  assert.equal(gameNews(null), null)
  assert.equal(gameNews({ kind: 'relay_code', code: 'abc<script>' }).code, undefined)
  assert.equal(gameNews({ kind: 'checkin', name: 'x'.repeat(500) }).name.length, 80)
  assert.equal(gameNews({ kind: 'round', credits: 1e9 }).credits, undefined)
  assert.equal(gameNews({ kind: 'relay', machines: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }).machines.length, 5)
})
