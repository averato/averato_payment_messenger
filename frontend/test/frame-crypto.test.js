// The call's post-quantum frame layer (src/lib/frame-crypto.js), on fake
// encoded frames through real TransformStreams and WebCrypto.
import test from 'node:test'
import assert from 'node:assert/strict'
import { frameTransform } from '../src/lib/frame-crypto.js'

const key = (b) => crypto.subtle.importKey('raw', new Uint8Array(32).fill(b), 'AES-GCM', false, ['encrypt', 'decrypt'])
const frame = (bytes, type) => ({ data: new Uint8Array(bytes).buffer, ...(type ? { type } : {}) })

async function through(state, direction, frames) {
  const t = frameTransform(state, direction)
  const w = t.writable.getWriter(); const r = t.readable.getReader(); const out = []
  const reading = (async () => { for (;;) { const { value, done } = await r.read(); if (done) return; out.push(value) } })()
  for (const f of frames) await w.write(f)
  await w.close(); await reading
  return out
}

test('Frames are encrypted after their clear header and come back exactly; each frame differs', async () => {
  const k = await key(7)
  const send = { mode: 'pq', key: k }, recv = { mode: 'pq', key: k }
  const video = [frame([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], 'key'), frame([9, 9, 9, 42, 42, 42, 42], 'delta')]
  const audio = [frame([0x78, 1, 2, 3, 4, 5])]
  const plain = [...video, ...audio].map((f) => [...new Uint8Array(f.data)])
  const enc = await through(send, 'send', [...video, ...audio])
  // The clear bytes stay (10 for a key frame, 3 for a delta frame, 1 for audio); the rest is not readable.
  assert.deepEqual([...new Uint8Array(enc[0].data)].slice(0, 10), plain[0].slice(0, 10))
  assert.deepEqual([...new Uint8Array(enc[1].data)].slice(0, 3), plain[1].slice(0, 3))
  assert.notDeepEqual([...new Uint8Array(enc[1].data)].slice(3, 7), plain[1].slice(3, 7))
  assert.equal(new Uint8Array(enc[2].data)[0], 0x78)
  const dec = await through(recv, 'recv', enc)
  assert.deepEqual(dec.map((f) => [...new Uint8Array(f.data)]), plain)
})

test('A frame changed on the way, or under another key, is dropped (never played)', async () => {
  const enc = await through({ mode: 'pq', key: await key(1) }, 'send', [frame([5, 5, 5, 1, 2, 3, 4], 'delta'), frame([5, 5, 5, 1, 2, 3, 4], 'delta')])
  const bad = new Uint8Array(enc[0].data); bad[5] ^= 1
  const header = new Uint8Array(enc[1].data); header[0] ^= 1                 // the clear header is authenticated too
  assert.equal((await through({ mode: 'pq', key: await key(1) }, 'recv', [enc[0], enc[1]])).length, 0)
  const again = await through({ mode: 'pq', key: await key(1) }, 'send', [frame([5, 5, 5, 1, 2, 3, 4], 'delta')])
  assert.equal((await through({ mode: 'pq', key: await key(2) }, 'recv', again)).length, 0)
})

test('Until both phones agree on the layer, frames pass untouched', async () => {
  const f = frame([1, 2, 3, 4], 'delta')
  const [out] = await through({ mode: 'pass', key: null }, 'send', [f])
  assert.deepEqual([...new Uint8Array(out.data)], [1, 2, 3, 4])
})
