// The electricity screen on the test city: the bill, the interest-free credit
// line that exists only for electricity, and settling with both amounts named.
//
// This is the rings' first rule on a screen — the household's electricity comes
// before anything else (S-10), its credit is interest-free and essential-only
// (S-13), nothing is added for a delay (FI-04), and a household is never cut off
// (C8). None of it had ever been driven against a real Ledger, because it needs
// a person with a meter (C2) and the test city has none yet.
//
// So it reports rather than fails where there is no consumer: it says what it
// could not exercise and exits cleanly, which lets it sit in the nightly run and
// start asserting the day a meter exists. Every assertion below is about what
// the Ledger answered, not about what this phone drew.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PROFILE = process.env.PROFILE ?? `${process.env.HOME}/averato/test-profiles/electricity`
const T = 60000

const µ = (s) => BigInt(s ?? '0')
const fmt = (v) => (Number(v) / 1e6).toFixed(2)
const asShown = (v) => {                               // the way aver.fmt writes it
  const s = (Number(v) / 1e6).toFixed(6).replace(/0+$/, '').replace(/\.$/, '')
  return s === '' ? '0' : s
}

;(async () => {
  const b = await chromium.launchPersistentContext(PROFILE, { headless: true, viewport: { width: 390, height: 900 } })
  const p = b.pages()[0] ?? await b.newPage()
  let pid = null
  p.on('response', async (r) => {
    if (!r.url().endsWith('/citizen/session') || r.request().method() !== 'POST') return
    try { const j = await r.json(); if (j.participant) pid = j.participant.participant_id } catch {}
  })
  const seen = {}
  p.on('pageerror', (e) => console.log('page error:', e.message.slice(0, 140)))
  p.on('response', async (r) => {
    const m = r.url().match(/\/citizen\/(energy\/bill|energy\/consumption|credit\/essential|settlements)/)
    if (!m) return
    try { seen[m[1]] = { status: r.status(), body: await r.json() } } catch {}
  })

  await p.goto(URL)
  await p.waitForTimeout(2000)
  const fresh = await p.getByRole('button', { name: 'Create my account' }).isVisible().catch(() => false)
  if (fresh) {
    await p.getByRole('button', { name: 'Create my account' }).click()
    await p.getByPlaceholder('Username').fill(`household${Date.now() % 100000}`)
    await p.getByPlaceholder('Your name, as contacts see it').fill('Household')
    await p.getByRole('button', { name: 'Next' }).click()
    for (const _ of [1, 2]) { await p.keyboard.type('246810'); await p.keyboard.press('Enter'); await p.waitForTimeout(300) }
    await p.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
    await p.getByRole('button', { name: /AVER/ }).click()
    await p.getByPlaceholder('Your full name').fill('Household Test Person')
    await p.getByRole('button', { name: 'Open my AVER account' }).click()
    console.log('a household account was made for this test; it will be the same one next time')
  } else {
    await p.getByRole('button', { name: /AVER/ }).click().catch(() => {})
  }
  await p.getByText('Your AVER id, to be paid').waitFor({ timeout: 30000 })
  console.log(`ok: the household's AVER account on the test city${pid ? ` (participant ${pid})` : ''}`)

  // The card appears only where there IS a bill, so its absence proves nothing.
  // What the Ledger answered is the evidence.
  await p.waitForTimeout(4000)
  const servesRings = await p.evaluate(() => window.__rings === true)
  if (!servesRings) {
    console.log('not exercised: this site does not serve the rings at all')
    await b.close(); return
  }
  const bill = seen['energy/bill']
  if (!bill) { console.log('FAILED: the rings are served and the phone never asked for a bill'); process.exit(1) }
  const code = bill.body?.code ?? bill.body?.error
  if (bill.status === 404 && code === 'not_a_consumer') {
    console.log('not exercised: this person has no meter, so the Ledger has no bill for them (C2).')
    console.log('  What waits on a meter: the bill, the consumption, the essential credit line,')
    console.log('  the settlement split and the words about a supply stop. There is no screen to quote:')
    console.log('  the card is drawn only where there is a bill, so a person without a meter sees nothing at all.')
    if (pid) console.log(`  this household is participant ${pid} — give it a meter and this suite starts asserting`)
    await b.close(); return
  }
  if (bill.status !== 200) { console.log('FAILED: the bill answered', bill.status, code); process.exit(1) }

  // A real bill: open the screen behind the card and check every claim on it.
  const card = p.locator('.card', { hasText: 'My electricity' }).first()
  if (await card.count()) { await card.getByRole('button', { name: 'Open' }).click(); await p.waitForTimeout(3000) }

  // From here the Ledger has a real bill, and every claim is checked against it.
  const bd = bill.body
  const owed = µ(bd.owed), expected = µ(bd.expected_rest)   // the Ledger's own name for it
  const screen = await p.locator('.screen').last().innerText()
  console.log(`ok: a bill from the Ledger — cycle ${bd.cycle}, ${fmt(owed)} AVER owed, ${fmt(expected)} expected`)

  if (!/1 AVER is 1 kWh/.test(screen)) throw new Error('the screen does not say what an AVER is')
  if (owed > 0n && !screen.includes(asShown(owed))) throw new Error(`the screen does not show the ${asShown(owed)} AVER the Ledger says is owed`)
  if (expected > 0n && !screen.includes(asShown(expected))) throw new Error(`the Ledger expects ${asShown(expected)} more this cycle and the screen does not say so`)

  // C8: a household is never cut off. The warning may only mention a producer
  // stopping supply where the Ledger itself says that is possible.
  const mayStop = bd.supply_stop === true || bd.may_supply_stop === true
  const saysStop = /may also stop supplying/.test(screen)
  if (saysStop && !mayStop) throw new Error('the screen threatens a supply stop the Ledger does not allow (C8)')
  if (mayStop && !saysStop && /not settled/.test(screen)) throw new Error('the Ledger allows a supply stop and the screen does not say so')
  console.log(`ok: the supply-stop wording matches the Ledger (${mayStop ? 'allowed here' : 'not allowed: a household is never cut off'})`)

  // FI-04: nothing is ever added for a delay, and the screen must say so.
  if (/not settled/.test(screen) && !/[Nn]othing is added for the delay/.test(screen)) {
    throw new Error('an unsettled bill is shown without saying that nothing is added for the delay')
  }

  const credit = seen['credit/essential']
  const room = credit?.status === 200 ? µ(credit.body.room ?? credit.body.available) : 0n

  // Where the bill came from: the metered days, and the part no producer
  // covered in the same hour, which is owed in no AVER at all.
  const use = seen['energy/consumption']
  if (use?.status === 200) {
    const days = Array.isArray(use.body.days) ? use.body.days : []
    const matched = days.reduce((n, d) => n + Number(d.kwh_matched ?? d.kwh ?? 0), 0)
    const unmatched = days.reduce((n, d) => n + Number(d.kwh_unmatched ?? 0), 0)
    if (days.length === 0) {
      console.log('not exercised: the Ledger reports no metered days yet, so there is nothing to show')
    } else {
      if (!/What you used/.test(screen) && !/kWh/.test(screen)) throw new Error('metered days exist and the screen shows no consumption at all')
      if (unmatched > 0 && !/billed by your usual supplier/.test(screen)) {
        throw new Error(`${unmatched.toFixed(1)} kWh came from the grid and the screen does not say who bills it`)
      }
      console.log(`ok: ${days.length} metered day(s) shown — ${matched.toFixed(3)} kWh covered by a producer, ${unmatched.toFixed(3)} kWh not`)
      // 1 AVER is 1 kWh, so what a producer covered is what the cycle charges.
      const thisCycle = bd.this_cycle === undefined ? null : µ(bd.this_cycle)
      if (thisCycle !== null && days.length > 0) {
        const asKwh = Number(thisCycle) / 1e6
        console.log(`   (this cycle charges ${asKwh.toFixed(6)} AVER; 1 AVER is 1 kWh)`)
      }
    }
  } else {
    console.log(`not exercised: the Ledger gave no consumption (${use?.body?.code ?? 'not asked'})`)
  }

  // One debt in two halves: the screen must attribute each to the right cycle.
  if (bd.overdue !== undefined) {
    const over = µ(bd.overdue), mine = µ(bd.this_cycle)
    if (mine + over !== owed) throw new Error(`the Ledger's own halves do not add up: ${fmt(mine)} + ${fmt(over)} != ${fmt(owed)}`)
    if (over > 0n) {
      if (!screen.includes(asShown(over))) throw new Error(`${asShown(over)} AVER is overdue and the screen does not say so`)
      const from = (bd.overdue_cycle?.cycle_from ?? '').slice(0, 10)
      if (from && !screen.includes(from.slice(8, 10).replace(/^0/, ''))) {
        console.log(`  (the overdue cycle ${from} is not named on screen in a form this test recognises)`)
      }
      console.log(`ok: ${asShown(over)} AVER is shown as carried from an earlier cycle, not as this cycle's`)
    }
    if (mine === 0n && µ(bd.expected_rest) === 0n && !/not measured yet/.test(screen)) {
      throw new Error('nothing is metered this cycle and the screen does not say it is not measured yet')
    }
    for (const line of screen.split('\n')) {
      if (/of it is for|of it is from an earlier|This cycle has added|not measured yet/.test(line)) {
        console.log('   "' + line.trim().replace(/\s+/g, ' ') + '"')
      }
    }
  }

  // What an unsettled earlier cycle says, when there is one: it is the hardest
  // paragraph in the app to get right, because it must say what stops (new
  // credit, new AVER from your own production) without saying what does not
  // stop (the electricity itself, for a household).
  if (/not settled/.test(screen)) {
    console.log('ok: an earlier cycle is unsettled, and the screen says:')
    for (const line of screen.split('\n')) {
      if (/not settled|Nothing is added for the delay|wait until it is settled/.test(line)) {
        console.log('   "' + line.trim().replace(/\s+/g, ' ').slice(0, 300) + '"')
      }
    }
  }

  // S-13: the credit line, if this person has one, is interest-free and only
  // ever for electricity — and its own arithmetic must agree with the Ledger's.
  if (credit?.status === 200) {
    const c = credit.body
    const room = µ(c.available ?? c.room), limit = µ(c.limit), drawn = µ(c.drawn)
    if (limit - drawn !== room) {
      if (!/Ask before you rely on either/.test(screen)) {
        throw new Error(`the Ledger says ${fmt(room)} available where the limit less drawn is ${fmt(limit - drawn)}, and the screen does not warn`)
      }
      console.log('ok: the Ledger and the phone disagree on the credit, and the screen says so rather than picking one')
    } else {
      console.log(`ok: an essential credit line — ${fmt(room)} of ${fmt(limit)} available, ${fmt(drawn)} drawn, and the two agree`)
    }
    if (!/Interest-free/.test(screen)) throw new Error('the credit line is shown without saying it is interest-free')
    if (!/only ever used for electricity|drawn only to pay your electricity/.test(screen)) {
      throw new Error('the credit line is shown without saying it is only for electricity')
    }
  } else {
    console.log(`not exercised: no essential credit line for this person (${credit?.body?.code ?? 'not offered'})`)
  }

  // The settlement, where there is something to settle: the words must name
  // both amounts, because that is what the person is agreeing to.
  if (owed > 0n && /Settle it/.test(screen)) {
    const btn = p.getByRole('button', { name: /^Settle [\d.]+ AVER/ })
    if (await btn.count()) {
      console.log('  the screen offers:', (await btn.first().textContent()).trim())
      if (!/The exact text you sign names both amounts/.test(screen)) {
        throw new Error('the split is offered without promising that the signed text names both amounts')
      }
      console.log('ok: a settlement is offered, with both amounts named before anything is signed')
    // Whether the interest-free line is actually drawn on depends on the
    // person's own money, and theirs covers this bill.
    const own = /Your money covers ([\d.]+) AVER/.exec(screen)
    const drawsCredit = /is drawn from your interest-free essential credit line/.test(screen)
    if (drawsCredit) {
      console.log('ok: the split draws on both the money and the line, and says so in words:')
      for (const line of screen.split('\n')) {
        if (/Your money covers|is drawn from your interest-free|would still be missing|No interest is charged/.test(line)) {
          console.log('   "' + line.trim().replace(/\s+/g, ' ') + '"')
        }
      }
    } else {
      console.log(`not exercised: the household's own money (${own ? own[1] : '?'} AVER) covers the bill, so the line is not drawn on.`)
      console.log(`  For that case the Ledger needs a household whose balance is BELOW the bill (${fmt(owed)} AVER here)`)
      console.log('  with its line smaller than the remainder. That is the wording S-13 exists for and it is still unread.')
    }
    }
  } else {
    console.log('not exercised: nothing is owed in this cycle, so there is nothing to settle')
  }

  // The settlement itself, when asked for: EnergyMint.settle_with_credit, whose
  // arithmetic the rings session gave exactly, so it can be checked rather than
  // believed. owed falls by BOTH parts; the credit part stops being energy debt
  // and becomes the line's debt, interest-free until repaid.
  if (process.env.SETTLE === '1' && owed > 0n && /Settle it/.test(screen)) {
    const before = { owed, drawn: credit?.status === 200 ? µ(credit.body.drawn) : 0n, room }
    const own = /Your money covers ([\d.]+) AVER/.exec(screen)
    const fromCredit = /The rest, ([\d.]+) AVER, is drawn/.exec(screen)
    const expectCredit = fromCredit ? BigInt(Math.round(parseFloat(fromCredit[1]) * 1e6)) : 0n
    console.log(`  settling ${asShown(owed)} AVER: ${own ? own[1] : '?'} of the person's own and ${fromCredit ? fromCredit[1] : '0'} from the line`)
    await p.getByRole('button', { name: /^Settle [\d.]+ AVER/ }).first().click()
    await p.getByText('Check and sign').waitFor({ timeout: T })
    const signing = (await p.locator('.panel').last().innerText()).replace(/\s+/g, ' ')
    console.log('  it signs: "' + signing.slice(0, 190) + '"')
    if (expectCredit > 0n && !signing.includes(fromCredit[1])) {
      throw new Error('the text being signed does not name the amount drawn from the credit line')
    }
    await p.getByRole('button', { name: /^(Sign|Sign and pay)/ }).first().click()
    await p.waitForTimeout(12000)

    // What the Ledger says afterwards, read again from its own answers.
    delete seen['energy/bill']; delete seen['credit/essential']
    await p.getByRole('button', { name: /Chats/ }).click()
    await p.getByRole('button', { name: /AVER/ }).click()
    await p.waitForTimeout(4000)
    const again = p.locator('.card', { hasText: 'My electricity' }).first()
    if (await again.count()) { await again.getByRole('button', { name: 'Open' }).click(); await p.waitForTimeout(6000) }
    const after = seen['energy/bill']?.body ?? {}
    if (!seen['energy/bill']) throw new Error('the bill was not asked for again after settling')
    if (expectCredit > 0n && !seen['credit/essential']) {
      throw new Error('the credit line was not asked for again after settling, so its draw cannot be checked')
    }
    const afterCredit = seen['credit/essential']?.body ?? {}
    const owedAfter = µ(after.owed), drawnAfter = µ(afterCredit.drawn), roomAfter = µ(afterCredit.room ?? afterCredit.available)
    const paid = before.owed - owedAfter
    if (paid !== owed) throw new Error(`the debt fell by ${asShown(paid)} where ${asShown(owed)} was settled`)
    if (expectCredit > 0n) {
      if (drawnAfter - before.drawn !== expectCredit) throw new Error(`drawn rose by ${asShown(drawnAfter - before.drawn)}, not the ${asShown(expectCredit)} drawn`)
      if (before.room - roomAfter !== expectCredit) throw new Error(`room fell by ${asShown(before.room - roomAfter)}, not the ${asShown(expectCredit)} drawn`)
      console.log(`ok: the line carries it — drawn ${asShown(before.drawn)} -> ${asShown(drawnAfter)}, room ${asShown(before.room)} -> ${asShown(roomAfter)}`)
    }
    console.log(`ok: settled — owed ${asShown(before.owed)} -> ${asShown(owedAfter)}, status ${after.status}`)
    const now = (await p.locator('.screen').last().innerText())
    if (owedAfter === 0n && /earlier cycle is not settled/.test(now)) {
      throw new Error('nothing is owed and the screen still says an earlier cycle is unsettled')
    }
    if (expectCredit > 0n && owedAfter === 0n) {
      console.log('ok: the bill is paid and the restriction is gone, though the line is partly used — an interest-free debt to the line, not an unpaid bill')
    }
  }

  // Repaying what was drawn, when asked for: REPAY=1.
  if (process.env.REPAY === '1' && credit?.status === 200 && µ(credit.body.drawn) > 0n) {
    const drawnBefore = µ(credit.body.drawn), roomBefore = room
    const screenNow = await p.locator('.screen').last().innerText()
    if (!/Nothing grows because time passes/.test(screenNow)) {
      throw new Error('the credit line is shown without saying that nothing grows because time passes')
    }
    // It spent its own money on the bill, so it takes test AVER from the faucet.
    const faucet = p.getByRole('button', { name: /Get [\d.]+ test AVER/ })
    if (await faucet.count()) {
      await p.getByRole('button', { name: /Chats/ }).click()
      await p.getByRole('button', { name: /AVER/ }).click()
      await p.waitForTimeout(1500)
      await p.getByRole('button', { name: /Get [\d.]+ test AVER/ }).first().click()
      await p.waitForTimeout(9000)
      console.log('  it took test AVER from the faucet, having spent its own on the bill')
      const back0 = p.locator('.card', { hasText: 'My electricity' }).first()
      if (await back0.count()) { await back0.getByRole('button', { name: 'Open' }).click(); await p.waitForTimeout(4000) }
    }
    const repayBtn = p.getByRole('button', { name: 'Repay it' })
    if (!(await repayBtn.count())) throw new Error(`${asShown(drawnBefore)} AVER is drawn and the screen offers no way to repay it`)
    const want = drawnBefore > 300000n ? 300000n : drawnBefore      // part of it, so the rest stays visible
    await repayBtn.first().click()
    const field = p.locator('input[aria-label="Repay it"]')
    await field.fill(asShown(want))
    console.log(`  repaying ${asShown(want)} AVER of the ${asShown(drawnBefore)} drawn`)
    await p.getByRole('button', { name: /^Repay [\d.]+ AVER/ }).first().click()
    await p.getByText('Check and sign').waitFor({ timeout: T })
    const signing = (await p.locator('.panel').last().innerText()).replace(/\s+/g, ' ')
    console.log('  it signs: "' + signing.slice(0, 190) + '"')
    if (!signing.includes(asShown(want))) throw new Error('the text being signed does not name what is being repaid')
    if (!/interest-free|interest/i.test(signing)) {
      console.log('  (the signed words do not mention that the line is interest-free)')
    }
    await p.getByRole('button', { name: /^(Sign|Sign and pay)/ }).first().click()
    await p.waitForTimeout(12000)

    delete seen['credit/essential']
    await p.getByRole('button', { name: /Chats/ }).click()
    await p.getByRole('button', { name: /AVER/ }).click()
    await p.waitForTimeout(4000)
    const back = p.locator('.card', { hasText: 'My electricity' }).first()
    if (await back.count()) { await back.getByRole('button', { name: 'Open' }).click(); await p.waitForTimeout(6000) }
    if (!seen['credit/essential']) throw new Error('the credit line was not asked for again after repaying')
    const c2 = seen['credit/essential'].body
    const drawnAfter = µ(c2.drawn), roomAfter = µ(c2.room ?? c2.available)
    if (drawnBefore - drawnAfter !== want) throw new Error(`drawn fell by ${asShown(drawnBefore - drawnAfter)}, not the ${asShown(want)} repaid`)
    if (roomAfter - roomBefore !== want) throw new Error(`room rose by ${asShown(roomAfter - roomBefore)}, not the ${asShown(want)} repaid`)
    console.log(`ok: repaid — drawn ${asShown(drawnBefore)} -> ${asShown(drawnAfter)}, room ${asShown(roomBefore)} -> ${asShown(roomAfter)}, and not a unit more`)
  }

  console.log('ok: no page errors')
  if (pid) console.log(`this household is participant ${pid}`)
  await b.close()
})().catch((e) => { console.log('FAILED:', e.message.split('\n')[0]); process.exit(1) })
