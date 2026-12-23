// One account on two devices (a phone and a laptop), in real browsers.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const PIN = '246810', PIN2 = '135790'
const fake = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']
async function signUp(page, name) {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Create my account' }).click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Your name, as contacts see it').fill(name.replace(/\d+$/, ''))
  await page.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await page.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await page.keyboard.type(PIN); await page.keyboard.press('Enter'); await page.waitForTimeout(300) }
  await page.locator('ol.words li').first().waitFor({ timeout: 30000 })
  const words = (await page.locator('ol.words li').allTextContents()).join(' ')
  await page.getByRole('button', { name: 'I have written them down' }).click()
  return words
}
async function unlock(p) { await p.goto(URL); await p.waitForTimeout(1500); await p.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await p.keyboard.type(PIN); await p.keyboard.press('Enter') }
const tab = (p, name) => p.getByRole('button', { name: new RegExp(name) }).click()
const chat = (p, name) => p.locator('.item', { hasText: name }).first().click()
const say = async (p, text) => { await p.getByPlaceholder('Message').fill(text); await p.keyboard.press('Enter') }
;(async () => {
  const tag = Date.now() % 100000, ua = `ana${tag}`, ub = `boris${tag}`
  const bA = await chromium.launch({ headless: true, args: fake }), bL = await chromium.launch({ headless: true, args: fake }), bB = await chromium.launch({ headless: true, args: fake })
  const ctxPhone = await bA.newContext({ viewport: { width: 390, height: 900 }, permissions: ['camera', 'microphone'] })
  let phone = await ctxPhone.newPage()
  const B = await (await bB.newContext({ viewport: { width: 390, height: 900 }, permissions: ['camera', 'microphone'] })).newPage()
  const problems = []
  for (const p of [phone, B]) p.on('pageerror', (e) => problems.push(e.message))
  const words = await signUp(phone, ua); await signUp(B, ub)
  await phone.getByPlaceholder('Their username').fill(ub); await phone.getByRole('button', { name: 'Add', exact: true }).click()
  await B.getByRole('button', { name: 'Accept' }).click({ timeout: 20000 })
  await phone.locator('.dot-online').first().waitFor({ timeout: 20000 })
  await chat(phone, 'boris'); await chat(B, 'ana')
  await say(phone, 'From the phone, first'); await B.getByText('From the phone, first').waitFor({ timeout: 30000 })
  console.log('ok: Ana (phone) and Boris talk')
  // Ana adds a laptop with her words; it gets her contacts and chat from the phone.
  const ctxLaptop = await bL.newContext({ viewport: { width: 900, height: 900 }, permissions: ['camera', 'microphone'] })
  const laptop = await ctxLaptop.newPage(); laptop.on('pageerror', (e) => problems.push(e.message))
  await laptop.goto(URL)
  await laptop.getByRole('button', { name: 'I have recovery words' }).click()
  await laptop.getByPlaceholder('Your 12 recovery words').fill(words)
  await laptop.getByRole('button', { name: 'Next' }).click()
  for (const _ of [1, 2]) { await laptop.keyboard.type(PIN2); await laptop.keyboard.press('Enter'); await laptop.waitForTimeout(400) }
  await laptop.locator('.item', { hasText: 'boris' }).first().waitFor({ timeout: 45000 })
  await chat(laptop, 'boris')
  await laptop.getByText('From the phone, first').waitFor({ timeout: 30000 })
  console.log('ok: the laptop got Ana\'s contact and chat from her phone, directly')
  // Boris writes: both of Ana's devices get it.
  await say(B, 'To both of your devices')
  await phone.getByText('To both of your devices').waitFor({ timeout: 30000 })
  await laptop.getByText('To both of your devices').waitFor({ timeout: 30000 })
  console.log('ok: Boris\'s message on Ana\'s phone and laptop')
  // The phone is closed; Boris writes; the laptop gets it; the phone catches up when opened.
  await phone.close(); await B.waitForTimeout(2000)
  await say(B, 'While your phone was closed')
  await laptop.getByText('While your phone was closed').waitFor({ timeout: 30000 })
  phone = await ctxPhone.newPage(); phone.on('pageerror', (e) => problems.push(e.message))
  await unlock(phone); await chat(phone, 'boris')
  await phone.getByText('While your phone was closed').waitFor({ timeout: 45000 })
  console.log('ok: the laptop got it alone; the phone caught up from the laptop')
  // Ana writes from the laptop: Boris gets it, and her phone shows it as sent by her.
  await say(laptop, 'Written on my laptop')
  await B.getByText('Written on my laptop').waitFor({ timeout: 30000 })
  await phone.locator('.bubble.out', { hasText: 'Written on my laptop' }).waitFor({ timeout: 30000 })
  console.log('ok: from the laptop to Boris; on Ana\'s phone as her own message')
  // A call from Boris rings on both; answered on the laptop, the phone stops ringing.
  await B.getByRole('button', { name: 'Call' }).click()
  await phone.getByRole('button', { name: 'Answer' }).waitFor({ timeout: 20000 })
  await laptop.getByRole('button', { name: 'Answer' }).waitFor({ timeout: 20000 })
  console.log('ok: the call rings on both of Ana\'s devices')
  await laptop.getByRole('button', { name: 'Answer' }).click()
  await phone.getByRole('button', { name: 'Answer' }).waitFor({ state: 'detached', timeout: 15000 })
  await B.getByRole('button', { name: 'Hang up' }).waitFor({ timeout: 20000 })
  for (let i = 0; i < 20 && !/\d\d:\d\d/.test(await laptop.locator('.call').innerText()); i++) await laptop.waitForTimeout(500)
  console.log('ok: answered on the laptop, the phone stopped ringing; laptop:', (await laptop.locator('.call').innerText()).replace(/\s+/g, ' ').slice(0, 50))
  await B.getByRole('button', { name: 'Hang up' }).click()
  // The laptop lists both devices and removes the phone; the phone can no longer unlock.
  await tab(laptop, 'Me')
  await laptop.getByText('Your devices', { exact: true }).waitFor()
  console.log('devices on the laptop:', (await laptop.locator('.card', { hasText: 'Your devices' }).locator('.line').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').slice(0, 40)))
  laptop.once('dialog', (d) => d.accept())
  await laptop.locator('.card', { hasText: 'Your devices' }).getByRole('button', { name: 'Remove' }).click()
  await laptop.waitForTimeout(1500)
  console.log('after removing the phone:', await laptop.locator('.card', { hasText: 'Your devices' }).locator('.line').count(), 'device left')
  const status = await phone.evaluate(async () => (await fetch('/api/me', { headers: { Authorization: 'Bearer x' } })).status)
  const p2 = await ctxPhone.newPage(); await p2.goto(URL); await p2.waitForTimeout(1500); await p2.getByRole('button', { name: 'Unlock with my PIN' }).click({ timeout: 4000 }).catch(() => {}); await p2.keyboard.type(PIN); await p2.keyboard.press('Enter'); await p2.waitForTimeout(2500)
  console.log('the removed phone, unlocking:', (await p2.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 120))
  console.log('problems:', problems.length ? problems : 'none')
  await bA.close(); await bL.close(); await bB.close()
})().catch((e) => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1) })
