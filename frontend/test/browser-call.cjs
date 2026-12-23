// The whole app in real browsers, two separate people: create accounts through
// the screens (PIN pad, recovery words), add each other, write (post-quantum),
// and make a post-quantum video call; prints the frame layer's counters and
// WebRTC's decode statistics. Needs a running server and `npm run preview`.
//   PLAYWRIGHT_CORE=<path to playwright-core> node test/browser-call.cjs [screenshots dir] [chromium|firefox]
// Two people in two separate browser profiles, through the real screens:
// create accounts, add each other, write, make a post-quantum video call.
const { chromium, firefox } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const CALLEE = process.argv[3] ?? 'chromium'          // the second person's browser: chromium | firefox
const URL = process.env.APP_URL ?? 'http://127.0.0.1:5195'
const shots = process.argv[2] ?? require('os').tmpdir()

async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name[0].toUpperCase() + name.slice(1, -4))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const pass of [1, 2]) { await page.keyboard.type('246810'); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.screenshot({ path: `${shots}/after-pin-${name}.png` })
  console.log('step: after the PIN for', name, '| text:', (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 160))
  await page.getByRole('button', { name: 'I have written them down' }).click({ timeout: 30000 })
  await page.getByText('Chats').first().waitFor()
}

;(async () => {
  const browser = await chromium.launch({ headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests'] })
  const ctx = (br, perms = true) => br.newContext({ ...(perms ? { permissions: ['microphone', 'camera'] } : {}), viewport: { width: 390, height: 780 } })
  const other = CALLEE === 'firefox'
    ? await firefox.launch({ headless: true, firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } })
    : browser
  const [ca, cb] = [await ctx(browser), await ctx(other, CALLEE !== 'firefox')]
  const [a, b] = [await ca.newPage(), await cb.newPage()]
  for (const p of [a, b]) p.on('pageerror', (e) => console.log('page error:', e.message))
  const tag = String(Date.now() % 100000).padStart(5, '0')
  const ua = `alice${tag}`, ub = `bobby${tag}`
  await a.goto(URL); await a.screenshot({ path: `${shots}/1-welcome.png` })
  await signUp(a, ua); await signUp(b, ub)
  console.log('ok: two accounts created through the screens (PIN on the pad, recovery words shown)')
  for (const [p, other] of [[a, ub], [b, ua]]) {
    await p.getByPlaceholder('Their username').fill(other)
    await p.getByRole('button', { name: 'Add' }).click()
    await p.waitForTimeout(800)
  }
  await a.getByText(ub.slice(0, 1).toUpperCase() + ub.slice(1, -5)).first().click()
  await a.getByPlaceholder('Message').fill('Здравей! Постквантово ли е?')
  await a.keyboard.press('Enter')
  await a.waitForTimeout(1500)
  await a.screenshot({ path: `${shots}/2-chat.png` })
  await a.getByText(/🔒 Post-quantum/).first().waitFor({ timeout: 10000 })
  await b.getByText(ua.slice(0, 1).toUpperCase() + ua.slice(1, -5)).first().click()
  await b.getByText('Здравей! Постквантово ли е?').waitFor({ timeout: 10000 })
  const pqMark = await b.locator('.bubble.in .pq').count()
  console.log(`ok: the message arrived and opened on the other phone; marked post-quantum: ${pqMark > 0}`)
  await a.screenshot({ path: `${shots}/2-chat.png` })
  // A video call.
  console.log('frame layer route:', await a.evaluate(() => ('createEncodedStreams' in RTCRtpSender.prototype) ? 'Insertable Streams' : (typeof RTCRtpScriptTransform !== 'undefined' ? 'RTCRtpScriptTransform' : 'none')))
  await a.locator('.thread__head').getByRole('button', { name: 'Video', exact: true }).click()
  await b.getByRole('button', { name: 'Answer' }).click({ timeout: 15000 })
  for (const p of [a, b]) await p.locator('.call__bar', { hasText: '🔒 PQ' }).waitFor({ timeout: 20000 })
  console.log('ok: both screens show the post-quantum mark')
  // The face first: the top line is thin; everything else is the picture.
  const share = await b.evaluate(() => { const r = document.querySelector('.call__bar').getBoundingClientRect(); return (r.width * r.height) / (innerWidth * innerHeight) })
  console.log(`top line covers ${(share * 100).toFixed(1)} % of the screen`)
  if (share > 0.05) throw new Error('the call line covers too much of the video')
  await b.locator('.call__bar').click()
  await b.getByText('Post-quantum call').waitFor({ timeout: 5000 })
  console.log('ok: tapping the line shows the keys:', (await b.locator('.call__details').innerText()).replace(/\s+/g, ' ').slice(0, 80))
  await b.waitForTimeout(6000)
  console.log('controls hidden after a few seconds:', await b.locator('.call__buttons').count() === 0)
  await b.locator('.call__remote').click()
  console.log('a tap on the picture brings them back:', await b.locator('.call__buttons').count() === 1)
  await a.waitForTimeout(4000)
  const decoded = async (p) => p.evaluate(() => { const v = document.querySelector('.call__remote'); return v ? { w: v.videoWidth, t: v.currentTime } : null })
  const [da, db] = [await decoded(a), await decoded(b)]
  console.log('remote video decoded on each side (width, seconds played):', JSON.stringify(da), JSON.stringify(db))
  const st = async (p) => p.evaluate(async () => (await globalThis.__averatoCallStats()).filter((r) => ['inbound-rtp', 'outbound-rtp'].includes(r.type))
    .map((r) => `${r.type}/${r.kind}: ${r.type === 'outbound-rtp' ? `framesEncoded=${r.framesEncoded ?? '-'} packetsSent=${r.packetsSent}` : `packetsReceived=${r.packetsReceived} framesReceived=${r.framesReceived ?? '-'} framesDecoded=${r.framesDecoded ?? '-'} framesDropped=${r.framesDropped ?? '-'} audioSamples=${r.totalSamplesReceived ?? '-'} concealed=${r.concealedSamples ?? '-'}`}`).join(' | '))
  console.log('codecs in use:', await a.evaluate(async () => { const all = await globalThis.__averatoCallStats(); const used = new Set(all.filter((r) => r.codecId).map((r) => r.codecId)); return all.filter((r) => r.type === 'codec' && used.has(r.id)).map((r) => r.mimeType).join(', ') }))
  console.log('callee route:', await b.evaluate(() => ('createEncodedStreams' in RTCRtpSender.prototype) ? 'Insertable Streams' : (typeof RTCRtpScriptTransform !== 'undefined' ? 'RTCRtpScriptTransform' : 'none')))
  for (const [who, p] of [['caller', a], ['callee', b]]) console.log(who, 'frame layer:', JSON.stringify(await p.evaluate(() => globalThis.__averatoLayerStats())))
  console.log('caller stats:', await st(a))
  console.log('callee stats:', await st(b))
  await a.locator('.call__remote').click()
  console.log('the caller\'s line:', await a.locator('.call__bar').textContent())
  await b.screenshot({ path: `${shots}/3-call.png` })
  await a.getByRole('button', { name: 'Hang up' }).click()
  await browser.close(); if (other !== browser) await other.close()
})().catch((e) => { console.log('FAILED:', e.message.split('\n')[0]); process.exit(1) })
