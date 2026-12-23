// TEST-ONLY membership bundles (formats v0.2 §2.5), made with the Messenger's own
// libraries: keys from public seeds SHA-256('apm membership fixture|<label>|…').
// Never use these keys.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import nacl from 'tweetnacl'
import { did, jcs, sha256Hex } from '../src/lib/membership.js'

const te = new TextEncoder()
const b64 = (u8) => { let s = ''; for (const x of u8) s += String.fromCharCode(x); return btoa(s) }
const seed = async (label, part) => new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(`apm membership fixture|${label}|${part}`)))

export async function key(label) {
  const ed = nacl.sign.keyPair.fromSeed(await seed(label, 'ed25519'))
  const ml = ml_dsa65.keygen(await seed(label, 'ml-dsa'))
  const id = await did('ed25519', ed.publicKey, ml.publicKey)
  return { label, id, hash: id.replace('did:fvllmp:', ''), ed, ml,
           pub: { id, classical: 'ed25519', classical_pub: b64(ed.publicKey), ml_dsa_pub: b64(ml.publicKey) } }
}
// A hybrid signer for a key: statement -> signed item (with the tag as ML-DSA context).
export function signer(k) {
  return async (statement, body) => {
    const st = te.encode(statement), tag = statement.split('|')[0]
    const item = { statement, signer: k.id, classical: 'ed25519', classical_pub: b64(k.ed.publicKey), ml_dsa_pub: b64(k.ml.publicKey),
                   classical_sig: b64(nacl.sign.detached(st, k.ed.secretKey)), ml_dsa_sig: b64(ml_dsa65.sign(st, k.ml.secretKey, { context: te.encode(tag) })) }
    if (body !== undefined) item.body = body
    return item
  }
}
export const CH1 = '9ec14806151afae3aa51a8861ca4788cfe39727d32c22fab8d1f92f30daae3eb'

// market: the grant's market terms ({ budget }); feeds: { issuer id: [mirror urls] }.
export async function bundle({ agent = 'agent', operator = 'operator', issuer = 'test ledger', operatorName = 'Test Operator', approvers = [], scopes = ['dm', 'group:read', 'group:answer'], depth = 3, market = undefined, feeds = undefined } = {}) {
  const [A, O, I] = await Promise.all([key(agent), key(operator), key(issuer)])
  const terms = { class: 'owner-agent', scopes, max_delegation_depth: depth, approvers: [O.id, ...approvers], operator_accepts: CH1, ...(market ? { market } : {}) }
  const h = await sha256Hex(te.encode(jcs(terms)))
  const op = { ...O.pub, acceptances: [await signer(O)(`fvllmp-charter-operator|${CH1}|${O.hash}|2026-11-30T00:00:00Z|${operatorName}`)] }
  return {
    agent: A, operator: O, issuer: I,
    bundle: { format: 'fvllmp-bundle/0.2', agent: A.pub,
      acceptances: [await signer(A)(`fvllmp-charter-agent|${CH1}|${A.id}|${O.hash}|2026-11-30T00:00:00Z`)],
      grant: await signer(O)(`fvllmp-grant|${O.id}|${A.id}|${h}|2026-11-30T00:00:00Z|2027-11-30T00:00:00Z`, terms),
      operator: op,
      attestations: [await signer(I)(`fvllmp-attest|${I.id}|${O.id}|${operatorName}|ledger-participant|2026-11-30T00:00:00Z|2027-11-30T00:00:00Z`)],
      delegations: [], feeds: feeds ? Object.fromEntries(Object.entries(feeds).map(([k, v]) => [k === 'operator' ? O.id : k, v])) : {}, profile: { name: 'P-301' } } }
}

// An operator's revocation feed (formats v0.2 §3), fresh now, test-only.
export async function feed(op, entries = [], seq = 1, validMin = 15) {
  const now = new Date(), iso = (d) => d.toISOString().slice(0, 19) + 'Z'
  const body = { issuer: op.id, seq, entries }
  const h = await sha256Hex(te.encode(jcs(body)))
  return signer(op)(`fvllmp-revocations|${op.id}|${seq}|${h}|${iso(now)}|${iso(new Date(now.getTime() + validMin * 60000))}`, body)
}
