// A call to someone whose app is closed: the caller sees "Ringing their
// phone…"; the callee opens the app within 45 s, unlocks, and the held call
// reaches them and connects. Needs a server and `npm run preview`.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = 'http://127.0.0.1:5195'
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
;(async () => {
  const b = await chromium.launch({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
  const ca = await b.newContext({ permissions: ['microphone', 'camera'] }), cb = await b.newContext({ permissions: ['microphone', 'camera'] })
  const A = await ca.newPage(); let B = await cb.newPage()
  const tag = Date.now() % 100000, ua = `anna${tag}`, ub = `boris${tag}`
  await signUp(A, ua); await signUp(B, ub); await add(A, ub); await add(B, ua)
  await B.close()                                       // Boris's app is closed
  await A.locator('.item', { hasText: 'boris' }).first().click()
  await A.getByRole('button', { name: 'Call' }).click()
  await A.getByText('Ringing their phone…').waitFor({ timeout: 15000 })
  console.log('ok: Anna sees "Ringing their phone…" while Boris\'s app is closed')
  await A.waitForTimeout(5000)
  B = await cb.newPage(); await B.goto(URL)              // Boris opens the app (the notice would bring him here)
  B.on('pageerror', (e) => console.log('B page error:', e.message))
  await B.getByText('Your PIN').waitFor({ timeout: 15000 })
  await B.keyboard.type('246810'); await B.keyboard.press('Enter')
  await B.waitForTimeout(4000)
  console.log('Boris after unlocking:', (await B.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 200))
  await B.screenshot({ path: require('os').tmpdir() + '/averato-held-b.png' })
  await B.getByRole('button', { name: 'Answer' }).click({ timeout: 25000 })
  console.log('ok: the held call reached Boris after he opened and unlocked the app')
  for (const p of [A, B]) await p.getByText('Post-quantum call').waitFor({ timeout: 20000 })
  await A.waitForTimeout(3000)
  console.log('connected; caller timer:', await A.locator('.call__info .faint').first().textContent())
  // Push subscription in this (headless) browser: supported?
  console.log('push supported here:', await B.evaluate(() => 'PushManager' in window && window.isSecureContext))
  await b.close()
})().catch((e) => { console.log('FAILED:', e.message.split('\n')[0]); process.exit(1) })
