// Adding each other in person: Boris scans the QR on Ana's screen; both are
// contacts at once. Someone typing her username meanwhile is only a request.
const fs = require('fs'), os = require('os'), path = require('path')
const FE = process.env.FRONTEND ?? require('path').join(__dirname, '..')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const QRCode = require(`${FE}/node_modules/qrcode`), { PNG } = require(`${FE}/node_modules/pngjs`), jsQR = require(`${FE}/node_modules/jsqr`)
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PIN = '246810', Y4M = path.join(os.tmpdir(), 'averato-inperson.y4m')
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
function qrVideo(text) {
  const m = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules
  const W = 640, H = 480, cell = Math.floor(440 / (m.size + 8)), size = cell * (m.size + 8), x0 = Math.floor((W - size) / 2), y0 = Math.floor((H - size) / 2)
  const Y = Buffer.alloc(W * H, 235)
  for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.get(r, c))
    for (let dy = 0; dy < cell; dy++) for (let dx = 0; dx < cell; dx++) Y[(y0 + (r + 4) * cell + dy) * W + x0 + (c + 4) * cell + dx] = 16
  const UV = Buffer.alloc(W * H / 4, 128), frame = Buffer.concat([Buffer.from('FRAME\n'), Y, UV, UV])
  fs.writeFileSync(Y4M, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...Array(10).fill(frame)]))
}
;(async () => {
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`, uc = `cleo${tag}`
  const bA = await chromium.launch({ headless: true }), bC = await chromium.launch({ headless: true })
  const A = await (await bA.newContext({ viewport: { width: 390, height: 900 } })).newPage()
  const C = await (await bC.newContext({ viewport: { width: 390, height: 900 } })).newPage()
  const problems = []
  for (const p of [A, C]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(C, uc)
  // Ana shows her code; read it as a camera would.
  await A.getByRole('button', { name: /Me/ }).click()
  const src = await A.locator('img.qr').first().getAttribute('src', { timeout: 15000 })
  const png = PNG.sync.read(Buffer.from(src.split(',')[1], 'base64'))
  const text = jsQR(new Uint8ClampedArray(png.data), png.width, png.height).data
  console.log('Ana\'s code:', text.replace(/#.*~/, '#…~'))
  qrVideo(text)
  const bB = await chromium.launch({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`] })
  const B = await (await bB.newContext({ permissions: ['camera'], viewport: { width: 390, height: 900 } })).newPage(); B.on('pageerror', (e) => problems.push(e.message))
  await signUp(B, ub)
  // Cleo types Ana's username meanwhile (she is not in front of her).
  await C.getByPlaceholder('Their username').fill(ua); await C.getByRole('button', { name: 'Add', exact: true }).click()
  // Boris scans Ana's screen.
  await B.getByRole('button', { name: 'Scan a QR code' }).click()
  await B.getByText(/added and verified/).waitFor({ timeout: 20000 })
  console.log('Boris:', await B.getByText(/added and verified/).textContent())
  // Both are contacts at once: Boris sees Ana online, no "waiting for them to add you back".
  await B.locator('.item', { hasText: 'ana' }).locator('.dot-online').waitFor({ timeout: 30000 })
  console.log('Boris\'s list:', (await B.locator('.item', { hasText: 'ana' }).innerText()).replace(/\s+/g, ' '))
  await A.getByRole('button', { name: /Chats/ }).click()
  await A.locator('.item', { hasText: 'boris' }).first().waitFor({ timeout: 20000 })
  const reqs = await A.locator('.item', { hasText: 'added you' }).allInnerTexts()
  console.log('Ana\'s contacts include Boris; her requests:', reqs.map((x) => x.replace(/\s+/g, ' ').slice(0, 30)))
  console.log('Boris is a request?', reqs.some((x) => x.includes('boris')), '| Cleo is a request?', reqs.some((x) => x.includes('cleo')))
  // And they talk.
  await A.locator('.item', { hasText: 'boris' }).first().click(); await B.locator('.item', { hasText: 'ana' }).first().click()
  await A.getByPlaceholder('Message').fill('Nice to meet you'); await A.keyboard.press('Enter')
  await B.getByText('Nice to meet you').waitFor({ timeout: 30000 })
  console.log('ok: in person, added both ways and talking')
  console.log('problems:', problems.length ? problems : 'none')
  await bA.close(); await bB.close(); await bC.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
