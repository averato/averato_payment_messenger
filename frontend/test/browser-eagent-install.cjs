// "On my computer" offers to install eagent (when the server says so): the
// link opens our copy of the eagent team's page, whose command carries the
// pairing code; the code is not left in the address; the site's policy blocks nothing.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
;(async () => {
  const b = await chromium.launch({ headless: true })
  const ctx = await b.newContext({ viewport: { width: 390, height: 900 } })
  const phone = await ctx.newPage()
  const problems = []
  phone.on('pageerror', (e) => problems.push(e.message))
  await phone.goto(URL)
  await phone.getByRole('button', { name: 'Create my account' }).click()
  await phone.getByPlaceholder('Username').fill(`inst${Date.now() % 100000}`); await phone.getByPlaceholder('Your name, as contacts see it').fill('Ivan')
  await phone.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await phone.keyboard.type('246810'); await phone.keyboard.press('Enter'); await phone.waitForTimeout(300) }
  await phone.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
  await phone.getByRole('button', { name: /AI agent/ }).click()
  await phone.getByRole('button', { name: 'On my computer' }).click()
  await phone.getByPlaceholder('Name in your chats').fill('Home agent')
  await phone.getByRole('button', { name: 'Make a pairing code' }).click()
  const code = (await phone.locator('.pairing-code').textContent({ timeout: 10000 })).trim()
  const link = phone.getByRole('link', { name: /Install eagent/ })
  console.log('link shown:', await link.isVisible({ timeout: 10000 }).catch(() => false))
  const [page] = await Promise.all([ctx.waitForEvent('page'), link.click()])
  const csp = []
  page.on('console', (m) => { if (/Content Security Policy|Refused/i.test(m.text())) csp.push(m.text()) })
  page.on('pageerror', (e) => problems.push(e.message))
  await page.waitForLoadState('load'); await page.waitForTimeout(800)
  const cmd = await page.locator('#cmd').textContent()
  console.log('command:', cmd.replace(code, 'AV2-…(the code)'))
  console.log('carries the code:', cmd.includes(`--pair ${code}`), '| test city:', cmd.includes('--test-city'))
  console.log('code left in the address:', page.url().includes(code.slice(4, 12)), '| styled:', await page.locator('section').first().evaluate((e) => getComputedStyle(e).borderRadius))
  console.log('policy blocked:', csp.length ? csp : 'nothing')
  if (!cmd.includes(code) || csp.length || page.url().includes(code.slice(4, 12))) problems.push('install page')
  console.log('problems:', problems.length ? problems : 'none')
  await b.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
