// Consent in a call (O-2): someone who joins pauses the agent until they agree.
// An agent in a group chat and a group call (docs/AGENT_PEER_PROTOCOL.md
// 2.1), the eagent team's demo: Ana pairs her agent and adds it to a group
// with Boris; Boris asks it, it answers for both; it proposes, only Ana can
// decide, both see the decision; in a call Ana lets it listen, Boris sees it
// and stops it; the agent heard both of them (audio only to its computer).
const fs = require('fs'), path = require('path')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const SIM = fs.readFileSync(process.env.SIM ?? path.join(__dirname, 'agent-peer-sim.js'), 'utf8')
const RV = URL.replace(/^http/, 'ws') + '/ws/rv'
const PIN = '246810'
const fake = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required']
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
const say = async (p, text) => { await p.locator('.thread__compose input').fill(text); await p.keyboard.press('Enter') }

;(async () => {
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`, uc = `cleo${tag}`
  const bs = await Promise.all([0, 1, 2, 3].map((i) => chromium.launch({ headless: true,
    args: i === 3 ? ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'] : fake })))
  const [A, B, C] = await Promise.all(bs.slice(0, 3).map(async (b) => (await b.newContext({ viewport: { width: 390, height: 900 }, permissions: ['camera', 'microphone'] })).newPage()))
  const problems = []
  for (const p of [A, B, C]) p.on('pageerror', (e) => problems.push(e.message))
  global.__pages = { A, B, C }
  await signUp(A, ua); await signUp(B, ub); await signUp(C, uc)
  for (const [x, y, uy] of [[A, B, ub], [A, C, uc]]) {
    await x.getByPlaceholder('Their username').fill(uy); await x.getByRole('button', { name: 'Add', exact: true }).click()
    await y.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
    await x.locator('.item', { hasText: uy.replace(/\d+$/, '') }).locator('.dot-online').waitFor({ timeout: 30000 })
  }
  await A.getByRole('button', { name: /AI agent/ }).click()
  await A.getByRole('button', { name: 'On my computer' }).click()
  await A.getByPlaceholder('Name in your chats').fill('P-301')
  await A.getByRole('button', { name: 'Make a pairing code' }).click()
  const code = (await A.locator('.pairing-code').textContent({ timeout: 10000 })).trim()
  const comp = await (await bs[3].newContext()).newPage()
  await comp.route(URL + '/agent-sim', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><title>agent</title><script>${SIM}</script>` }))
  await comp.goto(URL + '/agent-sim')
  await comp.evaluate(async ({ code, RV }) => { window.agent = await window.startAgent({ code, rvUrl: RV, name: 'P-301' }) }, { code, RV })
  await A.getByText('● online').waitFor({ timeout: 30000 })
  await A.locator('.thread__head button').first().click()
  await A.getByRole('button', { name: /New group/ }).click()
  await A.getByPlaceholder('Group name').fill('Reactor room')
  for (const n of ['boris', 'cleo']) await A.locator('label', { hasText: n }).locator('input').check()
  await A.getByRole('button', { name: 'Create' }).click()
  for (const p of [B, C]) await p.locator('.item', { hasText: 'Reactor room' }).waitFor({ timeout: 30000 })
  await A.locator('.thread__head .grow').click()
  await A.getByRole('button', { name: /Add my agent/ }).click()
  await A.getByRole('button', { name: /\+ 🤖 P-301/ }).click()
  await A.waitForTimeout(3000)
  // Ana and Boris in the call; Boris allows.
  await A.getByRole('button', { name: 'Group call' }).click()
  await B.getByRole('button', { name: 'Join' }).click({ timeout: 30000 })
  for (const p of [A, B]) await p.getByText('2 in the call').waitFor({ timeout: 30000 })
  for (let i = 0; i < 30 && !(await A.locator('.gcall__name').allTextContents()).every((x) => !x.includes('…')); i++) await A.waitForTimeout(1000)
  await A.getByRole('button', { name: /Ask to let P-301 listen/ }).click()
  await B.getByRole('button', { name: 'Allow' }).click({ timeout: 20000 })
  await A.locator('.gcall__listening', { hasText: 'is listening' }).waitFor({ timeout: 20000 })
  await A.waitForTimeout(3000)
  console.log('listening with Ana and Boris:', await comp.evaluate(() => Object.values(window.agent.audio).map((x) => x.speaker.name)))
  // Cleo joins: the agent stops hearing until she agrees.
  await C.getByRole('button', { name: 'Join' }).click({ timeout: 30000 })
  for (const p of [A, B, C]) await p.getByText('3 in the call').waitFor({ timeout: 30000 })
  await C.getByRole('button', { name: 'Allow' }).waitFor({ timeout: 30000 })
  await A.locator('.gcall__listening', { hasText: 'is listening' }).waitFor({ state: 'detached', timeout: 20000 })
  const log1 = await comp.evaluate(() => window.agent.log.filter((l) => l.startsWith('listening')))
  const cleoBefore = await comp.evaluate(() => Object.values(window.agent.audio).some((x) => x.speaker.name === 'cleo'))
  console.log('Cleo joined: asked on her phone; on Ana\'s, it paused; agent log', log1, '| Cleo heard before agreeing:', cleoBefore)
  await C.getByRole('button', { name: 'Allow' }).click()
  for (const p of [A, B, C]) await p.locator('.gcall__listening', { hasText: 'is listening' }).waitFor({ timeout: 30000 })
  await A.waitForTimeout(4000)
  const speakers = await comp.evaluate(() => [...new Set(Object.values(window.agent.audio).filter((x) => !x.ended).map((x) => x.speaker.name))])
  console.log('after Cleo allowed, the agent hears:', speakers)
  if (cleoBefore || !log1.includes('listening off (ana)') || !speakers.includes('cleo')) problems.push('newcomer consent')
  console.log('problems:', problems.length ? problems : 'none')
  await Promise.all(bs.map((b) => b.close()))
})().catch(async (e) => {
  console.log('FAILED', e.message.split('\n')[0])
  for (const [k, p] of Object.entries(global.__pages ?? {})) console.log(k, ':', (await p.locator('body').innerText().catch(() => '?')).replace(/\s+/g, ' ').slice(0, 300))
  process.exit(1)
})
