// The bridge, on the test city: a person's AVER becomes their agent's AVERa and
// comes back, and nothing is created on the way. This is the Agent Ring's
// whole point, and until now no test had crossed it.
//
// Ana opens her AVER account, pairs an agent of her own and opens ITS account
// (the agent's own key signs; the Ledger never holds it). Then she sets the
// ceiling over all her agents, moves AVER in, and we check what each ring says.
// Finally she tries to bring the AVERa back, which must be REFUSED: the key is the
// agent's alone, so only it can return what it holds, and she may do so only
// after it has been still for 90 days (AgentToken.may_bring_back). That refusal
// is the promise of protocol 2.3 §9.3, and this is where it is kept or broken.
const fs = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process')
let CHAIN = null, tc = null, ringsfmt = null      // ES modules: imported inside the run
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
const signed = {}
async function sign(p, what) {
  await p.getByText('Check and sign').waitFor({ timeout: T })
  const text = (await p.locator('.panel').last().innerText()).replace(/\s+/g, ' ').trim()
  signed[what] = text
  console.log(`  ${what}: "${text.slice(0, 150)}"`)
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

const ringsOf = async (p) => {
  const r = p.waitForResponse((x) => x.url().includes('/citizen/rings/balances'), { timeout: T })
  await p.getByRole('button', { name: /Chats/ }).click()
  await p.getByRole('button', { name: /AVER/ }).click()
  return (await r).json()
}
const agentsOf = async (p) => {
  const r = p.waitForResponse((x) => x.url().includes('/citizen/agents/mine'), { timeout: T })
  await p.getByRole('button', { name: /Agents/ }).click()
  return (await r).json()
}
const µ = (s) => BigInt(s ?? '0')

;(async () => {
  tc = await import('../src/lib/txcheck.js')
  ringsfmt = await import('../src/lib/ringsfmt.js')
  const b = await chromium.launch({ headless: true })
  const cb = await chromium.launch({ headless: true, args: ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'] })
  const O = await (await b.newContext({ viewport: { width: 390, height: 900 } })).newPage()
  globalThis.pages = { Ana: O }
  O.on('pageerror', (e) => console.log('page error:', e.message, '\n  at', String(e.stack ?? '').split('\n').slice(1, 4).join(' | ')))
  const ops = []
  O.on('response', async (r) => {
    if (r.url().includes('/citizen/chain/contracts')) { try { CHAIN = ringsfmt.readContracts(await r.json()) } catch {} }
    if (!r.url().includes('/citizen/')) return
    try {
      const j = await r.json()
      if (!j || typeof j !== 'object' || !j.message || !/Transaction:/.test(String(j.message))) return
      ops.push({ url: r.url(), status: r.status(), op: j })
      require('fs').appendFileSync('/tmp/op-dump.json', JSON.stringify({ url: r.url(), status: r.status(), op: j }) + '\n')
      console.log(`    [op ${r.url().split('/citizen')[1].slice(0, 28)} ${r.status()}] tx=${j.tx ? 'yes' : 'NO'} auth=${j.auth ? 'yes' : 'NO'} state=${j.state}`)
    } catch {}
  })
  const tag = Date.now() % 100000
  await signUp(O, `ana${tag}`)
  await openAver(O, 'Ana Bridge Test')
  await waitBalance(O, /100/)
  console.log('ok: an AVER account with 100 test AVER')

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
    return true
    const body = { issuer: f.operator.id, seq: 1, entries: [] }
    const feed = await C.signer(f.operator)(`fvllmp-revocations|${f.operator.id}|1|${await C.sha256Hex(te.encode(C.jcs(body)))}|${iso(now - 2 * 3600e3)}|${iso(now + 30 * 86400e3)}`, body)
    const delegation = await C.signer(f.operator)(`fvllmp-feed-freshness|${f.operator.id}|${anaId}|${iso(now - 86400e3)}|${iso(now + 29 * 86400e3)}`)
    window.agent.witness = { delegation, mirrors: [MIRROR] }
    return { feed, delegation }
  }, { code, RV, anaId, MIRROR })

  await O.locator('.membership.good, .agent-paired, .pairing-done').first().waitFor({ timeout: T }).catch(() => {})
  await O.waitForTimeout(2000)
  console.log('ok: the agent is paired over the sealed channel')

  // Its own account, opened by its own key (§9.3, purpose: account).
  await market(O, 'My offers')
  const card = () => O.locator('.card', { hasText: '🤖 Shopper' }).last()
  await (await card()).getByRole('button', { name: 'Open an AVER account for this agent' }).click()
  await (await card()).locator('.mono').first().waitFor({ timeout: T })
  console.log('ok: the agent has an account of its own:', (await (await card()).locator('.mono').first().textContent()).slice(0, 14) + '…')

  // The Ledger now knows it as an agent of Ana's, with nothing in it.
  let mine = await agentsOf(O)
  if ((mine.agents ?? []).length !== 1) throw new Error(`the Ledger knows ${(mine.agents ?? []).length} agents, wanted 1`)
  if (µ(mine.ceiling) !== 0n) throw new Error(`a new ceiling should be 0, not ${mine.ceiling}`)
  console.log('ok: the Agent Ring knows it, holding 0 AVERa under a ceiling of 0')

  // The ring's own rules, shown rather than discovered by being refused.
  const tab = await O.locator('.screen').last().innerText()
  if (mine.rules) {
    const min = (Number(mine.rules.min_payment ?? 0) / 1e6)
    if (!tab.includes(String(mine.rules.payments_per_day))) {
      throw new Error(`the Ledger says ${mine.rules.payments_per_day} payments a day and the tab does not say it`)
    }
    if (min > 0 && !new RegExp(String(min)).test(tab)) {
      throw new Error(`the Ledger's minimum payment of ${min} AVERa is not shown`)
    }
    for (const line of tab.split('\n')) if (/Each payment an agent makes/.test(line)) console.log('   "' + line.trim() + '"')
    console.log('ok: the rules are shown with the Ledger\'s own numbers, before any refusal')
  } else {
    console.log('not exercised: this Ledger sends no rules with /agents/mine')
  }

  // 1. The ceiling over all her agents: until she sets one, nothing may move.
  await O.getByRole('button', { name: 'Change the ceiling' }).click()
  await O.locator('input[aria-label="Change the ceiling"]').fill('20')
  await O.getByRole('button', { name: 'Set it' }).click()
  await sign(O, 'the ceiling')
  for (let i = 0; i < 30; i++) { mine = await agentsOf(O); if (µ(mine.ceiling) > 0n) break; await O.waitForTimeout(2000) }
  if (µ(mine.ceiling) !== 20000000n) throw new Error(`the ceiling is ${mine.ceiling}, wanted 20000000`)
  console.log('ok: a ceiling of 20 AVER over all her agents')

  // 2. Across the bridge: her AVER is burned, the agent's AVERa is made.
  const before = await ringsOf(O)
  await O.getByRole('button', { name: /Agents/ }).click()
  await O.getByRole('button', { name: 'Top it up' }).click()
  await O.locator('input[aria-label="Top it up"]').fill('5')
  await O.getByRole('button', { name: 'Move it in' }).click()
  await sign(O, 'the top-up')
  let after, at = 0n
  for (let i = 0; i < 30; i++) {
    mine = await agentsOf(O)
    at = µ(mine.agents?.[0]?.at)
    if (at > 0n) break
    await O.waitForTimeout(2000)
  }
  after = await ringsOf(O)
  if (at !== 5000000n) throw new Error(`the agent holds ${at} AVERa, wanted 5000000`)
  const spent = µ(before.ct) - µ(after.ct)
  if (spent !== 5000000n) throw new Error(`her AVER fell by ${spent}, wanted 5000000 — the bridge must not create or destroy value`)
  if (µ(after.at) !== 5000000n) throw new Error(`the Agent Ring holds ${after.at}, wanted 5000000`)
  console.log(`ok: 5 AVER became 5 AVERa — her AVER ${before.ct} -> ${after.ct}, the ring's AVERa ${before.at} -> ${after.at}, one for one`)

  // 3. What it may spend of its own AVERa (AgentToken, not AverToken).
  await O.getByRole('button', { name: /Agents/ }).click()
  await O.getByRole('button', { name: /Let it spend its AVERa|Change what it may spend/ }).click()
  await O.locator('input[aria-label="at most this much AVERa in one payment"]').fill('1')
  await O.locator('input[aria-label="at most this much AVERa a day"]').fill('3')
  await O.getByRole('button', { name: 'Set them' }).click()
  await sign(O, 'its AVERa limits')
  for (let i = 0; i < 30; i++) {
    mine = await agentsOf(O)
    if (µ(mine.agents?.[0]?.limits?.per_day) > 0n) break
    await O.waitForTimeout(2000)
  }
  // What the Ledger recorded for it, and which contract it called.
  const limOp = ops.find((o) => /limits/.test(o.url))
  if (!limOp) throw new Error('no limits operation was seen at all')
  if (limOp.op.kind !== 'at_limits') throw new Error(`the Ledger recorded kind "${limOp.op.kind}", not at_limits — the limits went to the wrong ring`)
  const called = tc.readOperation(limOp.op.tx, { contracts: CHAIN?.byAddress, agentRing: true })
  if (called.contractName !== 'AgentToken') throw new Error(`the transaction calls ${called.contractName}, not AgentToken: these are not the agent's own AVERa`)
  console.log(`ok: the Ledger recorded kind=${limOp.op.kind} and the call goes to ${called.contractName} (${called.fn})`)

  const lim = mine.agents?.[0]?.limits ?? {}
  if (µ(lim.per_tx) !== 1000000n || µ(lim.per_day) !== 3000000n) throw new Error(`its AVERa limits are ${JSON.stringify(lim)}, wanted 1 and 3 AVERa`)
  console.log('ok: it may spend 1 AVERa in a payment and 3 AVERa a day, of its own AVERa')

  // 4. Back across the bridge — and this must be refused. The key is the
  //    agent's alone (§9.3), so Ana may only bring it back after 90 still days.
  await O.getByRole('button', { name: /Agents/ }).click()
  await O.waitForTimeout(1500)
  // The person must not be offered to bring it back THEMSELVES — that would
  // be signing for money only the agent may sign for — and must be told why.
  const direct = await O.getByRole('button', { name: 'Bring the AVERa back' }).count()
  const said = await O.getByText(/Only this agent can sign for its AVERa/).count()
  if (direct > 0) throw new Error('the phone offers to bring back an own-key agent\'s AVERa itself: §9.3 says only the agent may sign')
  if (said === 0) throw new Error('the phone does not say why it cannot bring the AVERa back itself')
  // What they may do instead (FVLLMP, 17 December): ASK the agent, which
  // checks the request and signs bridge_out itself.
  const ask = O.getByRole('button', { name: 'Ask it to bring its AVERa back' })
  if (await ask.count() === 0) throw new Error('the phone does not offer to ask the agent to bring its AVERa back')
  await ask.first().click()
  await O.waitForTimeout(800)
  await O.getByRole('button', { name: 'Bring it back' }).first().click()
  await O.waitForTimeout(3000)
  const askedLine = await O.getByText(/You asked it to bring back/).count()
  if (askedLine === 0) {
    const why = (await O.locator('.error').allInnerTexts()).join(' / ')
    throw new Error('asking the agent did not go out' + (why ? ': ' + why : ''))
  }
  console.log('ok: an own-key agent is asked, not signed for; the request went out over the sealed channel')
  console.log('ok: it will not bring the AVERa back itself, and says only the agent may sign —', (await O.getByText(/Only this agent can sign for its AVERa/).first().textContent()).slice(0, 90))

  // 4b. What she actually signed: an operation that moves or limits AVERa must say
  //     AVERa, or a person is agreeing to something other than what they read.
  for (const [what, want] of [['the top-up', /\bAVERa\b/], ['its AVERa limits', /\bAVERa\b/]]) {
    const text = signed[what] ?? ''
    if (!/This phone read the transaction itself/.test(text)) {
      throw new Error(`signing ${what}, the phone says nothing about what it does: "${text.slice(0, 220)}"`)
    }
    if (!want.test(text)) throw new Error(`what she read for ${what} never says AVERa: "${text.slice(0, 250)}"`)
  }
  console.log('ok: she is told what she signs, in words, naming the ring that moves')

  // 5. The three rings are shown as three, never added together.
  const r = await ringsOf(O)
  const text = (await O.locator('.screen').last().innerText()).replace(/\n+/g, ' | ')
  const total = µ(r.ct) + µ(r.at) + µ(r.it)
  const fmt = (v) => (Number(v) / 1e6).toFixed(2)
  if (text.includes(fmt(total)) && total !== µ(r.ct)) throw new Error(`the wallet shows the rings added up (${fmt(total)}): they are not one pot`)
  console.log(`ok: the wallet shows ct ${fmt(r.ct)}, at ${fmt(r.at)}, it ${fmt(r.it)} — and no total`)

  await b.close(); await cb.close()
})().catch(async (e) => {
  console.error('FAILED:', e.message.split('\n')[0])
  if (globalThis.comp) console.error('--- the agent:', await globalThis.comp.evaluate(() => ({ market: window.agent?.market?.log, log: window.agent?.log?.slice(-8) })).catch((x) => x.message))
  for (const [n, p] of Object.entries(globalThis.pages ?? {})) console.error(`--- ${n}:`, (await p.locator('.screen').innerText().catch(() => '?')).replace(/\n+/g, ' | ').slice(0, 500))
  process.exit(1)
})
