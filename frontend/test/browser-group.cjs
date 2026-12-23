// A group of three where Ana and Cleo do not know each other: messages and
// a photo reach everyone, passed on phone to phone by Boris.
const fs = require('fs'), os = require('os'), path = require('path')
const FE = process.env.FRONTEND ?? path.join(__dirname, '..')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const { PNG } = require(`${FE}/node_modules/pngjs`)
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
async function befriend(x, y, uy) {
  await x.getByPlaceholder('Their username').fill(uy); await x.getByRole('button', { name: 'Add', exact: true }).click()
  await y.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await x.locator('.item', { hasText: uy.replace(/\d+$/, '') }).locator('.dot-online').waitFor({ timeout: 30000 })
}
const openGroup = (p) => p.locator('.item', { hasText: 'Hikers' }).first().click()
const say = async (p, text) => { await p.getByPlaceholder('Message').fill(text); await p.keyboard.press('Enter') }
;(async () => {
  const png = new PNG({ width: 400, height: 300 }); png.data.fill(200)
  const img = path.join(os.tmpdir(), 'averato-group.png'); fs.writeFileSync(img, PNG.sync.write(png))
  const tag = Date.now() % 100000, [ua, ub, uc] = ['ana', 'boris', 'cleo'].map((n) => `${n}${tag}`)
  const br = await Promise.all([0, 1, 2].map(() => chromium.launch({ headless: true })))
  const [A, B, C] = await Promise.all(br.map(async (b) => (await b.newContext({ viewport: { width: 390, height: 900 } })).newPage()))
  const problems = []
  for (const p of [A, B, C]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(B, ub); await signUp(C, uc)
  await befriend(A, B, ub); await befriend(C, B, ub)
  console.log('ok: Ana–Boris and Cleo–Boris are contacts; Ana and Cleo are not')
  // Boris creates the group.
  await B.getByRole('button', { name: /New group/ }).click()
  await B.getByPlaceholder('Group name').fill('Hikers')
  for (const n of ['ana', 'cleo']) await B.locator('label', { hasText: n }).locator('input').check()
  await B.getByRole('button', { name: 'Create' }).click()
  await B.getByText(/created the group Hikers/).waitFor({ timeout: 10000 })
  for (const p of [A, C]) await p.locator('.item', { hasText: 'Hikers' }).waitFor({ timeout: 30000 })
  console.log('ok: the group is on all three phones')
  await openGroup(A); await openGroup(C)
  await say(A, 'Saturday at 9, Aladzha?')
  await C.getByText('Saturday at 9, Aladzha?').waitFor({ timeout: 45000 })
  console.log('ok: Ana -> Cleo via Boris; author shown on Cleo\'s phone:', await C.locator('.bubble', { hasText: 'Saturday at 9' }).locator('.bubble__author').textContent())
  await say(C, 'I am in')
  await A.getByText('I am in').waitFor({ timeout: 45000 })
  console.log('ok: Cleo -> Ana via Boris')
  await A.locator('input[type=file][accept="image/*,video/*"]').setInputFiles(img)
  await C.locator('.filemsg__img:not(.blur)').first().waitFor({ timeout: 90000 })
  console.log('ok: Ana\'s photo on Cleo\'s phone (pieces passed on by Boris\'s phone)')
  // Cleo leaves.
  await C.locator('.thread__head .grow').click()
  C.once('dialog', (d) => d.accept())
  await C.getByRole('button', { name: 'Leave the group' }).click()
  await A.getByText(/cleo left/).waitFor({ timeout: 45000 })
  console.log('ok: Ana sees "cleo left"; members on Ana\'s phone:', await A.locator('.thread__head .faint').textContent())
  console.log('problems:', problems.length ? problems : 'none')
  await Promise.all(br.map((b) => b.close()))
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
