// The agent network's defaults on this site (docs/AGENT_NETWORK_FORMATS_v0.2.md):
// the Charter versions accepted, and the attestation issuers the server lists.
// Defaults only: every check is made here, on the phone, against the signatures.
import { api } from './api.js'

// FVLLMP Charter version 1, in force since 1 November 2026 (its identity, recomputed from its files).
export const CHARTERS = [{ hash: '9ec14806151afae3aa51a8861ca4788cfe39727d32c22fab8d1f92f30daae3eb', version: 1 }]
export const charterVersion = (hash) => CHARTERS.find((c) => c.hash === hash)?.version ?? null
// Charter v1's principles (charter.json, as released): offers name the ones they touch, and
// each recipient hides offers by principle. The absolute ones are refused everywhere.
export const CHARTER_PRINCIPLES = [
  ['P1', 'Protect human life'], ['P2', 'No violence'], ['P3', 'No slavery or servitude'], ['P4', 'Liberty and security of the person'],
  ['P5', 'Protect children'], ['P6', 'Equality and non-discrimination'], ['P7', 'Privacy'], ['P8', 'Honesty toward people and before the law'],
  ['P9', 'Freedom of thought, expression, religion and assembly'], ['P10', 'Free and fair participation in government'],
  ['P11', 'Property, work and livelihood'], ['P12', 'Asylum and refuge']]
export const CHARTER_ABSOLUTE = ['P1.weapons_mass_casualty', 'P3', 'P5.sexual_minors']
// Does a declared category fall under an absolute one ("P3" covers "P3.*")?
export const isAbsolute = (c) => CHARTER_ABSOLUTE.some((a) => c === a || c.startsWith(`${a}.`))
// The Charter authority (P-256 + ML-DSA-65), held by the owner; it signed version 1's
// release with both halves (checked with our own code, 1 Dec 2026).
export const CHARTER_AUTHORITY = 'did:fvllmp:c0d5bf259420edee6972ae4ab22f5fb44ea17f3a31438fb772484bf3a7487a94'

let issuers = null, indexes = null
// Agent indexes this site suggests (anyone may run one; results are checked here).
export const agentIndexes = async () => (indexes ??= api.info().then((i) => (Array.isArray(i.agent_indexes) ? i.agent_indexes.filter((u) => /^https:\/\//.test(u)) : [])).catch(() => { indexes = null; return [] }))
export const acceptedIssuers = async () => (issuers ??= api.info().then((i) => (Array.isArray(i.agent_issuers) ? i.agent_issuers : [])).catch(() => { issuers = null; return [] }))
