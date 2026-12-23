// An independent A2A 1.0 reference agent and caller for the Averato agent network
// (docs AGENT_NETWORK_FORMATS_v0.2.md §4; plan D2). Plain Node, JSON-RPC over HTTP,
// using only the Messenger's own verifier (frontend/src/lib/membership.js):
// - the caller certifies a short-lived Ed25519 SESSION KEY once with its hybrid key
//   (fvllmp-a2a-session-key), and signs each request with it (fvllmp-a2a-request);
// - the target checks, by itself and nobody else: the caller's bundle (Charter, an
//   accepted attestation, a revocation feed fresh enough for a privileged request),
//   `a2a:call` in its grant, the session key, the request's body hash, nonce, expiry,
//   the delegation depth, and a cycle back to one of its own tasks;
// - the target answers with a signed receipt (fvllmp-a2a-receipt) that anyone can
//   check later, with the session key, the request and the result.
// `body_sha256`: the SHA-256 of the JCS form of the JSON-RPC `params`, with
// `metadata.fvllmp` removed.
// A2A 1.0 shapes: text parts { text, mediaType }, ROLE_USER / ROLE_AGENT, TASK_STATE_*,
// and the A2A-Version: 1.0 header (a request without it is refused). The receipt's
// state stays `completed` (formats §4.4). 0.3 text parts ({ kind: 'text' }) are still read.
import http from 'node:http'
import nacl from 'tweetnacl'
import { checkBundle, checkFeed, checkItem, jcs, sha256Hex } from '../../src/lib/membership.js'

const te = new TextEncoder()
const hex = (u8) => Buffer.from(u8).toString('hex')
const iso = (t) => new Date(t).toISOString().slice(0, 19) + 'Z'
const b64 = (u8) => Buffer.from(u8).toString('base64')
const fail = (code, message = code) => Object.assign(new Error(message), { code })

export const bodySha = async (params) => {
  const p = JSON.parse(JSON.stringify(params ?? {}))
  if (p.metadata) delete p.metadata.fvllmp
  if (p.metadata && !Object.keys(p.metadata).length) delete p.metadata
  return sha256Hex(te.encode(jcs(p)))
}
export const A2A_VERSION = '1.0'
export const textPart = (text) => ({ text, mediaType: 'text/plain' })
const textOf = (msg) => (msg?.parts ?? []).filter((x) => typeof x?.text === 'string' && (x.kind === undefined || x.kind === 'text')).map((x) => x.text).join('\n')

// An agent: { id, sign(statement, body) -> signed item }, its bundle, its policy.
// handle(text, ctx) -> reply text; ctx.call(target, text) delegates onward.
// now(): the clock (ms), for checking fixed vectors at their own time.
export function createAgent({ me, bundle, policy, handle, maxDepth = 3, now = () => Date.now() }) {
  const seenNonces = new Map()          // nonce -> expires
  const sessions = new Map()            // session key hex -> { caller, expires }
  const callers = new Map()             // bundle sha -> checked membership
  const mine = new Set()                // task ids I started (as a caller): a request naming one as parent is a cycle
  const tasks = new Map()
  const outbound = createCaller({ me, bundle, mine })

  async function admit(f, method, params) {
    // The caller's membership: once per bundle, against my own policy (privileged: a fresh feed).
    let adm = f.bundle_sha256 && callers.get(f.bundle_sha256)
    if (!adm) {
      if (!f.bundle) throw fail('bundle_required')
      adm = await checkBundle(f.bundle, { ...policy(), privileged: true })
      callers.set(await sha256Hex(te.encode(jcs(f.bundle))), adm)
    }
    if (!adm.scopes.includes('a2a:call')) throw fail('not_allowed', 'the caller\'s grant does not allow a2a:call')
    // The session key: certified by the caller's hybrid key (or a delegated node), for me, in force.
    let sess = null
    if (f.session_key) {
      const it = await checkItem(f.session_key, 'fvllmp-a2a-session-key')
      const [, caller, target, pub, , expires] = it.fields
      if (caller !== adm.agent || (it.signer !== caller && !adm.nodes.includes(it.signer))) throw fail('session_not_by_caller')
      if (target !== me.id) throw fail('session_for_another_target')
      if (Date.parse(expires) < now() || Date.parse(expires) - now() > 3600_000 + 60_000) throw fail('session_expired')
      sessions.set(pub, { caller, expires: Date.parse(expires) })
    }
    const st = f.request?.statement
    if (typeof st !== 'string') throw fail('request_required')
    const [tag, caller, target, m, sha, nonce, expires, parent, depthS] = st.split('|')
    if (tag !== 'fvllmp-a2a-request' || caller !== adm.agent || target !== me.id || m !== method) throw fail('bad_request_statement')
    // Signed by a session key of this caller (Ed25519), or a full hybrid item.
    if (f.request.session_sig) {
      const pub = f.request.session_key ?? [...sessions.entries()].find(([, s]) => s.caller === caller)?.[0]
      const s = pub && sessions.get(pub)
      if (!s || s.caller !== caller || s.expires < now()) throw fail('no_session')
      if (!nacl.sign.detached.verify(te.encode(st), Buffer.from(f.request.session_sig, 'base64'), Buffer.from(pub, 'hex'))) throw fail('bad_request_signature')
    } else {
      const it = await checkItem(f.request, 'fvllmp-a2a-request')
      if (it.signer !== caller && !adm.nodes.includes(it.signer)) throw fail('bad_request_signature')
    }
    if (sha !== await bodySha(params)) throw fail('body_does_not_match')
    if (Date.parse(expires) < now()) throw fail('request_expired')
    if (seenNonces.has(nonce)) throw fail('replayed')
    seenNonces.set(nonce, Date.parse(expires))
    const depth = Number(depthS)
    const limit = Math.min(maxDepth, Number(adm.terms?.max_delegation_depth ?? maxDepth))
    if (!Number.isInteger(depth) || depth > limit) throw fail('too_deep', `delegation depth ${depth} > ${limit}`)
    if (parent !== '-' && mine.has(parent)) throw fail('delegation_cycle', 'this request comes back from a task I started')
    return { adm, requestSha: await sha256Hex(te.encode(st)), depth, parent }
  }

  // One JSON-RPC request (its text and headers) -> the reply object. The HTTP server below uses it;
  // so do the fixed vectors (tools/a2a-reference/make-vectors.mjs).
  async function rpcReply(body, headers = {}) {
    let rpc
    const send = (o) => ({ jsonrpc: '2.0', id: rpc?.id ?? null, ...o })
    try { rpc = JSON.parse(body) } catch { return send({ error: { code: -32700, message: 'parse error' } }) }
    if ((headers['a2a-version'] ?? '') !== A2A_VERSION) return send({ error: { code: -32009, message: 'A2A-Version 1.0 required', data: { fvllmp: 'a2a_version' } } })
    {
      try {
        const f = rpc.params?.metadata?.fvllmp ?? {}
        const a = await admit(f, rpc.method, rpc.params)
        if (rpc.method === 'SendMessage') {
          const id = `t-${crypto.randomUUID()}`
          // Delegating onward carries the chain's origin (the first caller's task reference), so a
          // request that comes back to where the chain began is recognised as a cycle.
          const origin = a.parent !== '-' ? a.parent : (rpc.params.message?.contextId ?? id)
          const text = await handle(textOf(rpc.params.message), { caller: a.adm, call: (target, t) => outbound.call(target, t, { parent: origin, depth: a.depth + 1 }) })
          const artifacts = [{ artifactId: 'a-1', parts: [textPart(text)] }]
          const task = { id, contextId: rpc.params.message?.contextId ?? id, status: { state: 'TASK_STATE_COMPLETED' }, artifacts }
          tasks.set(id, task)
          const resultSha = await sha256Hex(te.encode(jcs(artifacts)))
          const receipt = await me.sign(`fvllmp-a2a-receipt|${me.id}|${a.adm.agent}|${id}|${a.requestSha}|${resultSha}|completed|${iso(now())}`)
          return send({ result: { task, metadata: { fvllmp: { receipt } } } })
        }
        if (rpc.method === 'GetTask') { const t = tasks.get(rpc.params?.id); return t ? send({ result: { task: t } }) : send({ error: { code: -32001, message: 'task not found' } }) }
        return send({ error: { code: -32601, message: 'method not found' } })
      } catch (e) { return send({ error: { code: -32003, message: e.message, data: { fvllmp: e.code ?? 'error' } } }) }
    }
  }

  const server = http.createServer(async (req, res) => {
    let body = ''
    req.on('data', (d) => { body += d; if (body.length > 1 << 20) req.destroy() })
    req.on('end', async () => {
      const reply = await rpcReply(body, req.headers)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(reply))
    })
  })
  return { server, outbound, tasks, rpcReply }
}

// A caller: certifies a session key per target once, signs each request with it.
export function createCaller({ me, bundle, mine = new Set() }) {
  const sessions = new Map()                    // target url -> { kp, item, target, sent }
  const bundleSha = sha256Hex(te.encode(jcs(bundle)))
  return {
    // The request exactly as it goes out: { body (JSON-RPC text), headers, params, request, session }.
    async prepare(target, text, { parent = '-', depth = 0, method = 'SendMessage', tamper = null } = {}) {
      let s = sessions.get(target.url)
      if (!s) {
        const kp = nacl.sign.keyPair()
        const item = await me.sign(`fvllmp-a2a-session-key|${me.id}|${target.id}|${hex(kp.publicKey)}|${iso(Date.now())}|${iso(Date.now() + 3600_000)}`)
        s = { kp, item, sent: false }
        sessions.set(target.url, s)
      }
      const taskRef = `t-out-${crypto.randomUUID()}`
      mine.add(taskRef)
      const params = { message: { role: 'ROLE_USER', messageId: crypto.randomUUID(), contextId: taskRef, parts: [textPart(text)] } }
      const st = `fvllmp-a2a-request|${me.id}|${target.id}|${method}|${await bodySha(params)}|${hex(nacl.randomBytes(16))}|${iso(Date.now() + 300_000)}|${parent}|${depth}`
      const request = { statement: st, session_key: hex(s.kp.publicKey), session_sig: b64(nacl.sign.detached(te.encode(st), s.kp.secretKey)) }
      params.metadata = { fvllmp: { ...(s.sent ? { bundle_sha256: await bundleSha } : { bundle, session_key: s.item }), request } }
      if (tamper) tamper(params)
      // s.sent: the target has the bundle and the session key; set once a call got through.
      return { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), headers: { 'content-type': 'application/json', 'a2a-version': A2A_VERSION }, params, request, session: s.item, s }
    },
    async call(target, text, opts = {}) {
      const { body, headers, params, request, session, s } = await this.prepare(target, text, opts)
      const r = await fetch(target.url, { method: 'POST', headers: { 'content-type': 'application/json', 'A2A-Version': A2A_VERSION }, body })
      void headers
      const j = await r.json()
      if (j.error) throw fail(j.error.data?.fvllmp ?? 'error', j.error.message)
      s.sent = true
      return { task: j.result.task, receipt: j.result.metadata?.fvllmp?.receipt, request, session, params }
    },
  }
}

// Afterwards, anyone (an auditor) can check what happened from the evidence alone:
// the session key certified by the caller, the request signed with it and naming the
// body, and the target's receipt naming the request and the result.
export async function audit({ session, request, params, receipt, task }) {
  const s = await checkItem(session, 'fvllmp-a2a-session-key')
  const [, caller, target, pub] = s.fields
  const f = request.statement.split('|')
  const okSig = nacl.sign.detached.verify(te.encode(request.statement), Buffer.from(request.session_sig, 'base64'), Buffer.from(pub, 'hex'))
  const r = await checkItem(receipt, 'fvllmp-a2a-receipt')
  return {
    session_by_caller: s.signer === caller,
    request_signed_by_session: okSig && f[1] === caller && f[2] === target,
    request_names_body: f[4] === await bodySha(params),
    receipt_by_target: r.signer === target && r.fields[2] === caller,
    receipt_names_request: r.fields[4] === await sha256Hex(te.encode(request.statement)),
    receipt_names_result: r.fields[5] === await sha256Hex(te.encode(jcs(task.artifacts))),
  }
}
export { checkFeed }
