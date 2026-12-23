const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
;(async () => {
  const b = await chromium.launch({ headless: true })
  const ctx = await b.newContext({ viewport: { width: 390, height: 800 } })
  let p = await ctx.newPage()
  const problems = []
  p.on('pageerror', (e) => problems.push(e.message))
  await p.goto(URL)
  await p.getByRole('button', { name: 'Create my account' }).click()
  await p.getByPlaceholder('Username').fill(`intro${Date.now() % 100000}`); await p.getByPlaceholder('Your name, as contacts see it').fill('Intro')
  await p.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await p.keyboard.type('246810'); await p.keyboard.press('Enter'); await p.waitForTimeout(300) }
  await p.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
  // A new tab (the app opened again): the introduction first.
  // Reopened after the unlock has run out (the chosen idle time): the intro, then the PIN pad.
  await p.evaluate(() => { localStorage.removeItem('apm-unlocked'); sessionStorage.clear() })
  await p.close(); p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(e.message))
  await p.goto(URL)
  await p.getByRole('button', { name: 'Unlock with my PIN' }).waitFor({ timeout: 15000 })
  console.log('introduction:', (await p.locator('.card.hero').innerText()).replace(/\s+/g, ' ').slice(0, 260))
  await p.screenshot({ path: require('os').tmpdir() + '/averato-intro.png' })
  await p.getByRole('button', { name: 'Unlock with my PIN' }).click()
  await p.keyboard.type('246810'); await p.keyboard.press('Enter')
  await p.getByRole('button', { name: /Chats/ }).waitFor({ timeout: 20000 })
  console.log('ok: unlocked after the introduction')
  // Locked again in the same tab: straight to the PIN pad.
  await p.getByRole('button', { name: /Me/ }).click(); await p.getByRole('button', { name: 'Lock' }).click()
  await p.waitForTimeout(800)
  console.log('locked again, introduction shown?', await p.getByRole('button', { name: 'Unlock with my PIN' }).count() > 0, '| PIN pad shown?', await p.getByText('Your PIN').count() > 0)
  console.log('problems:', problems.length ? problems : 'none')
  await b.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
