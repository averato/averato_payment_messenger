// Buying and selling AVER with a producer in the test city, in a real
// browser: the price, a buy order, a sale into escrow signed by the wallet,
// confirming the euros (released to the producer).
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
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
const refresh = async (p) => { await p.getByRole('button', { name: /Chats/ }).click(); await p.waitForTimeout(1200); await p.getByRole('button', { name: /AVER/ }).click(); await p.waitForTimeout(2500) }
const b = await chromium.launch({ headless: true })
const p = await (await b.newContext({ viewport: { width: 390, height: 1400 } })).newPage()
p.on('response', async (r) => { if (r.url().includes('/exchange/orders')) console.log('  ', r.request().method(), r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 90), r.status(), (await r.text().catch(() => '')).slice(0, 160)) })
p.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) console.log('CSP:', m.text().slice(0, 120)) })
await signUp(p, `maria${Date.now() % 100000}`)
await p.getByRole('button', { name: /AVER/ }).click()
await p.getByPlaceholder('Your full name').fill('Maria Seller Test')
await p.getByRole('button', { name: 'Open my AVER account' }).click()
for (let i = 0; i < 20 && !/100/.test(await p.locator('.balance').first().textContent()); i++) await refresh(p)
console.log('balance:', await p.locator('.balance').first().textContent())
const card = p.locator('.card', { hasText: 'Buy and sell AVER' })
console.log('exchange:', (await card.locator('.hint').first().textContent()).slice(0, 80))
// Buy 5 AVER.
await card.getByRole('button', { name: 'Buy', exact: true }).click()
await card.locator('select').selectOption({ index: 1 })
await card.getByPlaceholder('AVER').fill('5')
console.log('buy preview:', await card.locator('.faint').first().textContent())
await card.locator('form').getByRole('button', { name: 'Buy' }).click()
await p.getByText('Ordered: pay the euros').waitFor({ timeout: 20000 })
console.log('ok: buy order:', (await card.locator('.line').first().innerText()).replace(/\s+/g, ' ').slice(0, 120))
// Sell back 20 AVER, then confirm the euros.
await card.getByRole('button', { name: 'Sell back' }).first().click()
await card.locator('select').selectOption({ index: 1 })
await card.getByPlaceholder('AVER').fill('20')
await card.getByPlaceholder('Your IBAN').fill('BG80 BNBG 9661 1020 3456 78')
await card.getByPlaceholder('Account holder').fill('Maria Seller Test')
await card.getByRole('button', { name: 'Sell with my wallet' }).click()
await p.getByText('Check and sign').waitFor({ timeout: 30000 })
await p.getByRole('button', { name: 'Sign and pay' }).click()
await p.getByText('Your AVER is in escrow').waitFor({ timeout: 60000 })
await refresh(p)
console.log('after selling 20 into escrow: balance', await p.locator('.balance').first().textContent(), '| order:', (await card.locator('.line', { hasText: 'Sell back' }).first().innerText()).replace(/\s+/g, ' ').slice(0, 100))
await card.getByRole('button', { name: 'The euros arrived' }).click()
await p.getByText('Check and sign').waitFor({ timeout: 30000 })
await p.getByRole('button', { name: 'Sign and pay' }).click()
await p.getByText('Confirmed: the AVER goes to the producer').waitFor({ timeout: 60000 })
await refresh(p)
console.log('ok: confirmed; order:', (await card.locator('.line', { hasText: 'Sell back' }).first().innerText()).replace(/\s+/g, ' ').slice(0, 100), '| balance', await p.locator('.balance').first().textContent())
await b.close()
