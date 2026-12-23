#!/usr/bin/env node
// An example AI agent provider for the Averato Messenger (docs/AI_AGENTS_API.md),
// with no dependencies. Its one agent, "echo", answers each message at once
// and again a few seconds later (through polling, as a long task would).
//   AGENT_KEY=secret PORT=8199 node scripts/agent-example.mjs
import http from 'node:http'
import crypto from 'node:crypto'

const PORT = Number(process.env.PORT ?? 8199)
const KEY = process.env.AGENT_KEY ?? ''
const ORIGINS = (process.env.ORIGINS ?? 'https://averato.com,https://test-city.averato.com,http://127.0.0.1:8106').split(',')
const AGENTS = { echo: { name: 'echo', title: 'Echo', description: 'Repeats what you write (an example agent).', provider: 'Averato example' } }
const conversations = new Map()        // conversation -> { seen: Set(message ids), replies: [] }

const reply = (conv, text) => { const r = { id: `r-${crypto.randomUUID()}`, text, at: new Date().toISOString() }; conv.replies.push(r); return r }
const after = (conv, cursor) => { const i = cursor ? conv.replies.findIndex((r) => r.id === cursor) : -1; return conv.replies.slice(i + 1, i + 101) }

http.createServer((req, res) => {
  const origin = req.headers.origin
  const cors = ORIGINS.includes(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type', Vary: 'Origin' } : {}
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', ...cors }); res.end(body === undefined ? '' : JSON.stringify(body)) }
  if (req.method === 'OPTIONS') return send(204)
  const url = new URL(req.url, 'http://x')
  const m = /^\/averato-agent\/v1\/agents\/([^/]+)(\/messages)?$/.exec(url.pathname)
  if (!m) return send(404, { error: 'not_found' })
  const agent = AGENTS[decodeURIComponent(m[1])]
  if (!agent) return send(404, { error: 'no_such_agent', message: 'There is no agent with that name here.' })
  if (KEY && req.headers.authorization !== `Bearer ${KEY}`) return send(401, { error: 'wrong_key', message: 'The access key is not right.' })
  if (!m[2] && req.method === 'GET') return send(200, agent)
  if (m[2] && req.method === 'GET') {
    const conv = conversations.get(url.searchParams.get('conversation'))
    const list = conv ? after(conv, url.searchParams.get('cursor')) : []
    return send(200, { replies: list, cursor: list.at(-1)?.id ?? url.searchParams.get('cursor') ?? undefined })
  }
  if (m[2] && req.method === 'POST') {
    let body = ''
    req.on('data', (c) => { body += c; if (body.length > 64000) req.destroy() })
    req.on('end', () => {
      let b
      try { b = JSON.parse(body) } catch { return send(400, { error: 'bad_json' }) }
      const text = b?.message?.text
      if (typeof b?.conversation !== 'string' || typeof b?.message?.id !== 'string' || typeof text !== 'string') return send(400, { error: 'bad_message' })
      if (text.length > 8000) return send(413, { error: 'too_long' })
      if (!conversations.has(b.conversation)) conversations.set(b.conversation, { seen: new Set(), replies: [] })
      const conv = conversations.get(b.conversation)
      if (conv.seen.has(b.message.id)) return send(200, { replies: [] })            // retried: once only
      conv.seen.add(b.message.id)
      const now = reply(conv, `You said: ${text}`)
      setTimeout(() => reply(conv, `(a while later) Thinking more about "${text.slice(0, 60)}"… done.`), 3000)
      return send(200, { replies: [now], cursor: now.id })
    })
    return undefined
  }
  return send(405, { error: 'method_not_allowed' })
}).listen(PORT, () => console.log(`example agent provider on http://127.0.0.1:${PORT} (agent "echo")`))
