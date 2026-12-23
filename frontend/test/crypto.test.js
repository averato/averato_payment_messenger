// The cryptography the whole app stands on (src/lib/crypto.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import nacl from 'tweetnacl'
import { verifyMessage, HDNodeWallet } from 'ethers'
import * as c from '../src/lib/crypto.js'

test('The recovery words give the same keys every time, and the AVER wallet MetaMask would', async () => {
  const phrase = c.newPhrase()
  assert.equal(phrase.split(' ').length, 12)
  assert.ok(c.validPhrase(phrase) && !c.validPhrase('one two three'))
  const a = await c.keysOf(phrase), b = await c.keysOf(`  ${phrase.toUpperCase()}  `)
  assert.deepEqual(a.sign.publicKey, b.sign.publicKey)
  assert.deepEqual(a.box.publicKey, b.box.publicKey)
  assert.equal(a.wallet.address, HDNodeWallet.fromPhrase(phrase).address)        // m/44'/60'/0'/0/0
  assert.notDeepEqual((await c.keysOf(c.newPhrase())).sign.publicKey, a.sign.publicKey)
})

test('The identity key signs what the server checks (Ed25519)', async () => {
  const k = await c.keysOf(c.newPhrase())
  const text = c.registerText('n1', 'marina', k.sign.publicKey, k.box.publicKey)
  const sig = c.unb64(c.signText(k, text))
  assert.ok(nacl.sign.detached.verify(new TextEncoder().encode(text), sig, k.sign.publicKey))
})

// A profile as the server hands it out.
const profile = (k, withKem = true) => ({
  sign_pub: c.b64(k.sign.publicKey), box_pub: c.b64(k.box.publicKey), ...(withKem ? c.kemProof(k) : { kem_pub: null, kem_sig: null }),
})

test('A message opens only for its recipient, from its sender, unchanged', async () => {
  const alice = await c.keysOf(c.newPhrase()), bob = await c.keysOf(c.newPhrase()), eve = await c.keysOf(c.newPhrase())
  const A = c.b64(alice.box.publicKey)
  const m = await c.seal(alice, profile(bob), { t: 'text', body: 'Здравей, Боб' })
  assert.deepEqual(await c.open(bob, A, m.nonce, m.ciphertext), { payload: { t: 'text', body: 'Здравей, Боб' }, pq: true })
  assert.equal(await c.open(eve, A, m.nonce, m.ciphertext), null)                                // not for Eve
  assert.equal(await c.open(bob, c.b64(eve.box.publicKey), m.nonce, m.ciphertext), null)         // not from Eve
  for (const at of [0, 30, 1100]) {                                                              // changed anywhere
    const bad = c.unb64(m.ciphertext); bad[at] ^= 1
    assert.equal(await c.open(bob, A, m.nonce, c.b64(bad)), null)
  }
})

test('Post-quantum: a message is ML-KEM-768 + X25519; breaking X25519 alone reads nothing', async () => {
  const alice = await c.keysOf(c.newPhrase()), bob = await c.keysOf(c.newPhrase())
  assert.equal(bob.kem.publicKey.length, 1184)
  assert.deepEqual((await c.keysOf(c.newPhrase())).kem.publicKey.length, 1184)
  const m = await c.seal(alice, profile(bob), { t: 'text', body: 'secret' })
  assert.equal(m.pq, true)
  assert.equal(c.unb64(m.ciphertext)[0], 2)
  assert.ok(c.unb64(m.ciphertext).length > 1 + 1088 + 16)
  // An attacker who has Bob's X25519 secret (a quantum computer breaking X25519),
  // but not his ML-KEM secret, cannot read it.
  const quantum = { ...bob, kem: (await c.keysOf(c.newPhrase())).kem }
  assert.equal(await c.open(quantum, c.b64(alice.box.publicKey), m.nonce, m.ciphertext), null)
  // Each message has its own ML-KEM secret: the same text twice looks unrelated.
  const m2 = await c.seal(alice, profile(bob), { t: 'text', body: 'secret' })
  assert.notEqual(m2.ciphertext.slice(0, 200), m.ciphertext.slice(0, 200))
  // The recovery words give the same ML-KEM key (a recovered phone reads new messages).
  const phrase = c.newPhrase()
  assert.deepEqual((await c.keysOf(phrase)).kem.publicKey, (await c.keysOf(phrase)).kem.publicKey)
})

test('An account without an ML-KEM key gets classical messages; a key not signed by its owner is refused', async () => {
  const alice = await c.keysOf(c.newPhrase()), bob = await c.keysOf(c.newPhrase()), mallory = await c.keysOf(c.newPhrase())
  const old = await c.seal(alice, profile(bob, false), { t: 'text', body: 'hi' })
  assert.equal(old.pq, false)
  assert.deepEqual(await c.open(bob, c.b64(alice.box.publicKey), old.nonce, old.ciphertext), { payload: { t: 'text', body: 'hi' }, pq: false })
  // The server swaps in Mallory's ML-KEM key (signed by Mallory, not Bob): refused.
  const swapped = { ...profile(bob), ...c.kemProof(mallory) }
  await assert.rejects(c.seal(alice, swapped, { t: 'text', body: 'hi' }), /kem_not_signed_by_its_owner/)
  // Spoil the signature's first character, whatever it was (setting it to 'A'
  // changed nothing for the one signature in 64 that already started with 'A').
  const sig = c.kemProof(bob).kem_sig
  assert.throws(() => c.verifiedKem({ ...profile(bob), kem_sig: (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1) }))
  assert.deepEqual(c.verifiedKem(profile(bob)), bob.kem.publicKey)
})

test('Both phones show the same safety number; another key, another number', async () => {
  const a = c.b64((await c.keysOf(c.newPhrase())).sign.publicKey), b = c.b64((await c.keysOf(c.newPhrase())).sign.publicKey)
  const n = c.safetyNumber(a, b)
  assert.match(n, /^(\d{5} ){11}\d{5}$/)
  assert.equal(c.safetyNumber(b, a), n)
  assert.notEqual(c.safetyNumber(a, c.b64((await c.keysOf(c.newPhrase())).sign.publicKey)), n)
})

test('The vault opens only with the PIN and the server\'s pepper', async () => {
  const phrase = c.newPhrase(), pepper = 'p'.repeat(43)
  const v = await c.lockVault(phrase, '246810', pepper)
  assert.equal(await c.openVault(v, '246810', pepper), phrase)
  await assert.rejects(c.openVault(v, '246811', pepper), /vault_not_opened/)
  await assert.rejects(c.openVault(v, '246810', 'q'.repeat(43)), /vault_not_opened/)
})

test('The wallet signs AVER texts the Ledger checks (EIP-191)', async () => {
  const k = await c.keysOf(c.newPhrase())
  const text = 'messenger.averato.com wants you to sign in with your Ethereum account'
  assert.equal(verifyMessage(text, await k.wallet.signMessage(text)), k.wallet.address)
})

test('This phone\'s history is encrypted under a key from the words', async () => {
  const phrase = c.newPhrase()
  const k = await c.historyKey(phrase)
  const rec = await c.encryptLocal(k, { body: 'hi' })
  assert.deepEqual(await c.decryptLocal(await c.historyKey(phrase), rec), { body: 'hi' })
  await assert.rejects(c.decryptLocal(await c.historyKey(c.newPhrase()), rec))
})

test('Call keys: both phones derive the same keys, one per direction and track; a wrong ML-KEM key gets others', async () => {
  const alice = await c.keysOf(c.newPhrase()), bob = await c.keysOf(c.newPhrase())
  const a = await c.callerKeys(alice, profile(bob), 'call-1')
  const b = await c.calleeKeys(bob, profile(alice), 'call-1', a.kem_ct)
  assert.deepEqual(a.send, b.recv)
  assert.deepEqual(a.recv, b.send)
  assert.notDeepEqual(a.send.audio, a.send.video)
  assert.notDeepEqual(a.send.audio, a.recv.audio)
  assert.equal(c.unb64(a.kem_ct).length, 1088)
  const eve = { ...bob, kem: (await c.keysOf(c.newPhrase())).kem }           // has Bob's X25519 secret only
  assert.notDeepEqual((await c.calleeKeys(eve, profile(alice), 'call-1', a.kem_ct)).recv, a.send)
  assert.equal(await c.callerKeys(alice, profile(bob, false), 'call-2'), null)  // an older account: no post-quantum layer
})

test('The session key opens the vault after a reload (and only that vault)', async () => {
  const phrase = c.newPhrase(), pepper = 'p'.repeat(43)
  const v = await c.lockVault(phrase, '246810', pepper)
  const k = await c.vaultSessionKey(v, '246810', pepper)
  assert.equal(await c.openVaultWithSessionKey(v, k), phrase)
  const other = await c.lockVault(c.newPhrase(), '246810', pepper)
  await assert.rejects(c.openVaultWithSessionKey(other, k), /vault_not_opened/)          // its own salt: another key
  await assert.rejects(c.openVaultWithSessionKey(v, await c.vaultSessionKey(v, '000000', pepper)), /vault_not_opened/)
})

test('The post-quantum identity: ML-DSA bound by Ed25519, co-signing ML-KEM; a forgery of either is refused', async () => {
  const bob = await c.keysOf(c.newPhrase()), mallory = await c.keysOf(c.newPhrase())
  assert.equal(bob.dsa.publicKey.length, 1952)
  const full = { sign_pub: c.b64(bob.sign.publicKey), box_pub: c.b64(bob.box.publicKey), ...c.pqProof(bob) }
  assert.deepEqual(c.verifiedKem(full), bob.kem.publicKey)
  assert.deepEqual(c.verifiedDsa(full), bob.dsa.publicKey)
  // Someone with a quantum computer forges Bob's Ed25519 signatures, but not his ML-DSA ones:
  // swapping in their own ML-KEM key fails on the ML-DSA co-signature.
  const forgedKem = { ...full, kem_pub: c.kemProof(mallory).kem_pub, kem_sig: c.signText(bob, c.kemText(mallory.kem.publicKey)) }
  assert.throws(() => c.verifiedKem(forgedKem), /kem_not_signed_by_its_owner/)
  // Swapping in their own ML-DSA key fails on the Ed25519 binding (to forge both, both must break).
  assert.throws(() => c.verifiedDsa({ ...full, dsa_pub: c.b64(mallory.dsa.publicKey) }), /dsa_not_signed_by_its_owner/)
  // The same words give the same ML-DSA key; the QR fingerprint and safety number cover it.
  const phrase = c.newPhrase()
  assert.deepEqual((await c.keysOf(phrase)).dsa.publicKey, (await c.keysOf(phrase)).dsa.publicKey)
  assert.notEqual(c.identityFingerprint(full.sign_pub, full.dsa_pub), c.identityFingerprint(full.sign_pub, c.b64(mallory.dsa.publicKey)))
})
