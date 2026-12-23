// Paying by QR in the test city, in real browsers: a shop asks, the customer
// scans it with a fake camera (and once by the typed code), checks and pays;
// the shop sees Paid; a paid request cannot be paid again; balances exact.
import fs from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const QRCode = require('qrcode')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106', Y4M = (process.env.TMPDIR ?? '/tmp') + '/averato-pay.y4m'
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type('246810'); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
async function openAver(p, fullName) {
  await p.getByRole('button', { name: /AVER/ }).click()
  await p.getByPlaceholder('Your full name').fill(fullName)
  await p.getByRole('button', { name: 'Open my AVER account' }).click()
  await p.getByText('Your AVER id, to be paid').waitFor({ timeout: 30000 })
  for (let i = 0; i < 20 && !/100/.test(await p.locator('.balance').first().textContent()); i++) { await p.getByRole('button', { name: /Chats/ }).click(); await p.waitForTimeout(1500); await p.getByRole('button', { name: /AVER/ }).click(); await p.waitForTimeout(1500) }
}
function qrVideo(text, path) {
  const m = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules
  const W = 640, H = 480, cell = Math.floor(400 / (m.size + 8)), size = cell * (m.size + 8), x0 = Math.floor((W - size) / 2), y0 = Math.floor((H - size) / 2)
  const Y = Buffer.alloc(W * H, 235)
  for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.get(r, c))
    for (let dy = 0; dy < cell; dy++) for (let dx = 0; dx < cell; dx++) Y[(y0 + (r + 4) * cell + dy) * W + x0 + (c + 4) * cell + dx] = 16
  const UV = Buffer.alloc(W * H / 4, 128), frame = Buffer.concat([Buffer.from('FRAME\n'), Y, UV, UV])
  fs.writeFileSync(path, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...Array(10).fill(frame)]))
}
const tag = Date.now() % 100000
const shopB = await chromium.launch({ headless: true })
const shop = await (await shopB.newContext({ viewport: { width: 390, height: 900 } })).newPage()
shop.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) console.log('CSP:', m.text().slice(0, 120)) })
await signUp(shop, `ivana${tag}`); await openAver(shop, 'Ivana Shop Test')
await shop.getByPlaceholder('What for').fill('Banitsa')
await shop.locator('form', { hasText: 'Request a payment' }).getByPlaceholder('AVER').fill('3.5')
await shop.getByRole('button', { name: 'Show QR' }).click()
const id = await shop.locator('img[data-request-id]').getAttribute('data-request-id', { timeout: 15000 })
console.log('ok: Ivana asks 3.5 AVER for a banitsa; code', await shop.locator('.mono.big').textContent())
qrVideo(`averato-pay:${id}`, Y4M)
const camB = await chromium.launch({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`] })
const cust = await (await camB.newContext({ permissions: ['camera'], viewport: { width: 390, height: 900 } })).newPage()
await signUp(cust, `petar${tag}`); await openAver(cust, 'Petar Customer Test')
await cust.getByRole('button', { name: '📷 Scan to pay' }).click()
await cust.getByText('Payment to').waitFor({ timeout: 20000 })
console.log('Petar\'s phone after scanning:', (await cust.locator('.payreq').innerText()).replace(/\s+/g, ' ').slice(0, 80))
await cust.getByRole('button', { name: /^Pay 3\.5 AVER/ }).click()
for (let i = 0; i < 15 && await cust.getByText('Check and sign').count() === 0; i++) await cust.waitForTimeout(1000)
console.log('after tapping Pay:', (await cust.locator('.card', { hasText: /Scan to pay|Check and sign/ }).first().innerText()).replace(/\s+/g, ' ').slice(0, 200))
await cust.getByText('Check and sign').waitFor({ timeout: 30000 })
await cust.getByRole('button', { name: 'Sign and pay' }).click()
await cust.getByText('✓ Paid.').waitFor({ timeout: 60000 })
await shop.getByText('✓ Paid.').waitFor({ timeout: 20000 })
console.log('ok: paid on Petar\'s phone; Ivana\'s screen shows Paid ✓')
// The same with the typed code.
await shop.getByRole('button', { name: 'New request' }).click()
await shop.getByPlaceholder('What for').fill('Coffee')
await shop.locator('form', { hasText: 'Request a payment' }).getByPlaceholder('AVER').fill('1.2')
await shop.getByRole('button', { name: 'Show QR' }).click()
const code = (await shop.locator('.mono.big').textContent({ timeout: 15000 })).trim()
await cust.getByPlaceholder('or code').fill(code); await cust.getByRole('button', { name: 'Find' }).click()
await cust.getByRole('button', { name: /^Pay 1\.2 AVER/ }).click()
await cust.getByRole('button', { name: 'Sign and pay' }).click({ timeout: 30000 })
await shop.getByText('✓ Paid.').waitFor({ timeout: 60000 })
console.log('ok: paid by the typed code', code)
// Paying the same request again: refused.
await cust.getByPlaceholder('or code').fill(code); await cust.getByRole('button', { name: 'Find' }).click()
await cust.waitForTimeout(3000)
console.log('Petar\'s pay card now:', (await cust.locator('.card', { hasText: 'Scan to pay' }).first().innerText()).replace(/\s+/g, ' ').slice(0, 160))
await cust.getByText('Already paid.').waitFor({ timeout: 10000 })
console.log('the paid request again: shown as already paid, no Pay button:', await cust.getByRole('button', { name: /^Pay 1\.2 AVER/ }).count() === 0)
await cust.getByRole('button', { name: /Chats/ }).click(); await cust.getByRole('button', { name: /AVER/ }).click(); await cust.waitForTimeout(2500)
await shop.getByRole('button', { name: /Chats/ }).click(); await shop.getByRole('button', { name: /AVER/ }).click(); await shop.waitForTimeout(2500)
console.log('balances: Ivana', await shop.locator('.balance').first().textContent(), '| Petar', await cust.locator('.balance').first().textContent())
await shopB.close(); await camB.close()
