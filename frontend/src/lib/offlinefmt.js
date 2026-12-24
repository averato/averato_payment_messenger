// Paying while the Ledger is unreachable (F-28, F-30): the note a payer signs,
// the certificate a payee reads, and the code the two phones pass between them.
//
// A person sets aside its own AVER in a purse (OfflinePurse, no admin). Offline,
// the payer's wallet signs a note naming the payee and the amount and hands it
// over; back online, the payee redeems it and the purse pays once.
//
// WHY THIS IS ALL IN THE SIGNED TEXT. The contract rebuilds the note's text from
// the fields submitted with the redemption and checks the signature against
// that, so any field that differs by one character is BAD_SIGNATURE, not a
// mispayment. Nothing here may compose the text differently from the contract.
//
// THE DEVICE IS IN THE NOTE for a reason: our wallet key comes from the twelve
// recovery words, so every device of one account signs with the SAME key. Were
// the sequence per account, two honest phones would collide and the second
// payee's note would fail. The purse counts per (owner, device).
//
// issued_at IS NEVER CHECKED by the purse, and must not be relied on here
// either: an offline phone's clock is whatever its owner says it is. It is in
// the text so a person can read when they were paid, and `seq` does the
// ordering.
import { blake2b } from '@noble/hashes/blake2.js'
import nacl from 'tweetnacl'
import { unbase58check } from './txcheck.js'

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
const unhex = (h) => Uint8Array.from(String(h).match(/../g).map((p) => parseInt(p, 16)))
const utf8 = (s) => new TextEncoder().encode(s)

// A purse's own address: the contract's ct_ with the prefix swapped, which is
// the same body — our addresses are base58check, so the body is identical and
// only the four-character prefix differs.
export const purseAccount = (ct) => String(ct ?? '').replace(/^ct_/, 'ak_')

const plain = (name, v, max = 64) => {
  const s = String(v ?? '')
  if (s === '' || s.length > max || s.includes('|')) throw new Error(`bad_${name}`)
  return s
}
// µAVER, as an exact integer. A float would round somebody's money.
const amountText = (a) => {
  let n
  try { n = BigInt(a) } catch { throw new Error('bad_amount') }
  if (n <= 0n) throw new Error('bad_amount')
  return n.toString()
}

// The exact bytes the payer's wallet signs, and the contract rebuilds.
const wholeMs = (v) => {
  const t = String(v ?? '')
  if (!/^[0-9]{1,15}$/.test(t)) throw new Error('bad_issued_at')
  return t
}
export function noteText({ purse, owner, device, seq, payee, amount, issuedAt, network }) {
  const s = BigInt(seq ?? 0)
  if (s < 1n) throw new Error('bad_seq')
  return `AVER offline|${plain('purse', purseAccount(purse))}|${plain('owner', owner)}`
    + `|${plain('device', device)}|${s}|${plain('payee', payee)}`
    + `|${amountText(amount)}|${wholeMs(issuedAt)}|${plain('network', network)}`
}

// What the registrar signs about a purse, so a payee can judge whether a note
// will redeem. The height is the chain's own at signing: a payee can compare it
// with the chain when they get online, which they cannot do with a clock.
export function certificateText({ purse, owner, balance, height, asOfMs, network }) {
  return `AVER purse|${plain('purse', purse)}|${plain('owner', owner)}`
    + `|${amountText(balance)}|${plain('height', height, 20)}|${plain('as_of_ms', asOfMs, 20)}`
    + `|${plain('network', network)}`
}

// The phone checks the certificate rather than believing it: the statement must
// say what the fields say, and the signature must be the signer's own.
export function verifyCertificate(cert, { network } = {}) {
  if (!cert?.statement || !cert?.signature || !cert?.signer) return { ok: false, why: 'nothing_to_check' }
  const parts = String(cert.statement).split('|')
  if (parts[0] !== 'AVER purse' || parts.length !== 7) return { ok: false, why: 'not_a_purse_certificate' }
  if (network && parts[6] !== network) return { ok: false, why: 'another_chain' }
  if (cert.as_of_height !== undefined && String(cert.as_of_height) !== parts[4]) {
    return { ok: false, why: 'the_statement_and_the_height_disagree' }
  }
  let ok = false
  try {
    ok = nacl.sign.detached.verify(
      blake2b(utf8(String(cert.statement)), { dkLen: 32 }),
      unhex(cert.signature),
      unbase58check(cert.signer),
    )
  } catch { return { ok: false, why: 'the_signature_cannot_be_read' } }
  return ok
    ? { ok: true, purse: parts[1], owner: parts[2], balance: BigInt(parts[3]), height: Number(parts[4]), asOfMs: Number(parts[5]) }
    : { ok: false, why: 'the_signature_is_not_the_signers' }
}

// How much a payee should trust a certificate: how far behind the chain it is,
// in blocks. Before this carried a height it carried only the platform's clock,
// which a payee cannot check against anything.
export function certificateAge(cert, chainHeight) {
  const h = Number(cert?.as_of_height ?? NaN)
  if (!Number.isFinite(h) || !Number.isFinite(Number(chainHeight))) return null
  return Math.max(0, Number(chainHeight) - h)
}

// The code the two phones pass. It must carry everything the payee needs to
// redeem without a network: the note's own fields, the signature, and the
// certificate so the payee can judge the purse behind it.
export function noteToCode(note, signature, certificate = null) {
  const c = {
    v: 1, p: purseAccount(note.purse), o: note.owner, d: note.device,
    s: String(note.seq), y: note.payee, a: String(note.amount),
    t: note.issuedAt, n: note.network, g: signature,
  }
  if (certificate) c.c = { s: certificate.statement, g: certificate.signature, k: certificate.signer, h: certificate.as_of_height }
  return JSON.stringify(c)
}
export function codeToNote(text) {
  let c
  try { c = JSON.parse(String(text)) } catch { throw new Error('not_a_payment_note') }
  if (c?.v !== 1 || !c.o || !c.g) throw new Error('not_a_payment_note')
  const note = { purse: c.p, owner: c.o, device: c.d, seq: c.s, payee: c.y, amount: c.a, issuedAt: c.t, network: c.n }
  noteText(note)                                   // refuse anything malformed here, not at redemption
  return {
    note, signature: c.g,
    certificate: c.c ? { statement: c.c.s, signature: c.c.g, signer: c.c.k, as_of_height: c.c.h } : null,
  }
}

// A purse as the screen needs it, including whether money set aside is on its
// way back and when.
export function readPurse(p) {
  if (!p) return null
  const bal = BigInt(p.balance ?? 0)
  const out = p.release_amount ? BigInt(p.release_amount) : 0n
  const at = p.release_at ? Date.parse(p.release_at) : null
  // The purse's own address is not a field of its own: it is inside the
  // certificate, which is signed — so reading it from there is better than
  // trusting a field beside it. A note naming the wrong purse would be refused
  // by the contract, so this must come from something that was attested.
  const statement = String(p.certificate?.statement ?? '').split('|')
  const fromCert = statement[0] === 'AVER purse' ? statement[1] : null
  return {
    purse: p.purse ?? fromCert ?? null,
    purseAccount: p.purse_account ?? purseAccount(p.purse ?? fromCert ?? ''),
    // The chain the purse itself was certified on. A note must name the same
    // one, and taking it from the certificate ties the two together instead of
    // depending on a value cached elsewhere in the app.
    network: statement[0] === 'AVER purse' ? statement[6] : null,
    owner: p.owner ?? (statement[0] === 'AVER purse' ? statement[2] : null) ?? null,
    balance: bal,
    spendable: bal - out > 0n ? bal - out : 0n,
    releasing: out,
    releaseAt: at,
    releasable: out > 0n && at !== null && Date.now() >= at,
    noticeMs: p.notice_ms ?? null,
    certificate: p.certificate ?? null,
    // Set when this is the phone's own copy (the Ledger could not be reached): when it is from.
    offlineFrom: p.offline_copy_from ?? null,
    // The wallet the purse's notes must be signed by (the contract checks each note against it).
    eth: typeof p.eth === 'string' ? p.eth.toLowerCase() : null,
  }
}

// -- Why a note was refused, in words a person can act on. The chain's own
// answers; nothing here guesses.
export const NOTE_REFUSALS = {
  BAD_SIGNATURE: 'This note does not match what was signed. Ask for it again.',
  ALREADY_REDEEMED: 'This note has already been paid.',
  PURSE_SHORT: 'The purse behind this note no longer covers it.',
  NO_PURSE: 'There is no purse behind this note.',
  BAD_NOTE: 'This note cannot be read.',
  // Their 400: the note is malformed, so the payer's app made it wrong. Asking
  // for the same note again cannot help, and the payee should be told that
  // rather than left trying.
  bad_note: 'This note is not made properly, so it cannot be paid. Asking for the same one again will not help: the person paying has to make a new one.',
}
export const noteRefusal = (code) => NOTE_REFUSALS[code] ?? null

// How much to keep in the purse (F-30, docs/OFFLINE_PAYMENTS.md §1): about 14 days of the person's own spending,
// from their last 30 days, proposed by the phone and decided by the owner. Spending is what the purse could pay
// instead: payments to people and shops, marketplace payments. Not the electricity bill (a purse never pays it),
// not money moved into the purse itself or to one's agents. items: the history (kind, amount in µAVER, signed, at ISO).
const SPENDING = new Set(['transfer', 'market_pay'])
export function suggestedPurse(items, { now = Date.now(), days = 30, cover = 14 } = {}) {
  const since = now - days * 86400000
  let spent = 0n
  for (const i of items ?? []) {
    if (!SPENDING.has(i.kind) || i.state !== 'final' || !(Date.parse(i.at) >= since)) continue
    // The history's amounts are µAVER, signed ("-500000" is 0.5 AVER going out).
    const m = /^-(\d+)$/.exec(String(i.amount ?? ''))
    if (!m) continue                                     // only money that went out
    spent += BigInt(m[1])
  }
  if (spent === 0n) return null
  const perDay = spent / BigInt(days)
  return { perDay, total: perDay * BigInt(cover), cover, days }
}
