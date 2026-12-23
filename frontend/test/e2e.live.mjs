// End to end against a running server (http://127.0.0.1:8590), with the
// app's own cryptography: two people register from recovery words, add each
// other, exchange end-to-end encrypted messages over the live connection,
// unlock with the PIN, and one recovers on a "new phone".
import assert from 'node:assert/strict'
import * as c from '../src/lib/crypto.js'

const BASE = process.env.APM_URL ?? 'http://127.0.0.1:8590'
const call = async (method, path, body, token) => {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
                                       body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}

async function person(name) {
  const phrase = c.newPhrase(), k = await c.keysOf(phrase), u = `${name.toLowerCase()}${Date.now() % 100000}`
  const { body: { nonce } } = await call('POST', '/api/challenges', { purpose: 'register' })
  const r = await call('POST', '/api/accounts', { username: u, display_name: name, pin: '246810', nonce, eth_address: k.wallet.address,
    sign_pub: c.b64(k.sign.publicKey), box_pub: c.b64(k.box.publicKey), signature: c.signText(k, c.registerText(nonce, u, k.sign.publicKey, k.box.publicKey)),
    ...c.kemProof(k) })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  const vault = await c.lockVault(phrase, '246810', r.body.pepper)
  return { phrase, k, u, token: r.body.device_token, id: r.body.account.account_id, vault }
}

function live(token) {
  const ws = new WebSocket(BASE.replace('http', 'ws') + '/ws')
  const inbox = []
  let waiter = null
  ws.onmessage = (e) => { const m = JSON.parse(e.data); inbox.push(m); waiter?.() }
  const next = (type) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no ${type}`)), 5000)
    const look = () => { const i = inbox.findIndex((m) => m.type === type); if (i >= 0) { clearTimeout(t); resolve(inbox.splice(i, 1)[0]) } }
    waiter = look; look()
  })
  return new Promise((resolve) => { ws.onopen = () => { ws.send(JSON.stringify({ type: 'auth', token })); resolve({ ws, next }) } })
}

const alice = await person('Alice'), bob = await person('Bob')
assert.equal((await call('POST', '/api/contacts', { username: bob.u }, alice.token)).status, 200)
assert.equal((await call('POST', '/api/contacts', { username: alice.u }, bob.token)).status, 200)
const bobLive = await live(bob.token)
await bobLive.next('ready')

// Alice writes, post-quantum: she checks Bob's ML-KEM key is signed by Bob;
// the server only ever holds ciphertext.
const bobProfile = (await call('GET', `/api/accounts/${bob.id}`, null, alice.token)).body
assert.deepEqual(c.verifiedKem(bobProfile), bob.k.kem.publicKey)
const { pq, ...sealed } = await c.seal(alice.k, bobProfile, { t: 'text', body: 'Здравей, Боб! Ще се видим ли при автомата?' })
assert.equal(pq, true)
const sent = await call('POST', '/api/messages', { to: bob.id, ...sealed }, alice.token)
assert.equal(sent.status, 201)
const got = await bobLive.next('message')
const alicePub = (await call('GET', `/api/accounts/${alice.id}`, null, bob.token)).body.box_pub
assert.deepEqual(await c.open(bob.k, alicePub, got.nonce, got.ciphertext), { payload: { t: 'text', body: 'Здравей, Боб! Ще се видим ли при автомата?' }, pq: true })
assert.equal(got.request, false)
bobLive.ws.send(JSON.stringify({ type: 'ack', ids: [got.message_id] }))
await new Promise((r) => setTimeout(r, 300))
assert.deepEqual((await call('GET', '/api/messages', null, bob.token)).body.messages, [])
console.log('ok: a post-quantum (ML-KEM-768 + X25519) message, delivered live, gone from the server after delivery')

// Both see the same safety number.
assert.equal(c.safetyNumber(c.b64(alice.k.sign.publicKey), c.b64(bob.k.sign.publicKey)),
             c.safetyNumber(c.b64(bob.k.sign.publicKey), c.b64(alice.k.sign.publicKey)))

// Unlocking: the PIN gives the pepper, the pepper opens the vault.
const { body: { pepper } } = await call('POST', '/api/me/unlock', { pin: '246810' }, alice.token)
assert.equal(await c.openVault(alice.vault, '246810', pepper), alice.phrase)
assert.equal((await call('POST', '/api/me/unlock', { pin: '000000' }, alice.token)).status, 403)
console.log('ok: the PIN opens the vault; a wrong PIN is refused')

// A new phone: the recovery words bring the same account back.
const k2 = await c.keysOf(alice.phrase)
const { body: { nonce } } = await call('POST', '/api/challenges', { purpose: 'recover' })
const rec = await call('POST', '/api/recover', { pin: '135790', nonce, sign_pub: c.b64(k2.sign.publicKey), box_pub: c.b64(k2.box.publicKey),
                                                  signature: c.signText(k2, c.recoverText(nonce, k2.sign.publicKey, k2.box.publicKey)), ...c.kemProof(k2) })
assert.equal(rec.status, 200)
assert.equal(rec.body.account.username, alice.u)
assert.equal((await call('GET', '/api/me', null, alice.token)).status, 401)
console.log('ok: recovered on a new phone from the words; the old phone is signed out')

// Calls: the setup reaches Bob's open app.
const aliceLive = await live(rec.body.device_token)
await aliceLive.next('ready')
aliceLive.ws.send(JSON.stringify({ type: 'signal', to: bob.id, payload: { type: 'call.offer', call_id: 'c1', sdp: 'v=0' } }))
const sig = await bobLive.next('signal')
assert.equal(sig.from, alice.id); assert.equal(sig.payload.type, 'call.offer')
console.log('ok: a call offer reaches the contact\'s open app')
aliceLive.ws.close(); bobLive.ws.close()
