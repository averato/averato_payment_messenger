// Needs the test GeoGame (deploy/staging.yml: geogame, geogame-web on :8107)
// and the test messenger started with APM_GAME_URL=http://127.0.0.1:8107.
// Signing in to GeoGame (inside the messenger) with the messenger's Averato
// account: the same AVER account gets the game's rewards.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PIN = '246810'
;(async () => {
  const b = await chromium.launch({ headless: true })
  // The test city's messenger allows only geogame.averato.com in frames; the test GeoGame runs on this machine.
  const ctx = await b.newContext({ viewport: { width: 420, height: 950 }, bypassCSP: true, geolocation: { latitude: 43.2048, longitude: 27.9105 }, permissions: ['geolocation'] })
  const p = await ctx.newPage()
  const problems = []
  p.on('pageerror', (e) => problems.push(e.message))
  await p.goto(URL)
  await p.getByRole('button', { name: 'Create my account' }).click()
  const user = `player${Date.now() % 100000}`
  await p.getByPlaceholder('Username').fill(user); await p.getByPlaceholder('Your name, as contacts see it').fill('Player')
  await p.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await p.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await p.keyboard.type(PIN); await p.keyboard.press('Enter'); await p.waitForTimeout(300) }
  await p.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
  await p.getByRole('button', { name: /AVER/ }).click()
  await p.getByPlaceholder('Your full name').fill('Ivana Game Testova')
  await p.getByRole('button', { name: 'Open my AVER account' }).click()
  await p.getByText('Your AVER id, to be paid').waitFor({ timeout: 30000 })
  const myAver = (await p.locator('.mono').first().textContent()).trim()
  console.log('messenger AVER account:', myAver)
  // GeoGame from the map.
  await p.getByRole('button', { name: /Map/ }).click()
  await p.getByRole('button', { name: /GeoGame machines/ }).click()
  await p.getByRole('button', { name: 'Play GeoGame' }).click()
  const game = p.frameLocator('iframe[title="Averato GeoGame"]')
  await game.getByRole('button', { name: 'Sign in with my Averato Messenger account' }).click({ timeout: 30000 })
  await p.getByText('GeoGame asks to sign you in with your Averato account').waitFor({ timeout: 15000 })
  await p.locator('.game__ask').getByRole('button', { name: 'Allow' }).click()
  await p.getByText('Check and sign').waitFor({ timeout: 20000 })
  console.log('the text shown to sign:', (await p.locator('pre.signtext').textContent()).split('\n').slice(0, 4).join(' | '))
  await p.getByRole('button', { name: 'Sign', exact: true }).click()
  // GeoGame shows the same join form to a guest, so joining before the
  // messenger's session has reached it makes a guest player and orphans the
  // person's Averato account. Wait for the session to be there.
  const frame = () => p.frames().find((f) => f.url().startsWith('http://127.0.0.1:8107'))
  let got = null
  for (let i = 0; i < 40; i++) {
    got = await frame().evaluate(() => localStorage.getItem('gg-session')).catch(() => null)
    if (got) break
    await p.waitForTimeout(500)
  }
  if (!got) throw new Error('GeoGame never received the session from the messenger')
  console.log('GeoGame has the messenger\'s session')

  // In GeoGame: signed in, choose a nickname.
  await game.getByRole('button', { name: 'Start playing' }).waitFor({ timeout: 30000 })
  await game.getByLabel(/Nickname/).fill(`Ivana${Date.now() % 1000}`)
  // The home district comes from GeoGame's own config, so it must have arrived:
  // joining without one is refused (gg_players:join -> unknown_district), and
  // then there is no player and no AVER link to check.
  const district = game.locator('select').first()
  for (let i = 0; i < 20 && !(await district.inputValue()); i++) await p.waitForTimeout(500)
  const chosen = await district.inputValue()
  if (!chosen) throw new Error('GeoGame never offered a home district')
  console.log('home district:', chosen)
  const start = game.getByRole('button', { name: 'Start playing' })
  for (let i = 0; i < 20 && await start.isDisabled(); i++) await p.waitForTimeout(250)
  const joinCall = p.waitForResponse((r) => r.url().includes('8107/api/me') && r.request().method() === 'POST', { timeout: 20000 })
  await start.click()
  const made = await (await joinCall).json().catch(() => ({}))
  console.log('joined as:', made.id)
  if (!String(made.id ?? '').startsWith('aver:')) throw new Error(`joined as ${made.id}, not with the messenger's Averato account`)
  // GeoGame shows its own refusal in the form; say it rather than timing out blind.
  const bad = game.locator('.callout.bad')
  if (await bad.count()) console.log('GeoGame refused:', (await bad.innerText()).trim())
  const gf = () => p.frames().find((f) => f.url().startsWith('http://127.0.0.1:8107'))
  let joined = false
  for (let i = 0; i < 20; i++) {
    const me = await gf().evaluate(async () => (await fetch('/api/me', { headers: { 'X-GG-Session': localStorage.getItem('gg-session') } })).json()).catch(() => ({}))
    if (me.joined) { joined = true; console.log('joined GeoGame as', me.player?.nickname, '| player id:', me.player?.id); break }
    await p.waitForTimeout(1000)
  }
  if (!joined) {
    // Say why, instead of leaving the next person to guess: ask GeoGame itself.
    const why = await gf().evaluate(async (d) => {
      const s = localStorage.getItem('gg-session')
      const r = await fetch('/api/me', { method: 'POST', headers: { 'X-GG-Session': s, 'Content-Type': 'application/json' },
                                           body: JSON.stringify({ nickname: 'Diag' + Math.floor(Math.random() * 1000), home_district: d }) })
      return { status: r.status, body: (await r.text()).slice(0, 200), session: s ? 'present' : 'missing' }
    }, chosen)
    throw new Error(`GeoGame did not take the player: POST /api/me -> ${why.status} ${why.body} (session ${why.session})`)
  }
  const aver = await p.frames().find((f) => f.url().startsWith('http://127.0.0.1:8107')).evaluate(async () =>
    (await fetch('/api/me/aver', { headers: { 'X-GG-Session': localStorage.getItem('gg-session') } })).json())
  console.log('GeoGame /api/me/aver:', JSON.stringify(aver).slice(0, 300))
  console.log('GeoGame: eligible for AVER:', aver.eligible, '| linked to:', aver.link?.participant_id, aver.link?.display_name)
  const same = aver.link?.participant_id === myAver
  console.log('same AVER account as the messenger:', same)
  if (!same) throw new Error(`the game's AVER account is not the messenger's (${aver.link?.participant_id} vs ${myAver}): ${JSON.stringify(aver).slice(0, 200)}`)
  const strip = await game.locator('.demo-strip').count()
  console.log('guest strip gone in GeoGame:', strip === 0)
  console.log('problems:', problems.length ? problems : 'none')
  await b.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
