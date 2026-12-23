// The test city in three browsers: recovery through trusted contacts (P-6).
// Ana chooses Bo and Cy as trusted contacts (2 of 2); Bo asks for Ana's
// account to move to a new wallet and confirms, signing exactly the recovery
// text; Cy confirms; Ana's phone then shows the warning and cancels the move.
// APP_URL defaults to the test messenger on the build host (:8106).
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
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
const security = async (p) => {
  await p.getByRole('button', { name: /Chats/ }).click(); await p.getByRole('button', { name: /AVER/ }).click()
  await p.locator('.card', { hasText: 'Account security' }).getByRole('button', { name: 'Open' }).click({ timeout: 30000 })
  await p.waitForTimeout(2500)
}
const screen = async (p) => (await p.locator('.screen').first().innerText()).replace(/\n+/g, ' | ')
;(async () => {
  const b = await chromium.launch({ headless: true })
  const ctx = () => b.newContext({ viewport: { width: 390, height: 900 } })
  const [A, B, C, D] = [await (await ctx()).newPage(), await (await ctx()).newPage(), await (await ctx()).newPage(), await (await ctx()).newPage()]
  for (const p of [A, B, C, D]) p.on('pageerror', (e) => console.log('page error:', e.message))
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `bo${tag}`, uc = `cy${tag}`
  await signUp(A, ua); await signUp(B, ub); await signUp(C, uc); await signUp(D, `ana${tag}new`)
  await add(A, ub); await add(A, uc); await add(B, ua); await add(C, ua)
  await openAver(A, 'Ana Recovery Test'); await openAver(B, 'Bo Recovery Test'); await openAver(C, 'Cy Recovery Test')
  // The contacts' AVER ids arrive with their profiles: reopen to have them.
  for (const p of [A, B, C]) { await p.reload(); await p.waitForTimeout(4000) }
  console.log('ok: three AVER accounts on the new account contracts')

  // 1. Ana chooses Bo and Cy, both must confirm, and signs it.
  await security(A)
  await A.getByRole('button', { name: 'Choose trusted contacts' }).click()
  for (const n of ['bo', 'cy']) await A.locator('label', { hasText: new RegExp(`^${n}`) }).locator('input').check()
  await A.getByLabel('How many must confirm').selectOption('2')
  await A.getByRole('button', { name: 'Save' }).click()
  await A.getByText('Check and sign').waitFor({ timeout: 30000 })
  console.log('Ana signs (contacts):', (await A.locator('.screen').first().innerText()).replace(/\n+/g, ' | ').slice(0, 400))
  await A.getByRole('button', { name: /^Sign$/ }).click()
  for (let i = 0; i < 15 && !/must confirm before/.test(await screen(A)); i++) await A.waitForTimeout(2000)
  console.log('Ana:', (await screen(A)).match(/Trusted contacts \|[^|]*\|?[^|]*/)?.[0])

  // 2. Bo asks for Ana's account to move to a new wallet, and confirms.
  // Ana's new phone: a new messenger account, no AVER account; it shows its wallet.
  await D.getByRole('button', { name: /AVER/ }).click()
  await D.getByRole('button', { name: 'I had an account on a phone I lost' }).click()
  const NEW = (await D.locator('.card', { hasText: 'Getting your account back' }).locator('.mono').textContent()).trim()
  console.log('new phone shows its wallet:', NEW, '|', (await D.locator('.card', { hasText: 'Getting your account back' }).innerText()).includes('No trusted contact has asked yet'))
  await security(B)
  await B.getByRole('button', { name: 'Help someone recover their account' }).click()
  await B.getByLabel('Whose account').selectOption({ label: ua.replace(/\d+$/, '') })
  await B.getByLabel('Their new wallet').fill(NEW)
  await B.getByRole('button', { name: 'Ask for the move' }).click()
  await B.getByText('Asked. Now confirm it yourself').waitFor({ timeout: 30000 })
  console.log('Bo sees the text:', (await B.locator('pre').first().textContent()).replace(/\n/g, ' / '))
  await B.locator('.card', { hasText: 'Asked. Now confirm' }).getByRole('button', { name: 'Confirm' }).click()
  await B.waitForTimeout(4000)

  // 3. Cy sees the request, reads it, confirms.
  await security(C)
  console.log('Cy:', (await screen(C)).match(/Someone needs your help.*?(?=\| This phone|$)/)?.[0]?.slice(0, 700))
  await C.locator('.card', { hasText: 'Someone needs your help' }).getByRole('button', { name: 'Confirm' }).first().click()
  await C.waitForTimeout(5000)

  // 4. Ana's phone: the warning, and cancelling the move.
  for (let i = 0; i < 15; i++) { await security(A); if (/moving your account/.test(await screen(A))) break; await A.waitForTimeout(3000) }
  console.log('Ana sees:', (await screen(A)).match(/⚠[^|]*/)?.[0])
  for (let i = 0; i < 6 && !/moves to this phone on/.test(await D.locator('.screen').first().innerText()); i++) await D.waitForTimeout(2500)
  console.log('new phone sees:', (await D.locator('.screen').first().innerText()).match(/Your account moves to this phone on[^\n]*/)?.[0])
  await A.getByRole('button', { name: 'Cancel the move' }).click()
  await A.getByText('Check and sign').waitFor({ timeout: 30000 })
  console.log('Ana signs (cancel):', (await A.locator('.screen').first().innerText()).replace(/\n+/g, ' | ').slice(0, 400))
  await A.getByRole('button', { name: /^Sign$/ }).click()
  await A.waitForTimeout(6000)
  console.log('right after signing the cancel:', (await screen(A)).slice(0, 300))
  for (let i = 0; i < 15; i++) { await A.waitForTimeout(3000); await security(A); if (!/moving your account/.test(await screen(A))) break }
  console.log('after cancelling, the warning is gone:', !/moving your account/.test(await screen(A)))
  for (let i = 0; i < 6 && !/cancelled from your old phone/.test(await D.locator('.screen').first().innerText()); i++) await D.waitForTimeout(2500)
  console.log('new phone sees the cancel:', /cancelled from your old phone/.test(await D.locator('.screen').first().innerText()))
  await b.close()
})().catch((e) => { console.log('FAILED:', e.message.split('\n')[0]); process.exit(1) })
