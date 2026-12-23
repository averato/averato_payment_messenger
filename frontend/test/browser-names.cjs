// Names the server cannot read (apm_names), in real browsers: a new account's
// name shows to a contact who knows the username; a look-alike username is
// refused with words; a recovered phone gets its username and name back from
// its own encrypted profile; the server's answers carry no readable name.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PIN = '246810'
async function signUp(page, user, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(user)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name)
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
}
const words = async (page) => {
  await page.locator('ol.words li').first().waitFor({ timeout: 30000 })
  const w = (await page.locator('ol.words li').allTextContents()).join(' ')
  await page.getByRole('button', { name: 'I have written them down' }).click()
  return w
}
;(async () => {
  const tag = Date.now() % 100000, ua = `nora${tag}`, ub = `pavel${tag}`
  const b = await chromium.launch({ headless: true })
  const ctx = () => b.newContext({ viewport: { width: 390, height: 900 } })
  const A = await (await ctx()).newPage(), B = await (await ctx()).newPage(), L = await (await ctx()).newPage(), N = await (await ctx()).newPage()
  const problems = [], seen = []
  for (const p of [A, B, N]) {
    p.on('pageerror', (e) => problems.push(e.message))
    p.on('response', async (r) => { if (/\/api\/(users|accounts|me)/.test(r.url())) seen.push(await r.text().catch(() => '')) })
  }
  await signUp(A, ua, 'Нора Иванова'); const wa = await words(A)
  await signUp(B, ub, 'Pavel K'); await words(B)

  // A look-alike of Nora's username (o -> 0, a dot in the middle) is refused.
  await signUp(L, `n0ra${tag}`, 'Not Nora')
  console.log('look-alike:', await L.locator('.bad, .hint.bad, p.bad, .msg').first().innerText({ timeout: 20000 }).catch(() => L.locator('body').innerText().then((t) => t.slice(0, 160))))
  await signUp(L, `no.ra${tag}`, 'Not Nora')
  const dot = await L.getByText('too like an existing one').first().isVisible({ timeout: 20000 }).catch(() => false)
  console.log('look-alike with a dot refused:', dot)

  // Pavel adds Nora by her username: he sees her name, though the server could not read it.
  await B.getByPlaceholder('Their username').fill(ua); await B.getByRole('button', { name: 'Add', exact: true }).click()
  await A.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await B.locator('.item', { hasText: 'Нора Иванова' }).first().waitFor({ timeout: 20000 })
  await A.locator('.item', { hasText: 'Pavel K' }).first().waitFor({ timeout: 20000 })
  console.log('ok: Pavel sees', await B.locator('.item', { hasText: 'Нора' }).first().locator('b').innerText(), '+', await B.locator('.item', { hasText: 'Нора' }).first().locator('.faint').first().innerText())

  // A new phone with Nora's words: her username and name come back.
  await N.goto(URL)
  await N.getByRole('button', { name: 'I have recovery words' }).click()
  await N.getByPlaceholder('Your 12 recovery words').fill(wa)
  await N.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await N.keyboard.type(PIN); await N.keyboard.press('Enter'); await N.waitForTimeout(400) }
  await N.getByRole('button', { name: /Me/ }).click({ timeout: 30000 })
  await N.getByText(`@${ua}`).first().waitFor({ timeout: 20000 })
  console.log('ok: recovered phone shows', await N.locator('.card.center h2').innerText(), `@${ua}`)

  const leaked = seen.filter((t) => t.includes('Нора') || t.includes('Pavel K') || (t.includes(ua) && !t.includes('"username"')))
  console.log('server answers with a readable name:', leaked.length, 'of', seen.length)
  if (leaked.length || !dot) problems.push('names readable or look-alike accepted')
  console.log('problems:', problems.length ? problems : 'none')
  await b.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
