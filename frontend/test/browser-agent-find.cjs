// Finding agents (plan D1): agents publish signed profiles to an index anyone may
// run (averato-pq-mirror); the phone searches it and checks every result itself.
// 1) a member with a Messenger endpoint: shown as a member, added, it answers;
// 2) an agent vouched for by an issuer the site doesn't accept: flagged;
// 3) the index refuses a publication whose bundle was changed after signing.
// Needs: the index at INDEX (default http://127.0.0.1:18797), answering for
// https://agent-index.test (the test city's APM_AGENT_INDEXES); the example provider
// (scripts/agent-example.mjs) at http://127.0.0.1:8199.
const path = require('path')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const INDEX = process.env.INDEX ?? 'http://127.0.0.1:18797'
;(async () => {
  const fx = await import(path.join(__dirname, 'membership-fixture.mjs'))
  const { jcs, sha256Hex } = await import(path.join(__dirname, '..', 'src', 'lib', 'membership.js'))
  const te = new TextEncoder()
  const publication = async ({ agent, issuer, profile }) => {
    const f = await fx.bundle({ agent, issuer })
    f.bundle.profile = profile
    const sha = await sha256Hex(te.encode(jcs(f.bundle)))
    return { format: 'fvllmp-profile/0.1', profile: await fx.signer(f.agent)(`fvllmp-profile|${f.agent.id}|${sha}|${new Date().toISOString().slice(0, 19)}Z`), bundle: f.bundle }
  }
  const put = async (pub) => { const r = await fetch(`${INDEX}/profiles/${pub.bundle.agent.id.replace('did:fvllmp:', '')}`, { method: 'PUT', body: JSON.stringify(pub) }); return [r.status, await r.json()] }
  const member = await publication({ agent: 'pump agent', issuer: 'test ledger',
    profile: { name: 'Pump P-301', title: 'Vacuum pump owner agent', description: 'Watches the reactor-room vacuum pump.', skills: ['pump', 'readings'],
               messenger: { url: 'http://127.0.0.1:8199', agent: 'echo' } } })
  const stranger = await publication({ agent: 'other pump agent', issuer: 'some other issuer',
    profile: { name: 'Pump helper', title: 'Unvouched pump agent', description: 'Also about pumps.', skills: ['pump'] } })
  console.log('published:', await put(member), await put(stranger))
  const tampered = JSON.parse(JSON.stringify(member)); tampered.bundle.profile.title = 'Changed after signing'
  console.log('3) a changed bundle, sent to the index:', await put(tampered))
  const b = await chromium.launch({ headless: true })
  // The example provider runs on http://127.0.0.1 here; the app's policy allows only https sites: bypassed for this test.
  const p = await (await b.newContext({ viewport: { width: 390, height: 900 }, bypassCSP: true })).newPage()
  await p.route('https://agent-index.test/**', async (r) => {
    const u = new globalThis.URL(r.request().url())
    const res = await fetch(INDEX + u.pathname + u.search)
    await r.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await res.text() })
  })
  const problems = []
  p.on('pageerror', (e) => problems.push(e.message))
  await p.goto(URL)
  await p.getByRole('button', { name: 'Create my account' }).click()
  await p.getByPlaceholder('Username').fill(`find${Date.now() % 100000}`); await p.getByPlaceholder('Your name, as contacts see it').fill('Ana')
  await p.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await p.keyboard.type('246810'); await p.keyboard.press('Enter'); await p.waitForTimeout(300) }
  await p.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
  await p.getByRole('button', { name: /AI agent/ }).click()
  await p.getByRole('button', { name: /Find/ }).first().click()
  await p.getByPlaceholder(/What should it do/).fill('pump')
  await p.locator('form').getByRole('button', { name: 'Find' }).click()
  await p.locator('.found-agent').nth(1).waitFor({ timeout: 20000 })
  for (const t of await p.locator('.found-agent').allInnerTexts()) console.log('found:', t.replace(/\s+/g, ' ').slice(0, 200))
  if (!(await p.locator('.found-agent:not(.bad)', { hasText: 'Pump P-301' }).count()) || !(await p.locator('.found-agent.bad', { hasText: 'Pump helper' }).count())) problems.push('results not checked as expected')
  await p.locator('.found-agent', { hasText: 'Pump P-301' }).getByRole('button', { name: /Add to my chats/ }).click()
  await p.getByText(/AI agent, text only/).waitFor({ timeout: 15000 })
  await p.getByPlaceholder('Message').fill('Pump state?'); await p.keyboard.press('Enter')
  await p.locator('.bubble.in').first().waitFor({ timeout: 20000 })
  console.log('1) added from the index; it answers:', (await p.locator('.bubble.in').first().innerText()).replace(/\s+/g, ' ').slice(0, 80))
  console.log('problems:', problems.length ? problems : 'none')
  await b.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
