// My electricity, in a real browser, against the Payment Rings' agreed shapes
// (averato_payment_rings docs/MESSENGER_AND_RINGS.md §7 and docs/OPERATION_TEXTS.md).
//
// The Ledger does not serve these endpoints yet, so the test answers them
// itself, exactly as the contract says they will answer. That checks the phone's
// half now — the bill, the credit line, the consumption, the wording of a
// blocked cycle, and settling with a draw — and it will catch the day the real
// answers differ from what was agreed.
//
//   APP_URL=http://127.0.0.1:8106 PLAYWRIGHT_CORE=… node test/browser-rings.cjs
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const T = 60000
const AVER = (n) => String(Math.round(n * 1e6))

// What the Ledger will answer (µAVER strings, as everywhere).
const BILL = {
  cycle: '2026-12', cycle_from: '2026-12-01T00:00:00Z', cycle_to: '2026-12-31T23:59:59Z',
  due: '2027-01-05T00:00:00Z', owed: AVER(41.5), expected_rest: AVER(18.5), settled: AVER(0),
  status: 'open', blocked: false, household: true, supply_stop: false,
  producer: { name: 'Varna Solar Park' }, meter: 'm-17',
}
const CREDIT = { limit: AVER(30), drawn: AVER(0), days: 30, only_for: 'electricity' }
const DAYS = {
  days: [
    { day: '2026-12-10', kwh: 4.2, kwh_matched: 4.2, kwh_unmatched: 1.3 },
    { day: '2026-12-11', kwh: 6.1, kwh_matched: 6.1, kwh_unmatched: 0 },
    { day: '2026-12-12', kwh: 3.4, kwh_matched: 3.4, kwh_unmatched: 2.2 },
  ],
}

async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill('Rings Tester')
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type('246810'); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}

const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

;(async () => {
  const b = await chromium.launch({ headless: true })
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage()
  const errs = []
  p.on('pageerror', (e) => errs.push(e.message.slice(0, 160)))
  let bill = { ...BILL }
  let settled = null

  // The site says it carries the rings; the four calls answer as agreed.
  await p.route('**/api/info', async (route) => {
    const r = await route.fetch()
    route.fulfill(json({ ...(await r.json()), rings: true }))
  })
  // The wallet's own balance, so the split the screen previews is this test's to
  // decide and not the test city's faucet.
  await p.route('**/api/aver/citizen/accounts/*/balance', (route) =>
    route.fulfill(json({ available: AVER(25), pending_out: AVER(0) })))
  await p.route('**/api/aver/citizen/energy/bill', (route) => route.fulfill(json(bill)))
  await p.route('**/api/aver/citizen/energy/consumption', (route) => route.fulfill(json(DAYS)))
  await p.route('**/api/aver/citizen/credit/essential', (route) => route.fulfill(json(CREDIT)))
  await p.route('**/api/aver/citizen/settlements', (route) => {
    const asked = JSON.parse(route.request().postData() ?? '{}')
    const owed = BigInt(asked.amount), own = BigInt(AVER(25))
    const fromBalance = owed > own ? own : owed
    settled = { from_balance: String(fromBalance), from_credit: String(owed - fromBalance) }
    // The Ledger's own text, as OPERATION_TEXTS gives it, and no transaction:
    // there is nothing for the phone to decode, so it says so rather than
    // claiming to have read it.
    route.fulfill(json({
      operation_id: '8f1c9a6e-0000-4000-8000-00000000f00d', state: 'awaiting_signature', ...settled,
      message: `Pay my electricity bill for 2026-12: ${(Number(settled.from_balance) / 1e6)} AVER from my money and `
        + `${(Number(settled.from_credit) / 1e6)} AVER from my essential credit line (interest-free, used only for electricity). `
        + `I will owe ${(Number(settled.from_credit) / 1e6)} AVER on that line. No interest is charged.`,
    }))
  })
  await p.route('**/api/aver/citizen/operations/*/signature', (route) => route.fulfill(json({ state: 'final' })))

  await signUp(p, `rings${Date.now() % 100000}`)
  await p.getByRole('button', { name: /AVER/ }).click()
  await p.getByPlaceholder('Your full name').fill('Rings Tester Person')
  await p.getByRole('button', { name: 'Open my AVER account' }).click()
  await p.getByText('Your AVER id, to be paid').waitFor({ timeout: 30000 })

  // The card in the AVER tab says what is owed, for which cycle.
  const card = p.locator('.card', { hasText: 'My electricity' })
  await card.waitFor({ timeout: T })
  const cardText = (await card.innerText()).replace(/\n+/g, ' | ')
  console.log('card:', cardText)
  if (!/41[.,]5 AVER owed for 2026-12/.test(cardText)) throw new Error('the card does not say what is owed')

  await card.getByRole('button', { name: 'Open' }).click()
  const screen = p.locator('.screen').last()
  await p.getByText('Cycle 2026-12').waitFor({ timeout: T })
  const text = (await screen.innerText()).replace(/\n+/g, ' | ')
  console.log('screen:', text.slice(0, 400))
  const must = [
    ['what is owed now', /41[.,]5/],
    ['what is still expected', /18[.,]5 AVER more expected/],
    ['the due date', /Due /],
    ['the supplier', /Varna Solar Park/],
    ['the credit line', /30 AVER available of 30/],
    ['interest-free, electricity only', /Interest-free, and drawn only to pay your electricity/],
    ['sized in days', /sized at 30 days/],
    ['the split from their own money', /Your money covers 25 AVER/],
    ['the draw from the line', /The rest, 16[.,]5 AVER, is drawn/],
    ['the consumption', /What I used this cycle/],
    ['unmatched energy named apart', /3[.,]5 kWh this cycle\) is owed in no AVER/],
  ]
  for (const [what, re] of must) if (!re.test(text)) throw new Error(`the screen lacks ${what} (${re})`)
  console.log('ok: the bill, the credit line, the split and the consumption are all shown as agreed')

  // Settling: the text is the Ledger's own, there is no transaction to decode,
  // and what the Ledger says it did is shown afterwards.
  await p.getByRole('button', { name: /Settle 41[.,]5 AVER/ }).click()
  await p.getByText('Check and sign').waitFor({ timeout: T })
  const signing = (await p.locator('.signtext').innerText()).replace(/\n+/g, ' ')
  console.log('signed text:', signing)
  for (const re of [/25 AVER from my money/, /16[.,]5 AVER from my essential credit line/, /No interest is charged/]) {
    if (!re.test(signing)) throw new Error(`the signed text lacks ${re}`)
  }
  if (/\bfee\b|penalt|\blate\b/i.test(signing)) throw new Error('the signed text uses forbidden wording')
  await p.getByRole('button', { name: /^Sign/ }).click()
  await p.getByText(/Paid: 25 AVER of your own and 16[.,]5 AVER from your essential credit line/).waitFor({ timeout: T })
  console.log('ok: settled, and the Ledger’s own figures are what is shown')

  // A blocked cycle, for a household: never a word about the power going off.
  bill = { ...BILL, blocked: true, status: 'blocked' }
  await p.getByRole('button', { name: '← Back' }).click()
  await (await p.locator('.card', { hasText: 'My electricity' })).getByRole('button', { name: 'Open' }).click()
  await p.getByText('No new credit or issuance until it is settled').waitFor({ timeout: T })
  const blocked = (await screen.innerText()).replace(/\n+/g, ' ')
  if (!/your electricity keeps flowing/.test(blocked)) throw new Error('a household is not told its electricity keeps flowing')
  if (/stop supplying/.test(blocked)) throw new Error('a household is told its power can be cut (C8)')
  console.log('ok: a blocked household keeps its electricity, and is told so')

  // The same cycle for a company the producer may stop: the cautious wording.
  bill = { ...BILL, blocked: true, status: 'blocked', household: false, supply_stop: true }
  await p.getByRole('button', { name: '← Back' }).click()
  await (await p.locator('.card', { hasText: 'My electricity' })).getByRole('button', { name: 'Open' }).click()
  await p.waitForTimeout(1500)
  const company = (await screen.innerText()).replace(/\n+/g, ' ')
  if (!/may also stop supplying/.test(company)) throw new Error('a company that may be stopped is not told')
  console.log('ok: a company that may be stopped is told plainly')

  if (errs.length) throw new Error('page errors: ' + errs.join(' ;; '))
  console.log('ok: no page errors')
  await b.close()
})().catch(async (e) => { console.error('FAILED:', e.message.split('\n')[0]); process.exit(1) })
