import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readRecoveryText } from '../src/lib/recoveryfmt.js'

const ok = 'Averato recovery\nAccount: ak_2Wak3SkDPx9xQ1Yc6mE4dK8rT5vN2pLhBqZ7WfJsUoGiHaRbCyD\nNew wallet: 0x52908400098527886e0f7030069857d2e4169ee7\nRecovery: 3\nNetwork: aver'

test('a recovery text is read only in its exact form', () => {
  assert.deepEqual(readRecoveryText(ok), { account: 'ak_2Wak3SkDPx9xQ1Yc6mE4dK8rT5vN2pLhBqZ7WfJsUoGiHaRbCyD', newWallet: '0x52908400098527886e0f7030069857d2e4169ee7', recovery: '3' })
  // Anything else a wallet might be asked to sign is not a recovery text.
  for (const bad of [
    'Averato AVER\nTransaction: ab12\nNetwork: aver',                       // a payment's text
    ok.replace('Network: aver', 'Network: aver\nAnd one more line'),
    ok.replace('0x5290', '0X5290'),                                          // not lower case
    ok.replace('New wallet: 0x52908400098527886e0f7030069857d2e4169ee7', 'New wallet: 0x1234'),
    ok.replace('Recovery: 3', 'Recovery: three'),
    ' ' + ok, ok + '\n', ok.replace(/\n/g, '\r\n'), '', null,
  ]) assert.equal(readRecoveryText(bad), null, JSON.stringify(bad))
})
