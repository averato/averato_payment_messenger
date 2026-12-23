// Layout on many screens and in the three browser engines (WebKit = iPhone/iPad Safari, Chromium, Firefox):
// sign up, then every tab; reports anything wider than the screen, text fields under 16 px (iPhone Safari zooms
// into them), and a tab bar off screen; screenshots to OUT. WebKit needs its system libraries, so run it in
// Playwright's image:
//   docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v $PWD/frontend/test:/w -v /tmp/shots:/out -w /w -e OUT=/out \
//     -e PWC=/tmp/pw/node_modules/playwright-core mcr.microsoft.com/playwright:v1.63.0-noble \
//     sh -c 'mkdir -p /tmp/pw && cd /tmp/pw && npm i -s playwright-core@1.63.0 >/dev/null; cd /w && node browser-layout.cjs'
// APP_URL defaults to the test city; ONLY=iphone-se,chrome-1920 picks profiles. Sliders and checkboxes are listed
// under small-inputs but take no typing, so they cause no zoom.
// PWC (or PLAYWRIGHT_CORE) points at playwright-core; in the image above it is
// the copy installed into /tmp/pw.
const pw = require(process.env.PWC ?? process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'https://test-city.averato.com'
const OUT = process.env.OUT
const PROFILES = [
  ['iphone-se', 'webkit', pw.devices['iPhone SE']],
  ['iphone-15', 'webkit', pw.devices['iPhone 15']],
  ['ipad-mini', 'webkit', pw.devices['iPad Mini']],
  ['pixel-7', 'chromium', pw.devices['Pixel 7']],
  ['firefox-1366', 'firefox', { viewport: { width: 1366, height: 768 } }],
  ['chrome-1920', 'chromium', { viewport: { width: 1920, height: 1080 } }],
  ['safari-1440', 'webkit', { viewport: { width: 1440, height: 900 } }],
]
const only = process.env.ONLY?.split(',')
async function check(p, name, where) {
  const r = await p.evaluate(() => {
    const W = document.documentElement.clientWidth, H = window.innerHeight
    const wide = [...document.querySelectorAll('body *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > W + 1 && getComputedStyle(e).position !== 'fixed' && !e.closest('[class*=map], .maplibregl-map, .leaflet-container') })
      .slice(0, 5).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}→${Math.round(e.getBoundingClientRect().right)}`)
    const small = [...document.querySelectorAll('input, textarea, select')].filter((e) => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => `${e.placeholder || e.type}:${getComputedStyle(e).fontSize}`)
    const tabs = document.querySelector('.tabs')?.getBoundingClientRect()
    return { W, H, docW: document.documentElement.scrollWidth, wide, small: [...new Set(small)].slice(0, 4), tabsBottom: tabs ? Math.round(tabs.bottom) : null }
  })
  console.log(`${name} ${where}: ${r.W}x${r.H}${r.docW > r.W + 1 ? ` SIDEWAYS(${r.docW})` : ''}${r.wide.length ? ' wide:' + r.wide.join(' ') : ''}${r.small.length ? ' small-inputs:' + r.small.join(' ') : ''}${r.tabsBottom != null && r.tabsBottom > r.H + 1 ? ` TABS-OFFSCREEN(${r.tabsBottom})` : ''}`)
  await p.screenshot({ path: `${OUT}/${name}-${where}.png` })
}
;(async () => {
  for (const [name, engine, dev] of PROFILES) {
    if (only && !only.includes(name)) continue
    const b = await pw[engine].launch({ headless: true })
    try {
      const p = await (await b.newContext({ ...dev })).newPage()
      const errs = []; p.on('pageerror', (e) => errs.push(e.message.slice(0, 120)))
      await p.goto(URL); await p.waitForTimeout(1500)
      await check(p, name, 'welcome')
      await p.getByRole('button', { name: 'Create my account' }).click()
      await check(p, name, 'signup')
      await p.getByPlaceholder('Username').fill(`lay${Date.now() % 1e7}`)
      await p.getByPlaceholder('Your name, as contacts see it').fill('Layout')
      await p.getByRole('button', { name: 'Next' }).click()
      await p.waitForTimeout(800); await check(p, name, 'pin')
      for (const _ of [1, 2]) { await p.keyboard.type('246810'); await p.keyboard.press('Enter'); await p.waitForTimeout(400) }
      await p.getByRole('button', { name: 'I have written them down' }).click({ timeout: 40000 })
      await p.locator('.tabs').waitFor({ timeout: 30000 }); await p.waitForTimeout(1500)
      for (const [tab, label] of [['chats', /Chats/], ['agents', /Agents/], ['map', /Map/], ['market', /Market/], ['aver', /AVER/], ['me', /Me/]]) {
        await p.locator('.tabs button', { hasText: label }).first().click(); await p.waitForTimeout(tab === 'map' ? 3000 : 1200)
        await check(p, name, tab)
      }
      if (errs.length) console.log(`${name} page errors:`, errs.slice(0, 3))
    } catch (e) { console.log(`${name} FAILED:`, e.message.split('\n')[0]) }
    await b.close()
  }
})()
