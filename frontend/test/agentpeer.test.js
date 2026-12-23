// The agent pairing protocol (docs/AGENT_PEER_PROTOCOL.md): the code, the IDs
// and the fingerprint proof, computed here independently (Node's crypto) as
// the document says, must equal the messenger's.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import * as c from '../src/lib/crypto.js'

const b64u = (b) => Buffer.from(b).toString('base64url')
const hmac = (k, text) => crypto.createHmac('sha256', Buffer.from(k)).update(text).digest()
function decode(code) {   // as section 1 says
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', s = code.replace(/^\s*AV2[-\s]*/i, '').replace(/[-\s]/g, '').toUpperCase()
  let bits = 0, val = 0; const out = []
  for (const ch of s) { val = (val << 5) | A.indexOf(ch); bits += 5; if (bits >= 8) { out.push((val >> (bits - 8)) & 255); bits -= 8 } }
  return Uint8Array.from(out.slice(0, 16))
}

test('The pairing code carries the 16-byte secret: AV2- and 26 base32 characters in groups of 4', () => {
  const k = crypto.randomBytes(16)
  const code = c.pairingCode(k)
  assert.match(code, /^AV2-([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/)
  assert.deepEqual(decode(code), Uint8Array.from(k))
  assert.deepEqual(decode(code.toLowerCase().replace(/-/g, ' ')), Uint8Array.from(k))
})

test('The meeting and wake IDs are as documented', () => {
  const k = crypto.randomBytes(16), day = '2026-11-29'
  assert.equal(c.meetToken(k, day), b64u(hmac(k, `apm-meet|${day}`).subarray(0, 18)))
  assert.equal(c.wakeToken(k, 'phone', day), b64u(hmac(k, `apm-wake|phone|${day}`).subarray(0, 18)))
})

test('The fingerprint proof is as documented, and differs by role, link and fingerprint', () => {
  const k = crypto.randomBytes(16)
  const sdp = 'v=0\r\na=fingerprint:sha-256 AB:CD:EF:01\r\n'
  assert.equal(c.agentAuth(k, 'agent', 'L1', sdp), b64u(hmac(k, 'apm-agent|dtls|agent|L1|AB:CD:EF:01')))
  assert.notEqual(c.agentAuth(k, 'agent', 'L1', sdp), c.agentAuth(k, 'phone', 'L1', sdp))
  assert.notEqual(c.agentAuth(k, 'agent', 'L1', sdp), c.agentAuth(k, 'agent', 'L2', sdp))
  assert.notEqual(c.agentAuth(k, 'agent', 'L1', sdp), c.agentAuth(k, 'agent', 'L1', sdp.replace('01', '02')))
  assert.notEqual(c.agentAuth(k, 'agent', 'L1', sdp), c.agentAuth(crypto.randomBytes(16), 'agent', 'L1', sdp))
})
