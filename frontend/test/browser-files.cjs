// Photos, voice messages and files, phone to phone; and the sounds.
const fs = require('fs'), os = require('os'), path = require('path')
const FE = process.env.FRONTEND ?? path.join(__dirname, '..')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const { PNG } = require(`${FE}/node_modules/pngjs`)
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PIN = '246810'
const fake = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required']
// Count the notes the app plays.
const countNotes = () => { const o = AudioContext.prototype.createOscillator; window.__notes = 0; AudioContext.prototype.createOscillator = function () { window.__notes++; return o.call(this) } }
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
;(async () => {
  // A photo (a 1200x800 gradient) and a document.
  const png = new PNG({ width: 1200, height: 800 })
  for (let y = 0; y < 800; y++) for (let x = 0; x < 1200; x++) { const i = (y * 1200 + x) * 4; png.data[i] = x % 256; png.data[i + 1] = y % 256; png.data[i + 2] = 128; png.data[i + 3] = 255 }
  const img = path.join(os.tmpdir(), 'averato-photo.png'); fs.writeFileSync(img, PNG.sync.write(png))
  const doc = path.join(os.tmpdir(), 'averato-notes.txt'); const docText = 'Averato test document\n' + 'x'.repeat(200000) + '\nend'; fs.writeFileSync(doc, docText)
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`
  const bA = await chromium.launch({ headless: true, args: fake }), bB = await chromium.launch({ headless: true, args: fake })
  const A = await (await bA.newContext({ viewport: { width: 390, height: 900 }, permissions: ['microphone', 'camera'] })).newPage()
  const B = await (await bB.newContext({ viewport: { width: 390, height: 900 }, permissions: ['microphone', 'camera'], acceptDownloads: true })).newPage()
  const problems = []
  for (const p of [A, B]) { p.on('pageerror', (e) => problems.push(e.message)); await p.addInitScript(countNotes) }
  await signUp(A, ua); await signUp(B, ub)
  await A.getByPlaceholder('Their username').fill(ub); await A.getByRole('button', { name: 'Add', exact: true }).click()
  await B.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await A.locator('.dot-online').first().waitFor({ timeout: 20000 })
  await A.locator('.item', { hasText: 'boris' }).first().click()
  await A.getByPlaceholder('Message').fill('Hi'); await A.keyboard.press('Enter')
  await B.locator('.item', { hasText: 'ana' }).locator('.badge').waitFor({ timeout: 30000 })
  console.log('notes played on Boris\'s phone when a message came (chime):', await B.evaluate(() => window.__notes))
  await B.locator('.item', { hasText: 'ana' }).first().click()
  // A photo, a document, a voice message.
  await A.locator('input[type=file][accept="image/*,video/*"]').setInputFiles(img)
  await A.locator('.thread__tools input[type=file]:not([accept])').setInputFiles(doc)
  await A.waitForTimeout(4000)
  await A.getByRole('button', { name: 'Voice message' }).click({ timeout: 5000 }); await A.waitForTimeout(2200); await A.locator('.thread__tools button.danger').click({ timeout: 5000 })
  // On Boris's phone: the photo shown, the voice playable, the file saved exactly.
  const shot = B.locator('.filemsg__img:not(.blur)').first()
  await shot.waitFor({ timeout: 60000 })
  console.log('photo on Boris\'s phone:', JSON.stringify(await shot.evaluate((i) => ({ src: i.src.slice(0, 5), w: i.naturalWidth, h: i.naturalHeight }))))
  const voice = B.locator('audio.filemsg__audio').first()
  await voice.waitFor({ timeout: 60000 })
  const dur = await voice.evaluate((a) => new Promise((r) => { if (a.duration && isFinite(a.duration)) r(a.duration); a.onloadedmetadata = () => r(a.duration); setTimeout(() => r(a.duration), 3000) }))
  console.log('voice message on Boris\'s phone, playable; length:', dur === Infinity ? '(streamed webm)' : `${dur?.toFixed?.(1)} s`, '| label:', await B.locator('.filemsg', { has: voice }).innerText().catch(() => ''))
  const save = B.getByRole('link', { name: 'Save' }).first()
  await save.waitFor({ timeout: 60000 })
  const [dl] = await Promise.all([B.waitForEvent('download'), save.click()])
  const got = fs.readFileSync(await dl.path(), 'utf8')
  console.log('document on Boris\'s phone:', await save.getAttribute('download'), '| identical:', got === docText, `(${got.length} bytes)`)
  // A call: Boris's phone rings (sound and vibration), Ana hears the ringback.
  const before = await B.evaluate(() => window.__notes)
  await A.getByRole('button', { name: 'Call' }).click()
  await B.getByRole('button', { name: 'Answer' }).waitFor({ timeout: 20000 })
  await B.waitForTimeout(2500)
  console.log('notes while ringing on Boris\'s phone:', (await B.evaluate(() => window.__notes)) - before, '| ringback notes on Ana\'s:', await A.evaluate(() => window.__notes))
  await B.getByRole('button', { name: 'Decline' }).click()
  const after = await B.evaluate(() => window.__notes); await B.waitForTimeout(2500)
  console.log('ringing stopped after Decline:', (await B.evaluate(() => window.__notes)) === after)
  console.log('problems:', problems.length ? problems : 'none')
  await bA.close(); await bB.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
