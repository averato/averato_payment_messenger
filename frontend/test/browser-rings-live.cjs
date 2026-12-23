// The Payment Rings against the real Ledger, with no stubbing: whatever the
// endpoints actually answer is validated by the very code the app parses them
// with (lib/ringsfmt.js). Where test/browser-rings.cjs checks the screens
// against the shapes that were agreed, this one checks that the Ledger still
// answers in those shapes — and fails the day it does not.
//
// It validates what it can observe and says what it could not: today a person
// on the test city is not a consumer (C2), so the Ledger answers
// not_a_consumer and only that path is exercised. The moment a household has a
// meter, the card appears, the screen asks for the credit line and the
// consumption too, and this script starts checking those bodies as well,
// without being changed.
//
//   APP_URL=http://127.0.0.1:8106 PLAYWRIGHT_CORE=… node test/browser-rings-live.cjs
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const T = 45000

// A refusal the app is written to expect. Anything else is a surprise, and
// `not_relayed` means our own server shut the door, which is our bug.
const KNOWN_REFUSALS = ['not_a_consumer', 'no_essential_credit', 'no_credit_line', 'not_found']

;(async () => {
  const rings = await import('../src/lib/ringsfmt.js')
  const b = await chromium.launch({ headless: true })
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage()
  const seen = []
  const errs = []
  p.on('pageerror', (e) => errs.push(e.message.slice(0, 160)))
  p.on('response', async (r) => {
    const u = r.url()
    if (!/\/api\/aver\/citizen\/(energy|credit|investment|settlements|rings|agents\/mine|chain)/.test(u)) return
    seen.push({ path: u.replace(/.*\/api\/aver\/citizen/, ''), status: r.status(), body: await r.text().catch(() => '') })
  })

  await p.goto(URL)
  const info = await (await p.request.get(`${URL}/api/info`)).json()
  if (!info.rings) throw new Error('this site does not serve the rings (APM_RINGS): nothing to check')
  console.log(`site: test_city=${!!info.test_city} market=${!!info.market} rings=${!!info.rings}`)

  await p.getByRole('button', { name: 'Create my account' }).click()
  await p.getByPlaceholder('Username').fill(`live${Date.now() % 100000}`)
  await p.getByPlaceholder('Your name, as contacts see it').fill('Live Rings')
  await p.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await p.keyboard.type('246810'); await p.keyboard.press('Enter'); await p.waitForTimeout(300) }
  await p.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
  await p.getByRole('button', { name: /AVER/ }).click()
  await p.getByPlaceholder('Your full name').fill('Live Rings Person')
  await p.getByRole('button', { name: 'Open my AVER account' }).click()
  await p.getByText('Your AVER id, to be paid').waitFor({ timeout: 30000 })
  await p.waitForTimeout(4000)

  // The Agents tab asks for the person's rings and their agents. The Ledger
  // reads the chain for each agent, so this answer takes seconds: waiting less
  // is how this suite once reported "not observed" for a call that was made.
  await p.getByRole('button', { name: /Agents/ }).click()
  await p.waitForResponse((r) => r.url().includes('/citizen/agents/mine'), { timeout: 40000 }).catch(() => {})
  await p.waitForTimeout(1000)
  await p.getByRole('button', { name: /AVER/ }).click()
  await p.waitForTimeout(2000)

  // If this person is a consumer, the card is there: open it, and the screen
  // asks the Ledger for the credit line and the consumption as well.
  const card = p.locator('.card', { hasText: 'My electricity' })
  if (await card.count()) {
    await card.getByRole('button', { name: 'Open' }).click()
    await p.waitForTimeout(4000)
    console.log('this person is a consumer: the full screen was opened')
  } else {
    console.log('this person is not a consumer yet (C2), so only the bill was asked')
  }

  // Now judge what the Ledger really said, with the app's own parsers.
  let ok = 0
  for (const r of seen) {
    const body = (() => { try { return JSON.parse(r.body) } catch { return null } })()
    const where = `${r.status} ${r.path}`
    if (r.status === 200) {
      if (!body) throw new Error(`${where}: not JSON`)
      if (r.path.startsWith('/energy/bill')) {
        const bill = rings.readBill(body)
        if (bill.owed < 0n || bill.expected < 0n) throw new Error(`${where}: negative amounts`)
        if (bill.cover !== null && bill.cover !== bill.total) throw new Error(`${where}: essential_cover ${bill.cover} is not owed+expected ${bill.total}`)
        if (!['settled', 'open', 'blocked'].includes(bill.status)) throw new Error(`${where}: unknown status ${bill.status}`)
        if (bill.blocked !== (bill.status === 'blocked')) throw new Error(`${where}: blocked and status disagree`)
        console.log(`  bill: ${bill.cycle} owed ${bill.owed} expected ${bill.expected} cover ${bill.cover} status ${bill.status} household ${bill.household} supply_stop ${bill.supplyStop}`)
      } else if (r.path.startsWith('/energy/consumption')) {
        const days = rings.readDays(body)
        if (!days.length) throw new Error(`${where}: no days`)
        for (const d of days) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day)) throw new Error(`${where}: bad day ${d.day}`)
          if (!(d.matched >= 0) || !(d.unmatched >= 0)) throw new Error(`${where}: bad kWh on ${d.day}`)
        }
        console.log(`  consumption: ${days.length} days, ${days.reduce((n, d) => n + d.matched, 0).toFixed(3)} kWh matched`)
      } else if (r.path.startsWith('/credit/essential')) {
        const c = rings.readCredit(body)
        if (c.limit < c.drawn && c.available !== 0n) throw new Error(`${where}: room where there is none`)
        console.log(`  credit: limit ${c.limit} drawn ${c.drawn} days ${c.days}`)
      } else if (r.path.startsWith('/chain/contracts')) {
        const c = rings.readContracts(body)
        if (!c.network) throw new Error(`${where}: no network_id`)
        for (const [addr, name] of Object.entries(c.byAddress))
          if (!/^ct_[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(addr)) throw new Error(`${where}: ${name} is not a contract address: ${addr}`)
        console.log(`  contracts: ${c.network}, ${Object.keys(c.byAddress).length} known, Agent Ring ${c.agentRing ? 'yes' : 'no'}`)
      } else if (r.path.startsWith('/rings/balances')) {
        const b2 = rings.readBalances(body)
        if (b2.ct < 0n || b2.at < 0n || b2.it < 0n) throw new Error(`${where}: a negative ring`)
        console.log(`  rings: ct ${b2.ct} at ${b2.at} it ${b2.it}`)
      } else if (r.path.startsWith('/agents/mine')) {
        const m = rings.readMyAgents(body)
        if (m.ceiling > 0n && m.outstanding > m.ceiling) throw new Error(`${where}: more is out than the ceiling allows`)
        if (m.headroom < 0n) throw new Error(`${where}: a negative headroom`)
        if (m.reason && !['essential_first', 'ceiling', 'balance'].includes(m.reason)) throw new Error(`${where}: unknown topup_reason ${m.reason}`)
        if (!m.agreesWithOurs) throw new Error(`${where}: topup_headroom is not the smallest of its own components`)
        for (const a of m.agents) {
          if (a.at < 0n) throw new Error(`${where}: ${a.id} holds negative AT`)
          if (a.limits.perDay > 0n && a.limits.perTx > a.limits.perDay) throw new Error(`${where}: ${a.id}'s per-payment limit is above its daily one`)
        }
        console.log(`  agents: ${m.agents.length}, ${m.outstanding} AT out of a ceiling of ${m.ceiling}, ${m.headroom} may move (${m.reason ?? 'no reason given'})`)
      } else if (r.path.startsWith('/investment/headroom')) {
        const h = rings.readHeadroom(body)
        if (!h.agrees) throw new Error(`${where}: the Ledger's headroom ${h.headroom} is not the formula's ${h.expected}`)
        console.log(`  headroom: ${h.headroom} of ${h.free} free at ${h.pct}%`)
      }
      ok += 1
    } else {
      const code = body?.code ?? body?.error
      if (code === 'not_relayed') throw new Error(`${where}: our own server refused to relay it — the allow-list or the router is missing a line`)
      if (r.status === 503 || code === 'CHAIN_UNAVAILABLE') {
        console.log(`  ${r.path}: the chain did not answer (the app says so rather than showing nothing)`)
      } else if (!KNOWN_REFUSALS.includes(code)) {
        throw new Error(`${where}: a refusal the app does not expect: ${code}`)
      } else
      console.log(`  ${r.path}: ${code} (understood)`)
      ok += 1
    }
  }
  if (!seen.length) throw new Error('the app asked the Ledger nothing at all: is APM_RINGS reaching the server?')
  const asked = [...new Set(seen.map((r) => r.path.split('?')[0]))]
  console.log(`ok: ${ok} answers checked across ${asked.length} endpoints: ${asked.join(' ')}`)
  // Why an endpoint was not observed, so the gap is never mistaken for cover:
  // the credit line and the consumption are asked by the electricity screen,
  // which opens only for a consumer; the headroom has a client call and tested
  // parsing but no screen asks for it yet (the Investment eAgent waits on the
  // owner's decisions), so it appears here when one does.
  const why = {
    '/chain/contracts': 'asked at start only where the rings are served',
    '/rings/balances': 'asked by the AVER tab, where the rings are served',
    '/agents/mine': 'asked by the Agents tab, where the rings are served',
    '/energy/consumption': 'asked by the electricity screen, which opens only for a consumer',
    '/credit/essential': 'the same, and the Ledger has none until the credit contract exists',
    '/investment/headroom': 'no screen asks for it yet (the Investment eAgent is not built)',
  }
  for (const [path, reason] of Object.entries(why)) if (!asked.includes(path)) console.log(`not observed here: ${path} — ${reason}`)
  if (errs.length) throw new Error('page errors: ' + errs.join(' ;; '))
  console.log('ok: no page errors')
  await b.close()
})().catch((e) => { console.error('FAILED:', e.message.split('\n')[0]); process.exit(1) })
