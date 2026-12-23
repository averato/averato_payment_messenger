// Display names the server cannot read: the phone's sealName/openName follow
// the documented key (HKDF-SHA256 of the username, as the server's apm_names)
// and format (base64url of iv | ciphertext | tag), computed here independently.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDecipheriv, createHmac } from 'node:crypto'
import { openName, sealName } from '../src/lib/crypto.js'

const key = (u) => {
  const prk = createHmac('sha256', 'averato-messenger').update(u).digest()
  return createHmac('sha256', prk).update(Buffer.concat([Buffer.from('apm-display-name'), Buffer.from([1])])).digest()
}

test('a sealed name opens with the username only', async () => {
  const blob = await sealName('maria', 'Мария Петрова')
  const raw = Buffer.from(blob, 'base64url')
  const d = createDecipheriv('aes-256-gcm', key('maria'), raw.subarray(0, 12))
  d.setAuthTag(raw.subarray(raw.length - 16))
  assert.equal(Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString(), 'Мария Петрова')
  assert.equal(await openName('maria', blob), 'Мария Петрова')
  assert.equal(await openName('mar1a', blob), null)
  assert.notEqual(await sealName('maria', 'x'), await sealName('maria', 'x'))     // a fresh iv each time
})
