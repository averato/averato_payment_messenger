// Kiosk mode (a vending machine's screen; owner's decision, 3 Dec 2026), on the test city:
// two support staff and a machine's account in a "Support" group; the technician turns the
// machine's device into its screen (Me, with the PIN); a customer taps "Video call support";
// both staff phones ring "Bench machine 1 is calling support"; the first to answer takes it
// (the other stops ringing); the machine shows "on air"; video flows both ways; after the
// call the machine is back to its two buttons; holding the logo + the PIN leaves kiosk mode.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PIN = '246810'
const fake = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required']
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
async function befriend(x, y, uy) {
  await x.getByPlaceholder('Their username').fill(uy); await x.getByRole('button', { name: 'Add', exact: true }).click()
  await y.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await x.locator('.item', { hasText: uy.replace(/\d+$/, '') }).locator('.dot-online').waitFor({ timeout: 30000 })
}
const decoding = (p) => p.evaluate(() => [...document.querySelectorAll('.gcall__tile video')].slice(1).map((v) => v.videoWidth))
;(async () => {
  const tag = Date.now() % 100000, [u1, u2, um] = ['vera', 'nikola', 'machine'].map((n) => `${n}${tag}`)
  const br = await Promise.all([0, 1, 2].map(() => chromium.launch({ headless: true, args: fake })))
  const [S1, S2, M] = await Promise.all(br.map(async (b) => (await b.newContext({ viewport: { width: 390, height: 900 }, permissions: ['camera', 'microphone'] })).newPage()))
  const problems = []
  for (const p of [S1, S2, M]) p.on('pageerror', (e) => problems.push(e.message))
  M.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(`console: ${m.text().slice(0, 160)}`) })
  M.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) problems.push(`${r.status()} ${r.url().replace(URL, '').slice(0, 60)}`) })
  await signUp(S1, u1); await signUp(S2, u2); await signUp(M, um)
  await befriend(M, S1, u1); await befriend(S2, S1, u1)
  await S1.getByRole('button', { name: /New group/ }).click()
  await S1.getByPlaceholder('Group name').fill('Support')
  for (const n of ['nikola', 'machine']) await S1.locator('label', { hasText: n }).locator('input').check()
  await S1.getByRole('button', { name: 'Create' }).click()
  for (const p of [S2, M]) await p.locator('.item', { hasText: 'Support' }).waitFor({ timeout: 30000 })
  console.log('ok: the Support group: Vera, Nikola and the machine\'s account')

  // The technician: Me -> use this device as a machine's screen.
  await M.getByRole('button', { name: /Me/ }).click()
  await M.getByRole('button', { name: /Use this device as a machine/ }).click()
  await M.getByLabel('The machine, as support sees it').fill('Bench machine 1')
  await M.getByPlaceholder('PIN').fill(PIN)
  await M.getByRole('button', { name: 'Start kiosk mode' }).click()
  await M.getByRole('button', { name: /Video call support/ }).waitFor({ timeout: 30000 })
  console.log('ok: kiosk mode: tabs on screen:', await M.locator('.tabs').count(), '| AVER anywhere:', await M.getByText('AVER id').count())
  await M.waitForTimeout(3000)

  // A customer: video call to support. Both ring; Vera answers; Nikola's stops.
  await M.getByRole('button', { name: /Video call support/ }).click()
  for (const p of [S1, S2]) await p.locator('.kiosk-ring').waitFor({ timeout: 30000 })
  console.log('ok: Nikola\'s phone rings:', (await S2.locator('.kiosk-ring').innerText()).replace(/\s+/g, ' ').slice(0, 110))
  await S1.getByRole('button', { name: 'Answer' }).click()
  await S2.locator('.kiosk-ring').waitFor({ state: 'detached', timeout: 20000 })
  console.log('ok: Vera answered; Nikola\'s phone stopped ringing (the first to answer takes it)')
  await M.getByText(/On air/).waitFor({ timeout: 20000 })
  for (const p of [S1, M]) await p.getByText('2 in the call').waitFor({ timeout: 30000 })
  let d = []
  for (let i = 0; i < 30; i++) { d = await Promise.all([S1, M].map(decoding)); if (d.every((x) => x.length === 1 && x[0] > 0)) break; await M.waitForTimeout(1000) }
  console.log('video decoding (widths): Vera sees the machine', d[0], '| the machine sees Vera', d[1])
  await M.getByRole('button', { name: 'Leave' }).click()
  await M.getByRole('button', { name: /Video call support/ }).waitFor({ timeout: 20000 })
  console.log('ok: after the call, the machine is back to its two buttons')
  // A power cut or a browser restart: after a reload the machine is back on its screen, unlocked.
  await M.reload()
  await M.getByRole('button', { name: /Video call support/ }).waitFor({ timeout: 30000 }).then(() => console.log('ok: after a reload, the kiosk is back by itself'))
    .catch(async () => console.log('after a reload:', (await M.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 160)))

  // The technician leaves kiosk mode: hold the logo 5 s, then the PIN.
  const logo = M.locator('.kiosk__logo')
  const box = await logo.boundingBox()
  await M.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await M.mouse.down(); await M.waitForTimeout(5500); await M.mouse.up()
  await M.getByPlaceholder('PIN').fill(PIN)
  await M.getByRole('button', { name: 'Leave', exact: true }).click()
  await M.locator('.tabs').waitFor({ timeout: 30000 })
  console.log('ok: kiosk mode left with the PIN; the tabs are back')
  console.log('problems:', problems.length ? problems : 'none')
  await Promise.all(br.map((b) => b.close()))
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
