// Forward secrecy in real browsers: a conversation in both directions
// continues after both phones reload (the ratchet state saved, encrypted).
// Needs a server and `npm run preview`.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = 'http://127.0.0.1:5195'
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
const open = async (p, who) => p.locator('.item', { hasText: who }).first().click()
;(async () => {
  const b = await chromium.launch({ headless: true })
  const [A, B] = [await (await b.newContext()).newPage(), await (await b.newContext()).newPage()]
  const tag = Date.now() % 100000, ua = `anna${tag}`, ub = `boris${tag}`
  await signUp(A, ua); await signUp(B, ub); await add(A, ub); await add(B, ua)
  await open(A, 'boris'); await open(B, 'anna')
  for (const [from, to, text] of [[A, B, 'one'], [B, A, 'two'], [A, B, 'three'], [B, A, 'four']]) { await say(from, text); await to.getByText(text, { exact: true }).waitFor({ timeout: 10000 }) }
  // Both reload: the ratchet must continue from its saved (encrypted) state.
  await A.reload(); await B.reload()
  await open(A, 'boris'); await open(B, 'anna')
  for (const [from, to, text] of [[A, B, 'after reload five'], [B, A, 'after reload six'], [A, B, 'seven']]) { await say(from, text); await to.getByText(text, { exact: true }).waitFor({ timeout: 10000 }) }
  console.log('ok: the conversation continues in both directions after both phones reload')
  console.log('unreadable notices:', await A.locator('.sysline', { hasText: 'could not be read' }).count() + await B.locator('.sysline', { hasText: 'could not be read' }).count())
  await b.close()
})().catch((e) => { console.log('FAILED:', e.message.split('\n')[0]); process.exit(1) })
