// Protocol 2.2: an agent on a person's computer proves its network membership on
// this very connection, and the channel gets a post-quantum layer (ML-KEM-768).
// 1) a member, vouched for by an issuer the site accepts: "🔒 PQ" and "✓ Agent
//    network member · Charter v1 · operator …"; messages flow sealed;
// 2) an agent vouched for by an issuer the site doesn't accept: a warning.
const fs = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const RV = URL.replace(/^http/, 'ws') + '/ws/rv'
const SIM = fs.readFileSync(path.join(__dirname, 'agent-peer-sim.js'), 'utf8')
// The test agent's crypto (the post-quantum layer, a hybrid signer, the fixture bundle), bundled for a plain page.
const out = path.join(os.tmpdir(), `sim-crypto-${process.pid}.js`)
execFileSync(path.join(__dirname, '..', 'node_modules', '.bin', 'rolldown'), [path.join(__dirname, 'sim-crypto-entry.js'), '--format', 'iife', '--file', out], { stdio: 'ignore' })
const CRYPTO = fs.readFileSync(out, 'utf8'); fs.unlinkSync(out)

async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name); await page.getByPlaceholder('Your name, as contacts see it').fill('Ana')
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type('246810'); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
async function pair(phone, name) {
  await phone.getByRole('button', { name: /AI agent/ }).click()
  await phone.getByRole('button', { name: 'On my computer' }).click()
  await phone.getByPlaceholder('Name in your chats').fill(name)
  await phone.getByRole('button', { name: 'Make a pairing code' }).click()
  return (await phone.locator('.pairing-code').textContent({ timeout: 10000 })).trim()
}
;(async () => {
  const b = await chromium.launch({ headless: true })
  const cb = await chromium.launch({ headless: true, args: ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'] })
  const phone = await (await b.newContext({ viewport: { width: 390, height: 900 } })).newPage()
  const problems = []
  phone.on('pageerror', (e) => problems.push(e.message))
  const computer = async (code, issuer, approvers = []) => {
    const p = await (await cb.newContext()).newPage()
    await p.route(URL + '/agent-sim', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><title>agent</title><script>${CRYPTO}</script><script>${SIM}</script>` }))
    await p.goto(URL + '/agent-sim')
    await p.evaluate(async ({ code, RV, issuer, approvers }) => {
      const C = window.simCrypto
      const f = await C.bundle({ issuer, approvers })
      window.agent = await window.startAgent({ code, rvUrl: RV, name: 'P-301', pq: C.pq, membership: { bundle: f.bundle, sign: C.signer(f.agent),
        check: C.checkItem, hash: async (o) => C.sha256Hex(new TextEncoder().encode(C.jcs(o))) } })
    }, { code, RV, issuer, approvers })
    return p
  }
  await signUp(phone, `pq${Date.now() % 100000}`)
  // My agent-network id (my account's hybrid key), as an operator would list it in a grant.
  await phone.getByRole('button', { name: /Me/ }).click()
  const myId = await phone.locator('.network-id .mono').getAttribute('data-id', { timeout: 20000 })
  console.log('my agent-network id:', myId.slice(0, 30) + '…')
  await phone.getByRole('button', { name: /Chats/ }).click()

  // 1) A member: post-quantum, and its membership shown.
  const c1 = await computer(await pair(phone, 'P-301'), 'test ledger', [myId])
  await phone.getByText('● online').waitFor({ timeout: 30000 })
  await phone.getByText('🔒 PQ').waitFor({ timeout: 15000 })
  await phone.locator('.membership').waitFor({ timeout: 15000 })
  console.log('header:', (await phone.locator('.thread__head .faint').innerText()).replace(/\s+/g, ' '))
  console.log('membership:', await phone.locator('.membership').innerText())
  await phone.getByPlaceholder('Message').fill('Pump state?'); await phone.keyboard.press('Enter')
  await phone.getByText('On my computer: Pump state?').waitFor({ timeout: 20000 })
  const agentLog = await c1.evaluate(() => ({ pq: window.agent.pq, log: window.agent.log.filter((l) => /pq|error|message/.test(l)) }))
  console.log('ok: answered over the sealed channel; the agent says:', agentLog)
  if (!agentLog.pq || !(await phone.locator('.membership.good').count())) problems.push('member not shown as admitted over PQ')
  // A signed, hash-bound proposal; I'm a listed approver; my decision is signed, and the agent checks it.
  await phone.getByPlaceholder('Message').fill('propose a fix'); await phone.keyboard.press('Enter')
  await phone.locator('.proposal').waitFor({ timeout: 20000 })
  console.log('the proposal card:', (await phone.locator('.proposal').innerText()).replace(/\s+/g, ' ').slice(0, 220))
  await phone.locator('.proposal').getByRole('button', { name: 'Approve' }).click()
  await phone.getByText(/Approved by Ana, signed and checked/).waitFor({ timeout: 20000 })
  console.log('the agent:', await c1.evaluate(() => window.agent.log.filter((l) => l.startsWith('decision'))))

  // 2) An issuer this site doesn't accept.
  await phone.locator('.thread__head button').first().click()
  const c2 = await computer(await pair(phone, 'Stranger'), 'some other issuer')
  await phone.locator('.membership').waitFor({ timeout: 30000 })
  console.log('the other agent:', await phone.locator('.membership').innerText())
  if (!(await phone.locator('.membership.bad').count())) problems.push('an unaccepted issuer was not flagged')
  // 3) A member whose grant doesn't list me: its proposal shows, but no buttons for me.
  await phone.locator('.thread__head button').first().click()
  const c3 = await computer(await pair(phone, 'Other'), 'test ledger', [])
  await phone.locator('.membership.good').waitFor({ timeout: 30000 })
  await phone.getByPlaceholder('Message').fill('propose something'); await phone.keyboard.press('Enter')
  await phone.locator('.proposal').waitFor({ timeout: 20000 })
  await phone.waitForTimeout(1000)
  const buttons = await phone.locator('.proposal').getByRole('button', { name: 'Approve' }).count()
  console.log('not an approver: Approve buttons shown:', buttons, '|', await phone.locator('.proposal .faint').last().innerText())
  if (buttons) problems.push('buttons for someone the grant does not list')
  console.log('problems:', problems.length ? problems : 'none')
  await b.close(); await cb.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
