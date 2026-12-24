// The Payment Rings' numbers and words, pure: no state, no network (as
// lib/marketfmt.js is to lib/market.js). Read and checked here, shown by
// components/ElectricityView.jsx; test/rings.test.js checks them.
// Amounts are µAVER, integers in decimal strings, arithmetic in BigInt only
// (1 AVER = 1 kWh = 1,000,000 µAVER, the kernel's micro-units).
import { t } from './i18n.js'

// -- Reading the numbers ---------------------------------------------------------------------------

// A day of the cycle: only matched energy (the consumer's hour against its
// producer's output in the same hour) becomes AVER and debt; the rest of the
// meter's reading is named separately and owed in no AVER.
export function readDay(d) {
  const matched = Number(d.kwh_matched ?? d.kwh ?? 0)
  const unmatched = Number(d.kwh_unmatched ?? 0)
  return { day: d.day, matched, unmatched, total: matched + unmatched }
}
export const readDays = (u) => (Array.isArray(u?.days) ? u.days.map(readDay) : [])

// A bill as the screen needs it. The Ledger's amounts are µAVER strings, as
// everywhere else; kWh equals AVER (1 CT = 1 kWh).
export function readBill(b) {
  if (!b) return null
  const owed = BigInt(b.owed ?? '0')
  const expected = BigInt(b.expected_rest ?? '0')
  return {
    cycle: b.cycle ?? null,                        // e.g. "2026-12"
    hours: b.cycle_hours ?? null,
    from: b.cycle_from ?? null,
    to: b.cycle_to ?? null,
    due: b.due ?? null,
    owed,                                          // everything unpaid, µAVER
    expected,                                      // still expected this cycle, µAVER
    total: owed + expected,
    thisCycle: b.this_cycle === undefined ? null : BigInt(b.this_cycle),
    overdue: b.overdue === undefined ? null : BigInt(b.overdue),
    overdueFrom: b.overdue_cycle?.cycle_from ?? null,
    overdueTo: b.overdue_cycle?.cycle_to ?? null,
    // Nothing is measured until the cycle's first hour is reported, and an
    // expectation of 0 then means "not measured yet", not "nothing more".
    measured: b.this_cycle !== undefined ? BigInt(b.this_cycle) > 0n || expected > 0n : null,
    // The Ledger computes the essential-first figure itself (al_rings:essential_cover/1)
    // and every call that returns it gives the same value: this is that number,
    // and `total` is the same sum worked out here, so the two can be compared.
    cover: b.essential_cover === undefined ? null : BigInt(b.essential_cover),
    settled: BigInt(b.settled ?? '0'),
    status: b.status ?? 'open',                    // settled | open | blocked
    blocked: !!b.blocked,                          // restricted: no new credit and no bridging to agents (EnergyMint.restricted); own production is not held back
    // C8, decided by the owner on 12 December 2026: a household is never cut
    // off. `supply_stop` is true only for a company whose producer should stop
    // supplying; null means this Ledger does not say yet.
    household: typeof b.household === 'boolean' ? b.household : null,
    supplyStop: typeof b.supply_stop === 'boolean' ? b.supply_stop : null,
    producer: b.producer?.name ?? null,
    meter: b.meter ?? null,
  }
}

// The essential credit line.
export function readCredit(c) {
  if (!c) return null
  const limit = BigInt(c.limit ?? '0'), drawn = BigInt(c.drawn ?? '0')
  const mine = limit > drawn ? limit - drawn : 0n
  return {
    limit,
    drawn,
    // The Ledger sends `room` once a line is open; it should be the limit less
    // what is drawn, which is what `available` works out here. A disagreement
    // is shown, as everywhere else, rather than quietly preferred.
    room: c.room === undefined ? null : BigInt(c.room),
    roomAgrees: c.room === undefined ? true : BigInt(c.room) === mine,
    available: mine,
    days: c.days ?? null,                          // how it is sized (P-118)
    interest: '0',                                 // C-1: there is no other value
    onlyFor: c.only_for ?? 'electricity',
  }
}

// What the Ledger did with a settlement: the figures its signed text named.
// The phone's own `split` beforehand is only an expectation; these are the fact.
export function readSettlement(r) {
  if (!r) return null
  return {
    fromBalance: BigInt(r.from_balance ?? '0'),
    fromCredit: BigInt(r.from_credit ?? '0'),
    state: r.state ?? null,
  }
}

// May this person's supply actually stop while the debt stands? Only when the
// Ledger says so, or when it is silent AND says this is not a household. When
// nothing is known, nothing is claimed: a household is never told its power can
// be cut (C8).
export const maySupplyStop = (bill) =>
  bill?.supplyStop === true || (bill?.supplyStop === null && bill?.household === false)

// How much of a bill the person's own money covers, and what would be drawn
// from the essential line. The Ledger decides and names it in the signed text;
// this is only to show them beforehand.
export function split(owed, balanceMicro, line) {
  const have = BigInt(balanceMicro ?? 0)
  const fromBalance = have >= owed ? owed : have
  const rest = owed - fromBalance
  const fromCredit = line ? (rest > line.available ? line.available : rest) : 0n
  return { fromBalance, fromCredit, short: rest - fromCredit }
}

// -- How much a household may invest (Investment eAgent, rings docs/INVESTMENT_AGENT.md §3b) ------
// The Ledger returns the figures, as it does for agent top-ups; this only reads
// them back and checks the arithmetic it is told, so the screen can show the
// same number before anyone signs.
//   headroom = max(0, (balance − essential_cover − credit_drawn) × investable_pct/100 − used_this_period)
// essential_cover is the essential-first figure: owed now plus what is still
// expected this cycle. Electricity and credit come first, always.
export function readHeadroom(h) {
  if (!h) return null
  const n = (k) => BigInt(h[k] ?? '0')
  const balance = n('balance'), cover = n('essential_cover'), drawn = n('credit_drawn'), used = n('used_this_period')
  const pct = BigInt(Math.round(Number(h.investable_pct ?? 0)))
  const free = balance - cover - drawn
  const share = free > 0n ? (free * pct) / 100n : 0n
  const mine = share - used > 0n ? share - used : 0n
  return {
    balance, cover, drawn, used, pct: Number(pct), period: h.period ?? null,
    free: free > 0n ? free : 0n,                   // above the essential cover and what is owed
    headroom: n('headroom'),                       // what the Ledger says, which is what binds
    expected: mine,                                // the same sum, worked out here
    agrees: n('headroom') === mine,                // a disagreement is shown, never hidden
  }
}

// The Ledger computes `essential_cover` in one place and every API that returns
// it gives the same value at the same moment (the rings' requirement, docs/
// INVESTMENT_AGENT.md §3b): the electricity owed now plus what is still
// expected this cycle. So two different values are an error to show the person,
// not two legitimate figures — a screen must never offer them a choice of how
// much their electricity comes to.
//   -> null when they agree (or when one of them is missing)
//   -> { bill, headroom } when they do not
export function coverDisagreement(bill, headroom) {
  const theirs = headroom?.cover ?? bill?.cover            // from the headroom, or from the bill itself
  if (!bill || theirs === null || theirs === undefined) return null
  return bill.total === theirs ? null : { bill: bill.total, headroom: theirs }
}

// -- The Agent Ring (docs/AGENT_RING.md) ----------------------------------------------------------

// The person's three rings. IT does not exist yet, so it is 0 and the screen
// says so rather than showing an empty ring as if it were a holding.
export function readBalances(b) {
  if (!b) return null
  const n = (k) => BigInt(b[k] ?? '0')
  const lower = {}
  for (const [k, v] of Object.entries(b)) lower[k.toLowerCase()] = v
  const any = (...keys) => { for (const k of keys) if (lower[k] !== undefined) return BigInt(lower[k] ?? '0'); return 0n }
  const it = any('averi', 'it')
  return { ct: any('aver', 'ct'), at: any('avera', 'at'), it,
           hasIt: (lower.averi ?? lower.it) !== undefined && it > 0n }
}

// Who may bring an agent's AVERa back (the chain decides, AgentToken.may_bring_back):
// the holder always; the principal at once if the Ledger holds the agent's key;
// and for an own-key agent only after it has been still for this long.
export const DORMANT_DAYS = 90                    // the fallback where the Ledger does not say
export const principalMayBringBack = (a, after = DORMANT_DAYS) =>
  !a?.ownKey || (a.dormantDays !== null && a.dormantDays >= after)

// The person's own agents, the one ceiling over all of them, and how much may
// be topped up now — with the reason, because "your electricity comes first"
// and "your agents' ceiling is reached" are different things to be told.
//   topUp = the smallest of: what is left under the ceiling, what the person
//           has above their essential cover, and what they actually hold.
export function readMyAgents(m) {
  if (!m) return null
  const n = (k, d = '0') => BigInt(m[k] ?? d)
  const ceiling = n('ceiling'), outstanding = n('outstanding')
  const ceilingRoom = m.ceiling_room !== undefined ? BigInt(m.ceiling_room)
    : (ceiling > outstanding ? ceiling - outstanding : 0n)
  const aboveEssential = m.above_essential === undefined ? null : BigInt(m.above_essential)
  const told = m.topup_headroom !== undefined ? BigInt(m.topup_headroom)
    : (m.headroom === undefined ? null : BigInt(m.headroom))
  const limits = (l) => ({ perTx: BigInt(l?.per_tx ?? '0'), perDay: BigInt(l?.per_day ?? '0'), perPeriod: BigInt(l?.per_period ?? '0') })
  const mine = [ceilingRoom, ...(aboveEssential === null ? [] : [aboveEssential])].reduce((a, b) => (b < a ? b : a))
  const headroom = told === null ? mine : told
  // What binds, when it can be told apart. The Ledger's own reason wins.
  const reason = m.topup_reason ?? m.headroom_reason ?? (
    aboveEssential !== null && aboveEssential <= ceilingRoom && aboveEssential === headroom ? 'essential_first'
      : ceilingRoom === headroom && (aboveEssential === null || ceilingRoom < aboveEssential) ? 'ceiling'
        : null)
  const r = m.rules ?? {}
  const rules = {
    minPayment: r.min_payment === undefined ? null : BigInt(r.min_payment),
    perDay: r.payments_per_day ?? null,
    dormantDays: r.dormant_days ?? DORMANT_DAYS,
  }
  return {
    rules,
    ceiling, outstanding, ceilingRoom, aboveEssential,
    headroom, reason,
    agreesWithOurs: told === null || told === mine || aboveEssential === null,
    agents: (Array.isArray(m.agents) ? m.agents : []).map((a) => ({
      id: a.participant_id ?? null, name: a.name ?? null, account: a.account ?? null,
      at: BigInt(a.AVERa ?? a.avera ?? a.at ?? '0'),
      ct: [a.AVER, a.aver, a.ct].every((x) => x === undefined) ? null : BigInt(a.AVER ?? a.aver ?? a.ct),
      ownKey: !!a.own_key, limits: limits(a.limits),
      // An own-key agent's AVERa can be brought back only by the agent itself,
      // until it has made no move for 90 days; then its principal may. The
      // Ledger records the last move, so the phone can say which it is.
      dormantSince: a.dormant_since ?? null,
      dormantDays: a.dormant_since ? Math.floor((Date.now() - Date.parse(a.dormant_since)) / 86400000) : null,
    })),
  }

}

// This chain's contracts, by address (GET /v1/chain/contracts). The phone needs
// them because AverToken and AgentToken share their function ids: only the
// address says which ring a transfer moves. A chain without the Agent Ring
// answers null for agent_token, and that is how the phone knows there is none.
const CONTRACTS = {
  aver_token: 'AverToken', agent_token: 'AgentToken', energy_mint: 'EnergyMint',
  aver_escrow: 'AverEscrow', market_escrow: 'MarketEscrow', market_escrow_at: 'MarketEscrow',
  averi_token: 'AveriToken',
  offline_purse: 'OfflinePurse', bulk_pay: 'BulkPay',
}
export function readContracts(c) {
  if (!c) return null
  const byAddress = {}
  for (const [field, name] of Object.entries(CONTRACTS)) if (c[field]) byAddress[c[field]] = name
  return {
    network: c.network_id ?? null,
    byAddress,
    agentRing: !!c.agent_token,                    // the Agent Ring exists on this chain
    atMarket: c.market_escrow_at ?? null,          // the escrow for deals in AVERa
    bulkPay: c.bulk_pay ?? null,                   // bulk payments (P-3), where the chain has them
  }
}

// An amount of AVERi, which is a megawatt-hour. The Ledger issues whole
// kilowatt-hours only, so three decimals is the most that can mean anything
// (0.001 AVERi = 1 kWh) and trailing zeros say nothing: "10 AVERi", "2.5 AVERi",
// "0.001 AVERi". AVER keeps its six decimals, being a kilowatt-hour itself.
export function fmtAveri(micro) {
  const n = BigInt(micro ?? 0)
  const whole = n / 1000000n
  const kwh = (n % 1000000n) / 1000n                  // thousandths of an AVERi
  if (kwh === 0n) return String(whole)
  return `${whole}.${String(kwh).padStart(3, '0').replace(/0+$/, '')}`
}

// The sessions an agent has: the ones still holding money, and what earlier
// ones cost, by provider and day. The held amount is what is at risk — a
// session pays its provider at most what the agent signed for, and returns the
// rest — so the two are shown apart.
export function readSessions(s) {
  if (!s) return null
  const open = (s.open ?? []).map((x) => ({
    ref: x.ref, agent: x.agent ?? null, provider: x.provider ?? null,
    max: BigInt(x.max ?? '0'),
    until: x.until ?? null,                          // ms since the epoch, from the chain
    graceMs: x.grace_ms ?? null,
    maxUnvouchered: x.max_unvouchered === undefined ? null : BigInt(x.max_unvouchered),
    state: x.state ?? null,                          // opening | opened | held
    // Money is only at risk once it is in the escrow.
    held: x.state === 'held',
    // When the agent may take it back itself: until plus the grace it chose.
    reclaimAt: x.until ? x.until + (x.grace_ms ?? 0) : null,
  }))
  const byDay = (s.closed_by_day ?? []).map((d) => ({
    agent: d.agent ?? null, provider: d.provider ?? null, day: d.day ?? null,
    sessions: d.sessions ?? 0,
    paid: BigInt(d.paid ?? '0'),
    returned: BigInt(d.returned ?? '0'),
  }))
  return {
    open, byDay,
    heldNow: open.filter((x) => x.held).reduce((n, x) => n + x.max, 0n),
    paidAll: byDay.reduce((n, d) => n + d.paid, 0n),
  }
}
export const reclaimable = (x, now = Date.now()) => x.held && x.reclaimAt !== null && now >= x.reclaimAt

// -- Why something was refused ---------------------------------------------------------------------
// One vocabulary with the Ledger (docs/OPERATION_TEXTS.md §3, extending
// al_activity's UNSETTLED_DEBT). The code is machine-readable; the words are
// translated in lib/i18n-rings.js and filled from `detail`.
export const REFUSALS = [
  'ABOVE_OPERATOR_CAP',
  'the_agent_signs_this_one', 'BLOCKED_UNSETTLED_DEBT', 'ESSENTIAL_FIRST_CAP', 'CEILING_EXCEEDED', 'OVER_PERIOD_CAP',
  'AGENT_MIN_PAYMENT', 'AGENT_DAILY_LIMIT', 'OVER_LIMIT_PER_TX', 'OVER_LIMIT_PER_DAY',
  'OVER_LIMIT_PER_PERIOD', 'CREDIT_LIMIT', 'PROVIDER_DOWN', 'RING_IMPAIRED', 'INSUFFICIENT_BALANCE',
  'INVESTMENT_HEADROOM',
]
export const isRefusal = (code) => REFUSALS.includes(code)

// The words for a refusal, in the person's language, filled from the Ledger's
// `detail` (amounts already formatted by the caller). An unknown code is shown
// as itself rather than hidden.
const WORDS = {
  // Not a refusal of the person: a limit this size needs the ring's own
  // signers rather than the day-to-day operator (their D6 option D).
  ABOVE_OPERATOR_CAP: 'This limit is more than can be set day to day. It needs the ring\'s own signers, so it takes longer.',
  the_agent_signs_this_one: 'Only this agent can sign that: its key is its own, and this phone has never held it. Ask the agent to do it.',
  BLOCKED_UNSETTLED_DEBT: 'Your electricity bill for {cycle} is not settled. Until it is, no new credit and no moving AVER to your agents. Settle it to continue.',
  ESSENTIAL_FIRST_CAP: 'Your electricity bill comes first: you can move at most {headroom} AVER to your agents now.',
  CEILING_EXCEEDED: 'This would take your agents above your limit of {ceiling} AVERa.',
  OVER_PERIOD_CAP: "Your agents have used their limit for this period ({ceiling} AVERa).",
  AGENT_MIN_PAYMENT: 'Agent payments must be at least {min} AVERa. Small payments can be grouped into a session.',
  AGENT_DAILY_LIMIT: "Your agent has reached today's number of payments ({limit}).",
  OVER_LIMIT_PER_TX: "Above your agent's limit per payment.",
  OVER_LIMIT_PER_DAY: "Above your agent's limit per day.",
  OVER_LIMIT_PER_PERIOD: "Above your agent's limit per period.",
  CREDIT_LIMIT: 'This would take your interest-free credit above {limit} AVER.',
  PROVIDER_DOWN: 'This provider is not working right now. Your money has not moved.',
  RING_IMPAIRED: 'The ring is in a protected state: new issuance is paused; payments continue.',
  INSUFFICIENT_BALANCE: 'You do not have enough {ring} for this.',
  INVESTMENT_HEADROOM: 'You can invest at most {headroom} AVER now: your electricity and any credit you owe come first.',
}
export function refusalText(code, detail = {}) {
  const w = WORDS[code]
  return w ? t(w, detail) : String(code ?? '').replace(/_/g, ' ').toLowerCase()
}
