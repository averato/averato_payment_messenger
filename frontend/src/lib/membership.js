// Membership checks, made on this device (docs/AGENT_NETWORK_FORMATS_v0.1.md,
// averato_city_platform): an agent's bundle is valid because of its signatures and
// this device's own policy; nobody is asked. The same rules as averato_pq's Rust
// verifier; both pass the same cases (test/membership.test.js).
// Hybrid: every statement carries two signatures over its `|` text, ML-DSA-65 with
// the statement's tag as context, and Ed25519 or ECDSA P-256; both must verify.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import nacl from 'tweetnacl'

const te = new TextEncoder()
const subtle = globalThis.crypto.subtle
const unb64 = (s) => { if (typeof s !== 'string') throw new Error('missing_field'); const b = atob(s); return Uint8Array.from(b, (c) => c.charCodeAt(0)) }
const hex = (u8) => [...u8].map((x) => x.toString(16).padStart(2, '0')).join('')
const cat = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of a) { out.set(x, o); o += x.length } return out }
export const sha256Hex = async (bytes) => hex(new Uint8Array(await subtle.digest('SHA-256', bytes)))
const fail = (code) => { throw Object.assign(new Error(code), { code }) }

// RFC 8785 (JCS) for the formats' bodies; integers only (amounts are strings).
export function jcs(v) {
  if (v === null) return 'null'
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number') { if (!Number.isSafeInteger(v)) fail('non_integer_number'); return String(v) }
  if (typeof v === 'string') return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(jcs).join(',')}]`
  // JS string comparison is by UTF-16 code units, as JCS requires.
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${jcs(v[k])}`).join(',')}}`
}

export function time(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s)) return null
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : t / 1000
}
const SKEW = 60

const NAME = { ed25519: 'ed25519', 'ecdsa-p256': 'ecdsa-p256' }
export async function did(kind, cpk, mpk) {
  if (!NAME[kind] || mpk.length !== 1952 || (kind === 'ed25519' && cpk.length !== 32) || (kind === 'ecdsa-p256' && cpk.length !== 65)) return null
  return `did:fvllmp:${await sha256Hex(cat(te.encode(kind), cpk, te.encode('ml-dsa-65'), mpk))}`
}

// DER ECDSA signature -> raw r||s (WebCrypto's form).
function derToRaw(der) {
  if (der[0] !== 0x30) return null
  let i = 2
  if (der[1] & 0x80) i = 2 + (der[1] & 0x7f)
  const part = () => { if (der[i] !== 0x02) return null; const l = der[i + 1]; let x = der.slice(i + 2, i + 2 + l); i += 2 + l; while (x.length > 32 && x[0] === 0) x = x.slice(1); if (x.length > 32) return null; const o = new Uint8Array(32); o.set(x, 32 - x.length); return o }
  const r = part(), s = part()
  return r && s ? cat(r, s) : null
}
async function p256Verify(pk, msg, der) {
  const raw = derToRaw(der)
  if (!raw) return false
  try {
    const key = await subtle.importKey('raw', pk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, raw, msg)
  } catch { return false }
}

export const tagOf = (st) => { const i = st.indexOf('|'); return i > 0 && i <= 255 ? st.slice(0, i) : null }

export async function verifyHybrid(kind, cpk, mpk, statement, csig, msig) {
  const st = te.encode(statement), tag = tagOf(statement)
  if (!tag) return false
  const classical = kind === 'ed25519' ? (cpk.length === 32 && csig.length === 64 && nacl.sign.detached.verify(st, csig, cpk)) : kind === 'ecdsa-p256' ? await p256Verify(cpk, st, csig) : false
  let pq = false
  try { pq = ml_dsa65.verify(msig, st, mpk, { context: te.encode(tag) }) } catch { pq = false }
  return classical && pq
}

// Field count and the body hash's field, per tag.
const SHAPE = { 'fvllmp-delegate': [5], 'fvllmp-grant': [6, 3], 'fvllmp-charter-agent': [5], 'fvllmp-charter-operator': [5], 'fvllmp-attest': [7], 'fvllmp-attest-request': [5],
                'fvllmp-profile': [4], 'fvllmp-revocations': [6, 3], 'fvllmp-a2a-session': [6], 'fvllmp-a2a-session-key': [6], 'fvllmp-charter-release': [7], 'fvllmp-agent-channel': [7], 'fvllmp-a2a-request': [9], 'fvllmp-a2a-receipt': [8],
                'fvllmp-proposal': [6, 3], 'fvllmp-decision': [7],
                // The marketplace (docs/MARKET_FORMATS_v0.2.md; lib/marketfmt.js)
                'fvllmp-market-offer': [6, 3], 'fvllmp-market-relay-ask': [7], 'fvllmp-market-relay': [8], 'fvllmp-market-purchase': [12],
                // v0.5: the release may name the goods' hash (a fifth field); the goods statement itself
                'fvllmp-market-delivered': [[4, 5]], 'fvllmp-market-receipt': [6], 'fvllmp-market-goods': [7],
                // Feed freshness by an independent witness (REPLY_FRAMES_FRESHNESS_A2A.md §3)
                'fvllmp-feed-freshness': [5], 'fvllmp-revocations-fresh': [6] }

export async function checkItem(item, wantTag, keys = null) {
  const st = item?.statement
  if (typeof st !== 'string') fail('no_statement')
  const fields = st.split('|')
  if (fields[0] !== wantTag) fail(`expected_${wantTag}`)
  const [n, bodyAt] = SHAPE[wantTag] ?? fail('unknown_tag')
  if (!(Array.isArray(n) ? n.includes(fields.length) : fields.length === n) || fields.some((f) => !f)) fail('bad_statement')
  const kind = item.classical ?? keys?.kind
  if (!NAME[kind]) fail('bad_classical')
  let cpk, mpk
  if (item.classical_pub && item.ml_dsa_pub) { cpk = unb64(item.classical_pub); mpk = unb64(item.ml_dsa_pub) } else if (keys) { cpk = keys.cpk; mpk = keys.mpk } else fail('no_signer_keys')
  const signer = await did(kind, cpk, mpk)
  if (!signer) fail('bad_keys')
  if (item.signer !== signer) fail('signer_is_not_these_keys')
  if (!(await verifyHybrid(kind, cpk, mpk, st, unb64(item.classical_sig), unb64(item.ml_dsa_sig)))) fail('bad_signature')
  let body = null
  if (bodyAt !== undefined) {
    if (item.body === undefined) fail('no_body')
    if ((await sha256Hex(te.encode(jcs(item.body)))) !== fields[bodyAt]) fail('body_does_not_match')
    body = item.body
  }
  return { fields, signer, kind, cpk, mpk, sha: await sha256Hex(te.encode(st)), body }
}

export async function checkFeed(item) {
  const it = await checkItem(item, 'fvllmp-revocations')
  const b = it.body
  const seq = Number(it.fields[2])
  if (!Number.isSafeInteger(seq) || seq < 1) fail('bad_seq')
  if (it.fields[1] !== it.signer || b.issuer !== it.signer) fail('feed_not_by_its_issuer')
  if (b.seq !== seq) fail('bad_seq')
  const previous = typeof b.previous_sha256 === 'string' ? b.previous_sha256 : null
  if ((seq > 1) !== (previous !== null)) fail('bad_chain')
  if (!Array.isArray(b.entries)) fail('no_entries')
  const entries = b.entries.map((e, i) => { if (e.n !== i + 1) fail('entries_not_contiguous'); if (typeof e.subject !== 'string' || typeof e.kind !== 'string') fail('bad_entry'); return [e.subject, e.kind] })
  const issuedAt = time(it.fields[4]), validUntil = time(it.fields[5])
  if (issuedAt === null || validUntil === null) fail('bad_time')
  return { issuer: it.signer, seq, sha: it.fields[3], statementSha: it.sha, previous, issuedAt, validUntil, entries }
}

// A freshness delegation lasts at most 30 days; a feed vouched for spans at most 90.
export const MAX_FRESHNESS_DELEGATION_S = 30 * 86400
export const MAX_VOUCHED_FEED_SPAN_S = 90 * 86400
// The operator's delegation (fvllmp-feed-freshness|issuer|witness|issued_at|not_after) and the
// witness's statement (fvllmp-revocations-fresh|issuer|seq|feed_sha256|witness|at), made within it.
export async function checkFreshness(delegation, statement) {
  const d = await checkItem(delegation, 'fvllmp-feed-freshness')
  if (d.fields[1] !== d.signer) fail('delegation_not_by_its_issuer')
  const from = time(d.fields[3]), until = time(d.fields[4])
  if (from === null || until === null) fail('bad_time')
  if (until <= from || until - from > MAX_FRESHNESS_DELEGATION_S) fail('bad_delegation_period')
  const st = await checkItem(statement, 'fvllmp-revocations-fresh')
  if (st.fields[1] !== d.fields[1]) fail('another_issuer')
  if (st.fields[4] !== st.signer || st.signer !== d.fields[2]) fail('not_by_the_delegated_witness')
  const seq = Number(st.fields[2])
  if (!Number.isSafeInteger(seq) || seq < 1) fail('bad_seq')
  const at = time(st.fields[5])
  if (at === null) fail('bad_time')
  if (at < from || at > until) fail('outside_the_delegation')
  return { issuer: st.fields[1], seq, feedSha: st.fields[3], witness: st.signer, at }
}
export const feedExtends = (old, nw) => nw.issuer === old.issuer && nw.seq > old.seq && (nw.seq !== old.seq + 1 || nw.previous === old.sha)
  && nw.entries.length >= old.entries.length && old.entries.every((e, i) => e[0] === nw.entries[i][0] && e[1] === nw.entries[i][1])

function revoked(p, subjects) {
  for (const f of p.feeds) for (const [s, k] of f.entries) for (const [subj, by] of subjects) {
    if (s === subj && (f.issuer === by || (k === 'governance' && p.governance.includes(f.issuer)))) return `revoked:${k}`
  }
  return null
}

const pub = async (x) => { if (!NAME[x?.classical]) fail('bad_keys'); const k = { kind: x.classical, cpk: unb64(x.classical_pub), mpk: unb64(x.ml_dsa_pub) }; return { ...k, id: await did(k.kind, k.cpk, k.mpk) } }

// policy: { now (seconds), charters: [hash, newest first], issuers: [id], feeds: [checked feeds], privileged, requiredFeeds: [id], governance: [id],
//           fresh: [checked freshness statements], freshnessQuorum: n (default 1) }
export async function checkBundle(b, p) {
  // 0.1, and 0.2 (with `feeds`, formats v0.2 §2.5).
  if (!['fvllmp-bundle/0.1', 'fvllmp-bundle/0.2'].includes(b?.format)) fail('bad_format')
  const a = await pub(b.agent).catch(() => fail('bad_agent'))
  if (!a.id) fail('bad_agent_keys')
  if (b.agent.id !== a.id) fail('agent_id_is_not_its_keys')
  const o = await pub(b.operator).catch(() => fail('bad_operator'))
  if (!o.id) fail('bad_operator_keys')
  if (b.operator.id !== o.id) fail('operator_id_is_not_its_keys')
  const agent = a.id, operator = o.id, ohash = operator.replace('did:fvllmp:', '')
  const live = (from, until) => {
    const f = time(from), u = time(until)
    if (f === null || u === null) fail('bad_time')
    if (p.now + SKEW < f) fail('not_yet_valid')
    if (p.now - SKEW > u) fail('expired')
  }
  const g = await checkItem(b.grant, 'fvllmp-grant', o)
  if (g.signer !== operator || g.fields[1] !== operator || g.fields[2] !== agent) fail('grant_does_not_bind')
  live(g.fields[4], g.fields[5])
  const scopes = Array.isArray(g.body.scopes) ? g.body.scopes.filter((x) => typeof x === 'string') : []

  if (!Array.isArray(b.acceptances)) fail('no_acceptances')
  const agentCh = []
  for (const x of b.acceptances) {
    const it = await checkItem(x, 'fvllmp-charter-agent', a)
    if (it.signer !== agent || it.fields[2] !== agent || it.fields[3] !== ohash) fail('acceptance_does_not_bind')
    if (time(it.fields[4]) === null) fail('bad_time')
    agentCh.push(it.fields[1])
  }
  if (!Array.isArray(b.operator.acceptances)) fail('no_operator_acceptances')
  const opCh = []
  let opName = ''
  for (const x of b.operator.acceptances) {
    const it = await checkItem(x, 'fvllmp-charter-operator', o)
    if (it.signer !== operator || it.fields[2] !== ohash) fail('operator_acceptance_does_not_bind')
    opCh.push(it.fields[1]); opName = it.fields[4]
  }
  const charter = p.charters.find((c) => agentCh.includes(c) && opCh.includes(c)) ?? fail('no_common_charter')

  const attestedBy = []
  for (const x of Array.isArray(b.attestations) ? b.attestations : []) {
    let it
    try { it = await checkItem(x, 'fvllmp-attest') } catch { continue }
    if (it.fields[1] !== it.signer || it.fields[2] !== operator || !p.issuers.includes(it.signer)) continue
    try { live(it.fields[5], it.fields[6]) } catch { continue }
    if (revoked(p, [[it.sha, it.signer], [operator, it.signer]])) continue
    if (!opName) opName = it.fields[3]
    attestedBy.push(it.signer)
  }
  if (!attestedBy.length) fail('no_accepted_attestation')

  const nodes = []
  const allNodes = [agent]                // never a witness for this agent's operator: agent and every node key
  for (const x of Array.isArray(b.delegations) ? b.delegations : []) {
    const it = await checkItem(x, 'fvllmp-delegate', a)
    if (it.signer !== agent || it.fields[1] !== agent) fail('delegation_does_not_bind')
    allNodes.push(it.fields[2])
    let ok = true
    try { live(it.fields[3], it.fields[4]) } catch { ok = false }
    if (ok && !revoked(p, [[it.sha, agent], [it.sha, operator], [it.fields[2], operator]])) nodes.push(it.fields[2])
  }

  const maxAge = p.privileged ? 15 * 60 : 24 * 3600
  for (const need of [...(p.requiredFeeds ?? []), operator]) {
    const young = p.feeds.some((f) => f.issuer === need && p.now - f.issuedAt <= maxAge && f.validUntil + SKEW >= p.now)
    // Or the newest version held, still valid, vouched for recently by enough independent witnesses.
    const vouched = () => {
      const f = p.feeds.filter((x) => x.issuer === need).sort((x, y) => y.seq - x.seq)[0]
      if (!f || f.validUntil + SKEW < p.now || f.validUntil - f.issuedAt > MAX_VOUCHED_FEED_SPAN_S) return false
      const ws = new Set((p.fresh ?? []).filter((x) => x.issuer === need && x.seq === f.seq && x.feedSha === f.statementSha && p.now - x.at <= maxAge && x.at <= p.now + SKEW &&
        !allNodes.includes(x.witness) && !revoked(p, [[x.witness, need]])).map((x) => x.witness))
      return ws.size >= Math.max(1, p.freshnessQuorum ?? 1)
    }
    const fresh = young || vouched()
    if (!fresh && (p.privileged || (p.requiredFeeds ?? []).includes(need))) fail('no_fresh_revocation_feed')
  }
  const r = revoked(p, [[agent, operator], [g.sha, operator], [operator, operator]])
  if (r) fail(r)
  return { agent, operator, operatorName: opName, charter, attestedBy, scopes, terms: g.body, nodes }
}

// An issuer's revocation feed from several mirrors (anyone may run one): every answer
// is checked; the newest valid one that extends what this device holds wins. A mirror
// can't forge, drop or roll back anything, only fail to answer.
export async function freshestFeed(issuer, mirrors, held = null, fetcher = fetch) {
  const hash = issuer.replace('did:fvllmp:', '')
  const got = await Promise.all(mirrors.map(async (m) => {
    try {
      const r = await fetcher(`${m.replace(/\/+$/, '')}/feeds/${hash}`, { cache: 'no-store', credentials: 'omit' })
      if (!r.ok) return null
      const item = await r.json()
      const f = await checkFeed(item)
      return f.issuer === issuer ? { f, item } : null
    } catch { return null }
  }))
  let best = held
  for (const x of got) {
    if (!x) continue
    if (!best) { best = x; continue }
    if (x.f.seq > best.f.seq && feedExtends(best.f, x.f)) best = x
  }
  return best
}

// Witnesses' statements that an issuer's feed is the latest, from the same mirrors
// (GET <mirror>/feeds/<hash>/fresh): each checked; the verifier decides which count.
export async function freshnessFrom(issuer, mirrors, fetcher = fetch) {
  const hash = issuer.replace('did:fvllmp:', '')
  const out = []
  await Promise.all(mirrors.map(async (m) => {
    try {
      const r = await fetcher(`${m.replace(/\/+$/, '')}/feeds/${hash}/fresh`, { cache: 'no-store', credentials: 'omit' })
      if (!r.ok) return
      for (const x of ((await r.json())?.fresh ?? []).slice(0, 32)) {
        try { const f = await checkFreshness(x.delegation, x.statement); if (f.issuer === issuer) out.push(f) } catch { /* not valid: ignored */ }
      }
    } catch { /* no answer */ }
  }))
  return out
}

// A published profile (formats v0.2 §2.5; an index serves them, an authority on
// nothing): the agent's signed fvllmp-profile names this bundle's JCS hash; then the
// bundle is checked as any other, against this device's own policy.
export async function checkPublication(pub, policy) {
  if (pub?.format !== 'fvllmp-profile/0.1') fail('bad_format')
  const it = await checkItem(pub.profile, 'fvllmp-profile')
  if (it.signer !== it.fields[1] || pub.bundle?.agent?.id !== it.signer) fail('not_this_agent')
  if ((await sha256Hex(te.encode(jcs(pub.bundle)))) !== it.fields[2]) fail('bundle_does_not_match')
  return { ...(await checkBundle(pub.bundle, policy)), publishedAt: it.fields[3], profile: pub.bundle.profile ?? {} }
}
