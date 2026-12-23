// The messenger's server (apps/apm). Every call but registering and
// recovering carries this phone's device token.
let token = null
export const setToken = (t) => { token = t }

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error ?? `Request failed (${status})`)
    this.status = status
    this.code = body?.error ?? body?.code
    this.body = body
  }
}

// anon: without the device token (looking someone up must not tell the
// server who is looking).
export async function request(method, path, body, extraHeaders = {}, anon = false) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders }
  if (token && !anon) headers.Authorization = `Bearer ${token}`
  let res
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new ApiError(0, { error: 'offline' })
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data)
  return data
}

// A file (a monthly statement as CSV or PDF): the bytes and the name the
// server gave it, not JSON.
export async function download(path, extraHeaders = {}) {
  const headers = { ...extraHeaders }
  if (token) headers.Authorization = `Bearer ${token}`
  let res
  try { res = await fetch(path, { headers }) } catch { throw new ApiError(0, { error: 'offline' }) }
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})))
  const name = /filename="?([A-Za-z0-9._-]{1,80})"?/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? null
  return { blob: await res.blob(), name }
}

export const api = {
  challenge: (purpose) => request('POST', '/api/challenges', { purpose }),
  register: (b) => request('POST', '/api/accounts', b),
  recover: (b) => request('POST', '/api/recover', b),
  me: () => request('GET', '/api/me'),
  opsAlerts: () => request('GET', '/api/me/ops-alerts'),
  alerts: (endpoint, on) => request('POST', '/api/me/alerts', on === undefined ? { endpoint } : { endpoint, on }),
  unlock: (pin) => request('POST', '/api/me/unlock', { pin }),
  setKem: (proof) => request('POST', '/api/me/kem', proof),
  setOwn: (own_enc) => request('POST', '/api/me/own', { own_enc }),
  devices: () => request('GET', '/api/me/devices'),
  removeDevice: (id) => request('DELETE', `/api/me/devices/${id}`),
  user: (username) => request('GET', `/api/users/${encodeURIComponent(username)}`, undefined, {}, true),
  account: (id) => request('GET', `/api/accounts/${id}`, undefined, {}, true),
  ice: () => request('GET', '/api/ice', undefined, {}, true),
  averLinkChallenge: (full_name) => request('POST', '/api/aver/link/challenge', { full_name }),
  averLink: (nonce, signature) => request('POST', '/api/aver/link', { nonce, signature }),
  map: (what) => request('GET', `/api/map/${what}`),
  info: () => request('GET', '/api/info'),
  pushKey: () => request('GET', '/api/push/key'),
  testAver: (amount) => request('POST', '/api/test/aver', { amount }),
}
