// A group video call of three (Ana and Cleo do not know each other):
// everyone sees and hears both others, directly.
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
  const tag = Date.now() % 100000, [ua, ub, uc] = ['ana', 'boris', 'cleo'].map((n) => `${n}${tag}`)
  const br = await Promise.all([0, 1, 2].map(() => chromium.launch({ headless: true, args: fake })))
  const [A, B, C] = await Promise.all(br.map(async (b) => (await b.newContext({ viewport: { width: 390, height: 900 }, permissions: ['camera', 'microphone'] })).newPage()))
  const problems = []
  for (const p of [A, B, C]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(B, ub); await signUp(C, uc)
  await befriend(A, B, ub); await befriend(C, B, ub)
  await B.getByRole('button', { name: /New group/ }).click()
  await B.getByPlaceholder('Group name').fill('Hikers')
  for (const n of ['ana', 'cleo']) await B.locator('label', { hasText: n }).locator('input').check()
  await B.getByRole('button', { name: 'Create' }).click()
  for (const p of [A, C]) await p.locator('.item', { hasText: 'Hikers' }).waitFor({ timeout: 30000 })
  await A.waitForTimeout(3000)       // the group's meeting ID joined on each phone
  // Boris starts a group video call; Ana and Cleo join.
  await B.getByRole('button', { name: 'Group video call' }).click()
  for (const p of [A, C]) await p.getByRole('button', { name: 'Join' }).waitFor({ timeout: 30000 })
  console.log('ok: the call rings on Ana\'s and Cleo\'s phones:', await A.locator('.gcall__ring').innerText().then((x) => x.replace(/\s+/g, ' ')))
  await A.getByRole('button', { name: 'Join' }).click()
  await C.getByRole('button', { name: 'Join' }).click()
  for (const p of [A, B, C]) await p.getByText('3 in the call').waitFor({ timeout: 30000 })
  let d = []
  for (let i = 0; i < 30; i++) { d = await Promise.all([A, B, C].map(decoding)); if (d.every((x) => x.length === 2 && x.every((w) => w > 0))) break; await A.waitForTimeout(1000) }
  console.log('remote videos decoding on each phone (widths): Ana', d[0], '| Boris', d[1], '| Cleo', d[2])
  console.log('names on Cleo\'s grid:', await C.locator('.gcall__name').allTextContents())
  // Cleo leaves; the others see two.
  await C.getByRole('button', { name: 'Leave' }).click()
  for (const p of [A, B]) await p.getByText('2 in the call').waitFor({ timeout: 30000 })
  console.log('ok: Cleo left; Ana and Boris go on')
  console.log('problems:', problems.length ? problems : 'none')
  await Promise.all(br.map((b) => b.close()))
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
