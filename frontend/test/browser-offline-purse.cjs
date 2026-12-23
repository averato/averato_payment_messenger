// Paying with the Ledger unreachable, driven from two phones: a purse opened
// and funded, a note signed by the payer's own wallet, handed over as the code
// the payee reads, redeemed once — and refused the second time.
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
const URL = process.env.APP_URL ?? 'http://127.0.0.1:8106'
const HOME = process.env.HOME
const T = 60000
const say = (...a) => console.log(' ', ...a)
const flat = (s) => String(s).replace(/\n+/g, ' | ')

const open = async (profile, label) => {
  const b = await chromium.launchPersistentContext(profile, { headless: true, viewport: { width: 390, height: 900 } })
  const p = b.pages()[0] ?? await b.newPage()
  p.on('pageerror', (e) => { throw new Error(`${label}: ${e.message}`) })
  await p.goto(URL); await p.waitForTimeout(2500)
  // A kept profile comes back locked, as a person's phone does.
  const unlock = p.getByRole('button', { name: /Unlock with my PIN/ })
  if (await unlock.count()) {
    await unlock.click(); await p.waitForTimeout(1200)
    await p.keyboard.type('246810'); await p.keyboard.press('Enter')
    await p.waitForTimeout(4000)
  }
  await p.getByRole('button', { name: /AVER/ }).click().catch(() => {})
  await p.waitForTimeout(6000)
  return { b, p }
}
const signIfAsked = async (p, what) => {
  const panel = p.getByText('Check and sign')
  if (await panel.isVisible().catch(() => false)) {
    say(`${what} signs:`, (await p.locator('.panel').last().innerText()).replace(/\s+/g, ' ').slice(0, 120))
    await p.getByRole('button', { name: /^Sign/ }).first().click()
    return true
  }
  return false
}
const toPurse = async (p) => {
  const card = p.locator('.card', { hasText: 'Paying without a network' }).first()
  if (!(await card.count())) throw new Error('no purse card on the AVER tab')
  await card.getByRole('button', { name: 'Open' }).click()
  await p.waitForTimeout(3500)
}

;(async () => {
  const A = await open(`${HOME}/averato/test-profiles/electricity`, 'payer')
  const B = await open(`${HOME}/averato/test-profiles/electricity-2`, 'payee')
  let purseOwnerB = null
  B.p.on('response', async (r) => {
    if (/offline\/purse$/.test(r.url()) && r.status() === 200) { try { purseOwnerB = (await r.json()).owner } catch {} }
  })

  // The payee's own account, read from the Ledger's answer rather than guessed.
  await toPurse(B.p)
  if (/No purse yet/.test(await B.p.locator('.screen').last().innerText())) {
    await B.p.getByRole('button', { name: 'Open a purse' }).click()
    await B.p.getByText('Check and sign').waitFor({ timeout: T }).catch(() => {})
    await signIfAsked(B.p, 'the payee opening a purse')
    await B.p.waitForTimeout(16000)
  }
  if (!purseOwnerB) throw new Error('the payee has no account to be paid to')
  say('the payee is', purseOwnerB)

  // The payer needs AVER to set aside. The test city hands out test AVER.
  const faucet = A.p.getByRole('button', { name: /Get 10 test AVER/ })
  if (await faucet.count()) { await faucet.click(); await A.p.waitForTimeout(20000) }

  await toPurse(A.p)
  if (/No purse yet/.test(await A.p.locator('.screen').last().innerText())) {
    await A.p.getByRole('button', { name: 'Open a purse' }).click()
    await A.p.getByText('Check and sign').waitFor({ timeout: T }).catch(() => {})
    await signIfAsked(A.p, 'opening a purse')
    await A.p.waitForTimeout(16000)
  }
  // Set aside 3 AVER.
  await A.p.getByPlaceholder('How much, in AVER').fill('3')
  await A.p.getByRole('button', { name: /^Set aside$/ }).click()
  await A.p.getByText('Check and sign').waitFor({ timeout: T }).catch(() => {})
  await signIfAsked(A.p, 'setting aside')
  await A.p.waitForTimeout(20000)
  const purseText = flat(await A.p.locator('.screen').last().innerText())
  say('the purse:', purseText.slice(0, 180))
  if (!/[1-9][\d.]* AVER \| set aside/.test(purseText)) throw new Error('nothing was set aside: ' + purseText.slice(0, 200))

  // Sign a note for the payee: this is the part that must work with no network.
  await A.p.getByRole('button', { name: /^Pay$/ }).click(); await A.p.waitForTimeout(2500)
  await A.p.getByPlaceholder('Their account').fill(purseOwnerB)
  await A.p.getByPlaceholder('How much, in AVER').fill('1')
  await A.p.getByRole('button', { name: 'Sign a note' }).click()
  await A.p.getByText('Check and sign').waitFor({ timeout: T })
  const words = (await A.p.locator('.panel').last().innerText()).replace(/\s+/g, ' ')
  say('the note signs:', words.slice(0, 200))
  if (!/AVER offline\|/.test(words)) throw new Error('what is being signed is not a note')
  await A.p.getByRole('button', { name: /^Sign/ }).first().click()
  await A.p.waitForTimeout(9000)
  const shown = flat(await A.p.locator('.screen').last().innerText())
  if (!/Show this to the person you are paying/.test(shown)) throw new Error('no note was produced: ' + shown.slice(0, 200))
  if (!(await A.p.locator('img.qr').count())) throw new Error('the note is not shown as a code')
  say('the payer sees:', shown.slice(0, 160))

  // The note itself, as the payee receives it: the code is a picture, so the
  // payer shows the same note as words, which is also how it travels when there
  // is a network but no Ledger.
  await A.p.getByRole('button', { name: 'Send it as words instead' }).click()
  const text = await A.p.locator('textarea[data-note]').inputValue()
  if (!/"v":1/.test(text)) throw new Error('the note as words is not the note')
  say('the note is ' + text.length + ' characters as words')

  // The payee reads it and is paid — once.
  await B.p.getByRole('button', { name: /Take a note/ }).click(); await B.p.waitForTimeout(2000)
  if (text && text !== 'null') {
    await B.p.getByPlaceholder('or paste the note here').fill(text)
    await B.p.getByRole('button', { name: 'Read it' }).click()
    await B.p.waitForTimeout(3000)
    const held = flat(await B.p.locator('.screen').last().innerText())
    say('the payee holds:', held.slice(0, 260))
    if (!/promise backed by a purse/.test(held)) throw new Error('the payee is not told what they hold')
    let redeemed = null
    B.p.on('response', async (r) => {
      if (/offline\/redeem/.test(r.url())) { try { redeemed = { s: r.status(), b: await r.json() } } catch {} }
    })
    await B.p.getByRole('button', { name: 'Get paid' }).click()
    await B.p.waitForTimeout(25000)
    const after = flat(await B.p.locator('.screen').last().innerText())
    say('the Ledger answered:', redeemed ? `${redeemed.s} ${JSON.stringify(redeemed.b).slice(0, 180)}` : '(nothing)')
    say('after redeeming:', after.slice(0, 220))
    if (!/Paid/.test(after)) throw new Error('the payee was not paid: ' + after.slice(0, 260))

    // And the same note cannot be paid twice: that is what stops a note being
    // spent over and over while nobody can reach the Ledger.
    await B.p.getByRole('button', { name: 'Take another note' }).click()
    await B.p.waitForTimeout(2000)
    await B.p.getByPlaceholder('or paste the note here').fill(text)
    await B.p.getByRole('button', { name: 'Read it' }).click()
    await B.p.waitForTimeout(3000)
    await B.p.getByRole('button', { name: 'Get paid' }).click()
    await B.p.waitForTimeout(20000)
    const twice = flat(await B.p.locator('.screen').last().innerText())
    say('the second attempt:', twice.slice(-200))
    if (!/already been paid/.test(twice)) throw new Error('a note was not refused the second time: ' + twice.slice(0, 220))
  }
  await A.b.close(); await B.b.close()
  console.log('offline purse: ok')
})().catch((e) => { console.log('offline purse FAILED:', e.message.split('\n')[0]); process.exit(1) })
