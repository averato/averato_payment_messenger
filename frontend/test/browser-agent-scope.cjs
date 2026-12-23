// Group scopes (plan C2): what an agent reads and whether it may answer, chosen by
// its owner, shown to everyone, enforced by the owner's phone.
// (Based on:) An agent in a group chat and a group call (docs/AGENT_PEER_PROTOCOL.md
// 2.1), the eagent team's demo: Ana pairs her agent and adds it to a group
// with Boris; Boris asks it, it answers for both; it proposes, only Ana can
// decide, both see the decision; in a call Ana lets it listen, Boris sees it
// and stops it; the agent heard both of them (audio only to its computer).
const fs = require('fs'), path = require('path')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const SIM = fs.readFileSync(process.env.SIM ?? path.join(__dirname, 'agent-peer-sim.js'), 'utf8')
// PQ=1: the agent speaks protocol 2.2 (the post-quantum layer, also on the audio channel).
let CRYPTO = ''
if (process.env.PQ === '1') {
  const os = require('os'), { execFileSync } = require('child_process'), out = path.join(os.tmpdir(), `sim-crypto-${process.pid}.js`)
  execFileSync(path.join(__dirname, '..', 'node_modules', '.bin', 'rolldown'), [path.join(__dirname, 'sim-crypto-entry.js'), '--format', 'iife', '--file', out], { stdio: 'ignore' })
  CRYPTO = `<script>${fs.readFileSync(out, 'utf8')}</script>`; fs.unlinkSync(out)
}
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
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`
  const [bA, bB, bC] = await Promise.all([0, 1, 2].map((i) => chromium.launch({ headless: true,
    args: i === 2 ? ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'] : fake })))
  const A = await (await bA.newContext({ viewport: { width: 390, height: 900 } })).newPage()
  const B = await (await bB.newContext({ viewport: { width: 390, height: 900 } })).newPage()
  const problems = []
  for (const p of [A, B]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(B, ub)
  await A.getByPlaceholder('Their username').fill(ub); await A.getByRole('button', { name: 'Add', exact: true }).click()
  await B.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await A.locator('.item', { hasText: 'boris' }).locator('.dot-online').waitFor({ timeout: 30000 })
  await A.getByRole('button', { name: /AI agent/ }).click()
  await A.getByRole('button', { name: 'On my computer' }).click()
  await A.getByPlaceholder('Name in your chats').fill('P-301')
  await A.getByRole('button', { name: 'Make a pairing code' }).click()
  const code = (await A.locator('.pairing-code').textContent({ timeout: 10000 })).trim()
  const comp = await (await bC.newContext()).newPage()
  await comp.route(URL + '/agent-sim', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><title>agent</title><script>${SIM}</script>` }))
  await comp.goto(URL + '/agent-sim')
  await comp.evaluate(async ({ code, RV }) => { window.agent = await window.startAgent({ code, rvUrl: RV, name: 'P-301' }) }, { code, RV })
  await A.getByText('● online').waitFor({ timeout: 30000 })
  await A.locator('.thread__head button').first().click()
  await A.getByRole('button', { name: /New group/ }).click()
  await A.getByPlaceholder('Group name').fill('Reactor room')
  await A.locator('label', { hasText: 'boris' }).locator('input').check()
  await A.getByRole('button', { name: 'Create' }).click()
  await B.locator('.item', { hasText: 'Reactor room' }).waitFor({ timeout: 30000 })
  // Ana adds her agent: it reads only messages that mention it, and may answer.
  await A.locator('.thread__head .grow').click()
  await A.getByRole('button', { name: /Add my agent/ }).click()
  await A.getByText('It reads only messages that mention its name').click()
  await A.getByRole('button', { name: /\+ 🤖 P-301/ }).click()
  await B.locator('.item', { hasText: 'Reactor room' }).click()
  await B.getByText(/P-301 joined, added by ana/).waitFor({ timeout: 30000 })
  console.log('Boris sees:', await B.locator('.sysline', { hasText: 'P-301 joined' }).innerText())
  const heard = () => comp.evaluate(() => window.agent.log.filter((l) => l.startsWith('message:')))
  await say(B, 'Coffee later?')
  await say(B, 'P-301, what is the pump state?')
  await A.getByText('boris, on my computer: P-301, what is the pump state?').waitFor({ timeout: 30000 })
  const h1 = await heard()
  console.log('the agent received:', h1)
  if (h1.some((l) => l.includes('Coffee'))) problems.push('it read a message that did not mention it')
  // Ana makes it read only: it still receives what mentions it, but says nothing in the group.
  await A.locator('.thread__head .grow').click()
  await A.getByRole('button', { name: 'Make it read only' }).click()
  await B.getByText(/changed what P-301 may do/).waitFor({ timeout: 30000 })
  console.log('Boris sees:', await B.locator('.sysline', { hasText: 'changed what' }).innerText())
  await A.waitForTimeout(1500)
  await say(B, 'P-301, are you still there?')
  await comp.waitForFunction(() => window.agent.log.some((l) => l.includes('are you still there')), null, { timeout: 30000 })
  await A.waitForTimeout(4000)
  const answered = await B.getByText(/on my computer: P-301, are you still there/).count()
  console.log('read only: the agent received it; its answer in the group:', answered)
  if (answered) problems.push('a read-only agent answered in the group')
  console.log('problems:', problems.length ? problems : 'none')
  await Promise.all([bA, bB, bC].map((b) => b.close()))
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
