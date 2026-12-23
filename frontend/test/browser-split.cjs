// Splitting a bill in a group, paid with one tap; the AVER history as CSV.
const fs = require('fs')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PIN = '246810'
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
async function openAver(p, fullName) {
  await p.getByRole('button', { name: /AVER/ }).click()
  await p.getByPlaceholder('Your full name').fill(fullName)
  await p.getByRole('button', { name: 'Open my AVER account' }).click()
  await p.getByText('Your AVER id, to be paid').waitFor({ timeout: 30000 })
  for (let i = 0; i < 20 && !/100/.test(await p.locator('.balance').first().textContent()); i++) { await p.getByRole('button', { name: /Chats/ }).click(); await p.waitForTimeout(1500); await p.getByRole('button', { name: /AVER/ }).click(); await p.waitForTimeout(1500) }
  await p.getByRole('button', { name: /Chats/ }).click()
}
async function befriend(x, y, uy) {
  await x.getByPlaceholder('Their username').fill(uy); await x.getByRole('button', { name: 'Add', exact: true }).click()
  await y.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await x.locator('.item', { hasText: uy.replace(/\d+$/, '') }).locator('.dot-online').waitFor({ timeout: 30000 })
}
;(async () => {
  const tag = Date.now() % 100000, [ua, ub, uc] = ['ana', 'boris', 'cleo'].map((n) => `${n}${tag}`)
  const br = await Promise.all([0, 1, 2].map(() => chromium.launch({ headless: true })))
  const [A, B, C] = await Promise.all(br.map(async (b) => (await b.newContext({ viewport: { width: 390, height: 1000 }, acceptDownloads: true })).newPage()))
  const problems = []
  for (const p of [A, B, C]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(B, ub); await signUp(C, uc)
  await openAver(A, 'Ana Split Test'); await openAver(B, 'Boris Split Test'); await openAver(C, 'Cleo Split Test')
  await befriend(A, B, ub); await befriend(C, B, ub)
  await B.getByRole('button', { name: /New group/ }).click()
  await B.getByPlaceholder('Group name').fill('Dinner')
  for (const n of ['ana', 'cleo']) await B.locator('label', { hasText: n }).locator('input').check()
  await B.getByRole('button', { name: 'Create' }).click()
  await A.locator('.item', { hasText: 'Dinner' }).click({ timeout: 30000 }); await C.locator('.item', { hasText: 'Dinner' }).click({ timeout: 30000 })
  // Boris paid 9 AVER for dinner: split among the three.
  await B.getByRole('button', { name: /Split a bill/ }).click()
  await B.getByPlaceholder('Total AVER').fill('9'); await B.getByPlaceholder('What for').fill('Dinner at Ribarnika')
  console.log('Boris sees:', await B.locator('.panel .faint').textContent())
  await B.getByRole('button', { name: 'Ask everyone for their share' }).click()
  await A.getByText(/paid 9 AVER/).waitFor({ timeout: 45000 })
  console.log('Ana sees:', (await A.locator('.bubble', { hasText: 'paid 9 AVER' }).innerText()).replace(/\s+/g, ' '))
  await A.getByRole('button', { name: 'Pay 3 AVER' }).click()
  await A.locator('.panel').getByRole('button', { name: 'Pay' }).click()
  await A.getByText('Check and sign').waitFor({ timeout: 30000 })
  await A.getByRole('button', { name: 'Sign and pay' }).click()
  await B.getByText(/ana paid 3 AVER/).waitFor({ timeout: 60000 })
  console.log('ok: Ana paid her share; Boris sees:', (await B.locator('.bubble', { hasText: 'paid 9 AVER' }).locator('.faint').innerText()))
  // Boris's history as CSV.
  await B.getByRole('button', { name: /AVER/ }).click()
  await B.getByRole('button', { name: 'Export (CSV)' }).waitFor({ timeout: 20000 })
  for (let i = 0; i < 10 && !/103/.test(await B.locator('.balance').first().textContent()); i++) { await B.getByRole('button', { name: /Chats/ }).click(); await B.waitForTimeout(1500); await B.getByRole('button', { name: /AVER/ }).click(); await B.waitForTimeout(1500) }
  const [dl] = await Promise.all([B.waitForEvent('download'), B.getByRole('button', { name: 'Export (CSV)' }).click()])
  const csv = fs.readFileSync(await dl.path(), 'utf8')
  console.log('Boris\'s balance:', await B.locator('.balance').first().textContent(), '| CSV', dl.suggestedFilename(), csv.trim().split('\n').length - 1, 'rows; first:', csv.split('\n')[1]?.slice(0, 90))
  console.log('problems:', problems.length ? problems : 'none')
  await Promise.all(br.map((b) => b.close()))
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
