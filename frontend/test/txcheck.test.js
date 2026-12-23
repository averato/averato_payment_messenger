// What am I really signing? (lib/txcheck.js; Payment Rings X-6,
// averato_payment_rings docs/OPERATION_TEXTS.md §1.)
//
// The cases are real prepared transactions from the Ledger on the test city
// (test/vectors/tx-v1.json), with the bytes a chain key signs and the text the
// gateway composed. The phone must read each one back from the transaction
// alone, and refuse anything whose signature would not belong to it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { blake2b } from '@noble/hashes/blake2.js'
import * as tc from '../src/lib/txcheck.js'
import pkg from '@aeternity/aepp-calldata'
import AgentTokenAci from '../src/lib/aci/AgentToken.json' with { type: 'json' }
import EnergyMintAci from '../src/lib/aci/EnergyMint.json' with { type: 'json' }
import AverTokenAci from '../src/lib/aci/AverToken.json' with { type: 'json' }

const V = JSON.parse(readFileSync(new URL('./vectors/tx-v1.json', import.meta.url), 'utf8'))
const hex = (u) => Array.from(u, (x) => x.toString(16).padStart(2, '0')).join('')
const digest = (u) => blake2b(u, { dkLen: 32 })

test('every prepared transaction is read back: contract, function, arguments', () => {
  const seen = {}
  for (const c of V.cases) {
    const op = tc.readOperation(c.tx)
    seen[op.fn] = (seen[op.fn] ?? 0) + 1
    assert.match(op.caller, /^[0-9a-f]{64}$/)
    assert.match(op.contract, /^[0-9a-f]{64}$/)
    assert.ok(Array.isArray(op.args), `${c.kind}: no arguments`)
    // The words the gateway composed name the same function and the same first
    // argument: the phone's reading and the server's text agree.
    assert.ok(c.message.includes(`${op.fn}(`), `${c.kind}: the text does not name ${op.fn}`)
    if (typeof op.args[0] === 'string') assert.ok(c.message.includes(op.args[0]), `${c.kind}: the text lacks ${op.args[0]}`)
  }
  // The marketplace's three steps a person signs.
  assert.deepEqual(Object.keys(seen).sort(), ['approve', 'open', 'transfer_call'])
})

test('the signature is bound to the transaction, and a changed one is refused', () => {
  for (const c of V.cases) {
    const bound = tc.signatureCoversTx({ tx: c.tx, signBytes: c.sign_bytes, network: V.network, hash: digest })
    assert.equal(bound.how, 'bytes')
    assert.equal(bound.hash, hex(digest(tc.unbase64check(c.tx))))
    // Another network's bytes for the same transaction: refused.
    assert.throws(() => tc.signatureCoversTx({ tx: c.tx, signBytes: c.sign_bytes, network: 'aver', hash: digest }),
                  /the_bytes_are_not_this_transaction/)
    // Another transaction's bytes: refused.
    const other = V.cases.find((x) => x.tx !== c.tx)
    if (other) assert.throws(() => tc.signatureCoversTx({ tx: c.tx, signBytes: other.sign_bytes, network: V.network, hash: digest }),
                             /the_bytes_are_not_this_transaction/)
  }
})

test('a person\'s wallet: the CompanyAuth text must name this transaction\'s hash', () => {
  const c = V.cases[0]
  const h = hex(digest(tc.unbase64check(c.tx)))
  const text = (hash, net = 'aver') => `Averato AVER\nTransaction: ${hash}\nNetwork: ${net}`
  assert.deepEqual(tc.hashInMessage(text(h)), { hash: h, network: 'aver' })
  assert.equal(tc.hashInMessage('Pay 6 AVER to the baker'), null)         // a plain text, not a chain operation
  const ok = tc.signatureCoversTx({ tx: c.tx, message: text(h), network: 'aver', hash: digest })
  assert.equal(ok.how, 'message')
  // The text naming a different transaction is exactly the attack this stops —
  // when the fee data is there to check against.
  const otherHash = hex(digest(tc.unbase64check(V.cases[1].tx)))
  const auth = { fee: '10000000000000000', gas_price: '1000000000', network_id: 'aver' }
  assert.throws(() => tc.signatureCoversTx({ tx: c.tx, message: text(otherHash), auth, hash: digest }),
                /the_text_names_another_transaction/)
  // Without it, the phone says so instead of refusing, and claims nothing.
  const cannot = tc.signatureCoversTx({ tx: c.tx, message: text(otherHash), network: 'aver', hash: digest })
  assert.equal(cannot.how, 'cannot')
  assert.equal(cannot.hash, null)
  assert.equal(tc.check({ tx: c.tx, message: text(otherHash), claimed: {} }).ok, null)
  assert.throws(() => tc.signatureCoversTx({ tx: c.tx, message: text(h, 'ae_dev'), network: 'aver', hash: digest }),
                /another_network/)
})

test('check(): answers rather than throwing, and says when it cannot check', () => {
  const c = V.cases[0]
  const good = tc.check({ tx: c.tx, sign_bytes: c.sign_bytes, network: V.network, hash: digest })
  assert.equal(good.ok, true)
  assert.equal(good.op.fn, 'approve')
  // Nothing to check against: an older Ledger, or a text that is not a chain operation.
  assert.deepEqual(tc.check({ message: 'Sign in to Averato AVER' }), { ok: null, why: 'no_transaction_to_check' })
  // A transaction that is not a contract call, and rubbish.
  assert.equal(tc.check({ tx: 'tx_+KQLAaEB', sign_bytes: 'x', network: V.network, hash: digest }).ok, false)
  assert.equal(tc.check({ tx: 'not-a-tx', network: V.network, hash: digest }).why, 'not_a_transaction')
  // A real transaction whose signature belongs to another one: refused, with the reason.
  const bad = tc.check({ tx: c.tx, sign_bytes: V.cases[1].sign_bytes, network: V.network, hash: digest })
  assert.deepEqual([bad.ok, bad.why], [false, 'the_bytes_are_not_this_transaction'])
})

test('a contract the phone does not know is refused, not guessed', () => {
  // The call data of a function none of the pinned ACIs declares.
  assert.throws(() => tc.decodeCall('cb_KxH0tO2TGyl3aG9vbHltb2x5zwMSnw=='), /unknown_function|call_not_understood/)
})

test('the words come from the transaction, for the steps a person signs', () => {
  const said = {}
  for (const c of V.cases) said[c.kind] = tc.check({ tx: c.tx, sign_bytes: c.sign_bytes, network: V.network, hash: digest }).words
  assert.match(said.market_pay, /^pays 4 AVER into ct_/)            // µAVER shown as AVER
  assert.match(said.market_approve, /^votes release on the deal /)
  assert.match(said.market_open, /^opens the deal .* for 4 AVER$/)
  // A function with no words of its own is named plainly, never dressed up.
  assert.equal(tc.words({ contractName: 'AverToken', fn: 'allow', args: ['ak_x'] }), 'allow(ak_x) on AverToken')
  // Arguments that do not fit the words fall back instead of throwing.
  assert.equal(tc.words({ contractName: 'AverToken', fn: 'transfer', args: [] }), 'transfer on AverToken')
})

test('the binding is checked before the call is read, so an unknown contract is not refused', () => {
  const c = V.cases[0]
  // Bound and read: the usual case.
  assert.equal(tc.check({ tx: c.tx, sign_bytes: c.sign_bytes, network: V.network, hash: digest }).ok, true)
  // Not bound: refused for that reason, never mind that the call decodes well.
  const swapped = tc.check({ tx: c.tx, sign_bytes: V.cases[1].sign_bytes, network: V.network, hash: digest })
  assert.deepEqual([swapped.ok, swapped.why], [false, 'the_bytes_are_not_this_transaction'])
  assert.equal(swapped.op, undefined, 'a refused operation is not described as if it were fine')

  // A transaction this version cannot read: a real one with an unknown function
  // id, which is what a contract whose ACI is not pinned yet would look like
  // (the rings' credit and bridge contracts, when they arrive). The signature
  // still belongs to it, so the phone says so instead of blocking the Ledger's
  // own operation.
  const payload = Uint8Array.from(tc.unbase64check(c.tx))
  // The function id is the start of the call data; find that field in the
  // payload and change a byte of the id, leaving every RLP length as it was.
  const callData = tc.unbase64check(tc.readOperation(c.tx).callData)
  let at = -1
  for (let i = 0; i + callData.length <= payload.length && at < 0; i++) {
    if (callData.every((b, k) => payload[i + k] === b)) at = i
  }
  assert.ok(at > 0, 'the call data was not found in the transaction')
  payload[at + 2] = payload[at + 2] ^ 0xff
  const tx = tc.base64check('tx', payload)
  const signBytes = Array.from(new TextEncoder().encode(V.network)).concat(Array.from(digest(payload)))
    .map((x) => x.toString(16).padStart(2, '0')).join('')
  const unreadable = tc.check({ tx, sign_bytes: signBytes, network: V.network, hash: digest })
  assert.equal(unreadable.ok, 'bound')
  assert.equal(unreadable.bound.how, 'bytes')
  assert.match(unreadable.why, /unknown_function|call_not_understood/)
  assert.equal(unreadable.words, undefined)            // nothing is claimed about what it does
})

test('the bytes bind the transaction even when the app does not know the network', () => {
  // signOp does not carry a network id, and not every operation's text is the
  // CompanyAuth one. The binding must still be exact, or the phone would refuse
  // perfectly good payments — or, worse, accept bytes for another transaction.
  for (const c of V.cases) {
    const ok = tc.check({ tx: c.tx, sign_bytes: c.sign_bytes, hash: digest })      // no network given
    assert.equal(ok.ok, true, 'a real operation is accepted without being told the network')
    assert.equal(ok.bound.how, 'bytes')
    assert.equal(ok.bound.network, V.network, 'the network is read out of the bytes')
    // Another transaction's bytes are still refused.
    const other = V.cases.find((x) => x.tx !== c.tx)
    if (other) {
      const bad = tc.check({ tx: c.tx, sign_bytes: other.sign_bytes, hash: digest })
      assert.deepEqual([bad.ok, bad.why], [false, 'the_bytes_are_not_this_transaction'])
    }
  }
  // The right hash with rubbish where the network id belongs: refused.
  const c = V.cases[0]
  const h = hex(digest(tc.unbase64check(c.tx)))
  assert.equal(tc.check({ tx: c.tx, sign_bytes: 'ff00' + h, hash: digest }).ok, false)
  // The hash alone, with no network at all, is a legitimate signing input.
  assert.equal(tc.check({ tx: c.tx, sign_bytes: h, hash: digest }).bound.network, '')
})

test('a settlement must do what the Ledger said it would', () => {
  // The Ledger proposes the split when it prepares the operation, and the
  // transaction carries the same two numbers (EnergyMint.settle_with_credit).
  // The words the person reads come from the transaction; if the claim and the
  // call disagree, the words would promise what the chain will not do.
  const op = { contractName: 'EnergyMint', fn: 'settle_with_credit', args: ['25000000', '16500000'] }
  assert.equal(tc.claimMatchesCall(op, { from_balance: '25000000', from_credit: '16500000' }), null)
  const lie = tc.claimMatchesCall(op, { from_balance: '25000000', from_credit: '1000000' })
  assert.equal(lie.claimed.fromCredit, 1000000n)
  assert.equal(lie.transaction.fromCredit, 16500000n)
  // A plain settlement that claims a draw is just as wrong.
  const plain = { contractName: 'EnergyMint', fn: 'settle', args: ['41500000'] }
  assert.equal(tc.claimMatchesCall(plain, { from_balance: '41500000', from_credit: '0' }), null)
  assert.ok(tc.claimMatchesCall(plain, { from_balance: '41500000', from_credit: '500000' }))
  assert.ok(tc.claimMatchesCall(plain, { from_balance: '40000000', from_credit: '0' }))
  // Nothing claimed, nothing to contradict; another contract is not our business here.
  assert.equal(tc.claimMatchesCall(op, null), null)
  assert.equal(tc.claimMatchesCall({ contractName: 'AverToken', fn: 'transfer', args: ['ak_x', '1'] }, { from_credit: '9' }), null)
})

test('the words for the credit line read from the transaction', () => {
  const w = (fn, args) => tc.words({ contractName: 'EnergyMint', fn, args })
  assert.match(w('settle_with_credit', ['25000000', '16500000']), /25 AVER of your own money and 16\.5 AVER drawn/)
  assert.match(w('draw', ['5000000']), /^draws 5 AVER from the interest-free credit line$/)
  assert.match(w('repay', ['2500000']), /^repays 2\.5 AVER on the interest-free credit line$/)
})

test('the Agent Ring\'s calls read as words, from the pinned ACIs', () => {
  // No chain needed: encode each call with the contract's own ACI, then read it
  // back the way the phone will. If an ACI is stale or a name changes, this
  // fails here instead of showing "this version cannot read the call" to a
  // person about to move money.
  const { AciContractCallEncoder } = pkg
  const encode = (aci, contract, fn, args) => new AciContractCallEncoder(aci).encodeCall(contract, fn, args)
  const agent = 'ak_2a1j2Mk9YSmC1gioUq4PWRm3bsv887MbuRVwyv4KaUGoR1eiKi'
  const cases = [
    [EnergyMintAci, 'EnergyMint', 'set_ceiling', ['50000000'], /limits what all your agents may hold together to 50 AVERa/],
    // Automatic settlement (P-2): the person's own instruction, and stopping it.
    [AverTokenAci, 'AverToken', 'set_autosettle', ['50000000'], /settles your electricity bills from your AVER automatically, at most 50 AVER in 30 days/],
    [AverTokenAci, 'AverToken', 'set_autosettle', ['0'], /^stops settling your electricity bills automatically$/],
    [EnergyMintAci, 'EnergyMint', 'set_autosettle_line', [true], /lets automatic settlement use your interest-free credit line/],
    [EnergyMintAci, 'EnergyMint', 'set_autosettle_line', [false], /^stops automatic settlement using your interest-free credit line$/],
    [EnergyMintAci, 'EnergyMint', 'bridge_in', [agent, '4000000', 'ref-1'], /moves 4 AVER of your own money into ak_2a1j2…eiKi's wallet as 4 AVERa/],
    [EnergyMintAci, 'EnergyMint', 'bridge_out', [agent, '4000000', 'ref-1'], /brings 4 AVERa back from ak_2a1j2…eiKi as 4 AVER/],
    [AgentTokenAci, 'AgentToken', 'transfer', [agent, '250000', 'ref-2'], /pays 0\.25 AVERa to ak_2a1j2…eiKi/, 'AgentToken'],
    [AgentTokenAci, 'AgentToken', 'set_limits', [agent, '1000000', '5000000', '20000000'],
      /sets the limits of ak_2a1j2…eiKi: 1 AVERa a payment, 5 AVERa a day, 20 AVERa a period/, 'AgentToken'],
  ]
  for (const [aci, contract, fn, args, expected, byAddress] of cases) {
    const AT_ADDRESS = 'ct_2gwXLD7QvLSgpBrFVAY7JGDi8BeypA6iLnjhmwWTVdiG5ESRj8'
    const AT_BYTES = 'de6286a22f016186a0ae88933c1e59cc522fc6045b0239a4268fb667e58e8809'
    const where = { contract: AT_BYTES, agentRing: true, contracts: byAddress ? { [AT_ADDRESS]: byAddress } : undefined }
    const op = tc.decodeCall(encode(aci, contract, fn, args), where)
    assert.equal(op.fn, fn, `${contract}.${fn} did not decode`)
    assert.equal(op.contractName, contract)
    assert.match(tc.words(op), expected)
  }
})

test('AVER and AVERa cannot be told apart by the call alone, and the words do not pretend', () => {
  // A function id is a hash of the name and the argument types, so
  // AverToken.transfer and AgentToken.transfer are the same id. Which ring
  // moves is in the contract's address, nowhere else.
  const { AciContractCallEncoder } = pkg
  const agent = 'ak_2a1j2Mk9YSmC1gioUq4PWRm3bsv887MbuRVwyv4KaUGoR1eiKi'
  const data = new AciContractCallEncoder(AgentTokenAci).encodeCall('AgentToken', 'transfer', [agent, '250000', 'r'])
  // Without the chain's deployment: ambiguous, and no ring is named.
  const blind = tc.decodeCall(data, { agentRing: true })
  assert.ok(blind.ambiguous?.includes('AverToken') && blind.ambiguous?.includes('AgentToken'))
  const said = tc.words(blind)
  assert.doesNotMatch(said, /AVER|AVERa\b/, `the words named a ring they cannot prove: ${said}`)
  // With it: the right contract, and the right unit.
  // The test city's AgentToken, and the same 32 bytes as a transaction holds them.
  const AT_ADDRESS = 'ct_2gwXLD7QvLSgpBrFVAY7JGDi8BeypA6iLnjhmwWTVdiG5ESRj8'
  const AT_BYTES = 'de6286a22f016186a0ae88933c1e59cc522fc6045b0239a4268fb667e58e8809'
  const known = tc.decodeCall(data, { contract: AT_BYTES, agentRing: true, contracts: { [AT_ADDRESS]: 'AgentToken' } })
  assert.equal(known.contractName, 'AgentToken')
  assert.match(tc.words(known), /pays 0\.25 AVERa/)
  // An address that says one contract while the call is another: refused.
  const token = new AciContractCallEncoder(EnergyMintAci).encodeCall('EnergyMint', 'set_ceiling', ['1'])
  assert.throws(() => tc.decodeCall(token, { contract: AT_BYTES, agentRing: true, contracts: { [AT_ADDRESS]: 'AgentToken' } }), /not_that_contract/)
})

test('where a chain has no Agent Ring, a transfer reads as the AVER it is', () => {
  // AverToken and AgentToken share their function ids. A site that serves no
  // Agent Ring cannot be moving AVERa, so nothing is ambiguous there — which is
  // what every operation on averato.com looks like today.
  for (const c of V.cases) {
    const op = tc.readOperation(c.tx)                 // agentRing defaults to false
    assert.equal(op.ambiguous, undefined, `${c.kind} was called ambiguous on a chain with no Agent Ring`)
  }
  assert.match(tc.check({ tx: V.cases[1].tx, sign_bytes: V.cases[1].sign_bytes, hash: digest }).words, /^pays 4 AVER into ct_/)
})

// The hash a person's own operation names: the generalized account's
// Auth.tx_hash, over the transaction AND what it will cost to run, not
// BLAKE2b of the transaction. The vectors come from the Ledger's side, where
// the SDK's buildAuthTxHash and a from-scratch RLP agree; this computes it
// again here, from the bytes, so neither side is believed on the other's word.
const AUTH_TX = 'tx_+LQrAaEByEL+2d/GyiW+0Q/llb+E1mF5gmOLCN1KAp0Z2oowiXoAoQW9F3PWgaAFKipoZkj7Cg3Emwrrysmh4PfmKivQIt45dQOGpwUE93AAAACDAw1AhDuaygC4WCsRu+rAflufAKBLWEN1q3941zLIdWF6ZkJU0QgXpdnR7h3fWWpiduHfP58AoKtusTVm69VjUwvKv6QOlAKwgzjx1MbAbOliPBry89AWb4ITSBVMSUMtMf99Ix11'
const AUTH = { fee: '10000000000000000', gas_price: '1000000000', network_id: 'ae_dev' }

test('Auth.tx_hash matches the Ledger, on both chains', () => {
  assert.equal(tc.authTxHash({ tx: AUTH_TX, auth: AUTH }),
               '4b9b659062fd3b0d5218a3eb43c7a9b6cb4569e7dcc3532d4b000426f7953b3c')
  // The same transaction on the live chain hashes differently, which is why the
  // chain's name must come from the operation and not from CompanyAuth's text —
  // that text says "Network: aver" everywhere, the test city included.
  assert.equal(tc.authTxHash({ tx: AUTH_TX, auth: { ...AUTH, network_id: 'aver' } }),
               'a3629faa24a137bc830421fab9f73a452988d3392d09880626e6b592a0fe5d4f')
})

test('the fee is part of what was signed, so a changed price is another transaction', () => {
  const a = tc.authTxHash({ tx: AUTH_TX, auth: AUTH })
  const dearer = tc.authTxHash({ tx: AUTH_TX, auth: { ...AUTH, fee: '20000000000000000' } })
  const faster = tc.authTxHash({ tx: AUTH_TX, auth: { ...AUTH, gas_price: '2000000000' } })
  assert.notEqual(a, dearer)
  assert.notEqual(a, faster)
})

test('a text naming another transaction is refused, with auth as without', () => {
  const text = `Averato AVER\nTransaction: ${tc.authTxHash({ tx: AUTH_TX, auth: AUTH })}\nNetwork: aver`
  const bound = tc.signatureCoversTx({ tx: AUTH_TX, message: text, auth: AUTH })
  assert.equal(bound.how, 'auth')
  assert.equal(bound.network, 'ae_dev')            // from the operation, not from "Network: aver"
  // The same text against a different price is a different transaction.
  assert.throws(() => tc.signatureCoversTx({ tx: AUTH_TX, message: text, auth: { ...AUTH, fee: '1' } }),
                /the_text_names_another_transaction/)
  // And an operation that does not say which chain cannot be checked at all.
  assert.throws(() => tc.signatureCoversTx({ tx: AUTH_TX, message: text, auth: { fee: '1', gas_price: '1' } }),
                /the_operation_does_not_say_which_chain/)
})

test('an agent\'s operation is bound by its bytes, as before', () => {
  // An agent signs network_id || BLAKE2b(tx), so its binding is exact and does
  // not involve CompanyAuth or any fee data.
  const c = V.cases[0]
  const h = hex(digest(tc.unbase64check(c.tx)))
  const bytes = hex(new TextEncoder().encode('ae_dev')) + h
  const ok = tc.signatureCoversTx({ tx: c.tx, signBytes: bytes, network: 'ae_dev', hash: digest })
  assert.equal(ok.how, 'bytes')
  assert.throws(() => tc.signatureCoversTx({ tx: c.tx, signBytes: hex(new TextEncoder().encode('ae_dev')) + '00'.repeat(32), network: 'ae_dev', hash: digest }),
                /the_bytes_are_not_this_transaction/)
})

// And one for an AVERa operation — a person's top-up across the bridge into the
// Agent Ring (EnergyMint.bridge_in through POST /v1/agents/topup), from the
// Ledger's own suite (platform 0f70154). The contract in it belongs to that
// suite's fresh chain, not the test city's, which is why this asserts the hash
// and not the words: the hash is of the bytes, the words need the address.
test('Auth.tx_hash matches the Ledger for an AVERa operation too', () => {
  const tx = 'tx_+LArAaEBFK0wwme+qjwdxApw9BdQ90PNixGaL0Aiulwq3UDnrRkAoQUsERJFXjmwUN0CLxMEeYG+piy+faab0FWqYuG+a3u4cgOGpvJkmFAAAACDATAhhDuaygC4VCsRpVXr8zufAKD3wGPVThsucOPeQFA6vFafbieuPkGJua2VUcZKfNpJtm+DBhpAkTBlYmJkNDU4LTYxMDctNGY2NC1iMzhhLTA5MDc0MTU4YzI0NGeoWP0='
  assert.equal(tc.authTxHash({ tx, auth: { fee: '10000000000000000', gas_price: '1000000000', network_id: 'ae_dev' } }),
               '078ae4434c7548a06efea929df047ad9544e5e8d420797ec87ac63185aef7be0')
})

// An address and a transaction's own field are two forms of the same bytes.
// Comparing them as text matched nothing, so AverToken and AgentToken stayed
// indistinguishable however carefully the map was built.
test('a contract is recognised from its address, whichever form it is in', () => {
  // An AgentToken address, as a fixture: these tests give txcheck its own
  // contracts map, so they do not depend on which token a chain is using. The
  // app never pins an address — it reads /v1/chain/contracts each time, which
  // is why the test city replacing its AgentToken needed no change here.
  const AVERa = 'ct_2gwXLD7QvLSgpBrFVAY7JGDi8BeypA6iLnjhmwWTVdiG5ESRj8'
  const bytes = tc.unbase58check(AVERa)
  assert.equal(bytes.length, 32)
  assert.equal([...bytes].map((b) => b.toString(16).padStart(2, '0')).join(''),
               'de6286a22f016186a0ae88933c1e59cc522fc6045b0239a4268fb667e58e8809')
  // A changed character breaks the checksum, so a near-miss is not an address.
  assert.throws(() => tc.unbase58check(AVERa.slice(0, -1) + '9'), /not_an_address/)
  assert.throws(() => tc.unbase58check('ct_0OIl'), /not_an_address/)
})

// The one call a household makes every cycle, from a real prepared operation on
// the test city. It was unreadable until 14 December: settle_with_credit's third
// argument is the settlement's reference, a string, and the check converted
// EVERY argument to a number — so the phone told a person it could not read the
// transaction, on the screen where they draw on their essential credit.
test('a settlement across money and credit reads as words, ref and all', () => {
  const tx = "tx_+JErAaEBxt13nd07nXdyd5VEKSvLMthjnSkFHamjLv/lIy7D09IAoQW8LQOD5FWK9OpZ7VB/iKHVfxIFkYQdCkJadyUlzDTRhQOGpmIJtxgAAACDARQjhDuaygC2KxF6exLzO2+DB6Dgb4MMYq6RMGI1MDA1NTMtMDc1Yy00ZTMxLTk3ZDktYTFjMDVhMWNkYjRljG/zsQ=="
  const op = tc.readOperation(tx, {})
  assert.equal(op.contractName, 'EnergyMint')
  assert.equal(op.fn, 'settle_with_credit')
  assert.equal(String(op.args[0]), '500000')
  assert.equal(String(op.args[1]), '811758')
  assert.match(String(op.args[2]), /^[0-9a-f-]{36}$/)         // the reference, not a number
  assert.equal(tc.words(op),
    'settles the electricity owed: 0.5 AVER of your own money and 0.811758 AVER drawn from your interest-free essential credit line')
  // And the claim the Ledger makes about it must match the transaction.
  assert.equal(tc.claimMatchesCall(op, { from_balance: '500000', from_credit: '811758' }), null)
  assert.ok(tc.claimMatchesCall(op, { from_balance: '500000', from_credit: '900000' }))
})

// A contract replaced while a phone is open: the transaction names an address
// the phone's list does not have, so the list is read again once before the
// check, not read against stale addresses and not refused.
test('a call to a contract the phone does not know makes it read the contract list again', async () => {
  const { sha256 } = await import('@noble/hashes/sha2.js')
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const ct = (hex) => {
    const p = Uint8Array.from(hex.match(/../g).map((h) => parseInt(h, 16)))
    const all = new Uint8Array([...p, ...sha256(sha256(p)).subarray(0, 4)])
    let n = all.reduce((x, b) => x * 256n + BigInt(b), 0n), s = ''
    while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n }
    return 'ct_' + s
  }
  // The AVERa operation's transaction from the test above.
  const tx = readFileSync(new URL(import.meta.url), 'utf8').match(/const tx = '(tx_[^']+)'/)[1]
  const itsContract = ct(tc.unpackContractCall(tx).contract)
  let reads = 0
  tc.useChainRefresher(async () => { reads++; tc.useChain({ byAddress: { [itsContract]: 'AgentToken' } }) })
  tc.useChain(null)
  assert.equal(tc.namesUnknownContract(tx), false)       // no list yet: nothing to compare with
  tc.useChain({ byAddress: { ct_2gwXLD7QvLSgpBrFVAY7JGDi8BeypA6iLnjhmwWTVdiG5ESRj8: 'AverToken' } })
  assert.equal(tc.namesUnknownContract(tx), true)
  await tc.refreshIfUnknown(tx)
  assert.equal(reads, 1)
  assert.equal(tc.namesUnknownContract(tx), false)       // the new list has it
  await tc.refreshIfUnknown(tx)
  assert.equal(reads, 1)                                 // and it is not read again
  tc.useChain(null); tc.useChainRefresher(null)
})

// Bulk payments (P-3): the payer reads every payee and the total before the
// first signature, and the funding says it funds the batch, not pays BulkPay.
test('bulk payments read in words: the payees and total, the funding, the cancel', async () => {
  const { AciContractCallEncoder } = pkg
  const BulkPayAci = JSON.parse(readFileSync(new URL('../src/lib/aci/BulkPay.json', import.meta.url), 'utf8'))
  const AverTokenAci = JSON.parse(readFileSync(new URL('../src/lib/aci/AverToken.json', import.meta.url), 'utf8'))
  const a = 'ak_2a1j2Mk9YSmC1gioUq4PWRm3bsv887MbuRVwyv4KaUGoR1eiKi'
  const b = 'ak_2gwXLD7QvLSgpBrFVAY7JGDi8BeypA6iLnjhmwWTVdiG5ESRj8'
  const BULK = 'ct_xGTzEjPWeHYLDYV7vRqDbjyhQxnAeHWK55GnYQeetLMksvWaY'
  const id = '0123456789abcdef0123456789abcdef'
  tc.useChain({ byAddress: { [BULK]: 'BulkPay' } })
  const prep = tc.decodeCall(new AciContractCallEncoder(BulkPayAci).encodeCall('BulkPay', 'prepare', [id, [[a, 1500000], [b, 2000000]]]))
  assert.equal(prep.fn, 'prepare')
  assert.match(tc.words(prep), /prepares the bulk payment 01234567…cdef: pays 2 payees 3\.5 AVER in all \(ak_2a1j2…eiKi: 1\.5 AVER; ak_2gwXL…SRj8: 2 AVER\)/)
  const fund = tc.decodeCall(new AciContractCallEncoder(AverTokenAci).encodeCall('AverToken', 'transfer_call', [BULK, 3500000, id]))
  assert.match(tc.words(fund), /^sends 3\.5 AVER to fund the bulk payment 01234567…cdef; the Ledger then pays its payees, all or none$/)
  const cancel = tc.decodeCall(new AciContractCallEncoder(BulkPayAci).encodeCall('BulkPay', 'cancel', [id]),
    { contract: Array.from(tc.unbase58check(BULK), (x) => x.toString(16).padStart(2, '0')).join(''), contracts: { [BULK]: 'BulkPay' } })
  tc.useChain(null)
  // MarketEscrow.cancel has the same function id: the address decides.
  assert.equal(cancel.contractName, 'BulkPay')
  assert.match(tc.words(cancel), /^cancels the bulk payment 01234567…cdef; what was funded comes back to you$/)
})

// Who controls an account (P-6): the account contracts' own calls read in words.
test('the account contracts\' calls read in words: a new wallet, trusted contacts, a cancel, a company\'s signers', async () => {
  const { AciContractCallEncoder } = pkg
  const aci = (n) => JSON.parse(readFileSync(new URL(`../src/lib/aci/${n}.json`, import.meta.url), 'utf8'))
  const enc = (n, fn, args) => new AciContractCallEncoder(aci(n)).encodeCall(n, fn, args)
  const w1 = '52908400098527886e0f7030069857d2e4169ee7', w2 = '8617e340b3d01fa5f11f306f4090fd50e238070d'
  const b = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)))
  const key = tc.decodeCall(enc('PersonAuth', 'change_key', [b(w1)]))
  assert.match(tc.words(key), /^moves your account to a new wallet, 0x52908400098527886e0f7030069857d2e4169ee7: from then on only that wallet signs for it$/)
  const contacts = tc.decodeCall(enc('PersonAuth', 'set_contacts', [[b(w1), b(w2)], 2]))
  assert.match(tc.words(contacts), /^names 2 trusted contacts for recovery \(0x529084…9ee7, 0x8617e3…070d\); 2 of them must confirm/)
  assert.match(tc.words(tc.decodeCall(enc('PersonAuth', 'cancel_recovery', []))), /^stops the recovery of your account/)
  assert.match(tc.words(tc.decodeCall(enc('FirmAuth', 'set_keys', [[b(w1), b(w2)], 2]))), /^sets who signs for the company: 2 wallets .*, 2 of whom must sign each of its payments$/)
})
