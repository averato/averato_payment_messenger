// Every language covers every Bulgarian/English text, with the same {placeholders}.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { DE, RO, RU } from '../src/lib/i18n-more.js'
import * as MK from '../src/lib/i18n-market.js'
import * as RG from '../src/lib/i18n-rings.js'
import * as i18n from '../src/lib/i18n.js'
import * as AG from '../src/lib/i18n-agents.js'

const src = fs.readFileSync(new URL('../src/lib/i18n.js', import.meta.url), 'utf8')
const start = src.indexOf('const BG = {') + 11
const BG = Function(`return ${src.slice(start, src.indexOf('\n}\n', start) + 2)}`)()
const ph = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join(',')

for (const [name, d] of Object.entries({ RU, DE, RO })) {
  test(`${name}: every text translated, placeholders kept`, () => {
    for (const k of Object.keys(BG)) {
      assert.ok(k in d, `${name} lacks: ${k}`)
      assert.equal(ph(d[k]), ph(k), `${name} placeholders: ${k}`)
    }
  })
}

// The marketplace's and the Payment Rings' own dictionaries, the same way: every
// language covers what Bulgarian covers, with the same placeholders. Their keys
// are the English texts, so the placeholders are checked against the key too.
for (const [where, dict] of Object.entries({ market: MK, rings: RG, agents: AG })) {
  test(`${where}: every language covers Bulgarian, placeholders kept`, () => {
    for (const k of Object.keys(dict.BG)) {
      assert.equal(ph(dict.BG[k]), ph(k), `${where} BG placeholders: ${k}`)
      for (const l of ['RU', 'DE', 'RO']) {
        assert.ok(k in dict[l], `${where} ${l} lacks: ${k}`)
        assert.equal(ph(dict[l][k]), ph(k), `${where} ${l} placeholders: ${k}`)
      }
    }
  })
}

test('dates are written in the language the person chose, and never ambiguously', () => {
  // toLocaleDateString() with no locale follows the BROWSER's locale, which
  // showed a Bulgarian speaker "12/13/2026" — foreign, and unreadable either
  // way round. The month is named now, so 13 December cannot be read as the
  // 12th of anything.
  const when = '2026-12-13T00:00:00Z'
  for (const [code] of i18n.LANGS) {
    i18n.setLanguage(code)
    const out = i18n.fmtDate(when)
    assert.doesNotMatch(out, /^\d+\/\d+\/\d+$/, `${code}: a slash-separated date can be read two ways: ${out}`)
    assert.match(out, /13|\u0434\u0435\u043a|Dec|dez|dec/i, `${code}: the day is missing from ${out}`)
  }
  i18n.setLanguage('en')
  assert.equal(i18n.fmtDate(null), '…')
  assert.equal(i18n.fmtDate('not a date'), '…')
})
