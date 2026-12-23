// Protocol 2.3 §9 on the test city: an agent buys through its owner's phone.
// Ana pairs her agent (a member, sealed channel), opens an AVER account for it (the
// agent's own key signs; the Ledger never has it), funds it and sets its limits with
// her wallet, and lets it receive offers. Ivana offers bread to Ana; Ana's phone passes
// it to the agent, which buys 2. Ivana's phone admits the agent: its membership
// (privileged: a fresh operator feed from a mirror), market:buy, its budget, and Ana
// as its approver. The agent opens and pays the escrow with its own key, says it
// arrived and approves; Ivana votes release; the chain pays Ivana.
// The operator's key is offline: its feed was signed 2 hours ago, and the OWNER'S OWN PHONE, as
// the operator's witness (§8.5), vouches that it is still the latest: the agent hands Ana's phone
// the delegation; her phone signs and publishes its statement to the mirror; the seller's phone
// reads it there and admits the agent (feed freshness).
const fs = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const RV = URL.replace(/^http/, 'ws') + '/ws/rv'
const MIRROR = 'https://feeds.test'
const T = 60000
const SIM = fs.readFileSync(path.join(__dirname, 'agent-peer-sim.js'), 'utf8')
const out = path.join(os.tmpdir(), `sim-crypto-${process.pid}.js`)
execFileSync(path.join(__dirname, '..', 'node_modules', '.bin', 'rolldown'), [path.join(__dirname, 'sim-crypto-entry.js'), '--format', 'iife', '--file', out], { stdio: 'ignore' })
const CRYPTO = fs.readFileSync(out, 'utf8'); fs.unlinkSync(out)

async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type('246810'); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
const add = async (p, u) => { await p.getByPlaceholder('Their username').fill(u); await p.getByRole('button', { name: 'Add' }).click(); await p.waitForTimeout(800) }
async function openAver(p, fullName) {
  await p.getByRole('button', { name: /AVER/ }).click()
  await p.getByPlaceholder('Your full name').fill(fullName)
  await p.getByRole('button', { name: 'Open my AVER account' }).click()
  await p.getByText('Your AVER id, to be paid').waitFor({ timeout: 30000 })
}
const balance = async (p) => { await p.getByRole('button', { name: /Chats/ }).click(); await p.getByRole('button', { name: /AVER/ }).click(); await p.waitForTimeout(2500); return (await p.locator('.balance').textContent()).replace(/\s+/g, ' ') }
async function waitBalance(p, re) { let b; for (let i = 0; i < 25; i++) { b = await balance(p); if (re.test(b)) return b } throw new Error(`balance ${b}, wanted ${re}`) }
const market = async (p, tab) => { await p.getByRole('button', { name: /Market/ }).click(); await p.locator('.chip', { hasText: tab }).first().click(); await p.waitForTimeout(500) }
async function sign(p, what) {
  await p.getByText('Check and sign').waitFor({ timeout: T })
  console.log(`  ${what}: "${(await p.locator('.signtext').textContent()).split('\n')[0].slice(0, 70)}"`)
  await p.getByRole('button', { name: /^Sign/ }).first().click()
}
async function untilText(p, tab, title, re) {
  for (let i = 0; i < 40; i++) {
    await market(p, tab)
    const c = p.locator('.card', { hasText: title }).last()
    if (await c.count() && re.test(await c.textContent())) return c
    const chk = c.getByRole('button', { name: 'Check the chain' })
    if (await chk.count()) await chk.click()
    await p.waitForTimeout(2000)
  }
  throw new Error(`${title}: not ${re}`)
}
;(async () => {
  const b = await chromium.launch({ headless: true })
  const cb = await chromium.launch({ headless: true, args: ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'] })
  const ctx = () => b.newContext({ viewport: { width: 390, height: 900 } })
  const [S, O] = [await (await ctx()).newPage(), await (await ctx()).newPage()]
  globalThis.pages = { Ivana: S, Ana: O }
  for (const p of [S, O]) p.on('pageerror', (e) => console.log('page error:', e.message))
  const tag = Date.now() % 100000, us = `ivana${tag}`, uo = `ana${tag}`
  await signUp(S, us); await signUp(O, uo)
  await add(S, uo); await add(O, us)
  await openAver(S, 'Ivana Petrova Test'); await openAver(O, 'Ana Dimitrova Test')
  for (const p of [S, O]) await waitBalance(p, /100/)
  console.log('ok: two test AVER accounts, 100 each')

  // Ana's agent-network id: the agent's grant names her as its approver.
  await O.getByRole('button', { name: /Me/ }).click()
  const anaId = await O.locator('.network-id .mono').getAttribute('data-id', { timeout: 20000 })
  await O.getByRole('button', { name: /Chats/ }).click()
  await O.getByRole('button', { name: /AI agent/ }).click()
  await O.getByRole('button', { name: 'On my computer' }).click()
  await O.getByPlaceholder('Name in your chats').fill('Shopper')
  await O.getByRole('button', { name: 'Make a pairing code' }).click()
  const code = (await O.locator('.pairing-code').textContent({ timeout: 10000 })).trim()
  const comp = await (await cb.newContext()).newPage()
  globalThis.comp = comp
  await comp.route(URL + '/agent-sim', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><title>agent</title><script>${CRYPTO}</script><script>${SIM}</script>` }))
  await comp.goto(URL + '/agent-sim')
  const feed = await comp.evaluate(async ({ code, RV, anaId, MIRROR }) => {
    const C = window.simCrypto
    const f = await C.bundle({ issuer: 'test ledger', approvers: [anaId], scopes: ['dm', 'market:buy'],
      market: { budget: { per_purchase: '5000000', per_period: '20000000', period_days: 30, categories: ['food'] } }, feeds: { operator: [MIRROR] } })
    window.agent = await window.startAgent({ code, rvUrl: RV, name: 'Shopper', pq: C.pq,
      membership: { bundle: f.bundle, sign: C.signer(f.agent), check: C.checkItem, hash: async (o) => C.sha256Hex(new TextEncoder().encode(C.jcs(o))) },
      market: { kit: C.market, chainKey: C.market.nacl.sign.keyPair(), buy: 2 } })
    // The operator signed its feed 2 hours ago (its key is offline), and delegated a witness,
    // which vouches now that it is still the latest. Both served by a mirror.
    const te = new TextEncoder(), iso = (t) => new Date(t).toISOString().slice(0, 19) + 'Z', now = Date.now()
    const body = { issuer: f.operator.id, seq: 1, entries: [] }
    const feed = await C.signer(f.operator)(`fvllmp-revocations|${f.operator.id}|1|${await C.sha256Hex(te.encode(C.jcs(body)))}|${iso(now - 2 * 3600e3)}|${iso(now + 30 * 86400e3)}`, body)
    const delegation = await C.signer(f.operator)(`fvllmp-feed-freshness|${f.operator.id}|${anaId}|${iso(now - 86400e3)}|${iso(now + 29 * 86400e3)}`)
    window.agent.witness = { delegation, mirrors: [MIRROR] }
    return { feed, delegation }
  }, { code, RV, anaId, MIRROR })
  const hash = feed.feed.signer.replace('did:fvllmp:', '')
  let witnessUp = false                                        // first without the witness: the agent must be refused
  const published = []                                         // what Ana's phone, as witness, puts on the mirror
  for (const p of [S, O]) {
    await p.context().route(`${MIRROR}/feeds/${hash}`, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(feed.feed) }))
    await p.context().route(`${MIRROR}/feeds/${hash}/fresh`, (r) => {
      if (r.request().method() === 'PUT') { published.push(JSON.parse(r.request().postData())); return r.fulfill({ status: 201, contentType: 'application/json', body: '{"held":1}' }) }
      return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ fresh: witnessUp ? published.slice(-1) : [] }) })
    })
  }
  await O.locator('.membership.good').waitFor({ timeout: 40000 })
  console.log('ok: the agent is paired, a member, over the sealed channel:', (await O.locator('.membership').innerText()).replace(/\s+/g, ' ').slice(0, 80))
  await O.locator('.thread__head button').first().click()

  // Ana opens its AVER account: the agent's own key signs the Ledger's text.
  await market(O, 'My offers')
  const card = () => O.locator('.card', { hasText: '🤖 Shopper' }).last()
  await (await card()).getByRole('button', { name: 'Open an AVER account for this agent' }).click()
  await (await card()).locator('.mono').first().waitFor({ timeout: T })
  console.log('ok: the agent\'s account:', await (await card()).locator('.mono').first().textContent(), '| the agent:', await comp.evaluate(() => window.agent.market.log))
  await (await card()).locator('input[placeholder=AVER]').first().fill('10')
  await (await card()).getByRole('button', { name: 'Fund its budget' }).click()
  await sign(O, 'Ana funds it')
  await O.waitForTimeout(3000)
  await (await card()).locator('input[placeholder="per purchase"]').fill('10')
  await (await card()).locator('input[placeholder="per day"]').fill('10')
  await (await card()).getByRole('button', { name: 'Set its limits' }).click()
  await sign(O, 'Ana sets its limits')
  await O.waitForTimeout(3000)
  await (await card()).locator('select').nth(0).selectOption('all')
  await (await card()).locator('select').nth(1).selectOption('never')
  console.log('ok: funded with 10 AVER and limited, with Ana\'s wallet; it receives her offers and buys within its limits')

  // Ivana offers bread to Ana.
  await market(S, 'My offers')
  await S.getByRole('button', { name: /New offer/ }).click()
  await S.getByPlaceholder('What you offer').fill('Bread, 1 kg')
  await S.getByLabel('Price each (AVER)').fill('2')
  await S.getByLabel('How many').fill('10')
  await S.getByRole('button', { name: 'Sign and send' }).click()
  // No witness yet: the feed is 2 hours old, too old for buying; Ivana's phone declines it.
  await untilText(O, 'Purchases', 'Bread, 1 kg', /Declined[\s\S]*no_fresh_revocation_feed/)
  console.log('ok: without a witness, Ivana\'s phone refused the agent: its operator\'s feed is 2 hours old (no_fresh_revocation_feed)')
  for (let i = 0; i < 30 && !published.length; i++) await O.waitForTimeout(1000)
  if (!published.length) throw new Error('Ana\'s phone published no witness statement')
  console.log('ok: Ana\'s phone, as the operator\'s witness, published:', published[0].statement.statement.split('|').slice(0, 3).join('|'), '…')
  witnessUp = true
  await comp.evaluate(() => { for (const d of Object.values(window.agent.market.deals)) d.done = true; window.agent.market.deals = {} })
  await market(O, 'Offers')
  await O.locator('.card', { hasText: 'Bread, 1 kg' }).last().getByRole('button', { name: /Pass to Shopper/ }).click()
  const sale = await untilText(S, 'Purchases', 'Bread, 1 kg', /You sell[\s\S]*Asked/)
  console.log('ok: with the owner\'s phone vouching for the old feed, the agent is admitted')
  console.log('  Ivana sees:', (await sale.locator('.faint', { hasText: 'An agent buys' }).textContent()).trim())
  await sale.getByRole('button', { name: 'Accept and sign' }).click()
  console.log('ok: the agent bought 2 through Ana\'s phone; Ivana\'s phone admitted it (fresh feed, market:buy, budget, Ana as approver) and she accepted')

  const held = await untilText(S, 'Purchases', 'Bread, 1 kg', /Held in escrow[\s\S]*release: 1|The buyer confirmed/)
  console.log('  the agent:', await comp.evaluate(() => window.agent.market.log))
  await (await untilText(S, 'Purchases', 'Bread, 1 kg', /release: 1/)).getByRole('button', { name: 'Vote: release' }).click()
  await sign(S, 'Ivana votes release')
  await untilText(S, 'Purchases', 'Bread, 1 kg', /Released to the seller/)
  void held
  console.log('Ivana:', await waitBalance(S, /104/))
  console.log('Ana:', await waitBalance(O, /90/))
  console.log('ok: the agent paid 4 AVER from its own account (6 left); only its own key signed its steps')

  // Where the rings are served, that same agent is now one of the Agent Ring's:
  // opening its account registers it with AgentToken, so the tab shows its AT.
  const rings = await O.evaluate(() => window.__rings === true)
  if (rings) {
    const mine = O.waitForResponse((r) => r.url().includes('/citizen/agents/mine'), { timeout: 60000 })
    const t0 = Date.now()
    await O.getByRole('button', { name: /Agents/ }).click()
    const answered = await mine
    const took = Date.now() - t0
    const body = await answered.json().catch(() => null)
    const n = (body?.agents ?? []).length
    if (n < 1) throw new Error(`the Ledger knows no agents of Ana's, though hers has an account of its own: ${JSON.stringify(body).slice(0, 200)}`)
    await O.getByText(/of its own|AT a day|no limits set/).first().waitFor({ timeout: 20000 })
    const tab = (await O.locator('.screen').last().innerText()).replace(/\n+/g, ' | ')
    if (/no account of its own yet/.test(tab)) throw new Error('the tab still offers to open an account for an agent that has one')
    // What the answer costs with agents in it: the Ledger reads each agent's
    // record from the chain, so this is where a per-agent cost would show.
    // Measured twice: the first is right after this suite's own transactions,
    // when the devnet is still busy, and the second after it has gone quiet.
    // Reporting only the first would blame the agent count for congestion.
    await new Promise((r) => setTimeout(r, 12000))
    const samples = []
    for (let i = 0; i < 3; i++) {
      const again = O.waitForResponse((r) => r.url().includes('/citizen/agents/mine'), { timeout: 60000 })
      const t1 = Date.now()
      await O.getByRole('button', { name: /Chats/ }).click()
      await O.getByRole('button', { name: /Agents/ }).click()
      await again
      samples.push(Date.now() - t1)
      await new Promise((r) => setTimeout(r, 2000))
    }
    const quiet = samples.join('ms, ') + 'ms'
    console.log(`ok: the Agent Ring knows it too: ${n} agent(s), ceiling ${body.ceiling}, and the tab shows its money`)
    console.log(`    /agents/mine with ${n} agent(s): ${took}ms just after this suite's transactions, ${quiet} on three calls once the chain was quiet`)
  } else {
    console.log('(the rings are not served here, so the Agent Ring half is not checked)')
  }
  await b.close(); await cb.close()
})().catch(async (e) => {
  console.error('FAILED:', e.message.split('\n')[0])
  if (globalThis.comp) console.error('--- the agent:', await globalThis.comp.evaluate(() => ({ market: window.agent.market.log, log: window.agent.log.slice(-8) })).catch((x) => x.message))
  for (const [n, p] of Object.entries(globalThis.pages ?? {})) console.error(`--- ${n} errors:`, await p.evaluate(() => window.__marketErr ?? null).catch(() => null))
  for (const [n, p] of Object.entries(globalThis.pages ?? {})) console.error(`--- ${n}:`, (await p.locator('.screen').innerText().catch(() => '?')).replace(/\n+/g, ' | ').slice(0, 600))
  process.exit(1)
})
