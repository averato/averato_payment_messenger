// Our own map and walking routes, in a real browser: the map drawn from
// /maps/bulgaria.pmtiles (no request to OpenStreetMap), a machine chosen, the
// way on foot from OSRM drawn and timed, no policy violations.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
;(async () => {
  const b = await chromium.launch({ headless: true })
  const ctx = await b.newContext({ viewport: { width: 390, height: 800 }, geolocation: { latitude: 43.2235, longitude: 27.8950 }, permissions: ['geolocation'] })
  const p = await ctx.newPage()
  const seen = { own: 0, osm: 0, route: [] }, problems = []
  p.on('response', (r) => {
    const u = r.url()
    if (u.includes('/maps/bulgaria.pmtiles')) seen.own++
    if (u.includes('tile.openstreetmap.org')) seen.osm++
    if (u.includes('/api/route/')) seen.route.push(r.status())
  })
  p.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|Refused/.test(m.text())) problems.push(m.text().slice(0, 140)) })
  p.on('pageerror', (e) => problems.push(e.message))
  await p.goto(URL)
  await p.getByRole('button', { name: 'Create my account' }).click()
  await p.getByPlaceholder('Username').fill(`walker${Date.now() % 100000}`)
  await p.getByPlaceholder('Your name, as contacts see it').fill('Walker')
  await p.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await p.keyboard.type('246810'); await p.keyboard.press('Enter'); await p.waitForTimeout(300) }
  await p.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
  await p.getByRole('button', { name: /Map/ }).click()
  await p.waitForTimeout(4000)
  await p.getByRole('button', { name: /GeoGame machines/ }).click()
  await p.waitForTimeout(2500)
  await p.locator('.mk.real').last().dispatchEvent('click')
  await p.getByText(/on foot/).waitFor({ timeout: 20000 })
  await p.waitForTimeout(2000)
  console.log('panel:', (await p.locator('.map__panel').innerText()).replace(/\s+/g, ' '))
  console.log('route drawn on the map:', await p.locator('path.leaflet-interactive').count() > 0)
  console.log('own map requests:', seen.own, '| OpenStreetMap tile requests:', seen.osm, '| route answers:', seen.route.join(','))
  console.log('map canvas tiles drawn:', await p.locator('.leaflet-tile-container canvas, canvas.leaflet-tile').count())
  console.log('problems:', problems.length ? problems : 'none')
  await p.screenshot({ path: require('os').tmpdir() + '/averato-route.png' })
  await b.close()
  process.exit(seen.osm === 0 && seen.own > 0 && problems.length === 0 ? 0 : 1)
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
