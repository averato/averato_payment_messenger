// What am I really signing? (Payment Rings X-6, docs/OPERATION_TEXTS.md §1;
// protocol 2.3 §9.3, which already requires this of agents.)
//
// The Ledger prepares a transaction and hands the phone three things: the
// transaction itself (`tx`), the bytes a signature covers (`sign_bytes`), and a
// text (`message`). For a person's wallet that text is CompanyAuth's:
//
//     Averato AVER
//     Transaction: <blake2b of the transaction, hex>
//     Network: aver
//
// which names a hash, not words. So the phone reads the transaction itself:
//
//   1. unpack it (base64check + RLP) — the caller, the contract, the amount and
//      the call data;
//   2. decode the call data against the contract's own ACI, pinned in lib/aci —
//      the function and its arguments;
//   3. check that what it is about to sign belongs to that transaction:
//      `networkId || blake2b(tx)` for a chain signature, or the hash named in
//      the CompanyAuth text for a person's wallet;
//   4. refuse if they disagree.
//
// Then a compromised Ledger or gateway cannot get a signature over a different
// transaction than the one the person was shown: the words come from the
// transaction, not from the server.
//
// The ACIs are pinned, not fetched, so a compromised compiler cannot change
// what the words say. A contract that is not here yet (the rings' credit and
// bridge contracts, when they exist) is not refused: its operations are bound
// to their transaction as everything else is, and the screen says this version
// could not read the call. Add its ACI here to get the words. To refresh one after a contract changes:
//   curl -s -X POST $AVER_COMPILER_URL/aci -H 'content-type: application/json' \
//     -d "$(jq -Rs '{code:., options:{backend:"fate"}}' < contracts/<Name>.aes)" \
//     | jq -c . > src/lib/aci/<Name>.json
import { AciContractCallEncoder } from '@aeternity/aepp-calldata'
import { blake2b } from '@noble/hashes/blake2.js'
import { sha256 } from '@noble/hashes/sha2.js'
import AverToken from './aci/AverToken.json' with { type: 'json' }
import MarketEscrow from './aci/MarketEscrow.json' with { type: 'json' }
import AverEscrow from './aci/AverEscrow.json' with { type: 'json' }
import EnergyMint from './aci/EnergyMint.json' with { type: 'json' }
import AveriToken from './aci/AveriToken.json' with { type: 'json' }
import AgentToken from './aci/AgentToken.json' with { type: 'json' }
import BulkPay from './aci/BulkPay.json' with { type: 'json' }
import PersonAuth from './aci/PersonAuth.json' with { type: 'json' }
import FirmAuth from './aci/FirmAuth.json' with { type: 'json' }

// PersonAuth and FirmAuth are each account's own contract (P-6): their calls
// change who controls an account, so they are read like any payment.
const ACI = { AverToken, MarketEscrow, AverEscrow, EnergyMint, AveriToken, AgentToken, BulkPay, PersonAuth, FirmAuth }
const CONTRACT_CALL = 43                               // Tag.ContractCallTx

// -- Unpacking a transaction, without the æternity SDK (which does not bundle
// for a browser): base64check, then RLP. Checked field for field against the
// SDK's unpackTx in test/txcheck.test.js.
const fail = (code) => Object.assign(new Error(code), { code })
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
export function unbase64check(s) {
  if (typeof s !== 'string' || !/^[a-z]{2}_[A-Za-z0-9+/]+={0,2}$/.test(s)) throw fail('not_a_transaction')
  let raw
  try { raw = bytes(s.slice(s.indexOf('_') + 1)) } catch { throw fail('not_a_transaction') }
  if (raw.length < 5) throw fail('not_a_transaction')
  return raw.subarray(0, raw.length - 4)               // the last four bytes are a checksum
}
// …and back: the checksum is the first four bytes of sha256(sha256(payload)),
// as the chain writes a cb_ or tx_ string (checked against the SDK in the tests).
export function base64check(prefix, payload) {
  const sum = sha256(sha256(payload)).subarray(0, 4)
  const all = new Uint8Array(payload.length + 4)
  all.set(payload); all.set(sum, payload.length)
  return `${prefix}_${btoa(String.fromCharCode(...all))}`
}
const num = (u) => u.reduce((n, x) => n * 256n + BigInt(x), 0n)
const hex = (u) => Array.from(u, (x) => x.toString(16).padStart(2, '0')).join('')

function rlp(b, i = 0) {
  const n = b[i]
  if (n < 0x80) return [b.subarray(i, i + 1), i + 1]
  if (n < 0xb8) { const l = n - 0x80; return [b.subarray(i + 1, i + 1 + l), i + 1 + l] }
  if (n < 0xc0) { const k = n - 0xb7, l = Number(num(b.subarray(i + 1, i + 1 + k))); return [b.subarray(i + 1 + k, i + 1 + k + l), i + 1 + k + l] }
  let start, end
  if (n < 0xf8) { start = i + 1; end = i + 1 + (n - 0xc0) }
  else { const k = n - 0xf7, l = Number(num(b.subarray(i + 1, i + 1 + k))); start = i + 1 + k; end = i + 1 + k + l }
  const out = []
  for (let j = start; j < end;) { const [v, next] = rlp(b, j); out.push(v); j = next }
  return [out, end]
}

// An æternity id is one type byte then 32 bytes of key.
const key = (u) => hex(u.subarray(1))

export function unpackContractCall(tx) {
  if (typeof tx !== 'string' || !tx.startsWith('tx_')) throw fail('not_a_transaction')
  const [fields] = rlp(unbase64check(tx))
  if (!Array.isArray(fields) || Number(num(fields[0])) !== CONTRACT_CALL) throw fail('not_a_contract_call')
  const [, , caller, nonce, contract, abi, fee, ttl, amount, gas, gasPrice, callData] = fields
  return { caller: key(caller), contract: key(contract), nonce: num(nonce), amount: num(amount),
           abi: Number(num(abi)), fee: num(fee), ttl: num(ttl), gas: num(gas), gasPrice: num(gasPrice),
           callData: base64check('cb', callData) }
}

// What æternity hashes a transaction with: blake2b-256.
const digest = (u) => blake2b(u, { dkLen: 32 })

// -- The call itself: which contract, which function, which arguments ---------------------------

// `callData` as the chain carries it (cb_…, with its checksum) decodes against
// one of the pinned ACIs. The right ACI is the one that knows the function id.
// `contracts` maps a chain address to the contract it holds, when the app knows
// this chain's deployment. It has to: a function id is a hash of the name and
// the argument types, so AverToken.transfer and AgentToken.transfer have the
// SAME id, and the call data alone cannot say whether AVER or AT moves. Only
// the address can. Without it, a call that two contracts both claim is marked
// ambiguous and the words never name a ring they cannot prove.
// `agentRing` says whether this site's chain has an Agent Ring at all. Where it
// has not, AT cannot be moving, so AgentToken is not a candidate and a transfer
// reads as the AVER it is. Where it has, the address decides.
// An æternity address (ak_, ct_) is base58 with a four-byte checksum, while a
// transaction's own fields hold the raw 32 bytes. Comparing the two forms is
// how the resolution by address silently matched nothing: the map is keyed by
// ct_ addresses and the transaction says de6286a2…. So the addresses are
// decoded once and compared as bytes.
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function unbase58check(address) {
  const body = String(address).includes('_') ? String(address).split('_')[1] : String(address)
  let n = 0n
  for (const c of body) {
    const i = B58.indexOf(c)
    if (i < 0) throw fail('not_an_address')
    n = n * 58n + BigInt(i)
  }
  const out = []
  while (n > 0n) { out.unshift(Number(n & 0xffn)); n >>= 8n }
  for (const c of body) { if (c !== '1') break; out.unshift(0) }
  const all = Uint8Array.from(out)
  if (all.length < 5) throw fail('not_an_address')
  const payload = all.slice(0, -4)
  const sum = sha256(sha256(payload)).slice(0, 4)
  if (!all.slice(-4).every((b, i) => b === sum[i])) throw fail('not_an_address')
  return payload
}

// {ct_… : name} as {hex : name}, computed once per map.
const hexKeyed = new WeakMap()
function byBytes(contracts) {
  let m = hexKeyed.get(contracts)
  if (!m) {
    m = {}
    for (const [address, name] of Object.entries(contracts)) {
      try { m[hex(unbase58check(address))] = name } catch { /* not an address: ignore it */ }
    }
    hexKeyed.set(contracts, m)
  }
  return m
}

export function decodeCall(callData, { contract, contracts, agentRing = false } = {}) {
  const candidates = Object.keys(ACI).filter((n) => agentRing || n !== 'AgentToken')
  const named = contract && contracts ? (byBytes(contracts)[String(contract).toLowerCase()] ?? null) : null
  const tryOne = (name) => {
    const enc = new AciContractCallEncoder(ACI[name])
    let f
    try { f = enc.decodeFunction(callData) } catch { return null }
    try { return { aci: name, contractName: f.contractName, fn: f.functionName, args: enc.decodeCall(f.contractName, f.functionName, callData).args } }
    catch { throw fail('call_not_understood') }
  }
  if (named && ACI[named]) {
    const one = tryOne(named)
    if (one) return one
    throw fail('not_that_contract')                  // the address says one thing, the call another
  }
  const all = candidates.map(tryOne).filter(Boolean)
  if (!all.length) throw fail('unknown_function')
  if (all.length === 1) return all[0]
  return { ...all[0], ambiguous: all.map((x) => x.aci) }
}

// -- Everything together ------------------------------------------------------------------------

// What the Ledger prepared, read from the transaction itself:
// { caller, contract (the chain address), contractName, fn, args, amount, … }
export function readOperation(tx, { contracts, agentRing } = {}) {
  const call = unpackContractCall(tx)
  return { ...call, ...decodeCall(call.callData, { contract: call.contract, contracts, agentRing }) }
}

// The hash a person's wallet signs, as CompanyAuth writes it:
//   "Averato AVER\nTransaction: <hex>\nNetwork: <id>"
export function hashInMessage(message) {
  const m = /^Averato AVER\nTransaction: ([0-9a-f]{64})\nNetwork: ([a-z_0-9]+)$/.exec(String(message ?? ''))
  return m ? { hash: m[1], network: m[2] } : null
}

// Does what is about to be signed belong to this transaction? (A caller may
// pass its own `blake2b` for a test; the app's own is the default.)
//   - a person's wallet: the CompanyAuth text must name blake2b(tx);
//   - a chain key (an agent): sign_bytes must be networkId || blake2b(tx).
// -- The hash a generalized account's own contract names ---------------------
// CompanyAuth's text does not name BLAKE2b of the transaction: it names
// Auth.tx_hash, which an æternity generalized account computes over the
// transaction AND the fee and gas price it will be charged, so a signature
// cannot be replayed against the same call at another price:
//   inner        = blake2b256( utf8(network_id) || rlp_bytes(tx) )
//   Auth.tx_hash = blake2b256( rlp[ 810, 1, fee, gas_price, inner ] )
// We compute it here from the transaction and the fee data the Ledger sends,
// rather than believing a hash it gives us — believing it would leave the
// person trusting the Ledger, which is the whole thing this file exists to
// avoid.
const rlpBytes = (b) => {
  if (b.length === 1 && b[0] < 0x80) return b
  return b.length <= 55 ? cat([0x80 + b.length], b) : cat([0xb7 + lenBytes(b.length).length], lenBytes(b.length), b)
}
const rlpInt = (v) => rlpBytes(minimal(BigInt(v)))
const rlpList = (items) => {
  const body = cat(...items)
  return body.length <= 55 ? cat([0xc0 + body.length], body) : cat([0xf7 + lenBytes(body.length).length], lenBytes(body.length), body)
}
function cat(...parts) {
  const out = []
  for (const p of parts) for (const b of (p instanceof Uint8Array ? p : Uint8Array.from(p))) out.push(b)
  return Uint8Array.from(out)
}
function minimal(n) {                                 // big-endian, no leading zeros; 0 is empty
  if (n < 0n) throw fail('a_negative_number_in_the_transaction')
  const out = []
  while (n > 0n) { out.unshift(Number(n & 0xffn)); n >>= 8n }
  return Uint8Array.from(out)
}
const lenBytes = (n) => minimal(BigInt(n))

export function authTxHash({ tx, auth, hash = digest }) {
  const net = String(auth.network_id ?? '')
  if (!net) throw fail('the_operation_does_not_say_which_chain')
  const inner = hash(cat(new TextEncoder().encode(net), unbase64check(tx)))
  return hex(hash(rlpList([rlpInt(810), rlpInt(1), rlpInt(auth.fee ?? 0), rlpInt(auth.gas_price ?? 0), rlpBytes(inner)])))
}

export function signatureCoversTx({ tx, message, signBytes, network, auth, hash = digest }) {
  const h = hex(hash(unbase64check(tx)))
  const named = hashInMessage(message)
  if (named) {
    // A person's operation: the text names Auth.tx_hash, over the transaction
    // and the price of running it. CompanyAuth always writes "Network: aver",
    // on every chain, so the chain's real name comes from the operation's own
    // fee data and never from those words.
    if (auth) {
      const want = authTxHash({ tx, auth, hash })
      if (named.hash !== want) throw fail('the_text_names_another_transaction')
      return { how: 'auth', hash: want, network: String(auth.network_id), txHash: h }
    }
    if (named.hash !== h) {
      if (!auth) return { how: 'cannot', hash: null, network: named.network, why: 'no_fee_data_to_check_against' }
      throw fail('the_text_names_another_transaction')
    }
    if (network && named.network !== network) throw fail('another_network')
    return { how: 'message', hash: h, network: named.network }
  }
  if (signBytes) {
    const got = String(signBytes).toLowerCase()
    if (network) {
      // The caller knows which chain this is: the bytes must be exactly that.
      if (got !== hex(new TextEncoder().encode(network)) + h) throw fail('the_bytes_are_not_this_transaction')
      return { how: 'bytes', hash: h, network }
    }
    // The caller does not know the network's name (the app does not carry it).
    // The binding is still exact — the bytes must end with this transaction's
    // hash — and what precedes it must look like a network id and nothing else.
    if (!got.endsWith(h)) throw fail('the_bytes_are_not_this_transaction')
    const prefix = got.slice(0, got.length - h.length)
    if (prefix.length % 2 || prefix.length > 64) throw fail('the_bytes_are_not_this_transaction')
    const name = prefix.replace(/../g, (b) => String.fromCharCode(parseInt(b, 16)))
    if (!/^[\x20-\x7e]*$/.test(name)) throw fail('the_bytes_are_not_this_transaction')
    return { how: 'bytes', hash: h, network: name }
  }
  throw fail('nothing_binds_the_signature')
}

// -- Saying it in words ---------------------------------------------------------------------------

// What the transaction does, from the transaction. Short, and only for the
// functions a person actually signs; anything else is named plainly rather than
// dressed up, so nothing is ever claimed that was not read.
const aver = (v) => {
  const n = BigInt(v)
  const whole = n / 1000000n, rest = (n % 1000000n).toString().padStart(6, '0').replace(/0+$/, '')
  return `${whole}${rest ? '.' + rest : ''} AVER`
}
// The ring must be named, or the words say AVER while AT moves.
const units = (v, unit) => `${aver(v).replace(' AVER', '')} ${unit}`
const at = (v) => units(v, 'AVERa')   // the Agent Ring's token, as the owner and the rings spec name it
const short = (v) => (typeof v === 'string' && v.length > 14 ? `${v.slice(0, 8)}…${v.slice(-4)}` : String(v))
// Which of this chain's contracts an address is, when the app knows them: a
// transfer_call into BulkPay funds a batch, it does not pay BulkPay.
const contractAt = (address) => {
  if (!chain?.byAddress) return null
  try { return byBytes(chain.byAddress)[hex(unbase58check(address))] ?? null } catch { return null }
}
// An Ethereum wallet address from the call's 20 bytes.
const eth = (b) => {
  if (typeof b === 'string') return b.startsWith('0x') ? b.toLowerCase() : `0x${b.toLowerCase()}`
  try { return `0x${hex(Uint8Array.from(b))}` } catch { return String(b) }
}
const wallets = (list) => (list ?? []).map((w) => short(eth(w))).join(', ')
// A bulk payment's payees, each with its amount, then the total.
const payees = (items) => {
  const list = (items ?? []).map((x) => (Array.isArray(x) ? x : [x?.[0] ?? x?.address, x?.[1] ?? x?.amount]))
  const total = list.reduce((n, [, a]) => n + BigInt(a), 0n)
  return { n: list.length, total, lines: list.map(([who, a]) => `${short(who)}: ${aver(a)}`).join('; ') }
}
const WORDS = {
  'AverToken.transfer': ([to, amount]) => `pays ${aver(amount)} to ${short(to)}`,
  'AverToken.transfer_call': ([to, amount, ref]) => (contractAt(to) === 'BulkPay'
    ? `sends ${aver(amount)} to fund the bulk payment ${short(ref)}; the Ledger then pays its payees, all or none`
    : `pays ${aver(amount)} into ${short(to)} for ${short(ref)}`),
  'AverToken.set_limits': ([a, tx, day, period]) => `sets the limits of ${short(a)}: ${aver(tx)} a payment, ${aver(day)} a day, ${aver(period)} a period`,
  'MarketEscrow.open': ([ref, seller, , price]) => `opens the deal ${short(ref)} with ${short(seller)} for ${aver(price)}`,
  'MarketEscrow.approve': ([ref, outcome]) => `votes ${outcome} on the deal ${short(ref)}`,
  'MarketEscrow.dispute': ([ref]) => `disputes the deal ${short(ref)}`,
  'MarketEscrow.settle': ([ref]) => `settles the deal ${short(ref)} by its time lock`,
  'MarketEscrow.cancel': ([ref]) => `cancels the deal ${short(ref)}`,
  // Bulk payments (P-3): two signatures whatever the number of payees. The
  // payout itself (BulkPay.pay) is the Ledger's, never signed here.
  'BulkPay.prepare': ([id, items]) => {
    const p = payees(items)
    return `prepares the bulk payment ${short(id)}: pays ${p.n} ${p.n === 1 ? 'payee' : 'payees'} ${aver(p.total)} in all (${p.lines})`
  },
  'BulkPay.cancel': ([id]) => `cancels the bulk payment ${short(id)}; what was funded comes back to you`,
  // Who controls an account (P-6). Nothing here moves money; all of it decides who can.
  'PersonAuth.change_key': ([w]) => `moves your account to a new wallet, ${eth(w)}: from then on only that wallet signs for it`,
  'PersonAuth.set_contacts': ([list, needed]) =>
    `names ${list?.length ?? 0} trusted contacts for recovery (${wallets(list)}); ${needed} of them must confirm before your account can move to a new wallet`,
  'PersonAuth.cancel_recovery': () => 'stops the recovery of your account that is under way; your account stays with this wallet',
  'PersonAuth.start_recovery': ([w, confirmations]) => `starts moving your account to the wallet ${eth(w)}, confirmed by ${confirmations?.length ?? 0} trusted contacts`,
  'FirmAuth.set_keys': ([list, threshold]) =>
    `sets who signs for the company: ${list?.length ?? 0} wallets (${wallets(list)}), ${threshold} of whom must sign each of its payments`,
  'EnergyMint.settle': ([amount]) => `settles ${aver(amount)} of the electricity owed`,
  'EnergyMint.settle_with_credit': ([fromBalance, fromCredit]) =>
    `settles the electricity owed: ${aver(fromBalance)} of your own money and ${aver(fromCredit)} drawn from your interest-free essential credit line`,
  'EnergyMint.draw': ([amount]) => `draws ${aver(amount)} from the interest-free credit line`,
  'EnergyMint.repay': ([amount]) => `repays ${aver(amount)} on the interest-free credit line`,
  // The Agent Ring's bridge: value moves 1:1 between the rings, nothing is made.
  'EnergyMint.bridge_in': ([agent, amount]) => `moves ${aver(amount)} of your own money into ${short(agent)}'s wallet as ${at(amount)}`,
  'EnergyMint.bridge_out': ([agent, amount]) => `brings ${at(amount)} back from ${short(agent)} as ${aver(amount)}`,
  'EnergyMint.set_ceiling': ([ceiling]) => `limits what all your agents may hold together to ${at(ceiling)}`,
  // Automatic settlement (P-2): the person's own standing instruction. The
  // settling itself (EnergyMint.autosettle) is the Ledger's, never signed here.
  'AverToken.set_autosettle': ([max]) => BigInt(max) === 0n
    ? 'stops settling your electricity bills automatically'
    : `settles your electricity bills from your AVER automatically, at most ${aver(max)} in 30 days`,
  'EnergyMint.set_autosettle_line': ([use]) => use
    ? 'lets automatic settlement use your interest-free credit line for what your AVER does not cover'
    : 'stops automatic settlement using your interest-free credit line',
  'AgentToken.transfer': ([to, amount]) => `pays ${at(amount)} to ${short(to)}`,
  'AgentToken.set_limits': ([a, tx, day, period]) =>
    `sets the limits of ${short(a)}: ${at(tx)} a payment, ${at(day)} a day, ${at(period)} a period`,
}
const t_ambiguous = (op, amount) =>
  `${op.fn}(${op.args.map(short).join(', ')}) — this version cannot tell which ring${amount !== undefined ? '' : ''}`

export function words(op) {
  if (op.ambiguous) {
    // Two contracts answer to this call, so which ring moves is not in the
    // transaction: say what it does and leave the unit to the Ledger's text.
    const amount = op.args.find((a) => typeof a === 'bigint' || /^\d+$/.test(String(a)))
    return t_ambiguous(op, amount)
  }
  const k = `${op.contractName}.${op.fn}`
  try { return WORDS[k] ? WORDS[k](op.args) : `${op.fn}(${op.args.map(short).join(', ')}) on ${op.contractName}` }
  catch { return `${op.fn} on ${op.contractName}` }
}

// The whole check, as the signing screen uses it. Never throws: it answers.
//
// The binding comes FIRST and is what defends against a swapped transaction: a
// signature that would not belong to this transaction is refused, whether or
// not the phone can read the call. Reading is for the person's sake, and a
// contract this version does not know yet (the rings' credit and bridge
// contracts, say) must not make the phone refuse what the Ledger prepared: it
// says so plainly instead.
//   { ok: true,    op, bound, words }  — bound, and read
//   { ok: 'bound', bound, why }        — bound, but this version cannot read the call
//   { ok: false,   why }               — refuse to sign
//   { ok: null,    why }               — nothing to check (not a chain operation)
// What an operation claims about itself must be what its transaction carries.
// The Ledger says, when it prepares a settlement, how much comes from the
// person's own money and how much is drawn from their credit line; the
// transaction's own arguments say the same thing, and the person is shown both
// as one sentence. If they disagree, the words would be a promise the chain
// does not keep.
export function claimMatchesCall(op, claimed) {
  if (!op || !claimed) return null
  const want = (v) => (v === undefined || v === null ? null : BigInt(v))
  if (op.contractName === 'EnergyMint' && op.fn === 'settle_with_credit') {
    const [fromBalance, fromCredit] = [BigInt(op.args[0]), BigInt(op.args[1])]
    const b = want(claimed.from_balance), c = want(claimed.from_credit)
    if ((b !== null && b !== fromBalance) || (c !== null && c !== fromCredit)) {
      return { claimed: { fromBalance: b, fromCredit: c }, transaction: { fromBalance, fromCredit } }
    }
  }
  if (op.contractName === 'EnergyMint' && op.fn === 'settle') {
    const b = want(claimed.from_balance), c = want(claimed.from_credit)
    const amount = BigInt(op.args[0])
    if (c !== null && c !== 0n) return { claimed: { fromCredit: c }, transaction: { fromCredit: 0n } }
    if (b !== null && b !== amount) return { claimed: { fromBalance: b }, transaction: { fromBalance: amount } }
  }
  return null
}

// What chain this is, when the app has asked (lib/rings.js reads
// /v1/chain/contracts and tells us). Until then a caller may say, and
// otherwise nothing is assumed beyond "no Agent Ring, so no AT".
let chain = null
export function useChain(c) { chain = c ?? null }

// The app keeps the chain's contract list for the session, but a contract can
// be replaced while a phone is open (the test city has replaced AVER's twice).
// A transaction naming an address the list does not have is the sign: the list
// is read again once before the check, rather than the call being read against
// stale addresses (or refused). rings.js gives the way to read it.
let refresher = null
export function useChainRefresher(fn) { refresher = fn }
export function namesUnknownContract(tx) {
  if (!chain?.byAddress) return false
  try { return !byBytes(chain.byAddress)[unpackContractCall(tx).contract] } catch { return false }
}
export async function refreshIfUnknown(tx) {
  if (refresher && namesUnknownContract(tx)) await refresher().catch(() => {})
}
export const chainInUse = () => chain

export function check({ tx, message, sign_bytes: signBytes, network, auth, claimed, contracts, agentRing, hash = digest }) {
  contracts = contracts ?? chain?.byAddress
  agentRing = agentRing ?? chain?.agentRing ?? false
  if (!tx) return { ok: null, why: 'no_transaction_to_check' }
  let bound
  try {
    bound = signatureCoversTx({ tx, message, signBytes, network, auth, hash })
  } catch (e) {
    return { ok: false, why: e.code ?? e.message }
  }
  if (bound.how === 'cannot') return { ok: null, why: bound.why, bound }
  try {
    const op = readOperation(tx, { contracts, agentRing })
    const lie = claimMatchesCall(op, claimed)
    if (lie) return { ok: false, why: 'the_operation_does_not_do_what_it_says', op, bound, lie }
    return { ok: true, op, bound, words: words(op) }
  } catch (e) {
    return { ok: 'bound', bound, why: e.code ?? e.message }
  }
}
