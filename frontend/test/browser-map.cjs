// The map anywhere in the world, on the test city: the phone is in Paris; the map opens
// there (its GPS, never sent anywhere); "Save the map around me" keeps the pieces of our
// own world map covering 8 km; without a connection they are still read. Then a payment
// link (https://…/r/<request id>, a vending machine's QR scanned with the phone's camera)
// opens the AVER tab at that payment, after the PIN.
// APP_URL defaults to the test messenger on the build host (:8106).
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PARIS = { latitude: 48.8566, longitude: 2.3522 }
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type('246810'); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
;(async () => {
  const b = await chromium.launch({ headless: true })
  const ctx = await b.newContext({ viewport: { width: 390, height: 800 }, geolocation: PARIS, permissions: ['geolocation'] })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => console.log('page error:', e.message))
  const tag = Date.now() % 100000
  await signUp(p, `marie${tag}`)
  // The service worker controls the page from the next load.
  await p.reload(); await p.waitForTimeout(1500)
  for (let i = 0; i < 10 && !(await p.evaluate(() => !!navigator.serviceWorker?.controller)); i++) await p.waitForTimeout(500)
  if (await p.getByText('Enter your PIN').count()) { await p.keyboard.type('246810'); await p.keyboard.press('Enter') }
  await p.getByRole('button', { name: /Map/ }).click()
  await p.waitForTimeout(4000)
  const view = await p.evaluate(() => JSON.parse(localStorage.getItem('map-view') ?? 'null'))
  console.log('the map opened at:', view && `${view.lat.toFixed(3)}, ${view.lng.toFixed(3)} (zoom ${view.z})`)
  if (!view || Math.abs(view.lat - PARIS.latitude) > 0.05 || Math.abs(view.lng - PARIS.longitude) > 0.05) throw new Error('not opened where the phone is')
  const pieces = await p.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.includes('/maps/world.pmtiles')).length)
  console.log('ok: opened in Paris, drawn from our own world map (pieces read:', pieces, ')')

  await p.getByRole('button', { name: /Save the map around me/ }).click()
  await p.getByText(/Map around you saved for offline use/).waitFor({ timeout: 240000 })
  console.log('ok:', (await p.getByText(/Map around you saved/).textContent()).trim())
  // Without a connection: a piece of the map that was saved is still read (from the phone).
  const range = await p.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.includes('/maps/world.pmtiles')).length)
  await ctx.setOffline(true)
  const offline = await p.evaluate(async () => {
    const r = await fetch('/maps/world.pmtiles', { headers: { Range: 'bytes=0-16383' } })
    return { status: r.status, bytes: (await r.arrayBuffer()).byteLength }
  })
  console.log('offline, the map file\'s first piece:', offline, '| pieces read while saving:', range)
  if (offline.status !== 206 || offline.bytes !== 16384) throw new Error('the saved map is not served offline')
  await ctx.setOffline(false)
  console.log('ok: the saved area is read without a connection')

  // A payment link: on a fresh load at /r/<id>, the AVER tab opens at the payment (after the PIN).
  const id = '00000000-0000-4000-8000-000000000000'
  await p.goto(`${URL}/r/${id}`)
  if (await p.getByText('Enter your PIN').count()) { await p.keyboard.type('246810'); await p.keyboard.press('Enter') }
  await p.waitForTimeout(3000)
  const where = await p.evaluate(() => location.pathname)
  const aver = await p.locator('.tabs button.on').textContent()
  console.log('payment link: address now', where, '| tab:', aver.trim())
  if (where !== '/' || !/AVER/.test(aver)) throw new Error('the payment link did not open the AVER tab')
  console.log('ok: the payment link opened the AVER tab (the AVER account and the request itself: as in browser-aver)')
  await b.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
