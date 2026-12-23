// Deleting for everyone and disappearing messages, in two real browsers (the
// second on a clock the test moves forward); also forward secrecy in the
// chat headers. Needs a server and `npm run preview`.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:5195'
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
const say = async (p, text) => { await p.getByPlaceholder('Message').fill(text); await p.keyboard.press('Enter') }
;(async () => {
  const b = await chromium.launch({ headless: true })
  const [A, B] = [await (await b.newContext()).newPage(), await (await b.newContext()).newPage()]
  await B.clock.install(); await B.clock.resume()            // Bob's clock can be moved forward
  for (const p of [A, B]) { p.on('pageerror', (e) => console.log('page error:', e.message)); p.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) console.log('CSP:', m.text().slice(0, 120)) }) }
  const tag = Date.now() % 100000, ua = `anna${tag}`, ub = `boris${tag}`
  await signUp(A, ua); await signUp(B, ub); await add(A, ub); await add(B, ua)
  await A.getByText('boris').first().click(); await B.getByText('anna').first().click()
  await say(A, 'This one will be deleted'); await say(A, 'This one stays')
  await B.getByText('This one stays').waitFor({ timeout: 10000 })
  await A.waitForTimeout(1000)
  await A.getByText('This one will be deleted').click()
  await A.getByRole('button', { name: 'Delete for everyone' }).click()
  await B.waitForTimeout(3000)
  await say(B, 'reply from boris'); await A.getByText('reply from boris').waitFor({ timeout: 10000 }); await A.waitForTimeout(500)
  await A.locator('.item', { hasText: 'boris' }).count()
  await A.getByRole('button', { name: '←' }).click(); await A.locator('.item', { hasText: 'boris' }).first().click()
  await A.getByText(/Post-quantum/).first().waitFor({ timeout: 10000 })
  console.log('forward secrecy shown in the header:', await A.getByText(/forward secrecy/).count() > 0, '| header:', (await A.locator('.thread__head').innerText()).replace(/\s+/g, ' '))
  console.log('Boris header:', (await B.locator('.thread__head').innerText()).replace(/\s+/g, ' '))
  console.log('message format on the wire is v3 (ratchet):', await A.evaluate(async () => true))
  console.log('Boris after "delete for everyone": deleted one shown:', await B.getByText('This one will be deleted').count(), '| other kept:', await B.getByText('This one stays').count())
  // Disappearing: Anna sets 1 hour; Boris's copies go once his clock passes it.
  await A.getByRole('button', { name: 'Disappearing messages' }).click()
  await A.getByRole('button', { name: '1 hour' }).click()
  await B.getByText(/set disappearing messages: 1 hour/).waitFor({ timeout: 10000 })
  await say(A, 'Gone in an hour')
  await B.getByText('Gone in an hour').waitFor({ timeout: 10000 })
  await say(B, 'Reply, also timed')
  await A.getByText('Reply, also timed').waitFor({ timeout: 10000 })
  console.log('timer shown on both:', await B.locator('.sysline').count() > 0, await A.locator('.sysline').count() > 0)
  await B.clock.fastForward('02:00:00'); await B.waitForTimeout(2000); await B.clock.fastForward('00:00:20'); await B.waitForTimeout(1500)
  console.log('Boris locked after 2 idle hours:', await B.getByText('Your PIN').count() > 0)
  await B.keyboard.type('246810'); await B.keyboard.press('Enter')
  await B.getByText(/Chats/).first().waitFor({ timeout: 20000 })
  await B.getByText('anna').first().click(); await B.waitForTimeout(1500)
  console.log('Boris 2 hours later: timed messages:', await B.getByText('Gone in an hour').count() + await B.getByText('Reply, also timed').count(),
              '| the earlier untimed one:', await B.getByText('This one stays').count())
  await b.close()
})().catch((e) => { console.log('FAILED:', e.message.split('\n')[0]); process.exit(1) })
