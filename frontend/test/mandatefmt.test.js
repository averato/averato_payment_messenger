import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readMandate, buildMandate } from '../src/lib/mandatefmt.js'

const f = { investor: '50da8fe1-9fed-4475-a9a4-531723462070', mandate: '0b1c2d3e-0000-4000-8000-000000000001', kinds: ['vending'], cities: ['Varna', 'Dobrich'],
            risk: 'medium', term: 36, perProject: 500, budget: 2000, until: '2027-06-30' }

test('a mandate text is built and read back only in its exact form', () => {
  const t = buildMandate(f)
  assert.equal(t, 'Averato investment mandate\nInvestor: 50da8fe1-9fed-4475-a9a4-531723462070\nMandate: 0b1c2d3e-0000-4000-8000-000000000001\nKinds: vending\nCities: Varna,Dobrich\nHighest risk: medium\nLongest term: 36 months\nAt most per project: 500 EUR\nBudget: 2000 EUR\nValid until: 2027-06-30\nCancel window: 4 days\nNetwork: aver')
  assert.deepEqual(readMandate(t), { ...f, kinds: ['vending'], cities: ['Varna', 'Dobrich'] })
  assert.equal(readMandate(buildMandate({ ...f, kinds: 'any', cities: 'any' })).kinds, 'any')
  assert.ok(readMandate(buildMandate({ ...f, cities: ['Варна'] })))         // Cyrillic city names
  for (const bad of [
    t.replace('medium', 'very high'), t.replace('vending', 'crypto'), t.replace('500 EUR', '5000 EUR'),   // more per project than the budget
    t.replace('4 days', '0 days'), t + '\n', t.replace(/\n/g, '\r\n'), 'Averato AVER\nTransaction: ab\nNetwork: aver',
    t.replace('EUR\nBudget', 'AVER\nBudget'), t.replace('2027-06-30', '2027-13-01'), '',
  ]) assert.equal(readMandate(bad), null, JSON.stringify(bad.slice(0, 60)))
})
