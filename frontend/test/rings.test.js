// The Payment Rings on the phone (lib/ringsfmt.js, the pure half): reading a bill and an
// essential credit line, how a bill is split between the person's own money and
// that line, and the shared refusal vocabulary.
// Amounts are µAVER as everywhere else, in BigInt only: 1 AVER = 1 kWh = 10^6.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as rings from '../src/lib/ringsfmt.js'
import fs from 'node:fs'

const A = (n) => BigInt(Math.round(n * 1e6))        // AVER -> µAVER

test('a bill: what is owed now, what is still expected, and its state', () => {
  const b = rings.readBill({
    cycle: '2026-12', cycle_from: '2026-12-01T00:00:00Z', cycle_to: '2026-12-31T23:59:59Z',
    due: '2027-01-05T00:00:00Z', owed: '41500000', expected_rest: '18500000', settled: '0',
    status: 'open', blocked: false, producer: { name: 'Varna Solar Park' }, meter: 'm-17',
  })
  assert.equal(b.owed, A(41.5))
  assert.equal(b.expected, A(18.5))
  assert.equal(b.total, A(60))                       // the cycle's whole expected bill
  assert.equal(b.status, 'open')
  assert.equal(b.blocked, false)
  assert.equal(b.producer, 'Varna Solar Park')
  assert.equal(b.cycle, '2026-12')
})

test('a bill with nothing in it: no fields, no throw', () => {
  const b = rings.readBill({})
  assert.equal(b.owed, 0n)
  assert.equal(b.expected, 0n)
  assert.equal(b.total, 0n)
  assert.equal(b.status, 'open')
  assert.equal(rings.readBill(null), null)
})

test('a household is never told its power can be cut (C8)', () => {
  // The owner decided on 12 December 2026 that a household is never cut off.
  // `blocked` still means restricted — no new credit or issuance — for everyone.
  const bill = (o) => rings.readBill({ owed: '1000000', blocked: true, status: 'blocked', ...o })
  // A household, whatever the Ledger says about a supply stop.
  assert.equal(rings.maySupplyStop(bill({ household: true, supply_stop: false })), false)
  assert.equal(rings.maySupplyStop(bill({ household: true })), false)
  // A company the producer should stop supplying.
  assert.equal(rings.maySupplyStop(bill({ household: false, supply_stop: true })), true)
  assert.equal(rings.maySupplyStop(bill({ household: false })), true)        // field missing: cautious for a company
  // A Ledger that says nothing at all: nothing is claimed either way.
  assert.equal(rings.maySupplyStop(bill({})), false)
  assert.equal(rings.maySupplyStop(null), false)
  // And the fields are read as given, not invented.
  assert.deepEqual([bill({}).household, bill({}).supplyStop], [null, null])
  assert.deepEqual([bill({ household: true, supply_stop: false }).household, bill({ household: true, supply_stop: false }).supplyStop], [true, false])
  assert.equal(bill({ household: true }).blocked, true)                      // restricted all the same
})

test('the essential credit line: interest-free, and what is left of it', () => {
  const c = rings.readCredit({ limit: '30000000', drawn: '12000000', days: 30, only_for: 'electricity' })
  assert.equal(c.limit, A(30))
  assert.equal(c.drawn, A(12))
  assert.equal(c.available, A(18))
  assert.equal(c.days, 30)
  assert.equal(c.interest, '0')                      // C-1: nothing else is possible
  assert.equal(c.onlyFor, 'electricity')
  // Drawn beyond the limit (a limit lowered afterwards) never shows as negative room.
  assert.equal(rings.readCredit({ limit: '10000000', drawn: '12000000' }).available, 0n)
})

test('splitting a bill: own money first, then the line, and what is still short', () => {
  const line = rings.readCredit({ limit: '30000000', drawn: '0' })
  // Enough of their own.
  let s = rings.split(A(10), String(A(25)), line)
  assert.deepEqual([s.fromBalance, s.fromCredit, s.short], [A(10), 0n, 0n])
  // Partly their own, the rest from the line.
  s = rings.split(A(40), String(A(25)), line)
  assert.deepEqual([s.fromBalance, s.fromCredit, s.short], [A(25), A(15), 0n])
  // The line is not enough either: the rest stays owed (no penalty anywhere).
  s = rings.split(A(80), String(A(25)), rings.readCredit({ limit: '30000000', drawn: '25000000' }))
  assert.deepEqual([s.fromBalance, s.fromCredit, s.short], [A(25), A(5), A(50)])
  // No line at all (a site without essential credit yet).
  s = rings.split(A(40), String(A(25)), null)
  assert.deepEqual([s.fromBalance, s.fromCredit, s.short], [A(25), 0n, A(15)])
  // Nothing owed, nothing moves.
  s = rings.split(0n, String(A(25)), line)
  assert.deepEqual([s.fromBalance, s.fromCredit, s.short], [0n, 0n, 0n])
})

test('a day of the cycle: only matched energy becomes AVER, the rest is named apart', () => {
  // The Ledger sends kwh (= matched), kwh_matched and kwh_unmatched (the rings
  // session, 12 Dec 2026): only the matched hour becomes AVER and debt.
  const days = rings.readDays({ days: [
    { day: '2026-12-10', kwh: 4.2, kwh_matched: 4.2, kwh_unmatched: 1.3 },
    { day: '2026-12-11', kwh: 0, kwh_matched: 0, kwh_unmatched: 6.1 },
    { day: '2026-12-12', kwh: 3 },                       // an older Ledger: kwh only
  ] })
  assert.deepEqual(days.map((d) => d.matched), [4.2, 0, 3])
  assert.deepEqual(days.map((d) => d.unmatched), [1.3, 6.1, 0])
  assert.equal(days[0].total, 5.5)
  assert.deepEqual(rings.readDays(null), [])
  assert.deepEqual(rings.readDays({}), [])
})

test('a settlement answers with what it really did, not with the phone\'s guess', () => {
  const r = rings.readSettlement({ from_balance: '25000000', from_credit: '15000000', state: 'final' })
  assert.equal(r.fromBalance, A(25))
  assert.equal(r.fromCredit, A(15))
  assert.equal(r.state, 'final')
  // Settled from the person's own money alone.
  assert.equal(rings.readSettlement({ from_balance: '40000000' }).fromCredit, 0n)
  assert.equal(rings.readSettlement(null), null)
})

test('how much a household may invest: the Ledger\'s figures, and the same sum worked out here', () => {
  // rings docs/INVESTMENT_AGENT.md §3b: electricity and credit come first, then
  // a share of what is left, less what this period already used.
  const h = rings.readHeadroom({ balance: '100000000', essential_cover: '40000000', credit_drawn: '10000000',
                                 investable_pct: 50, used_this_period: '5000000', period: '2026-12', headroom: '20000000' })
  assert.equal(h.free, A(50))                        // 100 − 40 − 10
  assert.equal(h.expected, A(20))                    // half of 50, less the 5 already used
  assert.equal(h.headroom, A(20))
  assert.equal(h.agrees, true)
  // Nothing above the essential cover: nothing to invest, never a negative.
  const none = rings.readHeadroom({ balance: '30000000', essential_cover: '40000000', investable_pct: 50, headroom: '0' })
  assert.deepEqual([none.free, none.expected, none.agrees], [0n, 0n, true])
  // More used this period than the share allows: still nothing, not a negative.
  const spent = rings.readHeadroom({ balance: '100000000', essential_cover: '0', investable_pct: 10, used_this_period: '20000000', headroom: '0' })
  assert.deepEqual([spent.expected, spent.agrees], [0n, true])
  // A Ledger whose number disagrees with the formula: shown, never hidden.
  const odd = rings.readHeadroom({ balance: '100000000', essential_cover: '0', investable_pct: 50, headroom: '90000000' })
  assert.deepEqual([odd.expected, odd.headroom, odd.agrees], [A(50), A(90), false])
  assert.equal(rings.readHeadroom(null), null)
})

test('the bill carries the Ledger\'s own essential_cover, and the hours of its cycle', () => {
  // The live shapes (the Ledger on the test city, 13 Dec 2026): essential_cover
  // = owed + expected_rest from one function, and cycle_hours beside the dates.
  const b = rings.readBill({ owed: '41500000', expected_rest: '18500000', essential_cover: '60000000', cycle_hours: 24 })
  assert.equal(b.cover, A(60))
  assert.equal(b.total, A(60))                       // the same sum, worked out here
  assert.equal(b.hours, 24)
  assert.equal(rings.coverDisagreement(b, null), null)
  // A Ledger whose own figure disagrees with the sum of its parts: an error to show.
  const odd = rings.readBill({ owed: '41500000', expected_rest: '18500000', essential_cover: '45000000' })
  assert.deepEqual(rings.coverDisagreement(odd, null), { bill: A(60), headroom: A(45) })
  // An older Ledger that does not send it: nothing to complain about.
  assert.equal(rings.readBill({ owed: '1000000' }).cover, null)
  assert.equal(rings.coverDisagreement(rings.readBill({ owed: '1000000' }), null), null)
})

test('the electricity that comes first is one figure, and two of them are an error', () => {
  // The Ledger computes essential_cover once and every API returns the same
  // value (rings docs/INVESTMENT_AGENT.md §3b), so the phone checks rather than
  // assumes: owed now plus what is still expected this cycle.
  const bill = rings.readBill({ owed: '41500000', expected_rest: '18500000' })        // 60 AVER in all
  const same = rings.readHeadroom({ balance: '100000000', essential_cover: '60000000', investable_pct: 50, headroom: '20000000' })
  assert.equal(rings.coverDisagreement(bill, same), null)
  const differs = rings.readHeadroom({ balance: '100000000', essential_cover: '45000000', investable_pct: 50, headroom: '27500000' })
  assert.deepEqual(rings.coverDisagreement(bill, differs), { bill: A(60), headroom: A(45) })
  // Nothing to compare: no complaint invented.
  assert.equal(rings.coverDisagreement(bill, null), null)
  assert.equal(rings.coverDisagreement(null, same), null)
})

test('the refusal vocabulary is the Ledger\'s, and every code has words', () => {
  // docs/OPERATION_TEXTS.md §3 (averato_payment_rings): one table for both sides.
  for (const code of ['BLOCKED_UNSETTLED_DEBT', 'ESSENTIAL_FIRST_CAP', 'CEILING_EXCEEDED', 'OVER_PERIOD_CAP',
                      'AGENT_MIN_PAYMENT', 'AGENT_DAILY_LIMIT', 'OVER_LIMIT_PER_TX', 'OVER_LIMIT_PER_DAY',
                      'OVER_LIMIT_PER_PERIOD', 'CREDIT_LIMIT', 'PROVIDER_DOWN', 'RING_IMPAIRED', 'INSUFFICIENT_BALANCE']) {
    assert.ok(rings.isRefusal(code), `${code} is not in REFUSALS`)
    const text = rings.refusalText(code, { cycle: '2026-12', headroom: '12', ceiling: '50', min: '0.01', limit: '20', ring: 'AVER' })
    assert.ok(text.length > 10, `${code} has no words`)
    assert.ok(!/[{}]/.test(text), `${code} left a placeholder unfilled: ${text}`)
    // The wording rules of FI-04: never a fee, a charge, a penalty or "late".
    assert.ok(!/\bfee\b|\bcharge[sd]?\b|\bpenalt|\blate\b/i.test(text), `${code} uses forbidden wording: ${text}`)
  }
  assert.equal(rings.isRefusal('SOMETHING_ELSE'), false)
  assert.equal(rings.refusalText('SOMETHING_ELSE'), 'something else')
})

test('the credit line\'s room: the Ledger\'s, and ours, and when they disagree', () => {
  // `room` arrives once a line is open (the rings session, 13 Dec 2026).
  const c = rings.readCredit({ limit: '30000000', drawn: '12000000', room: '18000000', days: 30 })
  assert.equal(c.room, A(18))
  assert.equal(c.available, A(18))
  assert.equal(c.roomAgrees, true)
  // A Ledger that says something else: shown, not quietly preferred.
  const odd = rings.readCredit({ limit: '30000000', drawn: '12000000', room: '25000000' })
  assert.deepEqual([odd.room, odd.available, odd.roomAgrees], [A(25), A(18), false])
  // No room field (an older Ledger): nothing to disagree with.
  const old = rings.readCredit({ limit: '30000000', drawn: '12000000' })
  assert.deepEqual([old.room, old.roomAgrees, old.available], [null, true, A(18)])
})

test('the three rings: a person\'s own CT, their agents\' AVERa, and IT that does not exist yet', () => {
  const b = rings.readBalances({ ct: '94000000', at: '6000000', it: '0' })
  assert.deepEqual([b.ct, b.at, b.it, b.hasIt], [A(94), A(6), 0n, false])
  // A Ledger that does not mention a ring at all: nothing, not a guess.
  assert.deepEqual([rings.readBalances({}).ct, rings.readBalances({}).at], [0n, 0n])
  assert.equal(rings.readBalances(null), null)
})

test('my agents: the ceiling, what may be topped up now, and why it is that much', () => {
  // The Ledger says what is left under the ceiling and what is above the
  // electricity the person owes; the smaller of the two is what they may move.
  const m = rings.readMyAgents({
    ceiling: '50000000', outstanding: '20000000', ceiling_room: '30000000', above_essential: '12000000',
    topup_headroom: '12000000',
    agents: [{ participant_id: 'p1', name: 'The one in the workshop', account: 'ak_x', at: '4000000', ct: '1000000',
               own_key: true, limits: { per_tx: '2000000', per_day: '5000000', per_period: '20000000' } }],
  })
  assert.equal(m.ceilingRoom, A(30))
  assert.equal(m.headroom, A(12))
  assert.equal(m.reason, 'essential_first')          // the electricity binds, not the ceiling
  assert.equal(m.agents[0].at, A(4))
  assert.equal(m.agents[0].ct, A(1))                 // AVER it already held stays CT (D-3)
  assert.equal(m.agents[0].ownKey, true)
  assert.equal(m.agents[0].limits.perDay, A(5))
  // The ceiling binding instead.
  const c = rings.readMyAgents({ ceiling: '10000000', outstanding: '9000000', above_essential: '40000000', agents: [] })
  assert.equal(c.ceilingRoom, A(1))
  assert.equal(c.headroom, A(1))
  assert.equal(c.reason, 'ceiling')
  // A Ledger that only sends `headroom`, with no components: taken as given,
  // and nothing claimed about why.
  const plain = rings.readMyAgents({ ceiling: '10000000', outstanding: '0', headroom: '7000000', agents: [] })
  assert.equal(plain.headroom, A(7))
  assert.equal(plain.reason, null)
  assert.equal(rings.readMyAgents(null), null)
})

test('who may bring an agent\'s AVERa back, and when', () => {
  // AgentToken.may_bring_back: the holder always; the principal at once for a
  // Ledger-held key; for an own-key agent only after 90 still days (the way
  // out for a machine that is gone).
  const ago = (d) => new Date(Date.now() - d * 86400000).toISOString()
  const one = (o) => rings.readMyAgents({ ceiling: '0', outstanding: '0', agents: [{ participant_id: 'p', at: '1000000', ...o }] }).agents[0]
  assert.equal(rings.principalMayBringBack(one({ own_key: false })), true)
  assert.equal(rings.principalMayBringBack(one({ own_key: true, dormant_since: ago(10) })), false)
  assert.equal(rings.principalMayBringBack(one({ own_key: true, dormant_since: ago(120) })), true)
  assert.equal(one({ own_key: true, dormant_since: ago(120) }).dormantDays >= 90, true)
  // Nothing recorded: an own-key agent is not assumed dormant.
  assert.equal(rings.principalMayBringBack(one({ own_key: true })), false)
  // The Ledger's own reason for a small top-up is taken as given.
  const m = rings.readMyAgents({ ceiling: '9', outstanding: '0', topup_headroom: '5', topup_reason: 'balance', agents: [] })
  assert.equal(m.reason, 'balance')
})

test('this chain\'s contracts, by address, and whether it has an Agent Ring at all', () => {
  const c = rings.readContracts({
    network_id: 'ae_dev', aver_token: 'ct_token', energy_mint: 'ct_mint', agent_token: 'ct_at',
    aver_escrow: 'ct_esc', market_escrow: 'ct_mkt', market_escrow_at: 'ct_mktat', averi_token: 'ct_averi',
  })
  assert.equal(c.network, 'ae_dev')
  assert.equal(c.agentRing, true)
  assert.equal(c.atMarket, 'ct_mktat')
  assert.equal(c.byAddress.ct_token, 'AverToken')
  assert.equal(c.byAddress.ct_at, 'AgentToken')
  // Both market escrows are the same contract, so both addresses name it.
  assert.equal(c.byAddress.ct_mkt, 'MarketEscrow')
  assert.equal(c.byAddress.ct_mktat, 'MarketEscrow')
  // A chain without the Agent Ring says so by leaving them null, and then the
  // phone knows AVERa cannot be moving anywhere on it.
  const old = rings.readContracts({ network_id: 'aver', aver_token: 'ct_token', agent_token: null, market_escrow_at: null })
  assert.equal(old.agentRing, false)
  assert.equal(old.atMarket, null)
  assert.equal('ct_at' in old.byAddress, false)
  assert.equal(rings.readContracts(null), null)
})

test('AVERi is a megawatt-hour, so three decimals is the most that can mean anything', () => {
  // The Ledger issues whole kilowatt-hours: 1 kWh is 0.001 AVERi, and nothing
  // smaller exists. AVER's six decimals would print zeros nobody needs.
  assert.equal(rings.fmtAveri('10000000'), '10')            // 10 AVERi = 10 MWh
  assert.equal(rings.fmtAveri('2500000'), '2.5')            // 2.5 AVERi
  assert.equal(rings.fmtAveri('1000'), '0.001')             // one kilowatt-hour
  assert.equal(rings.fmtAveri('0'), '0')
  assert.equal(rings.fmtAveri(null), '0')
  assert.equal(rings.fmtAveri('1234000'), '1.234')
  // Anything below a kilowatt-hour cannot be issued, and is not invented here.
  assert.equal(rings.fmtAveri('1500'), '0.001')
})

test('either spelling of the rings is read, so no deploy order can mislead', () => {
  // A Ledger may answer in the owner's words (OD-10) or in the old symbols
  // while the renaming settles. Both must read the same, or a balance silently
  // becomes zero on whichever side deploys second.
  const named = rings.readBalances({ AVER: '95000000', AVERa: '5000000', AVERi: '2000000' })
  const od10 = rings.readBalances({ aver: '95000000', avera: '5000000', averi: '2000000' })
  const older = rings.readBalances({ ct: '95000000', at: '5000000', it: '2000000' })
  assert.deepEqual({ ...named }, { ...older })
  assert.deepEqual({ ...od10 }, { ...older })
  assert.equal(od10.ct, 95000000n)
  assert.equal(od10.at, 5000000n)
  assert.equal(od10.hasIt, true)
  // And an agent's own holding, in either spelling.
  const a = rings.readMyAgents({ ceiling: '0', agents: [{ id: 'x', AVERa: '5000000', AVER: '1000000' }] })
  const b = rings.readMyAgents({ ceiling: '0', agents: [{ id: 'x', at: '5000000', ct: '1000000' }] })
  assert.equal(a.agents[0].at, 5000000n)
  assert.equal(a.agents[0].at, b.agents[0].at)
  assert.equal(a.agents[0].ct, b.agents[0].ct)
})

test('one debt, two halves: what this cycle added and what is carried', () => {
  // The Ledger keeps a single debt per consumer, so `owed` is everything
  // unpaid. Said beside the new cycle's dates it reads as though today's
  // electricity were already overdue, which is why the halves are separate.
  const b = rings.readBill({
    owed: '1751837', this_cycle: '0', overdue: '1751837', expected_rest: '0',
    cycle: '2026-12-14T00:00:00Z', cycle_from: '2026-12-14T00:00:00Z', cycle_to: '2026-12-15T00:00:00Z',
    due: '2026-12-14T00:00:00Z', status: 'blocked', blocked: true,
    overdue_cycle: { cycle_from: '2026-12-13T00:00:00Z', cycle_to: '2026-12-14T00:00:00Z' },
  })
  assert.equal(b.owed, 1751837n)
  assert.equal(b.thisCycle, 0n)
  assert.equal(b.overdue, 1751837n)
  assert.equal(b.overdueFrom, '2026-12-13T00:00:00Z')
  assert.equal(b.thisCycle + b.overdue, b.owed)      // the Ledger's own identity
  // Nothing metered yet this cycle: an expectation of 0 means "not measured",
  // not "nothing more is coming".
  assert.equal(b.measured, false)
  // Part way through a cycle, with hours reported.
  const mid = rings.readBill({ owed: '900000', this_cycle: '400000', overdue: '500000', expected_rest: '1300000' })
  assert.equal(mid.measured, true)
  assert.equal(mid.thisCycle + mid.overdue, mid.owed)
  // An older Ledger says none of it, and then there is nothing to separate.
  const old = rings.readBill({ owed: '1751837', expected_rest: '0' })
  assert.equal(old.thisCycle, null)
  assert.equal(old.overdue, null)
  assert.equal(old.measured, null)
})

test("the ring's own rules come from the Ledger, not from our copy of them", () => {
  // A person should be able to read the minimum payment and the daily count
  // BEFORE a refusal, and the numbers must be the ones the chain will enforce.
  const m = rings.readMyAgents({
    ceiling: '20000000', agents: [],
    rules: { min_payment: '10000', payments_per_day: 1000, dormant_days: 90 },
  })
  assert.equal(m.rules.minPayment, 10000n)          // 0.01 AVERa
  assert.equal(m.rules.perDay, 1000)
  assert.equal(m.rules.dormantDays, 90)
  // An older Ledger says nothing, and then the phone shows no rule rather than
  // one it made up — except the dormancy, where it falls back to the spec's 90.
  const older = rings.readMyAgents({ ceiling: '0', agents: [] })
  assert.equal(older.rules.minPayment, null)
  assert.equal(older.rules.perDay, null)
  assert.equal(older.rules.dormantDays, rings.DORMANT_DAYS)
  // And the dormancy the phone applies is the Ledger's, where it gives one.
  const own = { ownKey: true, dormantDays: 60 }
  assert.equal(rings.principalMayBringBack(own, 90), false)
  assert.equal(rings.principalMayBringBack(own, 30), true)
})


test('a session holds money until it closes, and what it cost is kept apart', () => {
  const now = Date.UTC(2026, 11, 14, 12, 0, 0)
  const s = rings.readSessions({
    open: [
      { ref: 'a', agent: 'ak_1', provider: 'ak_p', max: '60000', state: 'held',
        until: now - 1000, grace_ms: 7200000, max_unvouchered: '5000' },
      { ref: 'b', agent: 'ak_1', provider: 'ak_p', max: '20000', state: 'opening', until: null },
    ],
    closed_by_day: [{ agent: 'ak_1', provider: 'ak_p', day: '2026-12-13', sessions: 2, paid: '25000', returned: '35000' }],
  })
  // Only money actually in the escrow is at risk.
  assert.equal(s.heldNow, 60000n)
  assert.equal(s.open[1].held, false)
  // What a provider was paid is not what was held: the rest came back.
  assert.equal(s.paidAll, 25000n)
  assert.equal(s.byDay[0].returned, 35000n)
  // The agent may take an abandoned session back only after until plus the
  // grace it chose, not the moment the session ends.
  assert.equal(rings.reclaimable(s.open[0], now), false)
  assert.equal(rings.reclaimable(s.open[0], now + 7200000), true)
  assert.equal(rings.reclaimable(s.open[1], now + 7200000), false)   // nothing was ever paid in
  assert.equal(rings.readSessions(null), null)
})

test('one endpoint answering "nothing here" does not darken the others', async () => {
  // The latch was written when a 404 meant "this Ledger has no rings at all".
  // Now the site itself says that, and endpoints that legitimately answer 404 —
  // no sessions yet, no credit line, not a consumer — must not take the
  // ceiling, the balances and the bill down with them.
  const src = await fs.promises.readFile(new URL('../src/lib/rings.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /supported = false/,
    'a 404 from one rings call still turns every other rings call off')
})

test('a chain that did not answer is not the same as having nothing', async () => {
  // The Ledger says 503 CHAIN_UNAVAILABLE where it used to say 404 (platform
  // 194c08a). A screen that swallowed it would show absence — their own bug in
  // a mirror — so the client remembers it and the money tab says so.
  const src = await fs.promises.readFile(new URL('../src/lib/rings.js', import.meta.url), 'utf8')
  assert.match(src, /503|CHAIN_UNAVAILABLE/, 'the client does not notice a chain that did not answer')
  assert.match(src, /chainUnavailable|onChainTrouble/, 'nothing can ask whether the chain was silent')
  // And the 503 must not fall into the 404 path, which returns null quietly.
  const i503 = src.indexOf('CHAIN_UNAVAILABLE')
  const i404 = src.indexOf("e.status === 404")
  assert.ok(i503 < i404, 'a 503 is handled after the 404 branch, so it would read as absence')
})
