// The post-quantum layer on an agent's channels (docs/AGENT_PEER_PROTOCOL.md 2.2).
// The data channel's DTLS key exchange is classical: a recording could be broken
// later by a quantum computer. So, on top of it:
//   phone -> agent  {"type":"pq.hello","ek":"<base64 ML-KEM-768 encapsulation key>"}
//   agent -> phone  {"type":"pq.ct","ct":"<base64 ciphertext>"}
// Both derive, per direction and channel, a 32-byte AES-256-GCM key:
//   HKDF-SHA256(ikm = ML-KEM shared secret, salt = the pairing secret K,
//               info = "apm-agent-pq|" + link + "|" + phone fp + "|" + agent fp + "|" + direction + "|" + channel)
//   direction: "phone>agent" | "agent>phone"; channel: "agent" | "audio"
// Afterwards every frame is {"type":"pq","n":<counter>,"c":"<base64>"}: the frame's
// JSON text sealed, nonce = 4 zero bytes + the counter (8 bytes, big-endian), one
// counter per key, starting at 0. A frame out of order or repeated is refused.
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js'

const te = new TextEncoder(), td = new TextDecoder()
const subtle = globalThis.crypto.subtle
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s) }
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export function hello() {
  const kp = ml_kem768.keygen()
  return { frame: { type: 'pq.hello', ek: b64(kp.publicKey) }, secretKey: kp.secretKey }
}
export const sharedFromCt = (secretKey, ctB64) => ml_kem768.decapsulate(unb64(ctB64), secretKey)
// The agent's side (for its implementations and our test agent).
export function answer(ekB64) {
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(unb64(ekB64))
  return { frame: { type: 'pq.ct', ct: b64(cipherText) }, sharedSecret }
}

async function key(shared, K, info) {
  const ikm = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: K, info: te.encode(info) }, ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
const nonce = (n) => { const b = new Uint8Array(12); new DataView(b.buffer).setBigUint64(4, BigInt(n)); return b }

// The two sides of one channel: seal what I send, open what I receive, in order.
export async function channelKeys({ shared, K, link, phoneFp, agentFp, me = 'phone', channel = 'agent' }) {
  const base = `apm-agent-pq|${link}|${phoneFp}|${agentFp}|`
  const out = me === 'phone' ? 'phone>agent' : 'agent>phone', inn = me === 'phone' ? 'agent>phone' : 'phone>agent'
  const [kOut, kIn] = await Promise.all([key(shared, K, `${base}${out}|${channel}`), key(shared, K, `${base}${inn}|${channel}`)])
  let sent = 0, next = 0
  return {
    async seal(obj) {
      const n = sent++
      const c = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce(n) }, kOut, te.encode(JSON.stringify(obj))))
      return { type: 'pq', n, c: b64(c) }
    },
    async open(f) {
      if (f?.type !== 'pq' || f.n !== next) throw new Error('pq_out_of_order')
      const p = await subtle.decrypt({ name: 'AES-GCM', iv: nonce(f.n) }, kIn, unb64(f.c))
      next++
      return JSON.parse(td.decode(p))
    },
  }
}
