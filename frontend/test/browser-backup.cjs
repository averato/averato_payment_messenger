// A backup of contacts and chats: saved to a file, restored on a new phone
// after the recovery words; the chat goes on there.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const path = require('path'), os = require('os')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PIN = '246810'
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.locator('ol.words li').first().waitFor({ timeout: 30000 })
  const words = (await page.locator('ol.words li').allTextContents()).join(' ')
  await page.getByRole('button', { name: 'I have written them down' }).click()
  return words
}
const tab = (p, name) => p.getByRole('button', { name: new RegExp(name) }).click()
const say = async (p, text) => { await p.getByPlaceholder('Message').fill(text); await p.keyboard.press('Enter') }
;(async () => {
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`
  const b1 = await chromium.launch({ headless: true }), b2 = await chromium.launch({ headless: true })
  const A = await (await b1.newContext({ viewport: { width: 390, height: 900 }, acceptDownloads: true })).newPage()
  const B = await (await b2.newContext({ viewport: { width: 390, height: 900 } })).newPage()
  const problems = []
  for (const p of [A, B]) p.on('pageerror', (e) => problems.push(e.message))
  const words = await signUp(A, ua); await signUp(B, ub)
  await A.getByPlaceholder('Their username').fill(ub); await A.getByRole('button', { name: 'Add', exact: true }).click()
  await B.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await A.locator('.dot-online').first().waitFor({ timeout: 20000 })
  await A.locator('.item', { hasText: 'boris' }).first().click(); await B.locator('.item', { hasText: 'ana' }).first().click()
  await say(A, 'Before the backup'); await B.getByText('Before the backup').waitFor({ timeout: 30000 })
  await say(B, 'Reply before the backup'); await A.getByText('Reply before the backup').waitFor({ timeout: 30000 })
  // Ana saves a backup file.
  await A.getByRole('button', { name: '←' }).click(); await tab(A, 'Me')
  const [dl] = await Promise.all([A.waitForEvent('download'), A.getByRole('button', { name: 'Save a backup file' }).click()])
  const file = path.join(os.tmpdir(), dl.suggestedFilename()); await dl.saveAs(file)
  console.log('ok: backup saved as', dl.suggestedFilename(), '| contains the text in clear?', require('fs').readFileSync(file, 'utf8').includes('Before the backup'))
  // The old phone is lost (closed): a new phone, the recovery words, then the file.
  await A.context().close()
  const N = await (await b1.newContext({ viewport: { width: 390, height: 900 } })).newPage(); N.on('pageerror', (e) => problems.push(e.message))
  await N.goto(URL)
  await N.getByRole('button', { name: 'I have recovery words' }).click()
  await N.getByPlaceholder('Your 12 recovery words').fill(words)
  await N.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await N.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await N.keyboard.type(PIN); await N.keyboard.press('Enter'); await N.waitForTimeout(400) }
  await tab(N, 'Me')
  await N.locator('input[type=file]').setInputFiles(file)
  await N.getByText(/Restored: 1 contacts and 2 messages/).waitFor({ timeout: 15000 })
  console.log('ok:', await N.getByText(/Restored:/).textContent())
  await tab(N, 'Chats'); await N.locator('.item', { hasText: 'boris' }).first().click()
  await N.getByText('Reply before the backup').waitFor({ timeout: 10000 })
  console.log('ok: the chat is back on the new phone')
  // The chat goes on (new sessions on both sides).
  await say(N, 'From my new phone'); await B.getByText('From my new phone').waitFor({ timeout: 45000 })
  await say(B, 'Welcome back'); await N.getByText('Welcome back').waitFor({ timeout: 45000 })
  console.log('ok: messages both ways after the restore')
  // Another account's words cannot open it.
  const X = await (await b2.newContext()).newPage(); await signUp(X, `xena${tag}`); await tab(X, 'Me')
  await X.locator('input[type=file]').setInputFiles(file)
  console.log('another account:', await X.locator('.card .error').first().textContent({ timeout: 10000 }))
  console.log('problems:', problems.length ? problems : 'none')
  await b1.close(); await b2.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
