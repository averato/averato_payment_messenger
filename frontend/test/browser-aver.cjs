// The test city in two real browsers: AVER accounts opened in full name,
// 100 test AVER on opening, the faucet button, a payment in a chat with its
// receipt and the right balances; a reload stays unlocked and keeps location
// sharing. APP_URL defaults to the test messenger on the build host (:8106).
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
const balance = async (p) => (await p.locator('.balance').textContent()).replace(/\s+/g, ' ')
;(async () => {
  const b = await chromium.launch({ headless: true })
  const ctx = () => b.newContext({ viewport: { width: 390, height: 780 }, geolocation: { latitude: 43.205, longitude: 27.91 }, permissions: ['geolocation'] })
  const [A, B] = [await (await ctx()).newPage(), await (await ctx()).newPage()]
  for (const p of [A, B]) p.on('pageerror', (e) => console.log('page error:', e.message))
  const tag = Date.now() % 100000, ua = `ivana${tag}`, ub = `petar${tag}`
  await signUp(A, ua); await signUp(B, ub)
  console.log('test city banner:', await A.locator('.testcity').count() > 0)
  await add(A, ub); await add(B, ua)
  await openAver(A, 'Ivana Petrova Test'); await openAver(B, 'Petar Ivanov Test')
  console.log('ok: both AVER accounts opened in full name, through the wallet link (test Ledger)')
  for (let i = 0; i < 20 && !/100/.test(await balance(A)); i++) { await A.getByRole('button', { name: /Chats/ }).click(); await A.waitForTimeout(2000); await A.getByRole('button', { name: /AVER/ }).click(); await A.waitForTimeout(1500) }
  console.log('Ivana right after opening her account:', await balance(A))
  await A.getByRole('button', { name: 'Get 10 test AVER' }).click()
  await A.getByText('10 test AVER are on their way').waitFor({ timeout: 90000 })
  await A.waitForTimeout(3000)
  await A.getByRole('button', { name: /Chats/ }).click(); await A.getByRole('button', { name: /AVER/ }).click(); await A.waitForTimeout(2500)
  console.log('Ivana after the faucet:', await balance(A))
  // Ivana pays Petar 2.5 AVER in the chat.
  await A.getByRole('button', { name: /Chats/ }).click()
  await A.getByText('petar').first().click()
  await A.getByRole('button', { name: /◈ Pay/ }).click()
  await A.getByPlaceholder('AVER').fill('2.5')
  await A.locator('.panel').getByRole('button', { name: 'Pay' }).click()
  await A.getByText('Check and sign').waitFor({ timeout: 30000 })
  console.log('payment text shown before signing:', (await A.locator('.signtext').textContent()).split('\n')[0].slice(0, 90))
  await A.getByRole('button', { name: 'Sign and pay' }).click()
  await A.getByText(/Paid 2\.5 AVER/).first().waitFor({ timeout: 60000 })
  await B.getByRole('button', { name: /Chats/ }).click(); await B.getByText('ivana').first().click()
  await B.getByText(/Paid 2\.5 AVER/).first().waitFor({ timeout: 20000 })
  console.log('ok: the receipt reached Petar in the chat')
  await B.getByRole('button', { name: /AVER/ }).click(); await B.waitForTimeout(4000)
  console.log('Petar\'s balance:', await balance(B), '| history:', (await B.locator('.line').first().textContent()).replace(/\s+/g, ' ').slice(0, 90))
  await A.getByRole('button', { name: /AVER/ }).click(); await A.waitForTimeout(3000)
  console.log('Ivana\'s balance:', await balance(A))
  await B.screenshot({ path: require('os').tmpdir() + '/aver-test.png' })
  // A reload stays unlocked; sharing my location survives it.
  await A.getByRole('button', { name: /Map/ }).click()
  await A.getByRole('button', { name: /Share my location/ }).click()
  await A.getByLabel('petar').check()
  await A.getByRole('button', { name: '1 hour' }).click()
  await A.reload()
  await A.getByRole('button', { name: /Map/ }).click({ timeout: 20000 })
  console.log('after a reload: unlocked without the PIN:', await A.getByText('Your PIN').count() === 0,
              '| still sharing:', await A.getByText(/Sharing your location with petar/i).count() > 0)
  await b.close()
})().catch((e) => { console.log('FAILED:', e.message.split('\n')[0]); process.exit(1) })
