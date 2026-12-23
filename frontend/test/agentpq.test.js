// The post-quantum layer's vector (test/vectors/agentpq-v1.json): the phone's own
// code (lib/agentpq.js) seals exactly the published frames, and opens them, with
// keys from the published inputs. Shared with the eagent team.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { channelKeys } from '../src/lib/agentpq.js'

const V = JSON.parse(readFileSync(new URL('./vectors/agentpq-v1.json', import.meta.url), 'utf8'))
const h = (s) => Buffer.from(s, 'hex')

test('the published frames, sealed and opened by lib/agentpq.js', async () => {
  const i = V.inputs
  const base = { shared: h(i.shared_secret), K: h(i.K), link: i.link, phoneFp: i.phone_fp, agentFp: i.agent_fp, channel: 'agent' }
  const phone = await channelKeys({ ...base, me: 'phone' }), agent = await channelKeys({ ...base, me: 'agent' })
  const [f1, f2] = V.frames
  assert.deepEqual(await phone.seal(JSON.parse(f1.plaintext)), f1.sealed)
  assert.deepEqual(await agent.seal(JSON.parse(f2.plaintext)), f2.sealed)
  assert.equal(JSON.stringify(await agent.open(f1.sealed)), f1.plaintext)
  assert.equal(JSON.stringify(await phone.open(f2.sealed)), f2.plaintext)
  // Out of order or altered: refused.
  await assert.rejects(phone.open(f2.sealed))
  const bad = { ...f1.sealed, c: f1.sealed.c.slice(0, -4) + 'AAAA' }
  const agent2 = await channelKeys({ ...base, me: 'agent' })
  await assert.rejects(agent2.open(bad))
})
