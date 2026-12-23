// An agent in a group chat and a group call (docs/AGENT_PEER_PROTOCOL.md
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
  const A = await (await bA.newContext({ viewport: { width: 390, height: 900 }, permissions: ['camera', 'microphone'] })).newPage()
  const B = await (await bB.newContext({ viewport: { width: 390, height: 900 }, permissions: ['camera', 'microphone'] })).newPage()
  const problems = []
  for (const p of [A, B]) p.on('pageerror', (e) => problems.push(e.message))
  global.__pages = { A, B }
  await signUp(A, ua); await signUp(B, ub)
  await A.getByPlaceholder('Their username').fill(ub); await A.getByRole('button', { name: 'Add', exact: true }).click()
  await B.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await A.locator('.item', { hasText: 'boris' }).locator('.dot-online').waitFor({ timeout: 30000 })

  // Ana pairs her agent (on "the computer").
  await A.getByRole('button', { name: /AI agent/ }).click()
  await A.getByRole('button', { name: 'On my computer' }).click()
  await A.getByPlaceholder('Name in your chats').fill('P-301')
  await A.getByRole('button', { name: 'Make a pairing code' }).click()
  const code = (await A.locator('.pairing-code').textContent({ timeout: 10000 })).trim()
  const comp = await (await bC.newContext()).newPage()
  await comp.route(URL + '/agent-sim', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><title>agent</title>${CRYPTO}<script>${SIM}</script>` }))
  await comp.goto(URL + '/agent-sim')
  await comp.evaluate(async ({ code, RV }) => { window.agent = await window.startAgent({ code, rvUrl: RV, name: 'P-301', title: 'Vacuum pump P-301', pq: window.simCrypto?.pq ?? null }) }, { code, RV })
  await A.getByText('● online').waitFor({ timeout: 30000 })
  console.log('ok: Ana\'s agent paired and online')
  await A.locator('.thread__head button').first().click()

  // Ana makes a group with Boris and adds her agent.
  await A.getByRole('button', { name: /New group/ }).click()
  await A.getByPlaceholder('Group name').fill('Reactor room')
  await A.locator('label', { hasText: 'boris' }).locator('input').check()
  await A.getByRole('button', { name: 'Create' }).click()
  await B.locator('.item', { hasText: 'Reactor room' }).waitFor({ timeout: 30000 })
  await A.locator('.thread__head .grow').click()
  await A.getByRole('button', { name: /Add my agent/ }).click()
  await A.getByRole('button', { name: /\+ 🤖 P-301/ }).click()
  await B.locator('.item', { hasText: 'Reactor room' }).click()
  await B.getByText(/P-301 joined, added by ana/).waitFor({ timeout: 30000 })
  console.log('ok: Boris sees:', await B.locator('.sysline', { hasText: 'P-301' }).innerText())
  await comp.waitForFunction(() => window.agent.log.some((l) => l.startsWith('members of Reactor room')), null, { timeout: 20000 })
  console.log('agent got:', await comp.evaluate(() => window.agent.log.find((l) => l.startsWith('members'))))

  // Boris asks the agent; both see its answer.
  await say(B, 'P-301, what is the pump state?')
  for (const p of [A, B]) await p.getByText('boris, on my computer: P-301, what is the pump state?').waitFor({ timeout: 30000 })
  console.log('ok: the answer, on Boris\'s phone by', await B.locator('.bubble.agentmsg .bubble__author').first().innerText())
  // A message not for the agent: it stays quiet.
  await say(A, 'Coffee later?')
  await A.waitForTimeout(2500)
  console.log('agent quiet when not addressed:', await A.locator('.bubble.agentmsg').count() === 1)

  // A proposal: buttons only for Ana; both see the decision and the confirmation.
  await say(B, 'P-301 propose a fix')
  for (const p of [A, B]) await p.locator('.proposal').first().waitFor({ timeout: 30000 })
  const bBtns = await B.locator('.proposal').getByRole('button', { name: 'Approve' }).count()
  const aBtns = await A.locator('.proposal').getByRole('button', { name: 'Approve' }).count()
  console.log('Approve button: Ana', aBtns, '| Boris', bBtns, '|', await B.locator('.proposal .faint').innerText())
  await A.locator('.proposal').getByRole('button', { name: 'Approve' }).click()
  await B.locator('.proposal__decision').waitFor({ timeout: 30000 })
  console.log('Boris sees:', await B.locator('.proposal__decision').innerText())
  await B.getByText(/Approved by ana\. Checking the readings/).waitFor({ timeout: 30000 })
  console.log('ok: the agent confirmed, seen by Boris')
  if (aBtns !== 1 || bBtns !== 0) problems.push('the buttons')

  // A group call: Ana lets the agent listen; Boris sees it and stops it.
  await A.waitForTimeout(2000)
  await A.getByRole('button', { name: 'Group call' }).click()
  await B.getByRole('button', { name: 'Join' }).click({ timeout: 30000 })
  for (const p of [A, B]) await p.getByText('2 in the call').waitFor({ timeout: 30000 })
  for (let i = 0; i < 30 && !(await A.locator('.gcall__name').allTextContents()).every((x) => !x.includes('…')); i++) await A.waitForTimeout(1000)
  // O-2: everyone opts in. First Boris refuses: the agent hears nothing.
  await A.getByRole('button', { name: /Ask to let P-301 listen/ }).click()
  await B.getByRole('button', { name: 'Allow' }).waitFor({ timeout: 20000 })
  console.log('Boris is asked:', (await B.locator('.gcall__listening').innerText()).replace(/\s+/g, ' ').slice(0, 110))
  console.log('Ana waits:', (await A.locator('.gcall__listening').innerText()).replace(/\s+/g, ' ').slice(-60))
  await A.waitForTimeout(2500)
  const before = await comp.evaluate(() => ({ audio: Object.keys(window.agent.audio).length, listening: window.agent.log.filter((l) => l.startsWith('listening')).length }))
  console.log('before Boris answers, the agent has: audio streams', before.audio, '| listening messages', before.listening)
  await B.getByRole('button', { name: 'Refuse' }).click()
  await A.getByText(/boris said no: P-301 does not listen/).waitFor({ timeout: 20000 })
  await A.waitForTimeout(2000)
  const refused = await comp.evaluate(() => ({ audio: Object.keys(window.agent.audio).length, listening: window.agent.log.filter((l) => l.startsWith('listening')).length }))
  console.log('after Boris refused: Ana sees "boris said no"; the agent has: audio streams', refused.audio, '| listening messages', refused.listening)
  if (before.audio || before.listening || refused.audio || refused.listening) problems.push('the agent heard something without consent')
  // Then Ana asks again and Boris allows: it listens.
  await A.getByRole('button', { name: /Ask to let P-301 listen/ }).click()
  await B.getByRole('button', { name: 'Allow' }).click({ timeout: 20000 })
  await B.locator('.gcall__listening', { hasText: 'is listening' }).waitFor({ timeout: 20000 })
  console.log('Boris sees:', (await B.locator('.gcall__listening').innerText()).replace(/\s+/g, ' '))
  await A.waitForTimeout(6000)
  const audio = await comp.evaluate(() => Object.values(window.agent.audio).map((x) => `${x.speaker.name}: ${x.chunks} chunks`))
  console.log('the agent receives audio:', audio)
  await B.locator('.gcall__listening').getByRole('button', { name: 'Stop' }).click()
  await A.locator('.gcall__listening', { hasText: 'is listening' }).waitFor({ state: 'detached', timeout: 20000 })
  console.log('ok: Boris stopped it; on Ana\'s phone the banner is gone')
  await B.locator('.gcall__chat').getByText(/I heard 2 people/).waitFor({ timeout: 30000 })
  console.log('in the call\'s chat:', (await B.locator('.gcall__chat').getByText(/I heard 2 people/).innerText()))
  console.log('agent log:', await comp.evaluate(() => window.agent.log.filter((l) => l.startsWith('listening') || l.startsWith('out of order'))))
  // Each stream's chunks, joined, are one playable file: decoded here.
  const decoded = await comp.evaluate(async () => Promise.all(Object.values(window.agent.audio).map(async (x) => {
    const joined = new Uint8Array(x.parts.reduce((n, p) => n + atob(p).length, 0)); let o = 0
    for (const p of x.parts) { const b = Uint8Array.from(atob(p), (ch) => ch.charCodeAt(0)); joined.set(b, o); o += b.length }
    try { const buf = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(joined.buffer); return `${x.speaker.name}: ${buf.duration.toFixed(1)} s decoded` } catch (e) { return `${x.speaker.name}: not decodable (${e.message})` }
  })))
  console.log('the audio files:', decoded)
  if (!decoded.every((d) => d.includes('decoded'))) problems.push('audio not decodable')
  if (audio.length !== 2) problems.push('audio streams')
  await A.getByRole('button', { name: 'Leave' }).click()
  await B.getByRole('button', { name: 'Leave' }).click()
  await B.getByText(/started listening to the call/).waitFor({ timeout: 10000 })
  console.log('the group chat keeps:', await B.locator('.sysline', { hasText: /listening/ }).allTextContents())
  console.log('problems:', problems.length ? problems : 'none')
  await Promise.all([bA, bB, bC].map((b) => b.close()))
})().catch(async (e) => {
  console.log('FAILED', e.message.split('\n')[0])
  for (const [k, p] of Object.entries(global.__pages ?? {})) console.log(k, ':', (await p.locator('body').innerText().catch(() => '?')).replace(/\s+/g, ' ').slice(0, 400))
  process.exit(1)
})
