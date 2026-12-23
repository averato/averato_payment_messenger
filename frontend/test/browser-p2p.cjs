// Really peer to peer: messages phone to phone, waiting on the sender's
// phone while the other is away, nothing on the server.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PIN = '246810'
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
const open = (p, name) => p.locator('.item', { hasText: name }).first().click()
const last = (p) => p.locator('.thread__scroll .bubble, .thread__scroll > div').last()
;(async () => {
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`
  const bA = await chromium.launch({ headless: true }), bB = await chromium.launch({ headless: true })
  let A = await (await bA.newContext({ viewport: { width: 390, height: 800 } })).newPage()
  const ctxB = await bB.newContext({ viewport: { width: 390, height: 800 } })
  let B = await ctxB.newPage()
  const problems = [], frames = []
  const watchWs = (p) => p.on('websocket', (w) => { w.on('framesent', (f) => frames.push(String(f.payload))); w.on('framereceived', (f) => frames.push(String(f.payload))) })
  watchWs(A); watchWs(B)
  for (const p of [A, B]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(B, ub)
  // Ana adds Boris; Boris sees the request at once and adds her back.
  await A.getByPlaceholder('Their username').fill(ub); await A.getByRole('button', { name: 'Add', exact: true }).click()
  await B.getByText('added you: add them back to talk').waitFor({ timeout: 15000 })
  console.log('ok: Boris sees Ana\'s request live')
  await B.getByRole('button', { name: 'Accept' }).click()
  await A.locator('.dot-online').first().waitFor({ timeout: 15000 })
  console.log('ok: now mutual; Ana sees Boris online')
  // Both online: straight phone to phone.
  await open(A, 'boris'); await open(B, 'ana')
  await A.getByPlaceholder(/message/i).fill('Hello Boris, phone to phone'); await A.keyboard.press('Enter')
  await B.getByText('Hello Boris, phone to phone').waitFor({ timeout: 30000 })
  await A.getByText('✓✓').first().waitFor({ timeout: 10000 })
  console.log('ok: delivered directly;', (await A.locator('.linkstate').innerText()).trim())
  await B.getByPlaceholder(/message/i).fill('Hi Ana!'); await B.keyboard.press('Enter')
  await A.getByText('Hi Ana!').waitFor({ timeout: 30000 })
  console.log('ok: and back')
  // Boris closes the app. Ana writes: it waits on her phone.
  await B.close()
  await A.waitForTimeout(1500)
  await A.getByPlaceholder(/message/i).fill('Written while you were away'); await A.keyboard.press('Enter')
  await A.getByText('on your phone').first().waitFor({ timeout: 15000 })
  for (let i = 0; i < 20 && !/offline/.test(await A.locator('.linkstate').innerText()); i++) await A.waitForTimeout(1000)
  console.log('ok: Boris away;', (await A.locator('.linkstate').innerText()).trim())
  await A.getByRole('button', { name: 'Nudge' }).click()
  console.log('after Nudge:', (await A.locator('.linkstate').innerText()).replace(/\s+/g, ' ').trim().slice(-20))
  // Boris opens the app again: the waiting message comes from Ana's phone.
  B = await ctxB.newPage(); B.on('pageerror', (e) => problems.push(e.message)); watchWs(B)
  await B.goto(URL)
  await B.waitForTimeout(1500)
  await B.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await B.keyboard.type(PIN); await B.keyboard.press('Enter')
  await B.locator('.item', { hasText: 'ana' }).first().waitFor({ timeout: 30000 })
  await open(B, 'ana')
  await B.getByText('Written while you were away').waitFor({ timeout: 45000 })
  await A.locator('.bubble', { hasText: 'Written while you were away' }).getByText('✓✓').waitFor({ timeout: 15000 }).catch(() => {})
  console.log('ok: delivered when Boris came back; Ana\'s mark:', (await A.getByText('Written while you were away').locator('xpath=ancestor::*[contains(@class,"bubble")][1]').innerText().catch(() => '?')).replace(/\s+/g, ' '))
  // Both away in turn: Boris closes, Ana writes and closes too; Boris opens
  // (nothing can come: Ana's phone holds it); then Ana opens: it arrives.
  await B.close(); await A.waitForTimeout(1500)
  await A.getByPlaceholder(/message/i).fill('Kept on my phone, even across closing'); await A.keyboard.press('Enter')
  await A.getByText('on your phone').last().waitFor({ timeout: 15000 })
  const ctxA = A.context(); await A.close()
  B = await ctxB.newPage(); B.on('pageerror', (e) => problems.push(e.message))
  await B.goto(URL); await B.waitForTimeout(1500); await B.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await B.keyboard.type(PIN); await B.keyboard.press('Enter')
  await B.locator('.item', { hasText: 'ana' }).first().waitFor({ timeout: 30000 }); await open(B, 'ana')
  await B.waitForTimeout(6000)
  console.log('Ana away: Boris has it already?', await B.getByText('Kept on my phone, even across closing').count() > 0)
  A = await ctxA.newPage(); A.on('pageerror', (e) => problems.push(e.message))
  await A.goto(URL); await A.waitForTimeout(1500); await A.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await A.keyboard.type(PIN); await A.keyboard.press('Enter')
  await B.getByText('Kept on my phone, even across closing').waitFor({ timeout: 60000 })
  console.log('ok: delivered from Ana\'s phone once she opened the app again')
  const ids = await Promise.all([ua, ub].map((u) => fetch(`${URL}/api/users/${u}`).then((r) => r.json()).then((j) => j.account_id)))
  const leaks = frames.filter((f) => [ua, ub, ...ids, 'ana', 'boris'].some((x) => f.toLowerCase().includes(x.toLowerCase())))
  console.log(`meeting point frames: ${frames.length}; containing a username or account id: ${leaks.length}`, leaks.slice(0, 2))
  console.log('problems:', problems.length ? problems : 'none')
  await bA.close(); await bB.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
