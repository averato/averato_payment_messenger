// The messenger's cryptography (docs/ARCHITECTURE.md). Everything comes from
// the person's 12 recovery words (BIP-39), made on this phone:
//   - the AVER wallet: an Ethereum key on MetaMask's standard path;
//   - the identity (Ed25519, signing), message (X25519) and post-quantum
//     (ML-KEM-768, FIPS 203) keys: HKDF-SHA256 over the words' seed, each
//     with its own label. The identity key signs the ML-KEM key.
// Messages (version 2, post-quantum hybrid): a fresh ML-KEM-768 secret for
// the recipient's key AND the X25519 secret between the two accounts, both
// into HKDF-SHA256, the result the key of XSalsa20-Poly1305. Reading one
// needs both: a quantum computer breaking X25519 still lacks the ML-KEM
// secret. Version 1 (NaCl box, X25519 only) is read, and sent only to an
// account without an ML-KEM key. The vault: the words, AES-GCM under a key
// from scrypt over "PIN:pepper"; the server holds the pepper and releases it
// only for the right PIN.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js'
import { HDNodeWallet, Mnemonic, Wallet, computeHmac, getBytes, scrypt, sha256, randomBytes } from 'ethers'
import nacl from 'tweetnacl'

const te = new TextEncoder()
const td = new TextDecoder()
const subtle = globalThis.crypto.subtle

// -- Encodings ------------------------------------------------------------------

export function b64(bytes) {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export function unb64(s) {
  const t = s.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(t + '==='.slice((t.length + 3) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

// -- Recovery words and the keys they give -----------------------------------

export function newPhrase() {
  return Mnemonic.fromEntropy(randomBytes(16)).phrase
}

export function normalisePhrase(p) {
  return p.trim().toLowerCase().split(/\s+/).join(' ')
}

export function validPhrase(p) {
  try { Mnemonic.fromPhrase(normalisePhrase(p)); return true } catch { return false }
}

async function hkdf(ikm, label, bits = 256, salt = te.encode('averato-messenger')) {
  const key = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  const info = typeof label === 'string' ? te.encode(label) : label
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bits))
}

// The keys of a phrase: { wallet, sign, box, kem } (each {publicKey, secretKey}).
export async function keysOf(phrase) {
  const m = Mnemonic.fromPhrase(normalisePhrase(phrase))
  const seed = getBytes(m.computeSeed())
  const wallet = HDNodeWallet.fromMnemonic(m)
  const sign = nacl.sign.keyPair.fromSeed(await hkdf(seed, 'identity-ed25519'))
  const box = nacl.box.keyPair.fromSecretKey(await hkdf(seed, 'messages-x25519'))
  const kem = ml_kem768.keygen(await hkdf(seed, 'messages-mlkem768', 512))
  const dsa = ml_dsa65.keygen(await hkdf(seed, 'identity-mldsa65'))
  return { wallet, sign, box, kem, dsa }
}

// The ML-KEM key, signed by the identity key (what the server stores and
// every phone checks before using it).
export const kemText = (kemPub) => `averato-messenger kem\n${b64(getBytes(sha256(kemPub)))}`
export const kemProof = (keys) => ({ kem_pub: b64(keys.kem.publicKey), kem_sig: signText(keys, kemText(keys.kem.publicKey)) })

// The post-quantum identity: the ML-DSA-65 key (FIPS 204), bound by the
// Ed25519 key (dsa_sig), co-signing the ML-KEM key (kem_sig_pq). Forging the
// identity then needs breaking Ed25519 AND ML-DSA.
export const dsaText = (dsaPub) => `averato-messenger dsa\n${b64(getBytes(sha256(dsaPub)))}`
export const pqProof = (keys) => ({
  ...kemProof(keys),
  dsa_pub: b64(keys.dsa.publicKey),
  dsa_sig: signText(keys, dsaText(keys.dsa.publicKey)),
  kem_sig_pq: b64(ml_dsa65.sign(te.encode(kemText(keys.kem.publicKey)), keys.dsa.secretKey)),
})

// A profile's ML-DSA key, if bound by its own Ed25519 key: the key, null (an
// older account), or an error.
export function verifiedDsa(profile) {
  if (!profile?.dsa_pub) return null
  const d = unb64(profile.dsa_pub)
  const ok = profile.dsa_sig && d.length === 1952 &&
    nacl.sign.detached.verify(te.encode(dsaText(d)), unb64(profile.dsa_sig), unb64(profile.sign_pub))
  if (!ok) throw new Error('dsa_not_signed_by_its_owner')
  return d
}
export const dsaSign = (keys, bytes) => ml_dsa65.sign(bytes, keys.dsa.secretKey)
export const dsaVerify = (dsaPub, bytes, sig) => { try { return ml_dsa65.verify(sig, bytes, dsaPub) } catch { return false } }

// A profile's ML-KEM key, if its own identity key signed it: the key, null
// (no key: an older account), or an error (a key nobody may trust).
export function verifiedKem(profile) {
  if (!profile?.kem_pub) return null
  const k = unb64(profile.kem_pub)
  const ok = profile.kem_sig && k.length === 1184 &&
    nacl.sign.detached.verify(te.encode(kemText(k)), unb64(profile.kem_sig), unb64(profile.sign_pub))
  if (!ok) throw new Error('kem_not_signed_by_its_owner')
  // With a post-quantum identity, the ML-KEM key must be co-signed by it too.
  const dsa = verifiedDsa(profile)
  if (dsa && !(profile.kem_sig_pq && dsaVerify(dsa, te.encode(kemText(k)), unb64(profile.kem_sig_pq)))) throw new Error('kem_not_signed_by_its_owner')
  return k
}

// A contact QR code: "averato-messenger:<username>#<identity key fingerprint>".
export const identityFingerprint = (signPubB64, dsaPubB64 = null) =>
  b64(getBytes(sha256(te.encode(identityOf(signPubB64, dsaPubB64))))).slice(0, 22)
export const contactCode = (username, signPubB64, dsaPubB64 = null) => `averato-messenger:${username}#${identityFingerprint(signPubB64, dsaPubB64)}`
// '~<code>': a one-time code while the QR is on screen (adding in person).
export function parseContactCode(text) {
  const m = /^averato-messenger:([a-z0-9_.]{3,24})(?:#([A-Za-z0-9_-]{22}))?(?:~([A-Za-z0-9_-]{16}))?$/.exec((text ?? '').trim())
  return m ? { username: m[1], fingerprint: m[2] ?? null, inPerson: m[3] ?? null } : null
}

export const kemFingerprint = (kemPub) => b64(getBytes(sha256(typeof kemPub === 'string' ? unb64(kemPub) : kemPub)))

// The texts the server asks the identity key to sign.
export const registerText = (nonce, username, signPub, boxPub) =>
  `averato-messenger register\n${nonce}\n${username}\n${b64(signPub)}\n${b64(boxPub)}`
export const recoverText = (nonce, signPub, boxPub) =>
  `averato-messenger recover\n${nonce}\n${b64(signPub)}\n${b64(boxPub)}`

export const signText = (keys, text) => b64(nacl.sign.detached(te.encode(text), keys.sign.secretKey))

// -- Messages ---------------------------------------------------------------------

const V2 = 2
const KEM_CT = 1088

// The message key: the ML-KEM secret and the X25519 secret together, bound to
// both accounts' X25519 keys and the nonce.
async function messageKey(ssKem, ssDh, nonce, senderBoxPub, recipientBoxPub) {
  const info = new Uint8Array([...te.encode('averato-messenger/v2/message'), ...senderBoxPub, ...recipientBoxPub])
  return hkdf(new Uint8Array([...ssKem, ...ssDh]), info, 256, nonce)
}

// A message (any JSON) for a recipient's profile ({box_pub, kem_pub, kem_sig,
// sign_pub}): { nonce, ciphertext, pq } (base64url). Post-quantum when the
// recipient has a signed ML-KEM key; refused when the key is not theirs.
export async function seal(keys, recipient, payload) {
  const nonce = nacl.randomBytes(24)
  const pt = te.encode(JSON.stringify(payload))
  const theirBox = unb64(recipient.box_pub)
  const kemPub = verifiedKem(recipient)
  if (!kemPub) {
    return { nonce: b64(nonce), ciphertext: b64(nacl.box(pt, nonce, theirBox, keys.box.secretKey)), pq: false }
  }
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(kemPub)
  const key = await messageKey(sharedSecret, nacl.scalarMult(keys.box.secretKey, theirBox), nonce, keys.box.publicKey, theirBox)
  const box = nacl.secretbox(pt, nonce, key)
  const out = new Uint8Array(1 + KEM_CT + box.length)
  out[0] = V2; out.set(cipherText, 1); out.set(box, 1 + KEM_CT)
  return { nonce: b64(nonce), ciphertext: b64(out), pq: true }
}

// ... and back, with the sender's X25519 key: { payload, pq }, or null if it
// was not theirs or was changed on the way.
export async function open(keys, senderBoxPub, nonce, ciphertext) {
  const ct = unb64(ciphertext), n = unb64(nonce), theirBox = unb64(senderBoxPub)
  if (ct[0] === V2 && ct.length > 1 + KEM_CT + 16 && keys.kem) {
    const ssKem = ml_kem768.decapsulate(ct.subarray(1, 1 + KEM_CT), keys.kem.secretKey)
    const key = await messageKey(ssKem, nacl.scalarMult(keys.box.secretKey, theirBox), n, theirBox, keys.box.publicKey)
    const pt = nacl.secretbox.open(ct.subarray(1 + KEM_CT), n, key)
    if (pt) return parsed(pt, true)
  }
  // Version 1 (both are authenticated, so trying it is safe).
  const pt = nacl.box.open(ct, n, theirBox, keys.box.secretKey)
  return pt ? parsed(pt, false) : null
}

// -- Calls: the post-quantum frame layer's keys ----------------------------------

// The caller's side: a fresh ML-KEM-768 encapsulation for the callee's
// (signed) key, with the X25519 secret between the two accounts, gives the
// call's secret; from it one AES-256 key per direction and track kind.
// { kem_ct, send: {audio, video}, recv: {audio, video} } (raw 32-byte keys),
// or null when the callee has no ML-KEM key.
export async function callerKeys(keys, callee, callId) {
  const kemPub = verifiedKem(callee)
  if (!kemPub) return null
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(kemPub)
  const theirBox = unb64(callee.box_pub)
  const base = await callBase(sharedSecret, nacl.scalarMult(keys.box.secretKey, theirBox), callId, keys.box.publicKey, theirBox)
  return { kem_ct: b64(cipherText), send: await directional(base, 'caller'), recv: await directional(base, 'callee') }
}

// The callee's side, from the caller's encapsulation.
export async function calleeKeys(keys, caller, callId, kemCt) {
  const theirBox = unb64(caller.box_pub)
  const ss = ml_kem768.decapsulate(unb64(kemCt), keys.kem.secretKey)
  const base = await callBase(ss, nacl.scalarMult(keys.box.secretKey, theirBox), callId, theirBox, keys.box.publicKey)
  return { send: await directional(base, 'callee'), recv: await directional(base, 'caller') }
}

async function callBase(ssKem, ssDh, callId, callerBox, calleeBox) {
  const info = new Uint8Array([...te.encode('averato-messenger/v2/call'), ...callerBox, ...calleeBox])
  return hkdf(new Uint8Array([...ssKem, ...ssDh]), info, 256, te.encode(callId))
}

async function directional(base, from) {
  return { audio: await hkdf(base, `frames:${from}:audio`), video: await hkdf(base, `frames:${from}:video`) }
}

function parsed(pt, pq) {
  try { return { payload: JSON.parse(td.decode(pt)), pq } } catch { return null }
}

// A contact's safety number: 60 digits from both identity keys (the same on
// both phones), to compare face to face or by QR code.
// The identity of a profile, for safety numbers and QR fingerprints: the
// Ed25519 key, and the ML-DSA key when the account has one.
export const identityOf = (signPub, dsaPub) => (dsaPub ? `${signPub}.${b64(getBytes(sha256(unb64(dsaPub))))}` : signPub)

export function safetyNumber(signPubA, signPubB) {
  const [x, y] = [signPubA, signPubB].sort()
  const h = getBytes(sha256(te.encode(`averato-safety\n${x}\n${y}`)))
  let digits = ''
  for (let i = 0; i < 30; i += 5) {
    const n = ((h[i] << 24) | (h[i + 1] << 16) | (h[i + 2] << 8) | h[i + 3]) >>> 0
    digits += String(n % 10000000000).padStart(10, '0')
  }
  return digits.match(/.{5}/g).join(' ')
}

// -- The vault ------------------------------------------------------------------------

const SCRYPT = { N: 1 << 15, r: 8, p: 1 }

async function vaultRaw(pin, pepper, salt) {
  return getBytes(await scrypt(te.encode(`${pin}:${pepper}`), salt, SCRYPT.N, SCRYPT.r, SCRYPT.p, 32))
}

async function vaultKey(pin, pepper, salt) {
  return subtle.importKey('raw', await vaultRaw(pin, pepper, salt), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

// The key that opens this vault (base64url), kept for the session so a reload
// does not ask for the PIN again (session storage: this tab only, erased when
// it closes; the app also locks after 5 minutes without use).
export async function vaultSessionKey(vault, pin, pepper) {
  return b64(await vaultRaw(pin, pepper, unb64(vault.salt)))
}

export async function openVaultWithSessionKey(vault, sessionKey) {
  const key = await subtle.importKey('raw', unb64(sessionKey), 'AES-GCM', false, ['decrypt'])
  try {
    return td.decode(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(vault.iv) }, key, unb64(vault.ct)))
  } catch {
    throw new Error('vault_not_opened')
  }
}

// The words, encrypted: { salt, iv, ct } (base64url).
export async function lockVault(phrase, pin, pepper) {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = await vaultKey(pin, pepper, salt)
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(normalisePhrase(phrase))))
  return { salt: b64(salt), iv: b64(iv), ct: b64(ct) }
}

// The words, or an error if the PIN or pepper is not the vault's.
export async function openVault(vault, pin, pepper) {
  const key = await vaultKey(pin, pepper, unb64(vault.salt))
  try {
    return td.decode(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(vault.iv) }, key, unb64(vault.ct)))
  } catch {
    throw new Error('vault_not_opened')
  }
}

// A key for this phone's local history, while unlocked (from the words).
export async function historyKey(phrase) {
  const seed = getBytes(Mnemonic.fromPhrase(normalisePhrase(phrase)).computeSeed())
  return subtle.importKey('raw', await hkdf(seed, 'local-history-aes'), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptLocal(key, value) {
  const iv = randomBytes(12)
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(value))))
  return { iv: b64(iv), ct: b64(ct) }
}

export async function decryptLocal(key, rec) {
  return JSON.parse(td.decode(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv) }, key, unb64(rec.ct))))
}

export { Wallet }

// -- Anonymous introductions (lib/rv.js, the server's apm_rv) ------------------
//
// Two contacts meet at the server under IDs only they can compute: from the
// X25519 key they share (never sent), and the UTC day, so they change every
// day and the server cannot tell whose they are. A wake ID (per recipient)
// is what a phone registers for an empty notification.
// A contact request goes to an ID made from the recipient's public key (it
// says someone asks them, never who: the request itself is sealed to them).
const hmac16 = (key, text) => b64(getBytes(computeHmac('sha256', key, te.encode(text))).slice(0, 18))
export const pairKey = (keys, theirBoxPub) => nacl.box.before(unb64(theirBoxPub), keys.box.secretKey)
export const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10)
export const meetToken = (pk, day) => hmac16(pk, `apm-meet|${day}`)
export const wakeToken = (pk, recipientId, day) => hmac16(pk, `apm-wake|${recipientId}|${day}`)
// Which of the two sides a setup message comes from (only the pair can tell).
export const sideTag = (pk, accountId, day) => hmac16(pk, `apm-side|${accountId}|${day}`)
export const requestToken = (boxPub, day) => hmac16(unb64(boxPub), `apm-request|${day}`)

// Sealed to a public key, from no one in particular (a fresh key each time).
export function sealTo(boxPub, value) {
  const eph = nacl.box.keyPair()
  const nonce = nacl.randomBytes(24)
  const box = nacl.box(te.encode(JSON.stringify(value)), nonce, unb64(boxPub), eph.secretKey)
  return { epk: b64(eph.publicKey), nonce: b64(nonce), box: b64(box) }
}
export function openSealed(keys, sealed) {
  try {
    const out = nacl.box.open(unb64(sealed.box), unb64(sealed.nonce), unb64(sealed.epk), keys.box.secretKey)
    return out ? JSON.parse(new TextDecoder().decode(out)) : null
  } catch { return null }
}
export const sha256Text = (text) => b64(getBytes(sha256(te.encode(text))))
export const verifyText = (signPub, text, sig) => {
  try { return nacl.sign.detached.verify(te.encode(text), unb64(sig), unb64(signPub)) } catch { return false }
}

// -- Agents on a person's own computer (docs/AGENT_PEER_PROTOCOL.md) -----------
// The pairing secret K (16 bytes) as a code: 'AV2-' + base32, in groups of 4.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function pairingCode(k) {
  let bits = 0, val = 0, out = ''
  for (const b of k) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >> (bits - 5)) & 31]; bits -= 5 } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31]
  return `AV2-${out.match(/.{1,4}/g).join('-')}`
}
// The proof of a DTLS fingerprint with K: role 'phone' or 'agent'.
export const sdpFingerprint = (sdp) => ((/a=fingerprint:sha-256 ([0-9A-F:]+)/i.exec(sdp ?? '') ?? [])[1] ?? '').toUpperCase()
export const agentAuth = (k, role, link, sdp) => b64(getBytes(computeHmac('sha256', k, te.encode(`apm-agent|dtls|${role}|${link}|${sdpFingerprint(sdp)}`))))

// -- Display names the server cannot read (the server's apm_names) -------------
// key = HKDF-SHA256(the username, salt 'averato-messenger', info
// 'apm-display-name'); AES-256-GCM; base64url(iv | ciphertext | tag).
// Whoever knows the username opens the name; the server keeps only this.
function nameKey(username) {
  const prk = getBytes(computeHmac('sha256', te.encode('averato-messenger'), te.encode(username)))
  return getBytes(computeHmac('sha256', prk, new Uint8Array([...te.encode('apm-display-name'), 1])))
}
export async function sealName(username, name) {
  const key = await subtle.importKey('raw', nameKey(username), 'AES-GCM', false, ['encrypt'])
  const iv = randomBytes(12)
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(name)))
  return b64(new Uint8Array([...iv, ...ct]))
}
export async function openName(username, blob) {
  try {
    const raw = unb64(blob)
    const key = await subtle.importKey('raw', nameKey(username), 'AES-GCM', false, ['decrypt'])
    return td.decode(await subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, key, raw.subarray(12)))
  } catch { return null }
}
