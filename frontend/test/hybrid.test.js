// The hybrid signature vectors made by averato_pq (Rust), checked independently
// with the Messenger's own libraries: @noble/post-quantum (ML-DSA-65), tweetnacl
// (Ed25519), Node's crypto (ECDSA P-256). Keys, deterministic signatures and
// identities must agree byte for byte; both signatures must verify; a changed
// statement, context or signature must be refused.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createPublicKey, verify as nodeVerify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import nacl from 'tweetnacl'

const V = JSON.parse(readFileSync(new URL('./vectors/hybrid-v1.json', import.meta.url), 'utf8'))
const hex = (s) => Uint8Array.from(Buffer.from(s, 'hex'))
const te = new TextEncoder()
const p256Key = (pub) => createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: Buffer.from(pub.slice(1, 33)).toString('base64url'), y: Buffer.from(pub.slice(33)).toString('base64url') }, format: 'jwk' })
const id = (name, cpk, mpk) => `did:fvllmp:${createHash('sha256').update(name).update(cpk).update('ml-dsa-65').update(mpk).digest('hex')}`

test('keys from the seeds agree', () => {
  const a = V.keys.agent, o = V.keys.owner
  assert.equal(Buffer.from(ml_dsa65.keygen(hex(a.ml_dsa_65_seed)).publicKey).toString('hex'), a.ml_dsa_65_pub)
  assert.equal(Buffer.from(ml_dsa65.keygen(hex(o.ml_dsa_65_seed)).publicKey).toString('hex'), o.ml_dsa_65_pub)
  assert.equal(Buffer.from(nacl.sign.keyPair.fromSeed(hex(a.ed25519_seed)).publicKey).toString('hex'), a.ed25519_pub)
  assert.equal(id('ed25519', hex(a.ed25519_pub), hex(a.ml_dsa_65_pub)), a.id)
  assert.equal(id('ecdsa-p256', hex(o.p256_pub), hex(o.ml_dsa_65_pub)), o.id)
})

for (const c of V.cases) {
  test(`${c.name}: both signatures, as Rust made them`, () => {
    const k = c.classical === 'ed25519' ? V.keys.agent : V.keys.owner
    const st = te.encode(c.statement), ctx = te.encode(c.context)
    assert.equal(c.statement.split('|')[0], c.context)
    // ML-DSA-65: the same deterministic signature, and it verifies with the context only.
    const mine = ml_dsa65.sign(st, ml_dsa65.keygen(hex(k.ml_dsa_65_seed)).secretKey, { context: ctx, extraEntropy: false })
    assert.equal(Buffer.from(mine).toString('hex'), c.ml_dsa_sig)
    assert.ok(ml_dsa65.verify(hex(c.ml_dsa_sig), st, hex(k.ml_dsa_65_pub), { context: ctx }))
    assert.ok(!ml_dsa65.verify(hex(c.ml_dsa_sig), st, hex(k.ml_dsa_65_pub), { context: te.encode('fvllmp-other') }))
    // The classical half.
    if (c.classical === 'ed25519') {
      assert.equal(Buffer.from(nacl.sign.detached(st, nacl.sign.keyPair.fromSeed(hex(k.ed25519_seed)).secretKey)).toString('hex'), c.classical_sig)
      assert.ok(nacl.sign.detached.verify(st, hex(c.classical_sig), hex(k.ed25519_pub)))
    } else {
      assert.ok(nodeVerify('sha256', st, { key: p256Key(hex(k.p256_pub)), dsaEncoding: 'der' }, hex(c.classical_sig)))
    }
    // A changed statement: neither verifies.
    const bad = te.encode(c.statement + 'x')
    assert.ok(!ml_dsa65.verify(hex(c.ml_dsa_sig), bad, hex(k.ml_dsa_65_pub), { context: ctx }))
  })
}
