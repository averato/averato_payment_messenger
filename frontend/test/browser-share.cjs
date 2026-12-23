// Location sharing and the GeoGame layer in three real browsers, each with
// its own GPS position: Alice shares with Bobby only; Bobby sees her, Carla
// (also a contact) does not; the GeoGame layer is off until switched on;
// stopping clears her from Bobby's map. Needs a running server and `npm run preview`.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:5195'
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
  const b = await chromium.launch({ headless: true })
  const ctx = (lat, lng) => b.newContext({ viewport: { width: 390, height: 780 }, geolocation: { latitude: lat, longitude: lng }, permissions: ['geolocation'] })
  const [A, B, C] = [await (await ctx(43.2050, 27.9101)).newPage(), await (await ctx(43.2141, 27.9147)).newPage(), await (await ctx(43.21, 27.92)).newPage()]
  for (const p of [A, B, C]) p.on('pageerror', (e) => console.log('page error:', e.message))
  const tag = Date.now() % 100000, ua = `alice${tag}`, ub = `bobby${tag}`, uc = `carla${tag}`
  await signUp(A, ua); await signUp(B, ub); await signUp(C, uc)
  await add(A, ub); await add(B, ua); await add(A, uc); await add(C, ua)
  // Alice shares with Bob only, for 15 minutes.
  await A.getByRole('button', { name: /Map/ }).click()
  await A.getByRole('button', { name: /Share my location/ }).click()
  await A.getByLabel('Bobby').check()
  await A.getByRole('button', { name: '15 min' }).click()
  await A.getByText(/Sharing your location with bobby until/i).waitFor({ timeout: 10000 })
  console.log('ok: Alice shares with Bobby only; her banner says so')
  await A.waitForTimeout(2500)
  for (const [who, p] of [['Bobby', B], ['Carla', C]]) {
    await p.getByRole('button', { name: /Map/ }).click()
    await p.waitForTimeout(2500)
    const labels = await p.locator('.mk-label').allTextContents()
    console.log(`${who}'s map shows:`, JSON.stringify(labels), '| GeoGame machines (layer off):', await p.locator('.mk.real, .mk.sim').count())
  }
  await B.screenshot({ path: require('os').tmpdir() + '/map-shared.png' })
  // Bob switches the GeoGame layer on.
  await B.getByRole('button', { name: /GeoGame machines/ }).click()
  await B.waitForTimeout(2500)
  console.log('Bobby turned GeoGame on: machines shown:', await B.locator('.mk.real, .mk.sim').count(), '| Play link:', await B.getByRole('link', { name: /Play GeoGame/ }).count())
  await B.screenshot({ path: require('os').tmpdir() + '/map-geogame.png' })
  // Alice stops: Bob's map clears.
  await A.getByRole('button', { name: 'Stop' }).click()
  await B.waitForTimeout(3000)
  await B.getByRole('button', { name: /Chats/ }).click(); await B.getByRole('button', { name: /Map/ }).click(); await B.waitForTimeout(1500)
  console.log('after Alice stops, Bobby sees:', JSON.stringify(await B.locator('.mk-label').allTextContents()))
  await b.close()
})().catch((e) => { console.log('FAILED:', e.message.split('\n')[0]); process.exit(1) })
