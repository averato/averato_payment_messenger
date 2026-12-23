// Crypto helpers for the test agent (agent-peer-sim.js, protocol 2.2), bundled for
// a plain page by the test: the post-quantum layer and a hybrid signer.
import { answer, channelKeys } from '../src/lib/agentpq.js'
import { bundle, feed, key, signer } from './membership-fixture.mjs'
import { checkItem, jcs, sha256Hex } from '../src/lib/membership.js'
import { deliveredStatement, purchaseStatement, readPurchase, shaOf } from '../src/lib/marketfmt.js'
import nacl from 'tweetnacl'
// An Aeternity account id from an Ed25519 public key: ak_ + base58check.
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
async function ak(pub) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', await crypto.subtle.digest('SHA-256', pub)))
  const bytes = [...pub, ...h.slice(0, 4)]
  let n = BigInt('0x' + bytes.map((b) => b.toString(16).padStart(2, '0')).join('')), out = ''
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n }
  for (const b of bytes) { if (b) break; out = '1' + out }
  return `ak_${out}`
}
window.simCrypto = { pq: { answer, channelKeys }, signer, key, bundle, feed, checkItem, jcs, sha256Hex,
  market: { purchaseStatement, readPurchase, shaOf, deliveredStatement, nacl, ak } }
