// Anonymous introductions (lib/crypto.js): meeting IDs only two contacts can
// compute, changing every day; wake IDs per direction; sealed, signed requests.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as c from '../src/lib/crypto.js'

const person = async (id) => ({ id, keys: await c.keysOf(c.newPhrase()) })
const pub = (p) => c.b64(p.keys.box.publicKey)

test('Two contacts compute the same meeting ID; anyone else a different one', async () => {
  const a = await person('a'), b = await person('b'), e = await person('e')
  const day = '2026-11-26'
  const ab = c.meetToken(c.pairKey(a.keys, pub(b)), day)
  assert.equal(ab, c.meetToken(c.pairKey(b.keys, pub(a)), day))
  assert.notEqual(ab, c.meetToken(c.pairKey(e.keys, pub(b)), day))
  assert.notEqual(ab, c.meetToken(c.pairKey(a.keys, pub(e)), day))
  assert.match(ab, /^[A-Za-z0-9_-]{24}$/)
  // A new day, a new ID, unrelated to yesterday's.
  assert.notEqual(ab, c.meetToken(c.pairKey(a.keys, pub(b)), '2026-11-27'))
})

test('Wake IDs: one per recipient, the sender computes the recipient\'s', async () => {
  const a = await person('a'), b = await person('b')
  const k = c.pairKey(a.keys, pub(b)), day = '2026-11-26'
  assert.equal(c.wakeToken(k, 'b', day), c.wakeToken(c.pairKey(b.keys, pub(a)), 'b', day))
  assert.notEqual(c.wakeToken(k, 'b', day), c.wakeToken(k, 'a', day))
  assert.notEqual(c.wakeToken(k, 'b', day), c.meetToken(k, day))
})

test('A request is sealed to its recipient, says nothing to others, and its signature catches a forgery', async () => {
  const a = await person('a'), b = await person('b'), e = await person('e')
  const body = { from: 'a', to: 'b', day: '2026-11-26', id: 'r1' }
  const text = `apm-request|${body.from}|${body.to}|${body.day}|${body.id}`
  const sealed = c.sealTo(pub(b), { ...body, sig: c.signText(a.keys, text) })
  assert.equal(c.openSealed(e.keys, sealed), null)
  const opened = c.openSealed(b.keys, sealed)
  assert.equal(opened.from, 'a')
  assert.ok(c.verifyText(c.b64(a.keys.sign.publicKey), text, opened.sig))
  assert.ok(!c.verifyText(c.b64(e.keys.sign.publicKey), text, opened.sig))
  // Eve claims to be Alice: her signature does not verify with Alice's key.
  const forged = c.openSealed(b.keys, c.sealTo(pub(b), { ...body, sig: c.signText(e.keys, text) }))
  assert.ok(!c.verifyText(c.b64(a.keys.sign.publicKey), text, forged.sig))
  // The request ID is made from the public key: it changes daily too.
  assert.notEqual(c.requestToken(pub(b), '2026-11-26'), c.requestToken(pub(b), '2026-11-27'))
})
