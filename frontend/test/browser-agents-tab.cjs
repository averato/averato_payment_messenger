// The Agents tab, in a real browser: a person with more than one agent of
// their own sees them all in one place, each with where it runs, whether it is
// reachable, its pairing code while it waits, and the way into its chat.
//
// Two agents are made here (a person may keep one on each machine they run);
// neither is paired, since pairing needs the agent on that computer.
//   APP_URL=http://127.0.0.1:8106 PLAYWRIGHT_CORE=… node test/browser-agents-tab.cjs
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const T = 45000

;(async () => {
  const b = await chromium.launch({ headless: true })
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage()
  const errs = []
  p.on('pageerror', (e) => errs.push(e.message.slice(0, 160)))

  await p.goto(URL)
  await p.getByRole('button', { name: 'Create my account' }).click()
  await p.getByPlaceholder('Username').fill(`agents${Date.now() % 100000}`)
  await p.getByPlaceholder('Your name, as contacts see it').fill('Agents Tester')
  await p.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await p.keyboard.type('246810'); await p.keyboard.press('Enter'); await p.waitForTimeout(300) }
  await p.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })

  // The tab exists beside the others, and says so when there is nothing in it.
  await p.getByRole('button', { name: /Agents/ }).click()
  const screen = p.locator('.screen').last()
  await p.getByText('None yet. An agent of your own runs on a computer you keep').waitFor({ timeout: T })
  console.log('ok: the tab is there, and empty when there are no agents')

  // Two agents of my own. Each lands in its own chat, so come back each time.
  for (const n of [1, 2]) {
    await p.getByRole('button', { name: /Agents/ }).click()
    await p.getByRole('button', { name: /An agent on my computer/ }).click()
    await p.getByText('Check and sign').waitFor({ timeout: 3000 }).catch(() => {})   // none expected
    await p.waitForTimeout(1200)
    console.log(`ok: agent ${n} made`)
  }

  await p.getByRole('button', { name: /Agents/ }).click()
  await p.waitForTimeout(800)
  const text = (await screen.innerText()).replace(/\n+/g, ' | ')
  console.log('tab:', text.slice(0, 300))
  const must = [
    ['both agents counted', /2 in all/],
    ['the section for my own machines', /On my own computers/i],
    ['each waiting to pair', /waiting to pair/],
    ['a pairing code', /Its pairing code: [A-Z0-9-]+/],
    ['no money yet, said plainly', /No AVER account of its own yet/],
    ['where its money is set', /Market → My offers → My agents/],
  ]
  for (const [what, re] of must) if (!re.test(text)) throw new Error(`the tab lacks ${what} (${re})`)
  const codes = [...text.matchAll(/Its pairing code: ([A-Z0-9-]+)/g)].map((m) => m[1])
  if (codes.length !== 2 || codes[0] === codes[1]) throw new Error(`each agent needs its own pairing code (${codes.join(', ')})`)
  console.log('ok: two agents, each with its own pairing code:', codes.join(' and '))

  // Renaming one, and the name sticking.
  const first = p.locator('.card', { hasText: 'waiting to pair' }).first()
  await first.getByRole('button', { name: 'Rename' }).click()
  await first.getByLabel('Rename').fill('The one in the workshop')
  await first.getByRole('button', { name: 'Save' }).click()
  await p.getByText('The one in the workshop').waitFor({ timeout: T })
  console.log('ok: renamed, and the new name shows')

  // And the way into its conversation, from here.
  await p.locator('.card', { hasText: 'The one in the workshop' }).getByRole('button', { name: 'Open its chat' }).click()
  await p.getByText(/Pair it|pairing|Waiting/i).first().waitFor({ timeout: T })
  console.log('ok: its chat opens from the tab')

  if (errs.length) throw new Error('page errors: ' + errs.join(' ;; '))
  console.log('ok: no page errors')
  await b.close()
})().catch((e) => { console.error('FAILED:', e.message.split('\n')[0]); process.exit(1) })
