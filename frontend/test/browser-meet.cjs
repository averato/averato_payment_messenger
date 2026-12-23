// Meeting at a machine, and friends at the same machine.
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
;(async () => {
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`
  const bA = await chromium.launch({ headless: true }), bB = await chromium.launch({ headless: true })
  const ctxA = await bA.newContext({ viewport: { width: 420, height: 950 }, geolocation: { latitude: 43.20, longitude: 27.90 }, permissions: ['geolocation'] })
  const ctxB = await bB.newContext({ viewport: { width: 420, height: 950 }, geolocation: { latitude: 43.22, longitude: 27.93 }, permissions: ['geolocation'] })
  const A = await ctxA.newPage(), B = await ctxB.newPage()
  const problems = []
  for (const p of [A, B]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(B, ub)
  await A.getByPlaceholder('Their username').fill(ub); await A.getByRole('button', { name: 'Add', exact: true }).click()
  await B.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await A.locator('.item', { hasText: 'boris' }).locator('.dot-online').waitFor({ timeout: 30000 })
  // A real machine to meet at.
  const m = await A.evaluate(async () => {
    const tok = JSON.parse(await new Promise((r) => { const q = indexedDB.open('averato-messenger'); q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').get('device'); g.onsuccess = () => r(JSON.stringify(g.result)) } })).token
    return (await (await fetch('/api/map/machines', { headers: { Authorization: `Bearer ${tok}` } })).json()).machines.find((x) => !x.simulated && x.lat)
  })
  console.log('machine:', m.name, m.lat, m.lng)
  // C. Ana: on the map, the machine, "Meet here" -> Boris.
  await A.getByRole('button', { name: /Map/ }).click()
  await A.getByRole('button', { name: /GeoGame machines/ }).click()
  await A.waitForTimeout(2500)
  await A.locator('.mk.real').nth(0).dispatchEvent('click')
  const chosen = (await A.locator('.map__panel b').first().textContent())
  await A.getByRole('button', { name: /Meet here/ }).click()
  await A.locator('.map__share').getByRole('button', { name: 'boris' }).click()
  await A.getByText(/Sent to boris/).waitFor({ timeout: 10000 })
  await B.locator('.item', { hasText: 'ana' }).first().click()
  await B.getByText(/meet me at/).waitFor({ timeout: 30000 })
  console.log('C. on Boris\'s phone:', (await B.locator('.bubble', { hasText: 'meet me at' }).innerText()).replace(/\s+/g, ' '), '| Ana chose:', chosen)
  await B.getByRole('button', { name: /Show the way/ }).click()
  await B.getByText(/on foot/).waitFor({ timeout: 30000 })
  console.log('   Boris\'s map:', (await B.locator('.map__panel').innerText()).replace(/\s+/g, ' ').slice(0, 90))
  // D. Both at the machine; Boris shares his location with Ana; Ana's map is open.
  await ctxA.setGeolocation({ latitude: m.lat + 0.0003, longitude: m.lng })
  await ctxB.setGeolocation({ latitude: m.lat - 0.0003, longitude: m.lng })
  await B.getByRole('button', { name: /Share my location/ }).click()
  await B.locator('label', { hasText: 'ana' }).locator('input').check()
  await B.getByRole('button', { name: '15 min' }).click()
  await A.getByRole('button', { name: /Chats/ }).click(); await A.getByRole('button', { name: /Map/ }).click()
  const note = A.locator('.note')
  await note.waitFor({ timeout: 60000 })
  console.log('D. on Ana\'s phone:', (await note.innerText()).replace('✕', '').trim())
  console.log('problems:', problems.length ? problems : 'none')
  await bA.close(); await bB.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
