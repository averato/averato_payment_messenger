// The offline purse, as the phone uses it: the purse itself, the notes this
// phone has signed, and the notes it has taken from somebody else.
//
// THE DEVICE AND THE SEQUENCE, and why they are kept the way they are. The
// purse counts a sequence per (owner, device), and our wallet key comes from the
// twelve recovery words, so every device of one account signs with the same key
// — the device is what keeps two honest phones of one person from colliding.
//
// Both live in this phone's own key-value store, which encrypted backups do NOT
// carry. That is deliberate and it is what makes a reinstall safe: a phone that
// has lost this state generates a NEW device, and a new device's first sequence
// has never been used, so it cannot make somebody else's note fail. A sequence
// restored from an old backup alongside its own device could, which is why this
// state must stay out of backups. If the device survives but the counter does
// not, the device is replaced rather than the counter restarted.
import * as aver from './aver.js'
import * as store from './store.js'
import * as fmt from './offlinefmt.js'
export * from './offlinefmt.js'

const DEVICE = 'offline-device'
const SEQ = 'offline-seq'
const MINE = 'offline-notes'              // what this phone has signed, so a person can see it
const randomId = () => [...crypto.getRandomValues(new Uint8Array(8))]
  .map((x) => x.toString(16).padStart(2, '0')).join('')

// This phone's own device id, made once per install. Never derived from the
// account, never restored: a new install must look like a new device.
export async function device() {
  const [d, seq] = await Promise.all([store.get(DEVICE), store.get(SEQ)])
  if (d && seq !== undefined) return d
  const fresh = randomId()                // no device, or a device with no counter
  await store.put(DEVICE, fresh)
  await store.put(SEQ, 0)
  return fresh
}
const nextSeq = async () => {
  const n = Number((await store.get(SEQ)) ?? 0) + 1
  await store.put(SEQ, n)
  return n
}

const read = async (path) => {
  try { return await aver.ringsRead('GET', path) } catch (e) {
    if (e.status === 503 || e.code === 'CHAIN_UNAVAILABLE') throw e
    if (e.status === 404 || e.code === 'no_purse') return null
    throw e
  }
}

// The purse: what is set aside, what is on its way back, and the certificate a
// payee can check.
//
// The whole point of the purse is paying while there is no network, so the
// phone keeps the last copy the Ledger gave it and uses that when the Ledger
// cannot be reached (found in testing: the purse vanished the moment the
// Ledger stopped). Only the Ledger itself saying there is no purse removes the
// copy. The copy says when it is from; what this phone has handed out since is
// counted against it (committed()), and the notes are signed here, by the wallet.
const PURSE = 'offline-purse'
export async function purse() {
  try {
    const p = await read('/offline/purse')
    if (p) await store.put(PURSE, { purse: p, at: Date.now() })
    else await store.put(PURSE, null)
    return p
  } catch (e) {
    const kept = await store.get(PURSE)
    if (kept?.purse) return { ...kept.purse, offline_copy_from: kept.at }
    throw e
  }
}

// Opening a purse, setting money aside and taking it back are the owner's own
// signed operations: the Ledger prepares one, the person reads exactly what it
// will do, and their wallet signs it. Posting without signing leaves the
// operation awaiting a signature and the purse never opens.
export const open = (confirm) => aver.ringsOp('POST', '/offline/purse/open', {}, confirm)
export const fund = (amount, confirm) => aver.ringsOp('POST', '/offline/purse/fund', { amount: String(amount) }, confirm)
export const releaseRequest = (amount, confirm) => aver.ringsOp('POST', '/offline/purse/release-request', { amount: String(amount) }, confirm)
export const release = (confirm) => aver.ringsOp('POST', '/offline/purse/release', {}, confirm)

// Signing a note, which is the whole point: it happens with no network at all.
// The person reads the exact words first, as for every other signature here.
// After an account moves to a new phone's wallet, the purse still checks notes against the wallet it was
// opened with. A note this phone signed would never be paid, so it is not signed (the contract decides
// against p.eth; the Ledger reports it as `eth`).
export const signsForThisWallet = (p) => !p?.eth || p.eth === aver.walletAddress().toLowerCase()

export async function sign({ purse: ct, owner, payee, amount, network, certificate, eth }, confirm) {
  if (eth && eth !== aver.walletAddress().toLowerCase()) throw Object.assign(new Error('purse_signs_for_another_wallet'), { code: 'purse_signs_for_another_wallet' })
  const d = await device()
  const seq = await nextSeq()
  const note = {
    purse: ct, owner, device: d, seq, payee, amount: String(amount),
    // Whole milliseconds: the contract builds the text with Int.to_str, so
    // anything else can never redeem.
    issuedAt: String(Date.now()),
    network,
  }
  const text = fmt.noteText(note)
  if (confirm && !(await confirm(text))) throw Object.assign(new Error('cancelled'), { code: 'cancelled' })
  const signature = await aver.signAccountText(text)
  const row = { ...note, signature, text, at: Date.now() }
  const kept = [row, ...((await store.get(MINE)) ?? [])].slice(0, 200)
  await store.put(MINE, kept)
  return { note, signature, text, code: fmt.noteToCode(note, signature, certificate) }
}

// What this phone has handed out, so a person can see what they owe against
// their purse while they are still offline.
export const handedOut = async () => (await store.get(MINE)) ?? []
// Which of the notes this phone handed out have been paid: the chain is asked about exactly those
// (the Ledger cannot list a purse's notes by owner). Paid ones are marked here, so "handed out, not yet
// redeemed" counts only what is still out. Without a network the last answer stands.
export async function refreshRedeemed() {
  const rows = await handedOut()
  const open = rows.filter((r) => !r.redeemed).slice(0, 200)
  if (!open.length) return rows
  const r = await aver.ringsRead('POST', '/offline/purse/redeemed', {
    participant_id: await aver.myParticipantId(),
    notes: open.map((x) => ({ device: x.device, seq: Number(x.seq) })),
  })
  const paid = new Set((r?.redeemed ?? []).map((x) => `${x.device}#${x.seq}`))
  if (!paid.size) return rows
  const next = rows.map((x) => (paid.has(`${x.device}#${x.seq}`) ? { ...x, redeemed: true } : x))
  await store.put(MINE, next)
  return next
}
export async function committed() {
  const rows = (await handedOut()).filter((r) => !r.redeemed)
  return rows.reduce((t, r) => t + BigInt(r.amount), 0n)
}

// Taking a note: read the code, check the certificate here rather than trusting
// it, and say what it is worth before anybody relies on it.
export function take(codeText, { network, chainHeight } = {}) {
  const { note, signature, certificate } = fmt.codeToNote(codeText)
  if (network && note.network !== network) throw Object.assign(new Error('another_chain'), { code: 'another_chain' })
  const cert = certificate ? fmt.verifyCertificate(certificate, { network }) : null
  return {
    note, signature, certificate,
    cert,
    behind: certificate ? fmt.certificateAge(certificate, chainHeight) : null,
  }
}

// Redeeming, once there is a Ledger again. Every field must be exactly what was
// signed: the contract rebuilds the text and checks the signature against it.
export const redeem = ({ note, signature }) => aver.ringsRead('POST', '/offline/redeem', {
  owner: note.owner, device: note.device, seq: Number(note.seq),
  payee: note.payee, amount: String(note.amount), issued_at: Number(note.issuedAt), signature,
})
