// Forward secrecy (src/lib/ratchet.js): a post-quantum double ratchet, two
// simulated phones exchanging through a "server" that may reorder, delay or
// change messages.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as c from '../src/lib/crypto.js'
import * as r from '../src/lib/ratchet.js'

async function phone(id) {
  const keys = await c.keysOf(c.newPhrase())
  return { id, keys, states: {} }
}
const view = (p) => ({ id: p.id, box_pub: c.b64(p.keys.box.publicKey), kemPub: p.keys.kem.publicKey })
const me = (p) => ({ id: p.id, keys: p.keys })

async function send(from, to, text) {
  const out = await r.encrypt(from.states[to.id], me(from), view(to), { t: 'text', body: text })
  from.states[to.id] = out.state
  return { nonce: out.nonce, ciphertext: out.ciphertext }
}
async function recv(to, from, m) {
  const out = await r.decrypt(to.states[from.id], me(to), view(from), m.nonce, m.ciphertext)
  to.states[from.id] = out.state
  return out.payload?.body ?? null
}

test('A conversation: every turn steps both phones to new X25519 and ML-KEM keys', async () => {
  const a = await phone('a'), b = await phone('b')
  assert.equal(await recv(b, a, await send(a, b, 'hi')), 'hi')                 // a's start
  assert.equal(await recv(b, a, await send(a, b, 'still me')), 'still me')     // still a's start
  assert.equal(await recv(a, b, await send(b, a, 'hello')), 'hello')           // b's first turn
  const dhBefore = a.states.b.dhr
  for (let i = 0; i < 5; i++) {
    assert.equal(await recv(b, a, await send(a, b, `a${i}`)), `a${i}`)
    assert.equal(await recv(a, b, await send(b, a, `b${i}`)), `b${i}`)
  }
  assert.notEqual(a.states.b.dhr, dhBefore)
  const m = await send(a, b, 'x')
  const bytes = c.unb64(m.ciphertext)
  assert.equal(bytes[0], 3)
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(3, 3 + ((bytes[1] << 8) | bytes[2]))))
  assert.equal(c.unb64(header.kc).length, 1088)                                 // an ML-KEM-768 encapsulation each turn
  assert.equal(c.unb64(header.kp).length, 1184)                                 // and a fresh ML-KEM key
})

test('Forward secrecy: the state after a few turns cannot read earlier messages', async () => {
  const a = await phone('a'), b = await phone('b')
  await recv(b, a, await send(a, b, 'start'))
  await recv(a, b, await send(b, a, 'reply'))
  const old = await send(a, b, 'the secret of the past')
  assert.equal(await recv(b, a, structuredClone(old)), 'the secret of the past')
  for (let i = 0; i < 3; i++) { await recv(a, b, await send(b, a, `b${i}`)); await recv(b, a, await send(a, b, `a${i}`)) }
  // An attacker who takes Bob's phone now (his state and static keys) gets nothing from the old message.
  const stolen = structuredClone(b.states.a)
  const again = await r.decrypt(stolen, me(b), view(a), old.nonce, old.ciphertext)
  assert.equal(again.payload, null)
  // No secret key from earlier turns is kept: only the current turn's.
  assert.equal(stolen.dhs, null)
  assert.equal(stolen.kems, null)
})

test('Out of order, late, and repeated messages', async () => {
  const a = await phone('a'), b = await phone('b')
  await recv(b, a, await send(a, b, 'start'))
  await recv(a, b, await send(b, a, 'reply'))
  const m = [await send(a, b, 'one'), await send(a, b, 'two'), await send(a, b, 'three')]
  assert.equal(await recv(b, a, m[2]), 'three')
  assert.equal(await recv(b, a, m[0]), 'one')
  // Bob replies (a new turn) before 'two' arrives; Alice answers; 'two' comes late.
  assert.equal(await recv(a, b, await send(b, a, 'got one and three')), 'got one and three')
  assert.equal(await recv(b, a, await send(a, b, 'new turn')), 'new turn')
  assert.equal(await recv(b, a, m[1]), 'two')
  assert.equal(await recv(b, a, m[1]), null)                                    // a repeat is not read twice
})

test('Changed on the way: the header or the text, refused, and the session goes on', async () => {
  const a = await phone('a'), b = await phone('b')
  await recv(b, a, await send(a, b, 'start'))
  await recv(a, b, await send(b, a, 'reply'))
  const m = await send(a, b, 'pay 5 AVER')
  for (const at of [5, 40, -3]) {
    const bad = c.unb64(m.ciphertext); bad[at < 0 ? bad.length + at : at] ^= 1
    assert.equal(await recv(b, a, { nonce: m.nonce, ciphertext: c.b64(bad) }), null)
  }
  assert.equal(await recv(b, a, m), 'pay 5 AVER')
  assert.equal(await recv(a, b, await send(b, a, 'ok')), 'ok')
})

test('Both start at once: one session wins on both phones, all messages read', async () => {
  const a = await phone('a'), b = await phone('b')                             // 'a' < 'b': Alice's session wins
  const fromA = await send(a, b, 'hi from a'), fromB = await send(b, a, 'hi from b')
  assert.equal(await recv(b, a, fromA), 'hi from a')
  assert.equal(await recv(a, b, fromB), 'hi from b')
  assert.equal(a.states.b.session, b.states.a.session)
  for (let i = 0; i < 3; i++) {
    assert.equal(await recv(a, b, await send(b, a, `b${i}`)), `b${i}`)
    assert.equal(await recv(b, a, await send(a, b, `a${i}`)), `a${i}`)
  }
})

test('Only the real sender can start a session; a recovered phone starts a new one', async () => {
  const a = await phone('a'), b = await phone('b'), eve = await phone('e')
  // Eve claims to be Alice: her start does not open as Alice's.
  const forged = await r.encrypt(null, me(eve), view(b), { t: 'text', body: 'from alice, really' })
  assert.equal((await r.decrypt(null, me(b), view(a), forged.nonce, forged.ciphertext)).payload, null)
  await recv(b, a, await send(a, b, 'start'))
  await recv(a, b, await send(b, a, 'reply'))
  // Alice recovers on a new phone (same words, no ratchet state): Bob's next
  // message cannot be read there; it asks for a new session, which Bob takes.
  a.states = {}
  const lost = await send(b, a, 'sent before her new phone')
  const res = await r.decrypt(undefined, me(a), view(b), lost.nonce, lost.ciphertext)
  assert.equal(res.payload, null)
  assert.equal(res.reset, true)
  a.states.b = res.state
  assert.equal(await recv(b, a, await send(a, b, 'new phone, hi')), 'new phone, hi')
  assert.equal(await recv(a, b, await send(b, a, 'welcome back')), 'welcome back')
})

test('A changed session id does not break the session (no reset by tampering)', async () => {
  const a = await phone('a'), b = await phone('b')
  await recv(b, a, await send(a, b, 'start'))
  await recv(a, b, await send(b, a, 'reply'))
  const m = await send(a, b, 'hello')
  const bytes = c.unb64(m.ciphertext)
  const len = (bytes[1] << 8) | bytes[2]
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(3, 3 + len)))
  const forged = new TextEncoder().encode(JSON.stringify({ ...header, s: 'AAAAAAAAAAAAAAAA' }))
  const out = new Uint8Array([3, forged.length >> 8, forged.length & 255, ...forged, ...bytes.subarray(3 + len)])
  assert.equal(await recv(b, a, { nonce: m.nonce, ciphertext: c.b64(out) }), null)
  assert.equal(await recv(b, a, m), 'hello')
  assert.equal(await recv(a, b, await send(b, a, 'still fine')), 'still fine')
})

test('A session start is signed with ML-DSA: a start without the sender\'s ML-DSA signature is refused', async () => {
  const a = await phone('a'), b = await phone('b'), eve = await phone('e')
  const withDsa = (p) => ({ ...view(p), dsaPub: p.keys.dsa.publicKey })
  const m = await r.encrypt(null, me(a), withDsa(b), { t: 'text', body: 'signed start' })
  assert.equal((await r.decrypt(null, me(b), withDsa(a), m.nonce, m.ciphertext)).payload.body, 'signed start')
  // Signed by someone else's ML-DSA key: refused, even if all else matched.
  const other = await r.encrypt(null, { ...me(a), keys: { ...a.keys, dsa: eve.keys.dsa } }, withDsa(b), { t: 'text', body: 'x' })
  assert.equal((await r.decrypt(null, me(b), withDsa(a), other.nonce, other.ciphertext)).payload, null)
  // No signature at all, from an account that has an ML-DSA key: refused.
  const unsigned = await r.encrypt(null, { ...me(a), keys: { ...a.keys, dsa: null } }, withDsa(b), { t: 'text', body: 'x' })
  assert.equal((await r.decrypt(null, me(b), withDsa(a), unsigned.nonce, unsigned.ciphertext)).payload, null)
})
