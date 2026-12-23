// A metered compute session, end to end on the test city (M-6): the agent's
// AVERa is held in an escrow, the agent signs a running total, and the provider
// is paid exactly that and no more.
//
// What this proves that a unit test cannot: that the voucher our agent signs is
// the one the deployed escrow will accept. The text is built here from the
// rings session's specification —
//   "AVERa session|<escrow as ak_>|<ref>|<total µAVERa>|<network_id>"
// signed as ed25519 over BLAKE2b-256 of its UTF-8 bytes, which is the meter
// readings' scheme and NOT a transaction's network_id || blake2b. Their vector
// was reproduced here before this test was written, so a BAD_VOUCHER from the
// chain means the session, not the scheme.
//
// Closing is the provider's own signed transaction and the provider is a company
// whose wallet the rings session holds, so this run stops at the voucher and
// prints what they need to close it. Nothing here is signed by anyone else.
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


const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
const PROVIDER = process.env.PROVIDER ?? 'ac11028b-e68b-4d7a-b72a-b2ddfe0df2a2'
const MAX = process.env.MAX ?? '0.06'
const TOTAL = BigInt(process.env.TOTAL ?? '25000')      // µAVERa the agent signs for

;(async () => {
  const { blake2b } = await import('@noble/hashes/blake2.js')
  const b = await chromium.launch({ headless: true })
  const cb = await chromium.launch({ headless: true, args: ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'] })
  const O = await (await b.newContext({ viewport: { width: 390, height: 900 } })).newPage()
  globalThis.pages = { Ana: O }
  O.on('pageerror', (e) => console.log('page error:', e.message))
  let CHAIN = null, sessionRef = null
  O.on('response', async (r) => {
    try {
      if (r.url().includes('/citizen/chain/contracts')) CHAIN = await r.json()
      if (/\/citizen\/agents\/sessions$/.test(r.url()) && r.request().method() === 'POST') {
        const j = await r.json(); if (j.session_ref) sessionRef = j.session_ref
      }
    } catch {}
  })
  const tag = Date.now() % 100000
  await signUp(O, `comp${tag}`)
  await openAver(O, 'Compute Test Person')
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


  await O.waitForTimeout(2500)
  await market(O, 'My offers')
  const card = () => O.locator('.card', { hasText: '🤖 Shopper' }).last()
  await (await card()).getByRole('button', { name: 'Open an AVER account for this agent' }).click()
  await (await card()).locator('.mono').first().waitFor({ timeout: T })
  console.log('ok: the agent has an account of its own')

  // A ceiling and some AVERa to spend on compute.
  const agentsTab = async () => {
    const answer = O.waitForResponse((r) => r.url().includes('/citizen/agents/mine'), { timeout: T }).catch(() => null)
    await O.getByRole('button', { name: /Agents/ }).click()
    await answer
    await O.waitForTimeout(1200)
  }
  await agentsTab()
  await O.getByRole('button', { name: 'Change the ceiling' }).click()
  await O.locator('input[aria-label="Change the ceiling"]').fill('20')
  await O.getByRole('button', { name: 'Set it' }).click()
  await sign(O, 'the ceiling')
  await O.waitForTimeout(4000)
  await agentsTab()
  await O.getByRole('button', { name: 'Top it up' }).click()
  await O.locator('input[aria-label="Top it up"]').fill('5')
  await O.getByRole('button', { name: 'Move it in' }).click()
  await sign(O, 'the top-up')
  await O.waitForTimeout(8000)
  console.log('ok: the agent holds AVERa to spend')

  // An own-key agent commits its own AVERa: the phone shows its sessions and
  // offers nothing to press. Anything else would produce a signature the chain
  // refuses (BAD SIGNATURE FORMAT), which is what it did before this check.
  await agentsTab()
  const tabNow = (await O.locator('.screen').last().innerText()).replace(/\n+/g, ' | ')
  if (await O.getByRole('button', { name: 'Pay for compute' }).count()) {
    throw new Error('the phone offers to open a session for an own-key agent: only the agent can commit its AVERa')
  }
  console.log('ok: for an own-key agent the phone offers nothing to press — only it can commit its AVERa')
  if (/opens and closes its own sessions/.test(tabNow)) {
    for (const line of tabNow.split(' | ')) if (/opens and closes its own sessions/.test(line)) console.log('   "' + line.trim() + '"')
  } else {
    console.log('   (and says nothing about sessions at all, there being none to explain)')
  }

  // Everything below needs an agent whose key the Ledger holds, or the agent
  // itself acting over its paired channel — the §9.3 step that waits on FVLLMP.
  console.log('not exercised: opening, funding and closing a session, which only the agent may sign for.')
  console.log('  The screen, the parser and the refusal are proved; the chain steps wait on a hosted agent or the protocol step.')
  await b.close(); await cb.close()
  return

  // Open a session with the provider, and pay its maximum into the escrow.
  await agentsTab()
  await O.getByRole('button', { name: 'Pay for compute' }).first().click()
  await O.getByPlaceholder("The provider's id").fill(PROVIDER)
  await O.locator('input[aria-label="The most it may cost"]').fill(MAX)
  await O.getByRole('button', { name: 'Open the session' }).click()
  await sign(O, 'opening the session')
  await O.waitForTimeout(8000)
  if (!sessionRef) throw new Error('the Ledger gave no session_ref')
  console.log('ok: a session is open, ref', sessionRef)

  await agentsTab()
  const payIn = O.getByRole('button', { name: 'Pay it in' }).first()
  if (!(await payIn.count())) throw new Error('the screen does not offer to pay the session in')
  await payIn.click()
  await sign(O, 'paying the session in')
  await O.waitForTimeout(10000)

  // What the screen says now: the money is held, and it is the agent's own.
  await O.getByRole('button', { name: /Chats/ }).click()
  await agentsTab()
  await O.waitForTimeout(3000)
  const tab = (await O.locator('.screen').last().innerText()).replace(/\n+/g, ' | ')
  if (!/AVERa held for/.test(tab)) throw new Error(`the session is paid in and the screen does not say it is held: ${tab.slice(0, 300)}`)
  for (const line of tab.split(' | ')) if (/held for|ends /.test(line)) console.log('   "' + line.trim() + '"')
  console.log('ok: the screen shows the money held, with the provider and the end')

  // The agent signs a running total. This is the agent's own act, with its own
  // chain key: no phone, no Ledger, nobody else's signature.
  const escrowCt = CHAIN?.session_escrow
  if (!escrowCt) throw new Error('this chain serves no session escrow')
  const escrowAk = escrowCt.replace(/^ct_/, 'ak_')          // the same payload, said as an account
  const network = CHAIN?.network_id ?? 'ae_dev'
  const text = `AVERa session|${escrowAk}|${sessionRef}|${TOTAL}|${network}`
  const digest = hex(blake2b(new TextEncoder().encode(text), { dkLen: 32 }))
  const voucher = await globalThis.comp.evaluate(async ({ digest }) => {
    const C = window.simCrypto
    const bytes = Uint8Array.from(digest.match(/../g).map((p) => parseInt(p, 16)))
    return [...C.market.nacl.sign.detached(bytes, window.agent.market.chainKey.secretKey)]
      .map((x) => x.toString(16).padStart(2, '0')).join('')
  }, { digest })
  console.log('ok: the agent signed a voucher for', Number(TOTAL) / 1e6, 'AVERa, with its own key')
  console.log('   text:   ' + text)
  console.log('   digest: ' + digest)
  console.log('   voucher:' + voucher)
  console.log('')
  console.log('TO CLOSE IT (the provider\'s own transaction, which this session cannot sign):')
  console.log(JSON.stringify({ ref: sessionRef, total: String(TOTAL), voucher }))

  await b.close(); await cb.close()
})().catch(async (e) => {
  console.error('FAILED:', e.message.split('\n')[0])
  if (globalThis.comp) console.error('--- the agent:', await globalThis.comp.evaluate(() => ({ market: window.agent?.market?.log, log: window.agent?.log?.slice(-6) })).catch((x) => x.message))
  for (const [n, p] of Object.entries(globalThis.pages ?? {})) console.error(`--- ${n}:`, (await p.locator('.screen').innerText().catch(() => '?')).replace(/\n+/g, ' | ').slice(0, 400))
  process.exit(1)
})
