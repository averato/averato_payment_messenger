// Several meeting points (strict decentralization): Boris can't reach this site's
// meeting point at all, only a standalone one (APM_MODE=rv) that Ana also uses.
// They still add each other, see each other online and talk; nothing is lost or
// doubled. Needs a standalone meeting point (APM_MODE=rv) behind a TLS front on 127.0.0.1:$MP_PORT (default 18796)
// answering for the name meeting-point.test (the browser maps it; test certificate).
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
// The app allows only secure meeting points (wss:, as real ones are); the test's
// standalone one listens on plain ws locally, so the browser forwards to it.
// The app allows only secure meeting points (wss:, as real ones are): the test's
// standalone one sits behind a TLS front with a test certificate, at a test name
// the browser maps to this machine (MP_PORT, default 18796).
const MP_PORT = process.env.MP_PORT ?? '18796'
const MP = `wss://meeting-point.test:${MP_PORT}/ws/rv`
const PIN = '246810'
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
;(async () => {
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`
  const b = await chromium.launch({ headless: true, args: [`--host-resolver-rules=MAP meeting-point.test 127.0.0.1`, '--ignore-certificate-errors'] })
  const ctx = async (blockHome) => {
    const c = await b.newContext({ viewport: { width: 390, height: 900 } })
    await c.addInitScript((mp) => { try { localStorage.setItem('apm-meeting-points', JSON.stringify([mp])) } catch { /* */ } }, MP)
    const p = await c.newPage()

    const used = new Set()
    p.on('websocket', (ws) => used.add(ws.url().replace(/\?.*$/, '')))
    p.on('console', (m) => { if (/Content Security Policy|Refused to connect/.test(m.text())) used.add('CSP: ' + m.text().slice(0, 80)) })
    if (blockHome) await p.routeWebSocket((u) => u.href.startsWith(URL.replace(/^http/, 'ws')) && u.pathname === '/ws/rv', (ws) => ws.close({ code: 1008, reason: 'blocked in this test' }))
    global.__used = global.__used ?? []; global.__used.push(used)
    return { p, used }
  }
  const { p: A, used: usedA } = await ctx(false)
  const { p: B, used: usedB } = await ctx(true)
  const problems = []
  for (const p of [A, B]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(B, ub)
  await A.getByPlaceholder('Their username').fill(ub); await A.getByRole('button', { name: 'Add', exact: true }).click()
  await B.getByRole('button', { name: 'Accept' }).click({ timeout: 45000 })
  console.log('ok: the contact request reached Boris (through the standalone meeting point)')
  await A.locator('.item', { hasText: 'boris' }).locator('.dot-online').waitFor({ timeout: 45000 })
  console.log('ok: Ana sees Boris online')
  await A.locator('.item', { hasText: 'boris' }).click(); await B.locator('.item', { hasText: 'ana' }).click()
  for (const [p, q, text] of [[A, B, 'Through the other meeting point'], [B, A, 'Got it, and back']]) {
    await p.getByPlaceholder('Message').fill(text); await p.keyboard.press('Enter')
    await q.getByText(text).waitFor({ timeout: 45000 })
  }
  const copies = await B.getByText('Through the other meeting point').count()
  console.log('ok: messages both ways; copies of the first on Boris\'s phone:', copies)
  console.log('Ana\'s meeting points:', [...usedA].filter((u) => u.endsWith('/ws/rv')))
  console.log('Boris\'s meeting points tried:', [...usedB].filter((u) => u.endsWith('/ws/rv')), '(this site\'s refused)')
  if (copies !== 1) problems.push('a doubled message')
  console.log('problems:', problems.length ? problems : 'none')
  await b.close()
})().catch((e) => {
  console.log('FAILED', e.message.split('\n')[0])
  ;(global.__used ?? []).forEach((u, i) => console.log(i ? 'Boris' : 'Ana', 'sockets:', [...u]))
  process.exit(1)
})
