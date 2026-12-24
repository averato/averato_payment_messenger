// Paying with the Ledger unreachable: the bytes the payer signs, the certificate
// the payee checks, and the code that carries both between two phones.
//
// The contract rebuilds the note's text from the fields submitted with the
// redemption and checks the signature against that, so every field is part of
// the signature and a one-character difference is a refusal, not a mispayment.
import test from 'node:test'
import assert from 'node:assert/strict'
import nacl from 'tweetnacl'
import { blake2b } from '@noble/hashes/blake2.js'
import { sha256 } from '@noble/hashes/sha2.js'
import fs from 'node:fs'
import * as fmt from '../src/lib/offlinefmt.js'

const PURSE_CT = 'ct_2VTp1g8bBeLDfaVuonyaHauHnow8Q535UKf9b1YkgmuNwAJKzs'
const OWNER = 'ak_2vm5FJXeNGkpV67sBpTTkZxwVa3KouNSF2Ap4eLWzpWMHBwUtz'
const PAYEE = 'ak_2Wak3tmwDBYjUYZCa2FRuW6CztkvbKxpSxiZ3hYx1ccCJxSkDP'
const NOTE = {
  purse: PURSE_CT, owner: OWNER, device: 'a1b2c3d4e5f60718', seq: 7,
  payee: PAYEE, amount: '2500000', issuedAt: '1765930338949', network: 'ae_dev',
}

test('the note: the bytes the wallet signs and the contract rebuilds', () => {
  assert.equal(fmt.noteText(NOTE),
    'AVER offline|ak_2VTp1g8bBeLDfaVuonyaHauHnow8Q535UKf9b1YkgmuNwAJKzs'
    + `|${OWNER}|a1b2c3d4e5f60718|7|${PAYEE}`
    + '|2500000|1765930338949|ae_dev')
  // The purse's account is its contract with the prefix swapped: base58check, so
  // the body is the same and only the prefix differs.
  assert.equal(fmt.purseAccount(PURSE_CT), 'ak_2VTp1g8bBeLDfaVuonyaHauHnow8Q535UKf9b1YkgmuNwAJKzs')
  assert.equal(fmt.purseAccount('ak_already'), 'ak_already')
})

test('every field a note means something by is inside the signature', () => {
  const t = fmt.noteText(NOTE)
  for (const [field, value] of Object.entries({
    owner: 'ak_someone_else', device: 'other-device', seq: 8,
    payee: 'ak_someone_else', amount: '2500001', issuedAt: '1765930338950',
    network: 'aver', purse: 'ct_other',
  })) {
    assert.notEqual(fmt.noteText({ ...NOTE, [field]: value }), t, `${field} must change the signed text`)
  }
})

test('a note that cannot mean one thing is refused before it is signed', () => {
  assert.throws(() => fmt.noteText({ ...NOTE, seq: 0 }), /bad_seq/)        // the purse counts from 1
  assert.throws(() => fmt.noteText({ ...NOTE, amount: '0' }), /bad_amount/)
  assert.throws(() => fmt.noteText({ ...NOTE, amount: '-5' }), /bad_amount/)
  assert.throws(() => fmt.noteText({ ...NOTE, amount: '1.5' }), /bad_amount/)  // µAVER are whole
  assert.throws(() => fmt.noteText({ ...NOTE, device: 'a|b' }), /bad_device/)  // no smuggled separator
  assert.throws(() => fmt.noteText({ ...NOTE, payee: '' }), /bad_payee/)
  // issued_at is whole milliseconds, because the contract builds the text with
  // Int.to_str. An ISO timestamp there crashed their gateway, and once that was
  // fixed would have failed BAD_SIGNATURE for every note ever signed with one —
  // so a note that cannot redeem is refused here, before anybody signs it.
  assert.throws(() => fmt.noteText({ ...NOTE, issuedAt: '2026-12-16T19:30:00.000Z' }), /bad_issued_at/)
  assert.throws(() => fmt.noteText({ ...NOTE, issuedAt: '1765930338949.5' }), /bad_issued_at/)
  assert.throws(() => fmt.noteText({ ...NOTE, issuedAt: '' }), /bad_issued_at/)
  assert.equal(fmt.noteText({ ...NOTE, issuedAt: 1765930338949 }).split('|')[7], '1765930338949')
  assert.throws(() => fmt.noteText({ ...NOTE, device: 'x'.repeat(65) }), /bad_device/)
})

test('the payee checks the certificate instead of believing it', () => {
  const key = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(7))
  // An ak_ is base58check over the public key; build one the way the chain does.
  const b58 = (bytes) => {
    const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
    let n = 0n
    for (const b of bytes) n = n * 256n + BigInt(b)
    let out = ''
    while (n > 0n) { out = A[Number(n % 58n)] + out; n /= 58n }
    for (const b of bytes) { if (b === 0) out = '1' + out; else break }
    return out
  }
  const check = sha256(sha256(key.publicKey)).slice(0, 4)   // base58check, as the chain does it
  const signer = 'ak_' + b58(Uint8Array.from([...key.publicKey, ...check]))
  const statement = fmt.certificateText({
    purse: PURSE_CT, owner: OWNER, balance: '14000000000000000000',
    height: 684694, asOfMs: 1766000000000, network: 'ae_dev',
  })
  assert.equal(statement, `AVER purse|${PURSE_CT}|${OWNER}|14000000000000000000|684694|1766000000000|ae_dev`)
  const signature = [...nacl.sign.detached(blake2b(new TextEncoder().encode(statement), { dkLen: 32 }), key.secretKey)]
    .map((x) => x.toString(16).padStart(2, '0')).join('')
  const cert = { statement, signature, signer, as_of_height: 684694 }

  const good = fmt.verifyCertificate(cert, { network: 'ae_dev' })
  assert.equal(good.ok, true)
  assert.equal(good.balance, 14000000000000000000n)
  assert.equal(good.height, 684694)
  // A certificate whose statement was edited, or whose height does not match
  // what it claims, or which belongs to another chain, is not accepted.
  assert.equal(fmt.verifyCertificate({ ...cert, statement: statement.replace('14000', '99000') }).ok, false)
  assert.equal(fmt.verifyCertificate({ ...cert, as_of_height: 999999 }, { network: 'ae_dev' }).why,
    'the_statement_and_the_height_disagree')
  assert.equal(fmt.verifyCertificate(cert, { network: 'aver' }).why, 'another_chain')
  assert.equal(fmt.verifyCertificate(null).ok, false)

  // How stale it is, in blocks the payee can check against the chain — not in a
  // clock nobody can check.
  assert.equal(fmt.certificateAge(cert, 684744), 50)
  assert.equal(fmt.certificateAge(cert, 684694), 0)
  assert.equal(fmt.certificateAge(cert, 684000), 0)      // never negative
  assert.equal(fmt.certificateAge({}, 684744), null)
})

test('the code two phones pass carries exactly what redemption needs', () => {
  const cert = { statement: 'AVER purse|x|y|1|2|3|ae_dev', signature: 'ab', signer: 'ak_x', as_of_height: 2 }
  const code = fmt.noteToCode(NOTE, 'c0ffee', cert)
  const back = fmt.codeToNote(code)
  assert.equal(fmt.noteText(back.note), fmt.noteText(NOTE))    // the same bytes, after the round trip
  assert.equal(back.signature, 'c0ffee')
  assert.equal(back.certificate.as_of_height, 2)
  // Small enough to be one QR code, which is the whole point: it must pass
  // between two phones with no network at all.
  assert.ok(code.length < 900, `a note code is ${code.length} characters`)
  // Nonsense is refused when it is read, not when it is redeemed.
  assert.throws(() => fmt.codeToNote('hello'), /not_a_payment_note/)
  assert.throws(() => fmt.codeToNote('{"v":2}'), /not_a_payment_note/)
  assert.throws(() => fmt.codeToNote(JSON.stringify({ ...JSON.parse(code), a: '0' })), /bad_amount/)
})

test('a purse as the screen shows it, with money on its way back', () => {
  const p = fmt.readPurse({
    purse: PURSE_CT, owner: OWNER, balance: '14000000000000000000',
    release_amount: '4000000000000000000', release_at: new Date(Date.now() + 3600e3).toISOString(),
    notice_ms: 259200000,
  })
  assert.equal(p.balance, 14000000000000000000n)
  assert.equal(p.releasing, 4000000000000000000n)
  assert.equal(p.spendable, 10000000000000000000n)   // what is on its way back cannot be spent offline
  assert.equal(p.releasable, false)                   // the notice has not run out
  const ready = fmt.readPurse({ balance: '5', release_amount: '5', release_at: new Date(Date.now() - 1000).toISOString() })
  assert.equal(ready.releasable, true)
  assert.equal(ready.spendable, 0n)
  assert.equal(fmt.readPurse(null), null)
})

test('the purse address comes from the certificate, which is signed', () => {
  // The Ledger answers a purse with owner, balance, release and certificate —
  // and no field of its own for the purse's address. It is inside the
  // certificate's statement, which is attested, so that is where a note's purse
  // comes from. Without this, every note threw bad_purse before anybody was
  // asked to sign anything, and the screen simply did nothing.
  const read = fmt.readPurse({
    owner: OWNER, balance: '3000000', release_amount: null, release_at: null, notice_ms: 259200000,
    certificate: { statement: `AVER purse|${PURSE_CT}|${OWNER}|3000000|11568|1797467161422|ae_dev`, signature: 'ab', signer: 'ak_x', as_of_height: 11568 },
  })
  assert.equal(read.purse, PURSE_CT)
  assert.equal(read.purseAccount, PURSE_CT.replace('ct_', 'ak_'))   // exactly as a note names it
  assert.equal(read.network, 'ae_dev')        // a note must name the chain the purse was certified on
  assert.equal(read.owner, OWNER)
  assert.equal(read.balance, 3000000n)
  assert.equal(read.spendable, 3000000n)
  // A field of its own still wins, if one is ever sent.
  assert.equal(fmt.readPurse({ purse: 'ct_other', certificate: { statement: `AVER purse|${PURSE_CT}|x|1|2|3|ae_dev` }, balance: '1' }).purse, 'ct_other')
  // And nothing is invented from a statement that is not a purse certificate.
  assert.equal(fmt.readPurse({ balance: '1', certificate: { statement: 'something else' } }).purse, null)
})

test('a refusal says what to do about it', () => {
  assert.match(fmt.noteRefusal('ALREADY_REDEEMED'), /already been paid/)
  assert.match(fmt.noteRefusal('PURSE_SHORT'), /no longer covers/)
  assert.match(fmt.noteRefusal('bad_note'), /will not help/)   // the payer's app made it wrong
  assert.equal(fmt.noteRefusal('SOMETHING_NEW'), null)   // never invent words for an answer we do not know
})

test('there is one AVER scale in the app, and no screen defines its own', () => {
  // The fault this guards: OfflineView.jsx carried its own eighteen-decimal
  // constant while the rest of the app uses six, so somebody asking to set aside
  // 0.000001 AVER asked the contract for 1,000,000 of them. Every amount came
  // back INSUFFICIENT_BALANCE, which reads like an empty account rather than a
  // mistake in the app. aver.js is where the scale belongs; a second one
  // anywhere is the fault. Importing aver.js here would pull in the browser, so
  // this looks for the shape of the mistake instead.
  const read = (f) => fs.readFileSync(new URL(f, import.meta.url).pathname, 'utf8')
  assert.match(read('../src/lib/aver.js'), /\/ 1e6|\* 1e6/, 'aver.js holds the one scale')
  const dir = new URL('../src/components/', import.meta.url).pathname
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsx'))) {
    const own = read('../src/components/' + f).match(/^\s*const\s+\w*(AVER|MICRO|UNIT)\w*\s*=\s*\d{4,}n?/m)
    assert.equal(own, null, `${f} defines its own amount scale: ${own?.[0]}`)
  }
})

test('the purse says which wallet signs its notes', async () => {
  const { readPurse } = await import('../src/lib/offlinefmt.js')
  assert.equal(readPurse({ balance: '1', eth: '0xABCdef0000000000000000000000000000000001' }).eth, '0xabcdef0000000000000000000000000000000001')
  assert.equal(readPurse({ balance: '1' }).eth, null)        // an older Ledger: no claim, nothing refused
})

test('the purse size the phone proposes: 14 days of the last 30 days of spending (F-30)', async () => {
  const { suggestedPurse } = await import('../src/lib/offlinefmt.js')
  const now = Date.parse('2026-12-24T12:00:00Z')
  const at = (d) => new Date(now - d * 86400000).toISOString()
  // Amounts as the Ledger's history gives them: µAVER, signed.
  const items = [
    { kind: 'transfer', amount: '-15000000', state: 'final', at: at(2) },
    { kind: 'market_pay', amount: '-15000000', state: 'final', at: at(10) },
    { kind: 'transfer', amount: '50000000', state: 'final', at: at(3) },           // money in: not spending
    { kind: 'autosettle', amount: '-40000000', state: 'final', at: at(4) },         // the bill: a purse never pays it
    { kind: 'purse_fund', amount: '-20000000', state: 'final', at: at(5) },         // into the purse itself
    { kind: 'transfer', amount: '-99000000', state: 'expired', at: at(1) },         // never happened
    { kind: 'transfer', amount: '-30000000', state: 'final', at: at(45) },          // older than 30 days
  ]
  const s = suggestedPurse(items, { now })
  assert.equal(s.perDay, 1000000n)            // 30 AVER in 30 days = 1 AVER a day
  assert.equal(s.total, 14000000n)            // 14 days
  assert.equal(suggestedPurse([], { now }), null)
})
