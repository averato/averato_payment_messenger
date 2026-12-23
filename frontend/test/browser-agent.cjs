// Needs the example provider: AGENT_KEY=secret PORT=8199 node scripts/agent-example.mjs
// An AI agent in the chats: added with its provider's address, name and key;
// a task goes to its prompt; answers now and later (polling).
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106', AGENT = process.env.AGENT_URL ?? 'http://127.0.0.1:8199'
;(async () => {
  const b = await chromium.launch({ headless: true })
  // The example provider runs on http://127.0.0.1 here; the app's policy allows only https sites: bypassed for the test.
  const p = await (await b.newContext({ viewport: { width: 390, height: 900 }, bypassCSP: true })).newPage()
  const problems = []
  p.on('pageerror', (e) => problems.push(e.message))
  await p.goto(URL)
  await p.getByRole('button', { name: 'Create my account' }).click()
  await p.getByPlaceholder('Username').fill(`agentuser${Date.now() % 100000}`); await p.getByPlaceholder('Your name, as contacts see it').fill('Ivan')
  await p.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await p.keyboard.type('246810'); await p.keyboard.press('Enter'); await p.waitForTimeout(300) }
  await p.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
  await p.getByRole('button', { name: /AI agent/ }).click()
  await p.getByPlaceholder('Service address (https://…)').fill(AGENT)
  await p.getByPlaceholder('Agent name on that site').fill('echo')
  await p.getByPlaceholder('Access key (if it has one)').fill('wrong')
  await p.getByPlaceholder('Name in your chats').fill('My helper')
  await p.locator('form.inset').getByRole('button', { name: 'Add', exact: true }).click()
  console.log('wrong key:', await p.locator('form.inset .error').textContent({ timeout: 15000 }))
  await p.getByPlaceholder('Access key (if it has one)').fill('secret')
  await p.locator('form.inset').getByRole('button', { name: 'Add', exact: true }).click()
  await p.getByText(/AI agent, text only/).waitFor({ timeout: 15000 })
  console.log('ok: added; chat says:', (await p.locator('.linkstate').textContent()).slice(0, 90))
  await p.getByPlaceholder('Message').fill('Find three studies on urban heat islands')
  await p.keyboard.press('Enter')
  await p.getByText('You said: Find three studies on urban heat islands').waitFor({ timeout: 15000 })
  console.log('ok: the answer at once')
  await p.getByText(/a while later/).waitFor({ timeout: 30000 })
  console.log('ok: the later answer (polling)')
  await p.getByRole('button', { name: '←' }).click()
  console.log('chat list:', (await p.locator('.item', { hasText: 'My helper' }).innerText()).replace(/\s+/g, ' ').slice(0, 90))
  console.log('problems:', problems.length ? problems : 'none')
  await b.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
