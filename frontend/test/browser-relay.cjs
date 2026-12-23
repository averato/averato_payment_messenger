// My own relay (O-3, plan C4): both people set their own TURN server under Me,
// with "Only through my relay"; they add each other and talk: possible only
// through the relay (no direct path is even tried). Needs a TURN server at TURN
// (default turn:127.0.0.1:3490, user test, password test-only-pass).
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const TURN = process.env.TURN ?? 'turn:127.0.0.1:3490?transport=udp'
const PIN = '246810'
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name); await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
async function relay(p, password) {
  await p.getByRole('button', { name: /Me/ }).click()
  await p.locator('.my-relay summary').click()
  await p.getByPlaceholder('turns:relay.example.org:5349').fill(TURN)
  await p.getByPlaceholder('User name').fill('test')
  await p.locator('.my-relay input[type=password]').fill(password)
  await p.locator('.my-relay input[type=checkbox]').check()
  await p.locator('.my-relay').getByRole('button', { name: 'Save' }).click()
  await p.locator('.my-relay').getByText('Saved').waitFor()
  console.log('relay set:', (await p.locator('.my-relay summary').innerText()).trim())
  await p.getByRole('button', { name: /Chats/ }).click()
}
;(async () => {
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`
  const b = await chromium.launch({ headless: true })
  const [A, B] = await Promise.all([0, 1].map(async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 900 } })
    // Every connection's options, and the kind of path it finally used.
    await c.addInitScript(() => {
      const Orig = window.RTCPeerConnection
      window.__pcs = []
      window.RTCPeerConnection = function (cfg, ...rest) { const pc = new Orig(cfg, ...rest); window.__pcs.push({ cfg, pc }); return pc }
      window.RTCPeerConnection.prototype = Orig.prototype
    })
    return c.newPage()
  }))
  const problems = []
  for (const p of [A, B]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(B, ub)
  await relay(A, 'test-only-pass'); await relay(B, 'test-only-pass')
  await A.getByPlaceholder('Their username').fill(ub); await A.getByRole('button', { name: 'Add', exact: true }).click()
  await B.getByRole('button', { name: 'Accept' }).click({ timeout: 30000 })
  await A.locator('.item', { hasText: 'boris' }).locator('.dot-online').waitFor({ timeout: 45000 })
  console.log('ok: online, through the relay only')
  await A.locator('.item', { hasText: 'boris' }).click(); await B.locator('.item', { hasText: 'ana' }).click()
  await A.getByPlaceholder('Message').fill('Through my own relay'); await A.keyboard.press('Enter')
  await B.getByText('Through my own relay').waitFor({ timeout: 30000 })
  console.log('ok: a message through the relay')
  const paths = await A.evaluate(async () => Promise.all(window.__pcs.map(async ({ cfg, pc }) => {
    let used = null
    try { const st = await pc.getStats(); st.forEach((r) => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') { const l = st.get(r.localCandidateId); used = l?.candidateType } }) } catch { /* closed */ }
    return { policy: cfg?.iceTransportPolicy ?? 'all', servers: (cfg?.iceServers ?? []).map((x) => [].concat(x.urls).join(',')).join(' '), state: pc.connectionState, used }
  })))
  console.log('connections on Ana\'s phone:', JSON.stringify(paths))
  if (!paths.some((x) => x.state === 'connected' && x.used === 'relay') || paths.some((x) => x.state === 'connected' && x.used !== 'relay')) problems.push('not through the relay')
  console.log('problems:', problems.length ? problems : 'none')
  await b.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
