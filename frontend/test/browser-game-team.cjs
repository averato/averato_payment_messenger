// Needs the test GeoGame (deploy/staging.yml) and APM_GAME_URL=http://127.0.0.1:8107.
// GeoGame with a messenger group as the team: a check-in and a relay code
// reach the group, posted by the player's phone.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106', GAME = process.env.GAME_URL ?? 'http://127.0.0.1:8107'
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
  const A = await (await bA.newContext({ viewport: { width: 420, height: 950 }, bypassCSP: true })).newPage()
  const B = await (await bB.newContext({ viewport: { width: 420, height: 950 } })).newPage()
  const problems = []
  for (const p of [A, B]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(B, ub)
  await B.getByPlaceholder('Their username').fill(ua); await B.getByRole('button', { name: 'Add', exact: true }).click()
  await A.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await B.locator('.item', { hasText: 'ana' }).locator('.dot-online').waitFor({ timeout: 30000 })
  await B.getByRole('button', { name: /New group/ }).click(); await B.getByPlaceholder('Group name').fill('Hikers')
  await B.locator('label', { hasText: 'ana' }).locator('input').check(); await B.getByRole('button', { name: 'Create' }).click()
  await A.locator('.item', { hasText: 'Hikers' }).click({ timeout: 30000 })
  await B.getByText(/created the group Hikers/).waitFor()
  // Ana plays GeoGame with the group as her team.
  await A.getByRole('button', { name: 'Play GeoGame as a team' }).click()
  console.log('team picked in the game screen:', await A.locator('.game__head select option:checked').textContent())
  const game = A.frameLocator('iframe[title="Averato GeoGame"]')
  await game.getByRole('button', { name: 'Start playing' }).waitFor({ timeout: 30000 })
  await game.locator('input').first().fill(`Ana${tag % 1000}`)
  await game.getByRole('button', { name: 'Start playing' }).click()
  await A.waitForTimeout(2000)
  const frame = A.frames().find((f) => f.url().startsWith(GAME))
  await frame.goto(`${GAME}/machines/sim-cathedral`)
  await game.getByRole('button', { name: 'Check in' }).click({ timeout: 20000 })
  await B.getByText(/checked in at/).waitFor({ timeout: 45000 })
  console.log('on Boris\'s phone, in Hikers:', (await B.locator('.bubble', { hasText: 'checked in at' }).innerText()).replace(/\s+/g, ' '))
  // A relay: two machines, started at the first (checked in): its code goes to the team.
  await frame.evaluate(async () => {
    const h = { 'Content-Type': 'application/json', 'X-Guest-Id': localStorage.getItem('gg-guest') }
    const r = await (await fetch('/api/relays', { method: 'POST', headers: h, body: JSON.stringify({ name: 'Cathedral run', machines: ['sim-cathedral', 'sim-station'] }) })).json()
    await fetch(`/api/relays/${r.id ?? r.relay?.id}/start`, { method: 'POST', headers: h, body: '{}' })
  })
  await frame.goto(`${GAME}/relays`)
  await B.getByText(/passes the relay code/).waitFor({ timeout: 45000 })
  console.log('on Boris\'s phone:', (await B.locator('.bubble', { hasText: 'passes the relay code' }).innerText()).replace(/\s+/g, ' '))
  console.log('problems:', problems.length ? problems : 'none')
  await bA.close(); await bB.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
