// Forward secrecy: a post-quantum double ratchet (message format v3).
//
// Each turn of a conversation (I write after you did) steps both phones to
// fresh keys: a new X25519 key pair AND a new ML-KEM-768 encapsulation, both
// mixed into the root key (HKDF). Within a turn, each message's key comes
// from a one-way chain (HMAC), and is forgotten after use. Someone who later
// steals a phone's keys, even its recovery words, cannot read past messages:
// the keys that sealed them no longer exist.
//
// The first messages of a session (until the other side replies) start from
// both accounts' static keys, a fresh ephemeral X25519 key and an ML-KEM-768
// encapsulation to the other's (signed) key; each of them carries that start,
// so it can be read on its own. Full forward secrecy starts with the reply,
// as in Signal without one-time prekeys.
//
// Wire format (the server sees only bytes): 0x03 | uint16 header length |
// header (JSON) | XSalsa20-Poly1305 box. The header is authenticated: the
// message key is derived from the chain key AND the header.
//
// State (one per contact) is a plain JSON object kept by the caller
// (session.js stores it encrypted on the phone); every function returns the
// new state and never keeps a key it no longer needs.
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js'
import nacl from 'tweetnacl'
import { b64, dsaSign, dsaVerify, unb64 } from './crypto.js'

const te = new TextEncoder()
const td = new TextDecoder()
const subtle = globalThis.crypto.subtle
const MAX_SKIP = 500

const cat = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { out.set(x, i); i += x.length } return out }

// HKDF-SHA256. Web Crypto refuses an `info' over 1024 bytes (OpenSSL's
// limit), and ours binds the ML-KEM ciphertext and the message header: the
// binding data goes in as its SHA-256.
async function hkdf(ikm, salt, info, bytes = 32) {
  const k = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  const raw = typeof info === 'string' ? te.encode(info) : info
  const bound = raw.length > 256 ? new Uint8Array(await subtle.digest('SHA-256', raw)) : raw
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: bound }, k, bytes * 8))
}
async function hmac(key, byte) {
  const k = await subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await subtle.sign('HMAC', k, new Uint8Array([byte])))
}
// The root step: a new root key and a chain key from the old root and the new secrets.
async function rootStep(rk, secret) {
  const out = await hkdf(secret, rk, 'averato/v3/root', 64)
  return [out.slice(0, 32), out.slice(32)]
}
// The chain step: this message's key, and the next chain key.
async function chainStep(ck) { return [await hmac(ck, 1), await hmac(ck, 2)] }
const messageKey = (mk, nonce, header) => hkdf(mk, nonce, cat(te.encode('averato/v3/message'), header))

const newKem = () => { const k = ml_kem768.keygen(); return { pub: b64(k.publicKey), sec: b64(k.secretKey) } }
const newDh = () => { const k = nacl.box.keyPair(); return { pub: b64(k.publicKey), sec: b64(k.secretKey) } }
const dh = (secB64, pubB64) => nacl.scalarMult(unb64(secB64), unb64(pubB64))

// The start of a session, as both sides compute it.
async function initRoot({ ssKem, dhStatic, dhEph, initiatorBox, responderBox, eph, kemCt }) {
  return hkdf(cat(ssKem, dhStatic, dhEph), new Uint8Array(32),
              cat(te.encode('averato/v3/init'), unb64(initiatorBox), unb64(responderBox), unb64(eph), unb64(kemCt)))
}

// -- Sending ----------------------------------------------------------------------

// me: { keys (crypto.keysOf), id }; peer: { id, box_pub, kemPub (verified ML-KEM key, Uint8Array) }.
// Returns { state, nonce, ciphertext } (base64url).
export async function encrypt(state, me, peer, payload) {
  let st = state ? structuredClone(state) : null
  let header
  if (!st || st.role === 'reset') {
    // A new session, from the static keys: we are the initiator until they reply.
    const eph = newDh()
    const { cipherText, sharedSecret } = ml_kem768.encapsulate(peer.kemPub)
    const rk0 = await initRoot({ ssKem: sharedSecret, dhStatic: nacl.scalarMult(me.keys.box.secretKey, unb64(peer.box_pub)),
                                 dhEph: dh(eph.sec, peer.box_pub), initiatorBox: b64(me.keys.box.publicKey), responderBox: peer.box_pub,
                                 eph: eph.pub, kemCt: b64(cipherText) })
    const [rk, ck] = await rootStep(rk0, new Uint8Array([0]))
    st = { session: b64(nacl.randomBytes(12)), role: 'initiator', acked: false, init: { eph: eph.pub, kc: b64(cipherText) },
           rk: b64(rk), dhs: eph, kems: newKem(), dhr: null, kemr: null, cks: b64(ck), ckr: null, ns: 0, nr: 0, pn: 0, skipped: {} }
  } else if (!st.cks) {
    // Our turn after theirs: a new X25519 pair and a new ML-KEM encapsulation to their latest key.
    const dhs = newDh(), kems = newKem()
    const { cipherText, sharedSecret } = ml_kem768.encapsulate(unb64(st.kemr))
    const [rk, ck] = await rootStep(unb64(st.rk), cat(dh(dhs.sec, st.dhr), sharedSecret))
    st = { ...st, rk: b64(rk), cks: b64(ck), dhs, kems, pn: st.ns, ns: 0, kc: b64(cipherText) }
  }
  // A session's start is signed by the sender's ML-DSA key (post-quantum
  // authentication: no one can start a session in their name).
  if (st.role === 'initiator' && !st.acked && !st.init.sig && me.keys.dsa) {
    st.init = { ...st.init, sig: b64(dsaSign(me.keys, initBytes(st.session, st.init, b64(me.keys.box.publicKey), peer.box_pub))) }
  }
  header = { s: st.session, n: st.ns, pn: st.pn, dh: st.dhs.pub, kp: st.kems.pub,
             ...(st.role === 'initiator' && !st.acked ? { init: st.init, from: b64(me.keys.box.publicKey) } : { kc: st.kc }) }
  const [mk, ck] = await chainStep(unb64(st.cks))
  st.cks = b64(ck)
  st.ns += 1
  const h = te.encode(JSON.stringify(header))
  const nonce = nacl.randomBytes(24)
  const box = nacl.secretbox(te.encode(JSON.stringify(payload)), nonce, await messageKey(mk, nonce, h))
  const out = cat(new Uint8Array([3, h.length >> 8, h.length & 255]), h, box)
  return { state: st, nonce: b64(nonce), ciphertext: b64(out) }
}

// -- Receiving ---------------------------------------------------------------------

export const isV3 = (ciphertext) => unb64(ciphertext)[0] === 3

// What a session's start signature covers: the session, its ephemeral key and
// ML-KEM ciphertext, and both accounts.
const initBytes = (session, init, fromBox, toBox) => te.encode(`averato/v3/init-sig\n${session}\n${init.eph}\n${init.kc}\n${fromBox}\n${toBox}`)

function parse(ciphertext) {
  const b = unb64(ciphertext)
  const len = (b[1] << 8) | b[2]
  const h = b.subarray(3, 3 + len)
  return { h, header: JSON.parse(td.decode(h)), box: b.subarray(3 + len) }
}

async function open(mk, nonce, h, box) {
  const pt = nacl.secretbox.open(box, unb64(nonce), await messageKey(mk, unb64(nonce), h))
  return pt ? JSON.parse(td.decode(pt)) : null
}

// Returns { state, payload } or { state, payload: null, reset? } (not readable:
// changed on the way, or a session this phone no longer has).
export async function decrypt(state, me, peer, nonce, ciphertext) {
  // Anything malformed (changed on the way, not ours) is simply not readable;
  // the state stays as it was.
  try { return await decrypt_(state, me, peer, nonce, ciphertext) } catch { return { state, payload: null } }
}

async function decrypt_(state, me, peer, nonce, ciphertext) {
  let { h, header, box } = parse(ciphertext)
  let st = state ? structuredClone(state) : null

  // A message of an earlier chain, kept for when it arrives late.
  const skippedKey = `${header.dh}:${header.n}`
  if (st?.skipped?.[skippedKey] && header.s === st.session) {
    const payload = await open(unb64(st.skipped[skippedKey]), nonce, h, box)
    if (payload) delete st.skipped[skippedKey]
    return { state: st, payload }
  }

  if (header.init) {
    // A session's start: readable on its own, from the static keys; signed
    // by the sender's ML-DSA key when they have one (refused otherwise).
    if (header.from !== peer.box_pub) return { state: st, payload: null }
    if (peer.dsaPub && !(header.init.sig && dsaVerify(peer.dsaPub, initBytes(header.s, header.init, header.from, b64(me.keys.box.publicKey)), unb64(header.init.sig)))) {
      return { state: st, payload: null }
    }
    const rk0 = await initRoot({ ssKem: ml_kem768.decapsulate(unb64(header.init.kc), me.keys.kem.secretKey),
                                 dhStatic: nacl.scalarMult(me.keys.box.secretKey, unb64(peer.box_pub)),
                                 dhEph: nacl.scalarMult(me.keys.box.secretKey, unb64(header.init.eph)),
                                 initiatorBox: peer.box_pub, responderBox: b64(me.keys.box.publicKey), eph: header.init.eph, kemCt: header.init.kc })
    const [rk, ck0] = await rootStep(rk0, new Uint8Array([0]))
    let ck = ck0, mk
    for (let i = 0; i <= header.n; i++) [mk, ck] = await chainStep(ck)
    const payload = await open(mk, nonce, h, box)
    if (!payload) return { state: st, payload: null }
    // Adopt their session, unless both started at once and ours wins (the
    // smaller account id): then theirs is only read.
    const mineWins = st?.role === 'initiator' && !st.acked && st.session !== header.s && me.id < peer.id
    if (st?.session === header.s) return { state: st, payload }          // a repeat of the start we already took
    if (mineWins) return { state: st, payload }
    let ckr = ck0
    for (let i = 0; i <= header.n; i++) [, ckr] = await chainStep(ckr)
    // (Earlier or later start messages are read on their own, as this one.)
    st = { session: header.s, role: 'responder', acked: true, rk: b64(rk), dhs: null, kems: null, dhr: header.dh, kemr: header.kp,
           cks: null, ckr: b64(ckr), ns: 0, nr: header.n + 1, pn: 0, skipped: {}, kc: null }
    return { state: st, payload }
  }

  // Not our session. With no session at all (a recovered phone), the next
  // message starts a new one; with one, an unknown session id is only
  // unreadable (it could be a changed byte: the session must not break).
  if (!st || st.role === 'reset') return { state: { role: 'reset' }, payload: null, reset: true }
  if (header.s !== st.session) return { state: st, payload: null }

  // Their new turn: step the root with our current keys (the ones they used).
  if (header.dh !== st.dhr) {
    if (!st.dhs || !st.kems) return { state: st, payload: null }
    if (st.ckr) await skipTo(st, header.pn)                                // the rest of their previous chain, for late ones
    const ssKem = ml_kem768.decapsulate(unb64(header.kc), unb64(st.kems.sec))
    const [rk, ck] = await rootStep(unb64(st.rk), cat(dh(st.dhs.sec, header.dh), ssKem))
    // The secrets that opened this turn are no longer needed: gone (forward secrecy).
    st = { ...st, rk: b64(rk), ckr: b64(ck), nr: 0, dhr: header.dh, kemr: header.kp, cks: null, acked: true, dhs: null, kems: null }
  }
  if (header.n < st.nr) return { state: st, payload: null }               // a repeat, already read
  await skipTo(st, header.n)
  const [mk, ck] = await chainStep(unb64(st.ckr))
  const payload = await open(mk, nonce, h, box)
  if (!payload) return { state, payload: null }                           // changed on the way: the old state stands
  st.ckr = b64(ck)
  st.nr = header.n + 1
  return { state: st, payload }
}

// Keep the keys of messages not yet arrived in the current receiving chain.
async function skipTo(st, until) {
  if (until - st.nr > MAX_SKIP) throw new Error('too_many_skipped')
  let ck = unb64(st.ckr)
  while (st.nr < until) {
    const [mk, next] = await chainStep(ck)
    st.skipped[`${st.dhr}:${st.nr}`] = b64(mk)
    ck = next
    st.nr += 1
  }
  st.ckr = b64(ck)
  const keys = Object.keys(st.skipped)
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_SKIP))) delete st.skipped[k]
}
