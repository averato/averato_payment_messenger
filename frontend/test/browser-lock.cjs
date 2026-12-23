// When the PIN is asked (owner, 1 Dec 2026): not during a call, after the chosen
// idle time (default 1 day), and not again when the app is reopened in that
// window. The browser's clock is fast-forwarded.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PIN = '246810'
const fake = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required']
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name); await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
const locked = (p) => p.getByRole('button', { name: 'Unlock with my PIN' }).or(p.getByText('Your PIN')).first().isVisible()
;(async () => {
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`
  const [bA, bB] = await Promise.all([0, 1].map(() => chromium.launch({ headless: true, args: fake })))
  const cA = await bA.newContext({ viewport: { width: 390, height: 900 }, permissions: ['microphone'] })
  const cB = await bB.newContext({ viewport: { width: 390, height: 900 }, permissions: ['microphone'] })
  await cA.clock.install(); await cB.clock.install()
  const A = await cA.newPage(), B = await cB.newPage()
  const problems = []
  for (const p of [A, B]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(B, ub)
  await A.getByPlaceholder('Their username').fill(ub); await A.getByRole('button', { name: 'Add', exact: true }).click()
  await B.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await A.locator('.item', { hasText: 'boris' }).locator('.dot-online').waitFor({ timeout: 30000 })
  // 1) A voice call, then 31 minutes without touching anything: still unlocked, still in the call.
  await A.locator('.item', { hasText: 'boris' }).click()
  await A.getByRole('button', { name: 'Call' }).first().click()
  await B.getByRole('button', { name: /Answer|Accept/ }).first().click({ timeout: 30000 })
  await A.waitForTimeout(4000)
  await A.clock.fastForward('31:00'); await B.clock.fastForward('31:00')
  await A.waitForTimeout(1500)
  const inCall = await A.locator('.call').count()
  console.log('31 idle minutes in a call: locked?', await locked(A), '| still in the call?', inCall > 0)
  if ((await locked(A)) || !inCall) problems.push('the call was cut by the lock')
  // Hang up, then 31 idle minutes: locked (the default is 30).
  await A.getByRole('button', { name: /Hang up|End/ }).first().click().catch(() => {})
  await A.waitForTimeout(1500)
  await A.clock.fastForward('23:00:00')
  await A.waitForTimeout(1500)
  console.log('23 idle hours without a call (default 1 day): locked?', await locked(A))
  if (await locked(A)) problems.push('it locked before the day was over')
  await A.clock.fastForward('02:00:00')
  await A.waitForTimeout(1500)
  console.log('25 idle hours: locked?', await locked(A))
  if (!(await locked(A))) problems.push('it did not lock after the idle time')
  // 2) Boris closes the app and opens it again within the window: no PIN.
  await B.close()
  const B2 = await cB.newPage()
  await B2.goto(URL); await B2.waitForTimeout(3000)
  console.log('Boris reopens the app (within the day): asked for the PIN?', await locked(B2))
  if (await locked(B2)) problems.push('the PIN was asked again on reopening')
  console.log('problems:', problems.length ? problems : 'none')
  await bA.close(); await bB.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
