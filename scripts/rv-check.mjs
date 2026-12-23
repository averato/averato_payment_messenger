#!/usr/bin/env node
// The anonymous meeting point works: two connections join a random ID, meet,
// and one passes the other a setup message. Exit 0 if so.
import crypto from 'node:crypto'
const url = (process.env.SITE ?? 'https://averato.com').replace(/^http/, 'ws') + '/ws/rv'
const T = crypto.randomBytes(18).toString('base64url')
const open = () => new Promise((res, rej) => { const w = new WebSocket(url); w.onopen = () => res(w); w.onerror = rej })
const next = (w) => new Promise((res) => { w.onmessage = (e) => res(JSON.parse(e.data)) })
setTimeout(() => { console.error('timeout'); process.exit(1) }, 10000)
const a = await open(), b = await open()
a.send(JSON.stringify({ type: 'join', tokens: [T] }))
await new Promise((r) => setTimeout(r, 300))
const here = next(b)
b.send(JSON.stringify({ type: 'join', tokens: [T] }))
if ((await here).type !== 'here') process.exit(1)
const got = next(b)
a.send(JSON.stringify({ type: 'signal', token: T, payload: { type: 'link.want' } }))
const m = await got
a.close(); b.close()
process.exit(m.type === 'signal' && m.payload?.type === 'link.want' ? 0 : 1)
