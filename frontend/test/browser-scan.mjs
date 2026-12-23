// Adding a contact by scanning their QR code, with a fake camera playing a
// video of the code: added and verified; a code whose identity key does not
// match is flagged. Needs a server and `npm run preview`.
import fs from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const QRCode = require('qrcode')
const { contactCode } = await import('../src/lib/crypto.js')
const URL = 'http://127.0.0.1:5195', Y4M = (process.env.TMPDIR ?? '/tmp') + '/averato-qr.y4m'

async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.keyboard.type('246810'); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
// A 640x480 camera video (y4m, 4:2:0) showing the QR code of `text`.
function qrVideo(text, path) {
  const m = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules
  const W = 640, H = 480, cell = Math.floor(400 / (m.size + 8)), size = cell * (m.size + 8), x0 = Math.floor((W - size) / 2), y0 = Math.floor((H - size) / 2)
  const Y = Buffer.alloc(W * H, 235)
  for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.get(r, c))
    for (let dy = 0; dy < cell; dy++) for (let dx = 0; dx < cell; dx++) Y[(y0 + (r + 4) * cell + dy) * W + x0 + (c + 4) * cell + dx] = 16
  const UV = Buffer.alloc(W * H / 4, 128)
  const frame = Buffer.concat([Buffer.from('FRAME\n'), Y, UV, UV])
  fs.writeFileSync(path, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...Array(10).fill(frame)]))
}
const tag = Date.now() % 100000, ua = `anna${tag}`, ub = `boris${tag}`
const plain = await chromium.launch({ headless: true })
const B = await (await plain.newContext()).newPage()
await signUp(B, ub)
const me = await B.evaluate(async () => {
  const db = await new Promise((r) => { const q = indexedDB.open('averato-messenger'); q.onsuccess = () => r(q.result) })
  const dev = await new Promise((r) => { const q = db.transaction('kv').objectStore('kv').get('device'); q.onsuccess = () => r(q.result) })
  return (await fetch('/api/me', { headers: { authorization: `Bearer ${dev.token}` } })).json()
})
qrVideo(contactCode(me.username, me.sign_pub, me.dsa_pub), Y4M)
const cam = await chromium.launch({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`] })
const A = await (await cam.newContext({ permissions: ['camera'] })).newPage()
A.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) console.log('CSP:', m.text().slice(0, 120)) })
await signUp(A, ua)
A.on('pageerror', (e) => console.log('page error:', e.message))
await A.getByRole('button', { name: 'Scan a QR code' }).click()
await A.waitForTimeout(4000)
console.log('scanner state:', JSON.stringify(await A.evaluate(() => { const v = document.querySelector('.scanner__video'); return v ? { w: v.videoWidth, h: v.videoHeight, ready: v.readyState, paused: v.paused, err: document.querySelector('.scanner .error')?.textContent ?? null } : 'no video' })))
await A.screenshot({ path: (process.env.TMPDIR ?? '/tmp') + '/averato-scanner.png' })
await A.getByText(/added and verified ✓/).waitFor({ timeout: 20000 })
console.log('ok: Anna scanned Boris\'s QR with the camera:', await A.getByText(/added and verified ✓/).textContent())
await A.locator('.item', { hasText: 'boris' }).first().click()
console.log('chat header shows verified:', await A.getByText('✓ verified').count() > 0)
// A code with a wrong fingerprint (as if someone were in between) is flagged.
qrVideo(`averato-messenger:${me.username}#AAAAAAAAAAAAAAAAAAAAAA`, Y4M)
const cam2 = await chromium.launch({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`] })
const C = await (await cam2.newContext({ permissions: ['camera'] })).newPage()
await signUp(C, `carl${tag}`)
await C.getByRole('button', { name: 'Scan a QR code' }).click()
await C.getByText(/does not match their screen/).waitFor({ timeout: 20000 })
console.log('ok: a code whose key does not match is flagged, not verified')
await Promise.all([plain.close(), cam.close(), cam2.close()])
