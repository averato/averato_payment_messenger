// An agent on the person's own computer (docs/AGENT_PEER_PROTOCOL.md): paired
// with a code, talking over a data channel; messages wait while it is away.
const fs = require('fs'), path = require('path')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const SIM = fs.readFileSync(process.env.SIM ?? path.join(__dirname, 'agent-peer-sim.js'), 'utf8')
const RV = URL.replace(/^http/, 'ws') + '/ws/rv'
// "The computer": its own browser; Chrome's local-network check (browsers only) is off for its made-up page.
let computerBrowser = null
async function startComputer(_b, code) {
  computerBrowser ??= await chromium.launch({ headless: true, args: ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'] })
  const p = await (await computerBrowser.newContext()).newPage()
  await p.route(URL + '/agent-sim', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><title>agent</title><script>${SIM}</script>` }))
  await p.goto(URL + '/agent-sim')
  await p.evaluate(async ({ code, RV }) => { window.agent = await window.startAgent({ code, rvUrl: RV }) }, { code, RV })
  return p
}
;(async () => {
  const b = await chromium.launch({ headless: true })
  const phone = await (await b.newContext({ viewport: { width: 390, height: 900 } })).newPage()
  const problems = []
  phone.on('pageerror', (e) => problems.push(e.message))
  await phone.goto(URL)
  await phone.getByRole('button', { name: 'Create my account' }).click()
  await phone.getByPlaceholder('Username').fill(`peer${Date.now() % 100000}`); await phone.getByPlaceholder('Your name, as contacts see it').fill('Ivan')
  await phone.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await phone.keyboard.type('246810'); await phone.keyboard.press('Enter'); await phone.waitForTimeout(300) }
  await phone.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
  // On my computer: a pairing code.
  await phone.getByRole('button', { name: /AI agent/ }).click()
  await phone.getByRole('button', { name: 'On my computer' }).click()
  await phone.getByPlaceholder('Name in your chats').fill('Home agent')
  await phone.getByRole('button', { name: 'Make a pairing code' }).click()
  const code = (await phone.locator('.pairing-code').textContent({ timeout: 10000 })).trim()
  console.log('pairing code:', code.replace(/^(AV2-.{4}).*/, '$1-…'), `(${code.replace(/AV2-|-/g, '').length} characters)`)
  // The agent on "the computer" gets the code.
  let computer = await startComputer(b, code)
  await phone.getByText('● online').waitFor({ timeout: 30000 })
  console.log('ok: paired and linked; header:', (await phone.locator('.thread__head .faint').innerText()).trim())
  await phone.getByPlaceholder('Message').fill('Summarise my notes'); await phone.keyboard.press('Enter')
  await phone.getByText('On my computer: Summarise my notes').waitFor({ timeout: 20000 })
  await phone.locator('.bubble.out', { hasText: 'Summarise my notes' }).getByText('✓').waitFor({ timeout: 10000 })
  await phone.getByText(/\(later\) Done thinking about "Summarise my notes"/).waitFor({ timeout: 20000 })
  console.log('ok: delivered (✓), answered at once and later; agent title shown:', (await phone.locator('.thread__head b').textContent()).trim())
  // The computer goes away: the message waits on the phone.
  await computer.close()
  await phone.waitForTimeout(1500)
  await phone.getByPlaceholder('Message').fill('Are you there?'); await phone.keyboard.press('Enter')
  await phone.waitForTimeout(2000)
  const waiting = await phone.locator('.bubble.out', { hasText: 'Are you there?' }).innerText()
  console.log('agent away; the message on the phone:', waiting.replace(/\s+/g, ' '))
  // Back: linked again, the waiting message goes.
  computer = await startComputer(b, code)
  await phone.getByText('On my computer: Are you there?').waitFor({ timeout: 45000 })
  console.log('ok: the agent came back; the waiting message was delivered and answered')
  console.log('problems:', problems.length ? problems : 'none')
  await b.close(); await computerBrowser?.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
