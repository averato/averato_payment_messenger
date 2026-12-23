// The Varna map saved on the phone, and drawn without a connection.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
;(async () => {
  const b = await chromium.launch({ headless: true })
  const ctx = await b.newContext({ viewport: { width: 390, height: 800 }, geolocation: { latitude: 43.2048, longitude: 27.9105 }, permissions: ['geolocation'] })
  const p = await ctx.newPage()
  const problems = []
  p.on('pageerror', (e) => problems.push(e.message))
  await p.goto(URL)
  await p.getByRole('button', { name: 'Create my account' }).click()
  await p.getByPlaceholder('Username').fill(`offline${Date.now() % 100000}`); await p.getByPlaceholder('Your name, as contacts see it').fill('Offline')
  await p.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await p.keyboard.type('246810'); await p.keyboard.press('Enter'); await p.waitForTimeout(300) }
  await p.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
  await p.evaluate(() => navigator.serviceWorker.ready)
  await p.reload(); await p.waitForTimeout(2500)       // the service worker now controls the page
  await p.getByRole('button', { name: /Map/ }).click()
  await p.getByRole('button', { name: /Save the Varna map/ }).click()
  await p.getByText('Varna map saved for offline use').waitFor({ timeout: 30000 })
  console.log('ok: saved; in the phone\'s storage:', await p.evaluate(async () => { const r = await (await caches.open('averato-maps')).match('/maps/varna.pmtiles'); return r ? `${((await r.arrayBuffer()).byteLength / 1048576).toFixed(1)} MB` : 'nothing' }))
  // No connection: back to the map.
  await ctx.setOffline(true)
  const fromPhone = []
  p.on('response', (r) => { if (r.url().includes('/maps/')) fromPhone.push(`${r.url().split('/').pop()} ${r.status()} sw=${r.fromServiceWorker()}`) })
  await p.getByRole('button', { name: /Chats/ }).click(); await p.getByRole('button', { name: /Map/ }).click()
  await p.waitForTimeout(5000)
  console.log('offline: map requests', fromPhone.length, fromPhone.slice(0, 3), '| tiles drawn:', await p.locator('.leaflet-tile-container canvas, canvas.leaflet-tile').count())
  await p.screenshot({ path: require('os').tmpdir() + '/averato-offline-map.png' })
  console.log('problems:', problems.length ? problems : 'none')
  await b.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
