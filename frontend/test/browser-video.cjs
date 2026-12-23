// Video messages and video files, phone to phone.
const fs = require('fs'), os = require('os'), path = require('path')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PIN = '246810'
const fake = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required']
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
}
// Does the nth video in Boris's chat play? (its size, length, and time moving)
const plays = (p, n) => p.locator('video.filemsg__img').nth(n).evaluate(async (v) => {
  v.muted = true
  await new Promise((r) => { if (v.readyState >= 2) r(); else { v.onloadeddata = r; setTimeout(r, 5000) } })
  await v.play().catch(() => {}); await new Promise((r) => setTimeout(r, 1500))
  return { w: v.videoWidth, h: v.videoHeight, playedTo: Number(v.currentTime.toFixed(1)) }
})
;(async () => {
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`
  const bA = await chromium.launch({ headless: true, args: fake }), bB = await chromium.launch({ headless: true, args: fake })
  const A = await (await bA.newContext({ viewport: { width: 390, height: 900 }, permissions: ['camera', 'microphone'] })).newPage()
  const B = await (await bB.newContext({ viewport: { width: 390, height: 900 } })).newPage()
  const problems = []
  for (const p of [A, B]) p.on('pageerror', (e) => problems.push(e.message))
  await signUp(A, ua); await signUp(B, ub)
  await A.getByPlaceholder('Their username').fill(ub); await A.getByRole('button', { name: 'Add', exact: true }).click()
  await B.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await A.locator('.dot-online').first().waitFor({ timeout: 20000 })
  await A.locator('.item', { hasText: 'boris' }).first().click(); await B.locator('.item', { hasText: 'ana' }).first().click()
  // 1. A video message: record 3 s, send.
  await A.getByRole('button', { name: 'Video message' }).click()
  await A.getByRole('button', { name: 'Record', exact: true }).click({ timeout: 15000 })
  await A.waitForTimeout(3300)
  await A.getByRole('button', { name: 'Stop' }).click()
  const sendBtn = A.getByRole('button', { name: /^Send \(/ })
  console.log('recorded; button:', await sendBtn.textContent({ timeout: 15000 }))
  await sendBtn.click()
  await B.locator('video.filemsg__img').first().waitFor({ timeout: 60000 })
  console.log('1. video message on Boris\'s phone:', JSON.stringify(await plays(B, 0)), '|', await B.locator('.filemsg').first().locator('.faint').first().textContent())
  // 2. A video file from the gallery (made in Ana's browser from a canvas, 2 s).
  const b64 = await A.evaluate(async () => {
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 360; const g = cv.getContext('2d')
    const s = cv.captureStream(25), r = new MediaRecorder(s, { mimeType: 'video/webm' }), parts = []
    r.ondataavailable = (e) => parts.push(e.data); let i = 0
    const tick = setInterval(() => { g.fillStyle = `hsl(${i++ * 9},70%,50%)`; g.fillRect(0, 0, 640, 360) }, 40)
    r.start(); await new Promise((ok) => setTimeout(ok, 2000)); r.stop(); await new Promise((ok) => { r.onstop = ok }); clearInterval(tick)
    const buf = new Uint8Array(await new Blob(parts).arrayBuffer()); let x = ''; for (const c of buf) x += String.fromCharCode(c); return btoa(x)
  })
  const clip = path.join(os.tmpdir(), 'averato-clip.webm'); fs.writeFileSync(clip, Buffer.from(b64, 'base64'))
  await A.locator('input[type=file][accept="image/*,video/*"]').setInputFiles(clip)
  await B.locator('video.filemsg__img').nth(1).waitFor({ timeout: 60000 })
  console.log('2. video file on Boris\'s phone:', JSON.stringify(await plays(B, 1)))
  // 3. A 30 MB video (over the old 25 MB limit): how long phone to phone.
  const big = path.join(os.tmpdir(), 'averato-big.webm'); fs.writeFileSync(big, Buffer.concat([Buffer.from(b64, 'base64'), Buffer.alloc(30 * 1024 * 1024 - Buffer.from(b64, 'base64').length, 7)]))
  const t0 = Date.now()
  await A.locator('input[type=file][accept="image/*,video/*"]').setInputFiles(big)
  await B.locator('video.filemsg__img').nth(2).waitFor({ timeout: 240000 })
  console.log(`3. 30 MB video arrived in ${((Date.now() - t0) / 1000).toFixed(1)} s, on Boris's phone:`, await B.locator('.filemsg').nth(2).locator('.faint').first().textContent())
  console.log('problems:', problems.length ? problems : 'none')
  await bA.close(); await bB.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
