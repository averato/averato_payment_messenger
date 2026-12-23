// The marketplace on the test city, in four real browsers, with test AVER.
// MARKET_FORMATS_v0.3: a relay is paid in introductions, never money.
// Ivana sells bread and asks Petar to pass it on for 2 introductions. Petar
// accepts and passes it to Maria, whom Ivana doesn't know. Ivana pays him by
// asking her own contact Georgi whether he will be introduced; Georgi agrees,
// and only then do he and Petar become contacts. Maria buys 3 through Petar;
// nothing is bonded and nothing of the price goes to Petar. Maria confirms it
// arrived (release), Ivana votes release: 2 of 3, and the chain pays Ivana the
// whole price. Every step's exact text is shown before the wallet signs it.
// APP_URL defaults to the test messenger on the build host (:8106).
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const T = 60000
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type('246810'); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
const add = async (p, u) => { await p.getByPlaceholder('Their username').fill(u); await p.getByRole('button', { name: 'Add' }).click(); await p.waitForTimeout(800) }
async function openAver(p, fullName) {
  await p.getByRole('button', { name: /AVER/ }).click()
  await p.getByPlaceholder('Your full name').fill(fullName)
  await p.getByRole('button', { name: 'Open my AVER account' }).click()
  await p.getByText('Your AVER id, to be paid').waitFor({ timeout: 30000 })
}
const balance = async (p) => { await p.getByRole('button', { name: /Chats/ }).click(); await p.getByRole('button', { name: /AVER/ }).click(); await p.waitForTimeout(2500); return (await p.locator('.balance').textContent()).replace(/\s+/g, ' ') }
async function waitBalance(p, re) { let b; for (let i = 0; i < 25; i++) { b = await balance(p); if (re.test(b)) return b } throw new Error(`balance ${b}, wanted ${re}`) }
const market = async (p, tab) => { await p.getByRole('button', { name: /Market/ }).click(); await p.locator('.chip', { hasText: tab }).first().click(); await p.waitForTimeout(500) }
// The wallet's text shown, then signed.
async function sign(p, what) {
  await p.getByText('Check and sign').waitFor({ timeout: T })
  const text = await p.locator('.signtext').textContent()
  const step = await p.locator('.signsteps b').textContent().catch(() => '')
  console.log(`  ${what}: [${step}] "${text.split('\n')[0].slice(0, 60)}"`)
  await p.getByRole('button', { name: /^Sign( \(\d\/\d\))?$/ }).click()
}
async function card(p, title) { return p.locator('.card', { hasText: title }).last() }
// An introduction asked of me waits in Chats, next to contact requests: the person
// asked may have no AVER account and may never open the Market tab.
async function introAsked(p, relayUser) {
  for (let i = 0; i < 30; i++) {
    await p.getByRole('button', { name: /Chats/ }).click()
    const row = p.locator('.item', { hasText: `@${relayUser}` }).filter({ hasText: 'asks to introduce you' })
    if (await row.count()) return row.last()
    await p.waitForTimeout(2000)
  }
  throw new Error(`no introduction to @${relayUser} in Chats`)
}
async function untilText(p, tab, title, re) {
  for (let i = 0; i < 30; i++) {
    await market(p, tab)
    const c = await card(p, title)
    if (await c.count() && re.test(await c.textContent())) return c
    const chk = c.getByRole('button', { name: 'Check the chain' })
    if (await chk.count()) await chk.click()
    await p.waitForTimeout(2000)
  }
  throw new Error(`${title}: not ${re}`)
}
;(async () => {
  const b = await chromium.launch({ headless: true })
  const ctx = () => b.newContext({ viewport: { width: 390, height: 800 } })
  const [S, R, B, G] = [await (await ctx()).newPage(), await (await ctx()).newPage(), await (await ctx()).newPage(), await (await ctx()).newPage()]
  globalThis.pages = { Ivana: S, Petar: R, Maria: B, Georgi: G }
  for (const p of [S, R, B, G]) p.on('pageerror', (e) => console.log('page error:', e.message))
  const tag = Date.now() % 100000, us = `ivana${tag}`, ur = `petar${tag}`, ub = `maria${tag}`, ug = `georgi${tag}`
  await signUp(S, us); await signUp(R, ur); await signUp(B, ub); await signUp(G, ug)
  // Ivana knows Petar and Georgi; Petar knows Maria; Petar and Georgi are strangers.
  await add(S, ur); await add(R, us); await add(R, ub); await add(B, ur); await add(S, ug); await add(G, us)
  await openAver(S, 'Ivana Petrova Test'); await openAver(R, 'Petar Ivanov Test'); await openAver(B, 'Maria Georgieva Test')
  for (const p of [S, R, B]) await waitBalance(p, /100/)
  console.log('ok: three test AVER accounts, 100 each (Georgi needs none: he is only introduced)')

  // Ivana's offer: 2 AVER a loaf, 10 of them, relays for up to 3 introductions.
  await market(S, 'My offers')
  await S.getByRole('button', { name: /New offer/ }).click()
  await S.getByPlaceholder('What you offer').fill('Bread, 1 kg')
  await S.getByLabel('Price each (AVER)').fill('2')
  await S.getByLabel('How many').fill('10')
  await S.getByPlaceholder('Delivery or pick-up').fill('pick-up, Varna centre')
  await S.getByRole('button', { name: 'Sign and send' }).click()
  await (await card(S, 'Bread, 1 kg')).getByRole('button', { name: /Ask a contact to pass it on/ }).click({ timeout: T })
  const c0 = await card(S, 'Bread, 1 kg')
  await c0.locator('.chip', { hasText: 'petar' }).click()
  await c0.getByLabel('Introductions you give them').fill('2')
  await c0.getByRole('button', { name: 'Ask', exact: true }).click()
  console.log('ok: Ivana signed her offer and asked Petar to pass it on for 2 introductions')

  // Petar sees the offer directly (from Ivana) and the request; he accepts and signs.
  const ask = await untilText(R, 'My offers', 'asks you to pass this offer on', /2 introductions/)
  if (!/No money comes to you/.test(await ask.textContent())) throw new Error('the relay is not told how he is paid')
  await ask.getByRole('button', { name: 'Accept and sign' }).click()
  const inForce = await untilText(R, 'My offers', 'asks you to pass this offer on', /In force/)
  await inForce.locator('.chip', { hasText: 'maria' }).click()
  await inForce.getByRole('button', { name: 'Pass on', exact: true }).click()
  await untilText(R, 'My offers', 'asks you to pass this offer on', /Passed on to 1 contacts/)
  console.log('ok: the relay contract is signed by both; Petar passed the offer to Maria (once)')

  // Ivana pays Petar in introductions: she asks Georgi, who decides for himself.
  const owed = await untilText(S, 'My offers', 'Bread, 1 kg', /Give 2 introductions/)
  await owed.getByRole('button', { name: /Give 2 introductions/ }).click()
  const giving = await card(S, 'Bread, 1 kg')
  await giving.locator('.chip', { hasText: 'georgi' }).click()
  await giving.getByRole('button', { name: 'Ask them' }).click()
  await untilText(S, 'My offers', 'Bread, 1 kg', /Asked: 1 of 2/)
  const intro = await introAsked(G, ur)
  console.log('  Georgi sees:', (await intro.locator('.faint').first().textContent()).trim())
  await intro.getByRole('button', { name: 'Agree' }).click()
  await untilText(S, 'My offers', 'Bread, 1 kg', /agreed: 1/)
  // Only now are they contacts: Petar has Georgi, and Georgi has Petar.
  for (const [p, u, who] of [[R, ug, 'Petar'], [G, ur, 'Georgi']]) {
    await p.getByRole('button', { name: /Chats/ }).click()
    await p.getByText(new RegExp(u, 'i')).first().waitFor({ timeout: T })
    console.log(`ok: ${who} now has the other as a contact, by Georgi's own consent`)
  }

  // Maria sees who passed it on and that nothing of her money goes to him; she buys 3 (6 AVER).
  const offer = await untilText(B, 'Offers', 'Bread, 1 kg', /Passed on by petar/)
  console.log('  Maria sees:', (await offer.locator('.faint', { hasText: 'Passed on by' }).textContent()).trim())
  await offer.locator('input[inputmode=numeric]').fill('3')
  await offer.getByRole('button', { name: /Buy for 6 AVER/ }).click()
  console.log('ok: Maria signed the purchase; it travels through Petar to Ivana')

  const sale = await untilText(S, 'Purchases', 'Bread, 1 kg', /You sell[\s\S]*Asked/)
  await sale.getByRole('button', { name: 'Accept and sign' }).click()
  const toPay = await untilText(B, 'Purchases', 'Bread, 1 kg', /Agreed/)
  await toPay.getByRole('button', { name: /Pay 6 AVER into escrow/ }).click()
  await sign(B, 'Maria opens the deal'); await sign(B, 'Maria pays in')
  await untilText(B, 'Purchases', 'Bread, 1 kg', /Paid in|Held in escrow/)
  console.log('ok: Ivana countersigned; Maria opened the escrow and paid 6 AVER in')

  // No bond: with no fee the deal is held on the buyer's payment alone.
  const heldB = await untilText(B, 'Purchases', 'Bread, 1 kg', /Held in escrow/)
  console.log('  Maria sees:', (await heldB.locator('.faint', { hasText: 'Paid to the seller after' }).textContent()).trim().slice(0, 100))
  console.log('ok: held on the price alone; nothing was bonded')

  await heldB.getByRole('button', { name: 'It arrived: release' }).click()
  await sign(B, 'Maria releases')
  const vote = await untilText(S, 'Purchases', 'Bread, 1 kg', /release: 1/)
  await vote.getByRole('button', { name: 'Vote: release' }).click()
  await sign(S, 'Ivana votes release')
  await untilText(S, 'Purchases', 'Bread, 1 kg', /Released to the seller/)
  await untilText(B, 'Purchases', 'Bread, 1 kg', /Released to the seller|Receipt signed/)
  console.log('ok: released by 2 of 3')

  // 100 - 6 = 94; 100 + 6 = 106; Petar is paid in introductions, so his AVER is untouched.
  console.log('Maria:', await waitBalance(B, /94/))
  console.log('Ivana:', await waitBalance(S, /106/))
  console.log('Petar:', await waitBalance(R, /^[^\d]*100([.,]0+)?[^\d]*$/))
  console.log('ok: the chain paid Ivana the whole price; Petar got an introduction, not money')
  await b.close()
})().catch(async (e) => {
  console.error('FAILED:', e.message.split('\n')[0])
  for (const [n, p] of Object.entries(globalThis.pages ?? {})) console.error(`--- ${n}:`, (await p.locator('.screen').innerText().catch(() => '?')).replace(/\n+/g, ' | ').slice(0, 700))
  process.exit(1)
})
