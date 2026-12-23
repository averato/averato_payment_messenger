// The person's session on this phone: the account, the unlocked keys, the
// live connection, contacts and conversations. Components subscribe to it.
//
// Locked: only the device record is here (account, device token, the
// encrypted vault). Unlocking asks the server for the vault's pepper (it
// checks the PIN, with a lockout), opens the vault (the recovery words),
// derives the keys, and opens the live connection. It locks itself after 5
// minutes without use.
import { api, setToken } from './api.js'
import * as c from './crypto.js'
import * as files from './files.js'
import * as sounds from './sounds.js'
import { createAgentPeers } from './agentpeer.js'
import { createListener } from './agentaudio.js'
import { checkBundle, checkItem, checkPublication, did as mDid, freshestFeed, freshnessFrom, time as fTime } from './membership.js'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import nacl from 'tweetnacl'
import { CHARTERS, acceptedIssuers, agentIndexes, charterVersion } from './network.js'
import { createLinks } from './link.js'
import { createRv } from './rv.js'
export { extraMeetingPoints, setExtraMeetingPoints } from './rv.js'
import * as ratchet from './ratchet.js'
import * as store from './store.js'

// When the PIN is asked again (owner, 1 Dec 2026: it was asked far too often, and
// locking ended voice calls): after this long without use, chosen under Me; never
// during a call; and the unlock lasts across closing and reopening the app until then.
export const LOCK_CHOICES = [5, 30, 240, 1440, 10080, 43200]    // minutes: up to 1 week, 30 days (owner, 1 Dec 2026)
const LOCK_KEY = 'apm-lock-after'
export function lockAfterMin() { try { const v = Number(localStorage.getItem(LOCK_KEY)); return LOCK_CHOICES.includes(v) ? v : 1440 } catch { return 1440 } }
export function setLockAfterMin(m) { if (!LOCK_CHOICES.includes(m)) return; try { localStorage.setItem(LOCK_KEY, String(m)) } catch { /* private mode */ } lastKept = 0; touch() }
const idleMs = () => lockAfterMin() * 60 * 1000
const UNLOCKED = 'apm-unlocked'          // { key, until } (see crypto.vaultSessionKey), kept until `until`
// Something that must not be cut by the lock (a call): registered by its module.
const busy = new Set()
export const keepAwakeWhile = (fn) => { busy.add(fn); return () => busy.delete(fn) }
const SHARING = 'apm-sharing'            // session storage: { to, until }
// The unlock is kept in the device's storage (not the tab's), so closing and
// reopening the app within the chosen time doesn't ask for the PIN again.
const ss = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k) ?? sessionStorage.getItem(k)) } catch { return null } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode: PIN after a reload */ } },
  del: (k) => { try { localStorage.removeItem(k); sessionStorage.removeItem(k) } catch { /* nothing */ } },
}
let lastKept = 0

const s = {
  device: undefined,        // { account_id, username, token, vault } | null
  keys: null,               // { wallet, sign, box } while unlocked
  histKey: null,
  me: null,
  contacts: [],
  profiles: {},             // account_id -> profile (contacts and strangers who wrote)
  chats: {},                // peer -> [message]
  unread: {},
  online: false,
  words: null,              // a new account's recovery words, until the person has written them down (memory only)
  timers: {},               // peer -> seconds after which messages disappear (0 = off), as agreed in the chat
  verified: {},             // peer -> the identity key checked by scanning their QR code
  progress: {},             // file id -> 0..1 while its pieces come, 1 when here
  groups: {},               // group id -> { id, name, admin, members: [{ account_id, username, display_name }], left }
  agents: {},               // AI agent id -> { id, name, url, agent, key, conv, title, provider } (docs/AI_AGENTS_API.md)
  presence: {},             // contact -> true while we both hold our meeting ID (their app is open)
  requests: [],             // people who asked to add me, whom I have not added (on this phone only)
  blocked: {},              // account -> true: their requests are ignored
}
// Contacts, requests and the ones I asked live on this phone only (encrypted
// under the history key); the server keeps no list of who knows whom.
let asked = {}              // account -> { id }: my request to them, until their phone confirms it
let rvMeet = null           // the anonymous connection for contacts' meeting IDs
let rvReq = null            // ... and one for contact requests (kept apart)
let meetMap = {}            // meeting ID -> contact
let reqMap = {}             // request ID -> account I asked (or 'me')
let pushEndpoint = null
let windowKey = ''
// Messages go phone to phone (lib/link.js); one not yet delivered waits here,
// on this phone, encrypted for the contact (and stored under the history key).
let outbox = {}             // peer -> [{ id, at, payload }]: encrypted for each of their devices when sent
const devs = {}             // account (a contact, or mine) -> Set of device ids seen at our meeting ID
const sentOn = {}           // 'account/device' -> Set of message ids sent on the link open now
let myDev = null            // this device's random id (only my contacts and my other devices see it)
let links = null
let iceServers = []
let idle = null
const listeners = new Set()
const signalListeners = new Set()

export const subscribe = (fn) => { listeners.add(fn); fn(snapshot()); return () => listeners.delete(fn) }
export const onSignal = (fn) => { signalListeners.add(fn); return () => signalListeners.delete(fn) }
const emit = () => { const v = snapshot(); listeners.forEach((fn) => fn(v)) }
export const snapshot = () => ({ ...s, unlocked: !!s.keys })
export const keys = () => s.keys

export function touch() {
  clearTimeout(idle)
  if (!s.keys) return
  // Never in the middle of a call: then it only looks again later.
  idle = setTimeout(() => ([...busy].some((f) => { try { return f() } catch { return false } }) ? touch() : lock()), idleMs())
  // The unlock lasts as long as the app is used.
  if (Date.now() - lastKept > 10000) {
    const u = ss.get(UNLOCKED)
    if (u) { ss.set(UNLOCKED, { ...u, until: Date.now() + idleMs() }); lastKept = Date.now() }
  }
}

// -- Starting ------------------------------------------------------------------------

export async function load() {
  s.device = (await store.get('device')) ?? null
  if (s.device) setToken(s.device.token)
  // A reload within the session: open again without the PIN.
  const u = ss.get(UNLOCKED)
  if (s.device && u?.key && u.until > Date.now()) {
    try {
      const phrase = await c.openVaultWithSessionKey(s.device.vault, u.key)
      await opened(phrase, await c.keysOf(phrase))
      return
    } catch { ss.del(UNLOCKED) }
  } else ss.del(UNLOCKED)
  emit()
}

function keepUnlocked(sessionKey) { ss.set(UNLOCKED, { key: sessionKey, until: Date.now() + idleMs() }) }

// A short name for this device, for the person's own list of devices.
export function deviceLabel() {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return [browser, os].filter(Boolean).join(' · ')
}

// A new account: new recovery words (returned once, to write down).
export async function createAccount({ username, displayName, pin }) {
  const phrase = c.newPhrase()
  const k = await c.keysOf(phrase)
  const { nonce } = await api.challenge('register')
  const u = username.trim().toLowerCase()
  // The name only encrypted (with the username); my own profile with my words.
  const hk = await c.historyKey(phrase)
  const r = await api.register({
    username: u, name_enc: await c.sealName(u, displayName.trim()), own_enc: JSON.stringify(await c.encryptLocal(hk, { username: u, display_name: displayName.trim() })),
    pin, nonce, eth_address: k.wallet.address, device_label: deviceLabel(),
    sign_pub: c.b64(k.sign.publicKey), box_pub: c.b64(k.box.publicKey),
    signature: c.signText(k, c.registerText(nonce, u, k.sign.publicKey, k.box.publicKey)),
    ...c.pqProof(k),
  })
  await keep(r, phrase, pin, u)
  s.words = phrase            // shown before anything else (App), then forgotten
  await opened(phrase, k)
  return phrase
}

export function wordsWritten() { s.words = null; emit() }

// This account on another device (or a new phone), from its recovery words
// and a PIN for this device; the account's other devices keep working.
export async function recoverAccount(phrase, pin) {
  const k = await c.keysOf(phrase)
  const { nonce } = await api.challenge('recover')
  const r = await api.recover({
    pin, nonce, sign_pub: c.b64(k.sign.publicKey), box_pub: c.b64(k.box.publicKey), device_label: deviceLabel(),
    signature: c.signText(k, c.recoverText(nonce, k.sign.publicKey, k.box.publicKey)),
    ...c.pqProof(k),
  })
  const own = r.account.own_enc ? await c.decryptLocal(await c.historyKey(phrase), JSON.parse(r.account.own_enc)).catch(() => null) : null
  await keep(r, phrase, pin, own?.username ?? null)
  await opened(phrase, k)
}

async function keep(r, phrase, pin, username) {
  const vault = await c.lockVault(phrase, pin, r.pepper)
  s.device = { account_id: r.account.account_id, username, token: r.device_token, vault }
  setToken(r.device_token)
  await store.put('device', s.device)
  keepUnlocked(await c.vaultSessionKey(vault, pin, r.pepper))
}

// The account's PIN, checked by the server (with its lockout), e.g. to leave kiosk mode.
export async function checkPin(pin) { await api.unlock(pin) }

export async function unlock(pin) {
  const { pepper } = await api.unlock(pin)
  const phrase = await c.openVault(s.device.vault, pin, pepper)
  keepUnlocked(await c.vaultSessionKey(s.device.vault, pin, pepper))
  await opened(phrase, await c.keysOf(phrase))
}

async function opened(phrase, k) {
  s.keys = k
  s.histKey = await c.historyKey(phrase)
  touch()
  s.me = await meNamed(await api.me())
  // An account made before post-quantum messages: publish its ML-KEM key now.
  // ... and its post-quantum identity (ML-DSA), if it has none yet.
  if (s.me.kem_pub !== c.kemProof(k).kem_pub || s.me.dsa_pub !== c.b64(k.dsa.publicKey)) {
    const fresh = await api.setKem(c.pqProof(k)).catch(() => null)
    if (fresh) s.me = await meNamed(fresh)
  }
  await loadContacts()
  await loadHistory()
  outbox = (await store.get('outbox').then((e) => e && c.decryptLocal(s.histKey, e)).catch(() => null)) ?? {}
  for (const k of Object.keys(outbox)) outbox[k] = outbox[k].filter((x) => x.payload)      // (older, single-device format)
  myDev = (await store.get('dev-id')) ?? c.b64(crypto.getRandomValues(new Uint8Array(9)))
  await store.put('dev-id', myDev)
  iceServers = (await api.ice().catch(() => ({ ice_servers: [] }))).ice_servers
  ownRelays = (await store.get('relays').then((e) => e && c.decryptLocal(s.histKey, e)).catch(() => null)) ?? { list: [], only: false }
  // A link per device pair, keyed 'account/device'.
  agentPeers = createAgentPeers({
    signal: signalAgent,
    keyOf: (id) => (s.agents[id]?.secret ? c.unb64(s.agents[id].secret) : null),
    iceServers: () => rtcConfig().iceServers,
    policy: () => rtcConfig().iceTransportPolicy,
    onOpen: (id) => { s.agentOnline = { ...s.agentOnline, [id]: true }; agentLinked(id); emit() },
    onDown: (id) => { const o = { ...s.agentOnline }; delete o[id]; s.agentOnline = o; emit() },
    onFrame: onAgentFrame,
    onPq: (id, on) => { s.agentPq = { ...s.agentPq, [id]: on }; emit() },
  })
  links = createLinks({
    me: () => `${s.me.account_id}/${myDev}`,
    signal: (key, payload) => { const [acct, dev] = key.split('/'); meetSend(acct, payload, dev) },
    iceServers: () => rtcConfig().iceServers,
    policy: () => rtcConfig().iceTransportPolicy,
    onOpen: (key) => {
      const [acct] = key.split('/')
      sentOn[key] = new Set()
      setTimeout(() => { for (const [id, w] of wanted) if (w.peer === acct || acct === s.me.account_id) { w.asked = 0; askPieces(id) } }, 500)
      if (acct === s.me.account_id) { syncStart(key); return }
      s.direct = { ...s.direct, [acct]: true }
      theyAddedMe(acct); flush(key); emit()
    },
    onDown: (key, why) => {
      const [acct, dev] = key.split('/')
      delete sentOn[key]
      // Gone (closed, failed, not there): forget that device until it says hello again.
      if (['closed', 'failed', 'offline'].includes(why)) {
        devs[acct]?.delete(dev)
        if (acct !== s.me.account_id && !devs[acct]?.size) { const pr = { ...s.presence }; delete pr[acct]; s.presence = pr }
      }
      if (acct !== s.me.account_id && !openKeys(acct).length) { const d = { ...s.direct }; delete d[acct]; s.direct = d; emit() }
    },
    onFrame,
  })
  refreshContacts().catch(() => {})
  connect()
  enablePush().catch(() => {})
  // Sharing my location continues after a reload, until its time runs out.
  const sh = ss.get(SHARING)
  if (sh?.to?.length && sh.until > Date.now()) shareLocation(sh.to, (sh.until - Date.now()) / 60000)
  emit()
}

export function lock() {
  stopSharing(true)
  ss.del(UNLOCKED)
  s.words = null
  s.keys = null
  s.histKey = null
  s.chats = {}
  links?.closeAll()
  agentPeers?.closeAll()
  agentPeers = null
  links = null
  outbox = {}
  for (const k of Object.keys(devs)) delete devs[k]
  s.presence = {}
  s.direct = {}
  s.contacts = []
  s.requests = []
  asked = {}
  clearTimeout(idle)
  rvMeet?.close(); rvReq?.close()
  rvMeet = rvReq = null
  s.online = false
  emit()
}

// -- Notifications when the app is closed ---------------------------------------

// Account alerts (opt-in): this phone's push address, kept by the server under
// my account only if I switch them on, for Ledger events about my account.
export async function accountAlerts(on) {
  if (on !== undefined && on && (await enablePush(true)) !== 'granted') throw Object.assign(new Error('notifications_not_allowed'), { code: 'notifications_not_allowed' })
  if (!pushEndpoint && pushSupported() && Notification.permission === 'granted') await enablePush(false)
  if (!pushEndpoint) return { on: false, unsupported: !pushSupported() }
  return api.alerts(pushEndpoint, on)
}

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && window.isSecureContext

// Once notifications are allowed: this browser's push subscription, given to
// the server (again each time, in case it changed).
export async function enablePush(ask = false) {
  if (!pushSupported()) return 'unsupported'
  let perm = Notification.permission
  if (perm === 'default' && ask) perm = await Notification.requestPermission()
  if (perm !== 'granted') return perm
  const reg = await navigator.serviceWorker.ready
  const { public_key } = await api.pushKey()
  const sub = (await reg.pushManager.getSubscription())
    ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: c.unb64(public_key) }))
  pushEndpoint = sub.endpoint
  registerPush()
  return 'granted'
}

// The push address for my wake IDs (today and the next two days), given over
// the anonymous connection; the server holds it in memory only. Notices are
// empty: no sender, no content.
function registerPush() {
  if (!pushEndpoint || !s.me) return
  const days = [0, 1, 2].map((n) => c.utcDay(Date.now() + n * 86400000))
  const wake = [...s.contacts.flatMap((ct) => days.map((d) => c.wakeToken(pairKeyOf(ct), s.me.account_id, d))),
                ...Object.values(s.agents).filter((a) => a.kind === 'peer' && !a.gone && a.secret).flatMap((a) => days.map((d) => c.wakeToken(c.unb64(a.secret), 'phone', d)))]
  rvMeet?.send({ type: 'push', endpoint: pushEndpoint, wake })
}

async function disablePush() {
  if (!pushSupported()) return
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription()
  if (sub) { rvMeet?.send({ type: 'push', endpoint: sub.endpoint, wake: [] }); await sub.unsubscribe().catch(() => {}) }
  pushEndpoint = null
}

// Forget this phone entirely (the recovery words bring the account back).
export async function forgetPhone() {
  await disablePush().catch(() => {})
  lock()
  await store.clearAll()
  s.device = null
  setToken(null)
  emit()
}

// -- Contacts -------------------------------------------------------------------------

async function loadContacts() {
  const rec = await store.get('contacts')
  const v = rec ? await c.decryptLocal(s.histKey, rec).catch(() => null) : null
  s.contacts = v?.contacts ?? []
  s.requests = v?.requests ?? []
  s.blocked = v?.blocked ?? {}
  s.groups = v?.groups ?? {}
  s.agents = v?.agents ?? {}
  s.averName = v?.averName ?? null
  asked = v?.asked ?? {}
  for (const p of [...s.contacts, ...s.requests]) s.profiles[p.account_id] = p
}
async function keepContacts(tell = true) {
  if (s.histKey) await store.put('contacts', await c.encryptLocal(s.histKey, { contacts: s.contacts, requests: s.requests, blocked: s.blocked, asked, groups: s.groups, agents: s.agents, averName: s.averName ?? null }))
  if (tell) toSiblings({ state: stateNow() })
}

// Names and keys again from the public directory (anonymously); a changed
// key is caught by the pins (securityOf).
export async function refreshContacts() {
  for (const ct of s.contacts) {
    const p = await api.account(ct.account_id).catch(() => null)
    if (p) Object.assign(ct, await named(p, ct.username), { username: ct.username, label: ct.label, mutual: ct.mutual, added_at: ct.added_at })
    s.profiles[ct.account_id] = ct
  }
  await keepContacts()
  emit()
}
export const refreshRequests = async () => emit()

// Add someone (or accept their request: add them back). If they have not
// added me, my request goes to them, sealed, by their public request ID; it
// waits on this phone until theirs confirms it.
export async function addContact(username, label, inPerson = null) {
  const p = await named(await api.user(username.trim().toLowerCase()), username.trim().toLowerCase())
  if (p.account_id === s.me.account_id) throw Object.assign(new Error('that_is_you'), { code: 'that_is_you' })
  const theyAsked = s.requests.some((r) => r.account_id === p.account_id)
  const old = s.contacts.find((x) => x.account_id === p.account_id)
  const ct = { ...p, label: label || old?.label || null, mutual: !!old?.mutual || theyAsked, added_at: old?.added_at ?? new Date().toISOString() }
  s.contacts = [...s.contacts.filter((x) => x.account_id !== p.account_id), ct]
  s.requests = s.requests.filter((r) => r.account_id !== p.account_id)
  delete s.blocked[p.account_id]
  s.profiles[p.account_id] = ct
  if (!ct.mutual) asked[p.account_id] = { ...(asked[p.account_id] ?? { id: crypto.randomUUID() }), ...(inPerson ? { inPerson } : {}) }
  await keepContacts()
  rejoin()
  emit()
  return ct
}

// Ignore a request: gone, and that person's requests are not shown for 30 days.
export async function ignoreRequest(id) {
  s.requests = s.requests.filter((x) => x.account_id !== id)
  s.blocked = { ...s.blocked, [`ignored:${id}`]: Date.now() + 30 * 86400000 }
  await keepContacts()
  emit()
}

// Block: gone from my contacts and requests; their requests are ignored.
export async function block(id) {
  s.blocked = { ...s.blocked, [id]: true }
  s.contacts = s.contacts.filter((x) => x.account_id !== id)
  s.requests = s.requests.filter((x) => x.account_id !== id)
  delete asked[id]
  await keepContacts()
  rejoin()
  emit()
}

// They added me too (our meeting ID met, or their request came): mutual.
function theyAddedMe(peer) {
  const ct = s.contacts.find((x) => x.account_id === peer)
  if (ct && !ct.mutual) { ct.mutual = true; delete asked[peer]; keepContacts().catch(() => {}); emit() }
}

// A contact from their QR code: added, and verified if the identity key the
// server gives matches the one their own screen showed (no one in between).
// { profile, verified: true | false (a different key!) | null (no fingerprint) }
export async function addScanned(text) {
  const code = c.parseContactCode(text)
  if (!code) throw Object.assign(new Error('not_a_contact_code'), { code: 'not_a_contact_code' })
  // Scanned from their screen: in person (their phone accepts it at once while showing the code).
  const p = await addContact(code.username, undefined, code.inPerson)
  if (!code.fingerprint) return { profile: p, verified: null }
  const verified = c.identityFingerprint(p.sign_pub, p.dsa_pub) === code.fingerprint
  if (verified) {
    s.verified = { ...s.verified, [p.account_id]: c.identityOf(p.sign_pub, p.dsa_pub) }
    await store.put('verified', s.verified)
    emit()
  }
  return { profile: p, verified }
}

// Verified on this phone, for this identity key (a changed key is no longer verified).
export const isVerified = (p) => !!p && s.verified[p.account_id] === c.identityOf(p.sign_pub, p.dsa_pub)

async function profileOf(id, username) {
  s.profiles[id] ??= await named(await api.account(id), username)
  return s.profiles[id]
}

// -- The anonymous meeting point (lib/rv.js) -------------------------------------------

const pairKeys = {}
function pairKeyOf(ct) {
  const k = `${ct.account_id}:${ct.box_pub}`
  pairKeys[k] ??= c.pairKey(s.keys, ct.box_pub)
  return pairKeys[k]
}
// Today (UTC), and the neighbouring day only in the hour around midnight, so
// that two phones whose clocks differ a little still meet.
function days() {
  const now = Date.now(), h = new Date(now).getUTCHours(), ds = [c.utcDay(now)]
  if (h === 0) ds.push(c.utcDay(now - 86400000))
  if (h === 23) ds.push(c.utcDay(now + 86400000))
  return ds
}
function meetTokens() {
  meetMap = {}
  for (const ct of [...s.contacts, s.me]) for (const d of days()) meetMap[c.meetToken(pairKeyOf(ct), d)] = ct.account_id
  for (const g of Object.values(s.groups)) if (g.key && !g.left) for (const d of days()) meetMap[c.meetToken(c.unb64(g.key), d)] = `g:${g.id}`
  for (const a of Object.values(s.agents)) if (a.kind === 'peer' && !a.gone && a.secret) for (const d of days()) meetMap[c.meetToken(c.unb64(a.secret), d)] = `agent:${a.id}`
  return Object.keys(meetMap)
}
const sides = (acct, owner) => days().map((d) => c.sideTag(pairKeyOf(acct === s.me.account_id ? s.me : s.contacts.find((x) => x.account_id === acct)), owner, d))
function reqTokens() {
  reqMap = {}
  for (const d of days()) reqMap[c.requestToken(s.me.box_pub, d)] = 'me'
  for (const id of Object.keys(asked)) {
    const ct = s.contacts.find((x) => x.account_id === id)
    if (ct) for (const d of days()) reqMap[c.requestToken(ct.box_pub, d)] = id
  }
  return Object.keys(reqMap)
}
function rejoin() { rvMeet?.join(); rvReq?.join(); registerPush() }

// A setup message to a contact, by today's meeting ID; with their wake ID,
// so a closed app gets an empty notice.
// `to`: one device of theirs (else all). Each carries which side it is from
// (a tag only the pair can compute) and my device id.
function meetSend(peer, payload, to) {
  const ct = peer === s.me?.account_id ? s.me : s.contacts.find((x) => x.account_id === peer)
  if (!ct || !rvMeet) return false
  const pk = pairKeyOf(ct), d = c.utcDay()
  const p = { ...payload, side: c.sideTag(pk, s.me.account_id, d), dev: myDev, ...(to ? { to } : {}) }
  const self = peer === s.me.account_id
  // None of their devices known to be here (my own other devices may be at
  // this ID too, so the server cannot tell): hold a call setup for them.
  const hold = !self && payload.type.startsWith('call.') && !devs[peer]?.size
  return rvMeet.send({ type: 'signal', token: c.meetToken(pk, d), payload: p, ...(self ? {} : { wake: c.wakeToken(pk, peer, d) }), ...(hold ? { hold: true } : {}) })
}

// An empty notice to their devices (none known to be online).
function wakeUp(peer) {
  const ct = s.contacts.find((x) => x.account_id === peer)
  if (!ct || !rvMeet) return
  const pk = pairKeyOf(ct), d = c.utcDay()
  rvMeet.send({ type: 'wake', token: c.meetToken(pk, d), wake: c.wakeToken(pk, peer, d) })
}

// A device of theirs (or of mine) is there: links where there is something to do.
function seen(acct, dev) {
  const set = (devs[acct] ??= new Set())
  if (set.has(dev)) return false
  set.add(dev)
  if (acct === s.me.account_id) links?.connect(`${acct}/${dev}`)
  else { s.presence = { ...s.presence, [acct]: true }; theyAddedMe(acct); deliver(acct); emit() }
  return true
}

// -- Group calls: setup messages at the group's own meeting ID (lib/groupcall.js) --------
//
// Each carries the sender's member tag (only members can tell whose it is)
// and, when meant for one member, theirs.
const groupListeners = new Set()
export const onGroupSignal = (fn) => { groupListeners.add(fn); return () => groupListeners.delete(fn) }
const memberTag = (g, acct, d) => c.sideTag(c.unb64(g.key), acct, d)
export function groupSignal(gid, payload, to) {
  const g = s.groups[gid]
  if (!g?.key || !rvMeet) return false
  const d = c.utcDay()
  return rvMeet.send({ type: 'signal', token: c.meetToken(c.unb64(g.key), d),
                       payload: { ...payload, from: memberTag(g, s.me.account_id, d), dev: myDev, ...(to ? { to: memberTag(g, to, d) } : {}) } })
}
export const signText = (text) => c.signText(s.keys, text)
export const verifyMember = async (id, text, sig) => { const p = id === s.me.account_id ? s.me : await profileOf(id).catch(() => null); return !!p && c.verifyText(p.sign_pub, text, sig) }
export const meId = () => s.me?.account_id
export const groupMembers = (gid) => s.groups[gid]?.members ?? []
function onGroupMeet(gid, m) {
  const g = s.groups[gid]
  if (!g || m.type !== 'signal' || typeof m.payload?.type !== 'string' || m.payload.dev === myDev) return
  const p = m.payload
  const who = (tag) => g.members.find((mm) => days().some((d) => memberTag(g, mm.account_id, d) === tag))?.account_id
  if (p.to && who(p.to) !== s.me.account_id) return
  const from = who(p.from)
  if (!from) return
  groupListeners.forEach((fn) => fn(gid, from, p, from === s.me.account_id))
}

function onMeet(m) {
  const acct = meetMap[m.token]
  if (acct?.startsWith('g:')) { onGroupMeet(acct.slice(2), m); return }
  if (acct?.startsWith('agent:')) { onAgentMeet(acct.slice(6), m); return }
  if (!acct) { if (m.type === 'held') signalListeners.forEach((fn) => fn({ type: 'ringing', call_id: m.call_id })); return }
  const self = acct === s.me.account_id
  if (m.type === 'here') meetSend(acct, { type: 'link.hello' })
  else if (m.type === 'signal' && typeof m.payload?.type === 'string') {
    const p = m.payload
    if (typeof p.dev !== 'string' || p.dev === myDev || (p.to && p.to !== myDev)) return
    const mine = sides(acct, s.me.account_id).includes(p.side)
    const theirs = self ? mine : sides(acct, acct).includes(p.side)
    if (!theirs) {
      // My other device, at a contact's ID: it answered or ended a call there; stop ringing here.
      if (mine && ['call.answer', 'call.end', 'call.busy'].includes(p.type)) signalListeners.forEach((fn) => fn({ type: 'signal', from: acct, payload: { type: 'call.end', call_id: p.call_id } }))
      return
    }
    const fresh = seen(acct, p.dev)
    if (p.type === 'link.hello') { if (fresh || !p.re) meetSend(acct, { type: 'link.hello', re: true }, p.dev) }
    else if (p.type.startsWith('link.')) links?.onSignal(`${acct}/${p.dev}`, p).catch(() => {})
    else if (p.type.startsWith('call.') && !self) signalListeners.forEach((fn) => fn({ type: 'signal', from: acct, payload: p }))
  } else if (m.type === 'absent') {
    // Nobody else at our ID: none of their devices is online.
    for (const d of devs[acct] ?? []) links?.offline(`${acct}/${d}`)
    delete devs[acct]
    if (!self) { const pr = { ...s.presence }; delete pr[acct]; s.presence = pr }
    if (m.call_id) signalListeners.forEach((fn) => fn({ type: 'error', error: 'offline', call_id: m.call_id }))
    emit()
  } else if (m.type === 'held') signalListeners.forEach((fn) => fn({ type: 'ringing', call_id: m.call_id }))
}

// -- Contact requests ------------------------------------------------------------------

const requestText = (b) => `apm-request|${b.from}|${b.to}|${b.day}|${b.id}${b.inPerson ? `|in-person|${b.inPerson}` : ''}`

// My contact QR code is on screen now (Me): someone who scans it and asks
// to add me is accepted at once (they are in front of me). Until 2 minutes
// after the screen is left.
let showingQr = 0
let qrCode = null
// The one-time code in my QR while it is shown (a new one each time).
export function qrShown(on) {
  if (on) { qrCode = c.b64(crypto.getRandomValues(new Uint8Array(12))); showingQr = Infinity } else showingQr = Date.now() + 120000
  return qrCode
}

function sendRequest(peer) {
  const r = asked[peer], ct = s.contacts.find((x) => x.account_id === peer)
  if (!r || !ct || !rvReq) return
  const day = c.utcDay()
  const body = { from: s.me.account_id, username: s.me.username, to: peer, day, id: r.id, ...(r.inPerson ? { inPerson: r.inPerson } : {}) }
  body.sig = c.signText(s.keys, requestText(body))
  rvReq.send({ type: 'signal', token: c.requestToken(ct.box_pub, day), payload: { type: 'request', id: r.id, sealed: c.sealTo(ct.box_pub, body) } })
}

async function onReq(m) {
  const who = reqMap[m.token]
  if (m.type === 'here' && who && who !== 'me') sendRequest(who)
  if (m.type !== 'signal' || !who) return
  const p = m.payload ?? {}
  if (who !== 'me') {
    // Their phone confirms my request.
    if (p.type === 'request.ack' && asked[who]?.id === p.id) { delete asked[who]; await keepContacts(); rejoin() }
    return
  }
  if (p.type !== 'request' || typeof p.id !== 'string' || !p.sealed) return
  const b = c.openSealed(s.keys, p.sealed)
  if (!b || b.to !== s.me.account_id || b.id !== p.id || Math.abs(Date.parse(b.day) - Date.parse(c.utcDay())) > 2 * 86400000) return
  // The username they give must be theirs (looked up anonymously), and the request signed by them.
  const from = typeof b.username === 'string' ? await api.user(b.username).then((p) => named(p, b.username)).catch(() => null) : null
  if (!from || from.account_id !== b.from || !c.verifyText(from.sign_pub, requestText(b), b.sig)) return
  rvReq.send({ type: 'signal', token: m.token, payload: { type: 'request.ack', id: p.id } })
  if (s.blocked[b.from] || (s.blocked[`ignored:${b.from}`] ?? 0) > Date.now()) return
  const ct = s.contacts.find((x) => x.account_id === b.from)
  if (ct) { theyAddedMe(b.from); return }
  if (b.inPerson && b.inPerson === qrCode && showingQr > Date.now()) {
    await addContact(from.username)
    notify(from, { t: 'text', body: 'Averato' })
    return
  }
  // At most 50 waiting (the oldest drop off), so a flood cannot bury the rest.
  if (!s.requests.some((r) => r.account_id === b.from)) {
    if (s.requests.length >= 50) s.requests = s.requests.slice(-49)
    s.requests = [...s.requests, { ...from, asked_at: new Date().toISOString() }]
    s.profiles[b.from] = from
    await keepContacts()
    notify(from, { t: 'text', body: 'Averato' })
    emit()
  }
}

// -- Forward secrecy: each contact's ratchet (lib/ratchet.js) ------------------
//
// The state holds live secrets: kept on this phone encrypted under the
// history key, and used one operation at a time per contact.
const ratchets = {}
const locks = {}
function serial(peer, fn) {
  const run = (locks[peer] ?? Promise.resolve()).then(fn, fn)
  locks[peer] = run.catch(() => {})
  return run
}
async function ratchetOf(peer) {
  if (!(peer in ratchets)) {
    const rec = await store.get(`ratchet:${peer}`)
    ratchets[peer] = rec ? await c.decryptLocal(s.histKey, rec).catch(() => null) : null
  }
  return ratchets[peer]
}
async function keepRatchet(peer, st) {
  ratchets[peer] = st
  await store.put(`ratchet:${peer}`, await c.encryptLocal(s.histKey, st))
}
// Is this chat forward-secret yet (a ratchet both sides have taken)?
export const forwardSecret = (peer) => Object.keys(ratchets).some((k) => k.startsWith(`${peer}/`) && ratchets[k]?.acked)

// Each contact's post-quantum key, pinned on this phone the first time it is
// seen (signed by their identity key). If the server later leaves it out or
// changes it, nothing is sent: a downgrade to classical encryption, or a key
// that is not theirs, must not pass silently.
export async function securityOf(p) {
  const pins = (await store.get('kem-pins')) ?? {}
  const dpins = (await store.get('dsa-pins')) ?? {}
  let kem, dsa
  try { kem = c.verifiedKem(p); dsa = c.verifiedDsa(p) } catch { return { ok: false, reason: 'kem_not_signed_by_its_owner' } }
  const fp = kem && c.kemFingerprint(kem)
  const dfp = dsa && c.kemFingerprint(dsa)
  const pinned = pins[p.account_id], dpinned = dpins[p.account_id]
  if (pinned && pinned !== fp) return { ok: false, reason: fp ? 'their_post_quantum_key_changed' : 'their_post_quantum_key_is_missing' }
  if (dpinned && dpinned !== dfp) return { ok: false, reason: dfp ? 'their_post_quantum_key_changed' : 'their_post_quantum_key_is_missing' }
  if (fp && !pinned) await store.put('kem-pins', { ...pins, [p.account_id]: fp })
  if (dfp && !dpinned) await store.put('dsa-pins', { ...dpins, [p.account_id]: dfp })
  return { ok: true, pq: !!fp, pqIdentity: !!dfp }
}

export const safetyNumberWith = (p) => c.safetyNumber(c.identityOf(s.me.sign_pub, s.me.dsa_pub), c.identityOf(p.sign_pub, p.dsa_pub))

// -- Conversations ---------------------------------------------------------------------

async function loadHistory() {
  s.chats = {}
  for (const rec of await store.allMessages()) {
    try { add(rec.peer, { ...(await c.decryptLocal(s.histKey, rec.enc)), id: rec.id }, false) } catch { /* another key: skip */ }
  }
  s.timers = (await store.get('timers')) ?? {}
  s.verified = (await store.get('verified')) ?? {}
  sweep()
  // Files whose pieces are not here yet: fetched once a device that has them is linked.
  for (const [peer, list] of Object.entries(s.chats)) for (const m of list) if (m.t === 'file' && m.file) want(peer, m.file).catch(() => {})
}

// -- Deleting, and disappearing messages ---------------------------------------
//
// "Delete for everyone": my own message, gone from my phone and, by an
// encrypted `delete` message, from theirs (the server kept nothing after
// delivery). "Delete for me": my phone only. A chat's timer (agreed by an
// encrypted `timer` message, applied on both phones) makes each message
// disappear that long after it was sent; each phone deletes its own copies.

function remove(peer, pred, fromSync = false) {
  const list = s.chats[peer] ?? []
  const gone = list.filter(pred)
  if (!gone.length) return
  s.chats[peer] = list.filter((m) => !pred(m))
  for (const m of gone) {
    store.deleteMessage(m.id).catch(() => {})
    if (m.t === 'file' && m.file?.id) { files.forget(m.file).catch(() => {}); wanted.delete(m.file.id) }
  }
  if (!fromSync) toSiblings({ del: gone.map((m) => ({ peer, id: m.id })) })
}

export function deleteForMe(peer, id) { remove(peer, (m) => m.id === id); emit() }

export async function deleteForEveryone(peer, m) {
  if (m.dir !== 'out' || !m.message_id) return deleteForMe(peer, m.id)
  remove(peer, (x) => x.id === m.id)
  emit()
  await send(peer, { t: 'delete', target: m.message_id }, { quiet: true, keep: false })
}

export async function setTimer(peer, seconds) {
  s.timers = { ...s.timers, [peer]: seconds }
  await store.put('timers', s.timers)
  emit()
  await send(peer, { t: 'timer', seconds })
}

// Messages past their time, on this phone.
function sweep() {
  const now = Date.now()
  let changed = false
  for (const peer of Object.keys(s.chats)) {
    const before = s.chats[peer].length
    remove(peer, (m) => m.expires_in > 0 && new Date(m.at).getTime() + m.expires_in * 1000 < now)
    changed ||= s.chats[peer].length !== before
  }
  if (changed) emit()
}
setInterval(() => { if (s.keys) sweep() }, 15000)

function add(peer, m, persist = true, fromSync = false) {
  const list = (s.chats[peer] ??= [])
  const i = list.findIndex((x) => x.id === m.id)
  if (i >= 0) list[i] = { ...list[i], ...m }; else list.push(m)
  list.sort((a, b) => (a.at < b.at ? -1 : 1))
  const full = list[i >= 0 ? list.findIndex((x) => x.id === m.id) : list.indexOf(m)]
  if (persist && s.histKey) c.encryptLocal(s.histKey, full).then((enc) => store.saveMessage({ id: full.id, peer, enc })).catch(() => {})
  if (persist && !fromSync) toSiblings({ msgs: [{ peer, m: full }] })
}

// Send a payload ({t: 'text', body} | {t: 'aver_request', ...} | ...) to a contact.
export async function send(peerId, payload, { quiet = false, keep = true } = {}) {
  if (!quiet) touch()
  const p = await profileOf(peerId)
  // The chat's timer travels with each message, so both phones delete it then.
  const timer = s.timers[peerId] ?? 0
  if (timer > 0 && !['delete', 'timer'].includes(payload.t)) payload = { ...payload, expires_in: timer }
  // A live location replaces the previous one (one line in the chat, not hundreds).
  const id = payload.t === 'location' && payload.live ? `out-location-${peerId}` : `out-${crypto.randomUUID()}`
  const m = { id, dir: 'out', at: new Date().toISOString(), status: 'sending', ...payload }
  // A live position is only of use live: sent to their devices linked now, never queued.
  if (payload.t === 'location' && payload.live) {
    const open = openKeys(peerId)
    if (!open.length) { deliver(peerId); return }
    if (keep) add(peerId, { ...m, status: 'sent' })
    const item = { id: crypto.randomUUID(), at: m.at, payload }
    for (const key of open) sealFor(key, item).then((f) => f && links.send(key, f)).catch(() => {})
    emit()
    return
  }
  if (keep) add(peerId, m)
  emit()
  try {
    const sec = await securityOf(p)
    if (!sec.ok) throw Object.assign(new Error(sec.reason), { code: sec.reason })
    // To this phone's outbox; encrypted for each of their devices as it goes out.
    const messageId = crypto.randomUUID()
    ;(outbox[peerId] ??= []).push({ id: messageId, at: m.at, payload })
    await keepOutbox()
    if (keep) add(peerId, { ...m, status: 'waiting', message_id: messageId, pq: sec.pq })
    deliver(peerId, true)
  } catch (e) {
    if (keep) add(peerId, { ...m, status: 'failed', error: e.code ?? e.message })
    // A message not kept in the chat (the market's) failed with nobody told: the
    // screen went on to say it was sent. Say so where it can be traced.
    else console.info(`${payload.t}: not sent to ${String(peerId).slice(0, 12)}: ${e.code ?? e.message}`)
  }
  emit()
}

// One message, encrypted for one of the contact's devices: their ratchet for
// this pair of devices (post-quantum, forward-secret), or the older box.
async function sealFor(key, item) {
  const [peer, dev] = key.split('/')
  const p = await profileOf(peer)
  const sec = await securityOf(p)
  if (!sec.ok) return null
  let sealed
  if (sec.pq) {
    sealed = await serial(key, async () => {
      const out = await ratchet.encrypt(await ratchetOf(key), { id: `${s.me.account_id}/${myDev}`, keys: s.keys },
                                        { id: `${peer}/${dev}`, box_pub: p.box_pub, kemPub: c.verifiedKem(p), dsaPub: c.verifiedDsa(p) }, item.payload)
      await keepRatchet(key, out.state)
      return { nonce: out.nonce, ciphertext: out.ciphertext }
    })
  } else {
    const { pq, ...v } = await c.seal(s.keys, p, item.payload)
    sealed = v
  }
  return { k: 'msg', id: item.id, at: item.at, ...sealed }
}

async function received(msg) {
  const p = await profileOf(msg.from).catch(() => null)
  let opened = null
  if (p && ratchet.isV3(msg.ciphertext)) {
    let kemPub = null, dsaPub = null
    try { kemPub = c.verifiedKem(p); dsaPub = c.verifiedDsa(p) } catch { /* not their key: unreadable */ }
    const key = `${msg.from}/${msg.dev}`
    opened = await serial(key, async () => {
      const out = await ratchet.decrypt(await ratchetOf(key), { id: `${s.me.account_id}/${myDev}`, keys: s.keys },
                                        { id: key, box_pub: p.box_pub, kemPub, dsaPub }, msg.nonce, msg.ciphertext)
      if (out.state !== ratchets[key]) await keepRatchet(key, out.state)
      if (!out.payload && out.reset) {
        add(msg.from, { id: msg.message_id, dir: 'in', at: msg.sent_at, t: 'unreadable' })
      }
      return out.payload ? { payload: out.payload, pq: true } : null
    })
  } else if (p) {
    opened = await c.open(s.keys, p.box_pub, msg.nonce, msg.ciphertext)
  }
  const payload = opened?.payload
  if (payload?.t === 'gmsg') { await onGroupMsg(msg.from, payload); emit(); return }
  // The marketplace's messages (lib/market.js): never in the chat.
  if (payload?.t === 'market') { if (p) await marketHandler?.(msg.from, payload, p); emit(); return }
  if (payload?.t === 'delete') {
    // Only the sender's own message, in this conversation.
    remove(msg.from, (m) => m.dir === 'in' && m.id === payload.target)
  } else if (payload?.t === 'timer' && Number.isInteger(payload.seconds) && payload.seconds >= 0) {
    s.timers = { ...s.timers, [msg.from]: payload.seconds }
    store.put('timers', s.timers).catch(() => {})
    add(msg.from, { id: msg.message_id, dir: 'in', at: msg.sent_at, pq: opened.pq, ...payload })
  } else if (payload) {
    const live = payload.t === 'location' && (payload.live || payload.stop)
    add(msg.from, { id: live ? `in-location-${msg.from}` : msg.message_id, dir: 'in', at: msg.sent_at, pq: opened.pq, ...payload })
    if (payload.t === 'file') want(msg.from, payload.file)
    if (!live) {
      const looking = document.hasFocus() && window.__openChat === msg.from
      if (!looking) s.unread[msg.from] = (s.unread[msg.from] ?? 0) + 1
      sounds.chime(looking)
      notify(p, payload)
    }
  }
  emit()
}

// -- Direct delivery ----------------------------------------------------------------------

async function keepOutbox() {
  for (const k of Object.keys(outbox)) if (!outbox[k].length) delete outbox[k]
  if (s.histKey) await store.put('outbox', await c.encryptLocal(s.histKey, outbox))
}

export const waitingFor = (peer) => outbox[peer]?.length ?? 0
export const waitingSince = (peer) => outbox[peer]?.[0]?.at ?? null

// Another empty "open the app" notice to their devices (once per 10 minutes,
// as the server allows).
const nudged = {}
export const canNudge = (peer) => !nudged[peer] || Date.now() - nudged[peer] > 600000
export function nudge(peer) {
  if (!canNudge(peer)) return false
  nudged[peer] = Date.now()
  meetSend(peer, { type: 'link.want' })
  wakeUp(peer)
  emit()
  return true
}
export const isDirect = (peer) => !!s.direct?.[peer]
const openKeys = (acct) => [...(devs[acct] ?? [])].map((d) => `${acct}/${d}`).filter((k) => links?.isOpen(k))

// Send what waits for this contact to each of their devices online, or set
// up the links. `wake`: a new message, so with none of their devices online
// a closed app gets an empty notice (the server: once per 10 minutes).
function deliver(peer, wake = false) {
  if (!links || !outbox[peer]?.length) return
  const ds = [...(devs[peer] ?? [])]
  if (ds.length) for (const d of ds) { const key = `${peer}/${d}`; if (links.isOpen(key)) flush(key); else links.connect(key) }
  else if (wake) { meetSend(peer, { type: 'link.want' }); wakeUp(peer) }
}

// What waits, in order, to one device of theirs (each message once per open link).
const flushing = {}
async function flush(key) {
  if (flushing[key]) { flushing[key] = 'again'; return }
  flushing[key] = true
  try {
    do {
      flushing[key] = true
      const [peer] = key.split('/')
      for (const item of [...(outbox[peer] ?? [])]) {
        if (!links?.isOpen(key)) return
        if (sentOn[key]?.has(item.id)) continue
        const f = await sealFor(key, item)
        if (!f || !links.send(key, f)) return
        sentOn[key]?.add(item.id)
      }
    } while (flushing[key] === 'again')
  } finally { delete flushing[key] }
}

const okFrame = (f) => typeof f.id === 'string' && f.id.length <= 64 && typeof f.nonce === 'string' && typeof f.ciphertext === 'string' &&
  f.ciphertext.length <= 100000 && typeof f.at === 'string' && !Number.isNaN(Date.parse(f.at))

async function onFrame(key, f) {
  const [peer, dev] = key.split('/')
  if (f.k === 'blob-get' || f.k === 'blob' || f.k === 'blob-none') { await onBlob(key, peer, f); return }
  if (peer === s.me.account_id) { if (f.k === 'sync') await onSync(key, f); return }
  if (f.k === 'msg' && okFrame(f)) {
    // Already here (sent again, or by my other device's sync): just confirm.
    if (!(s.chats[peer] ?? []).some((m) => m.id === f.id)) {
      // Their clock may be off: never in the future here.
      const at = new Date(Math.min(Date.parse(f.at), Date.now())).toISOString()
      await received({ from: peer, dev, message_id: f.id, sent_at: at, nonce: f.nonce, ciphertext: f.ciphertext })
    }
    links?.send(key, { k: 'ack', ids: [f.id] })
  } else if (f.k === 'ack' && Array.isArray(f.ids)) {
    const ids = new Set(f.ids)
    const before = outbox[peer]?.length ?? 0
    outbox[peer] = (outbox[peer] ?? []).filter((x) => !ids.has(x.id))
    if (outbox[peer].length !== before) await keepOutbox()
    for (const m of s.chats[peer] ?? []) if (m.dir === 'out' && ids.has(m.message_id) && m.status !== 'delivered') add(peer, { ...m, status: 'delivered' })
    emit()
  }
}

// -- Groups (up to 8 people) ------------------------------------------------------------
//
// No server: a group message is signed by its author (Ed25519, over the
// group, its id, time and content), sent to each member who is the author's
// contact, and passed on by each member to the members they know (once:
// duplicates are dropped), so members need not all know each other. Only
// the creator (admin) adds people; anyone can leave. Messages and files in
// a group stay end-to-end encrypted, pair by pair.
export const GROUP_MAX = 8
const sha = (str) => c.sha256Text(str)

async function fanOut(g, except = []) {
  const group = s.groups[g.gid]
  if (!group) return
  for (const m of group.members) {
    const id = m.account_id
    if (id === s.me.account_id || except.includes(id)) continue
    if (s.contacts.some((x) => x.account_id === id && x.mutual)) await send(id, g, { quiet: true, keep: false })
  }
}

// Something in a group from me: text, a file, or a change (create, add, leave).
export async function sendGroup(gid, body, mid = null) {
  const g = { t: 'gmsg', gid, mid: mid ?? crypto.randomUUID(), author: s.me.account_id, at: new Date().toISOString(), body }
  g.sig = c.signText(s.keys, `apm-group|${g.gid}|${g.mid}|${g.author}|${g.at}|${sha(JSON.stringify(body))}`)
  applyGroup(g, true)
  await fanOut(g)
}

export async function createGroup(name, memberIds) {
  const members = [s.me, ...memberIds.map((id) => s.contacts.find((x) => x.account_id === id)).filter(Boolean)].slice(0, GROUP_MAX)
    .map((p) => ({ account_id: p.account_id, username: p.username, display_name: p.display_name }))
  // The group's own key (only members have it): its meeting ID for group calls.
  const key = c.b64(crypto.getRandomValues(new Uint8Array(32)))
  const group = { id: crypto.randomUUID(), name: name.trim().slice(0, 60), admin: s.me.account_id, members, v: 1, key }
  s.groups = { ...s.groups, [group.id]: group }
  await keepContacts()
  rejoin()
  await sendGroup(group.id, { t: 'group', action: 'create', group })
  return group.id
}
export async function addToGroup(gid, id) {
  const g = s.groups[gid], p = s.contacts.find((x) => x.account_id === id)
  if (!g || g.admin !== s.me.account_id || !p || g.members.length >= GROUP_MAX || g.members.some((m) => m.account_id === id)) return
  const group = { ...g, members: [...g.members, { account_id: p.account_id, username: p.username, display_name: p.display_name }], v: (g.v ?? 1) + 1 }
  await sendGroup(gid, { t: 'group', action: 'update', group })
}
export async function leaveGroup(gid) {
  if (!s.groups[gid]) return
  await sendGroup(gid, { t: 'group', action: 'leave' })
  s.groups = { ...s.groups, [gid]: { ...s.groups[gid], left: true } }
  await keepContacts()
  emit()
}

// A group message here (mine just sent, or received): checked, kept, shown.
function applyGroup(g, mine = false) {
  const key = `g:${g.gid}`
  if ((s.chats[key] ?? []).some((m) => m.id === g.mid)) return false
  const b = g.body ?? {}
  if (b.t === 'group') {
    const group = s.groups[g.gid]
    if (b.action === 'create' || b.action === 'update') {
      if (b.group?.admin !== g.author || (group && group.admin !== g.author)) return false
      if (!b.group.members?.some((m) => m.account_id === s.me.account_id)) {
        // Taken out of the group.
        if (group) s.groups = { ...s.groups, [g.gid]: { ...group, left: true } }
      } else if (!group || (b.group.v ?? 1) >= (group.v ?? 1)) {
        const members = b.group.members.slice(0, GROUP_MAX)
        const agents = (Array.isArray(b.group.agents) ? b.group.agents : group?.agents ?? []).filter((x) => members.some((m) => m.account_id === x.owner))
        s.groups = { ...s.groups, [g.gid]: { ...b.group, members, agents, left: false } }
      }
    } else if (b.action === 'leave' && group) {
      s.groups = { ...s.groups, [g.gid]: { ...group, members: group.members.filter((m) => m.account_id !== g.author),
                                           agents: (group.agents ?? []).filter((x) => x.owner !== g.author) } }
    }
    keepContacts().catch(() => {})
    rejoin()
    for (const x of myAgentsIn(g.gid)) agentOnce(x.id, membersFrame(g.gid, x))
  }
  if (b.t === 'agent') {
    // An agent joins or leaves the group: only its owner, a member, says so.
    const group = s.groups[g.gid], ag = b.agent
    if (!group || !ag || typeof ag.id !== 'string' || ag.owner !== g.author || !group.members.some((m) => m.account_id === g.author)) return false
    const rest = (group.agents ?? []).filter((x) => !(x.id === ag.id && x.owner === ag.owner))
    const agents = ['add', 'scope'].includes(b.action) && typeof ag.conv === 'string'
      ? [...rest, { id: ag.id, name: String(ag.name ?? '').slice(0, 60) || 'Agent', owner: ag.owner, conv: ag.conv, scope: SCOPE(ag.scope) }].slice(0, GROUP_MAX)
      : rest
    s.groups = { ...s.groups, [g.gid]: { ...group, agents } }
    keepContacts().catch(() => {})
  }
  if (!s.groups[g.gid]) return false
  add(key, { id: g.mid, dir: mine ? 'out' : 'in', at: g.at, author: g.author, group: g.gid,
             ...(b.t === 'group' ? { t: 'groupnote', action: b.action, name: b.group?.name } : b.t === 'agent' ? { t: 'agentnote', action: b.action, name: b.agent?.name, scope: b.agent?.scope } : b) })
  // What members write reaches my agents in this group (not the agents' own posts).
  if (b.t === 'text' && !b.agent && typeof b.body === 'string') {
    for (const x of myAgentsIn(g.gid)) {
      // Only what its scope lets it read.
      if (SCOPE(x.scope).read === 'mentioned' && !mentions(b.body, x.name)) continue
      agentWithAck(x.id, { type: 'message', conversation: x.conv, message: { id: g.mid, text: b.body.slice(0, 8000), at: g.at },
                           from: { id: pseud(x.conv, g.author), name: memberName(g.gid, g.author) } })
    }
  }
  if (!mine && b.t !== 'group') {
    const looking = document.hasFocus() && window.__openChat === key
    if (!looking) s.unread[key] = (s.unread[key] ?? 0) + 1
    sounds.chime(looking)
  }
  return true
}

async function onGroupMsg(from, g) {
  if (typeof g.gid !== 'string' || typeof g.mid !== 'string' || typeof g.author !== 'string' || typeof g.sig !== 'string') return
  const group = s.groups[g.gid]
  const creating = g.body?.t === 'group' && g.body.action === 'create'
  if (!group && !creating) return
  if (group && !creating && !group.members.some((m) => m.account_id === g.author) && g.body?.action !== 'update') return
  if (group?.left && !(g.body?.t === 'group' && g.body.action === 'update')) return
  const author = g.author === s.me.account_id ? s.me
    : await profileOf(g.author, (group ?? g.body?.group)?.members?.find((m) => m.account_id === g.author)?.username).catch(() => null)
  if (!author || !c.verifyText(author.sign_pub, `apm-group|${g.gid}|${g.mid}|${g.author}|${g.at}|${sha(JSON.stringify(g.body ?? null))}`, g.sig)) return
  if (!applyGroup(g)) return
  if (g.body?.t === 'file' && g.body.file) want(from, g.body.file)
  // Passed on, once, to the members I know (not back).
  await fanOut(g, [from, g.author])
}

// -- Files: photos, voice messages, documents (lib/files.js) -------------------------------
//
// The message (with the file's key) goes like any other; the pieces come
// afterwards over a direct link, from whichever device has them: the
// sender's, or one of my own that already has them. A device serves a file
// only to someone in the conversation it belongs to (or to my own devices).
const wanted = new Map()    // file id -> { f, peer, got: Set, asked: 0 }

export async function sendGroupFile(gid, file, kind, extra = {}) {
  const payload = await files.prepare(file, kind, extra)
  s.progress = { ...s.progress, [payload.file.id]: 1 }
  await sendGroup(gid, payload)
}

export async function sendFile(peer, file, kind, extra = {}) {
  const payload = await files.prepare(file, kind, extra)
  s.progress = { ...s.progress, [payload.file.id]: 1 }
  await send(peer, payload)
}

async function want(peer, f) {
  if (!f?.id || wanted.has(f.id) || !Number.isInteger(f.n) || f.n < 1 || f.n > Math.ceil(files.maxFor(f.kind) / files.PIECE)) return
  if (await files.have(f)) { s.progress = { ...s.progress, [f.id]: 1 }; emit(); return }
  wanted.set(f.id, { f, peer, got: new Set(), asked: 0 })
  askPieces(f.id)
}
function askPieces(id) {
  const w = wanted.get(id)
  if (!w || Date.now() - w.asked < 15000) return
  const keys = [...openKeys(w.peer), ...openKeys(s.me.account_id)]
  if (!keys.length) return
  w.asked = Date.now()
  let from = 0
  while (w.got.has(from)) from++
  links.send(keys[Math.floor(Math.random() * keys.length)], { k: 'blob-get', id, from })
}
function fileIn(peer, id) {
  const groupsWith = Object.values(s.groups).filter((g) => g.members.some((m) => m.account_id === peer)).map((g) => s.chats[`g:${g.id}`] ?? [])
  const lists = peer === s.me.account_id ? Object.values(s.chats) : [s.chats[peer] ?? [], ...groupsWith]
  for (const list of lists) for (const m of list) if (m.t === 'file' && m.file?.id === id) return m.file
  return null
}
async function onBlob(key, peer, f) {
  if (f.k === 'blob-get' && typeof f.id === 'string') {
    const file = fileIn(peer, f.id)
    if (!file || !(await files.have(file))) { links?.send(key, { k: 'blob-none', id: f.id }); return }
    for (let i = Math.max(0, f.from | 0); i < file.n; i++) {
      while (links?.isOpen(key) && links.buffered(key) > 1 << 20) await new Promise((r) => setTimeout(r, 40))
      if (!links?.isOpen(key)) return
      links.send(key, { k: 'blob', id: f.id, i, data: files.pieceData(await files.piece(f.id, i)) })
    }
  } else if (f.k === 'blob' && typeof f.data === 'string') {
    const w = wanted.get(f.id)
    if (!w || !Number.isInteger(f.i) || f.i < 0 || f.i >= w.f.n || w.got.has(f.i)) return
    if (!(await files.accept(w.f, f.i, f.data))) return
    w.got.add(f.i)
    w.asked = Date.now()
    if (w.got.size >= w.f.n) { wanted.delete(f.id); s.progress = { ...s.progress, [f.id]: 1 }; emit() }
    else if (w.got.size % 8 === 0) { s.progress = { ...s.progress, [f.id]: w.got.size / w.f.n }; emit() }
  } else if (f.k === 'blob-none') {
    const w = wanted.get(f.id)
    if (w) w.asked = 0
  }
}
setInterval(() => { for (const id of wanted.keys()) askPieces(id) }, 5000)
export const fileUrl = (f) => files.url(f)

// -- My other devices: contacts and chats kept the same ----------------------------------
//
// My devices meet under an ID only they can compute (the X25519 key of the
// account with itself), link directly, and exchange what one has and the
// other lacks, encrypted under the key from the recovery words (the same on
// each), inside DTLS. Then each new or deleted message goes to the others.
async function toSiblingKey(key, body) {
  if (links?.isOpen(key)) links.send(key, { k: 'sync', enc: await c.encryptLocal(s.histKey, body) })
}
function toSiblings(body) {
  if (!s.histKey || !s.me) return
  for (const key of openKeys(s.me.account_id)) toSiblingKey(key, body).catch(() => {})
}
const stateNow = () => ({ contacts: s.contacts, requests: s.requests, blocked: s.blocked, asked, timers: s.timers, verified: s.verified, groups: s.groups, agents: s.agents, averName: s.averName ?? null })
const theirHave = {}
async function syncStart(key) {
  const ids = Object.values(s.chats).flat().map((m) => m.id)
  await toSiblingKey(key, { state: stateNow() })
  for (let i = 0; i < ids.length || i === 0; i += 2000) await toSiblingKey(key, { have: ids.slice(i, i + 2000), last: i + 2000 >= ids.length })
}
async function onSync(key, f) {
  let b
  try { b = await c.decryptLocal(s.histKey, f.enc) } catch { return }
  if (b.state) mergeState(b.state)
  if (Array.isArray(b.have)) {
    ;(theirHave[key] ??= new Set()); for (const id of b.have) theirHave[key].add(id)
    if (b.last) {
      const missing = Object.entries(s.chats).flatMap(([peer, list]) => list.filter((m) => !theirHave[key].has(m.id)).map((m) => ({ peer, m })))
      delete theirHave[key]
      for (let i = 0; i < missing.length; i += 50) await toSiblingKey(key, { msgs: missing.slice(i, i + 50) })
    }
  }
  if (Array.isArray(b.msgs)) {
    for (const { peer, m } of b.msgs) if (peer && m?.id) { add(peer, m, true, true); if (m.t === 'file' && m.file) want(peer, m.file) }
    sweep(); emit()
  }
  if (Array.isArray(b.del)) { for (const { peer, id } of b.del) remove(peer, (m) => m.id === id, true); emit() }
}
function mergeState(st) {
  const blocked = { ...(st.blocked ?? {}), ...s.blocked }
  const byId = new Map(s.contacts.map((x) => [x.account_id, x]))
  for (const x of st.contacts ?? []) {
    const mine = byId.get(x.account_id)
    if (!mine) byId.set(x.account_id, x)
    else if (x.mutual && !mine.mutual) mine.mutual = true
  }
  const contacts = [...byId.values()].filter((x) => !blocked[x.account_id])
  const known = new Set(contacts.map((x) => x.account_id))
  const reqs = new Map(s.requests.map((x) => [x.account_id, x]))
  for (const x of st.requests ?? []) if (!reqs.has(x.account_id)) reqs.set(x.account_id, x)
  const changed = contacts.length !== s.contacts.length || reqs.size !== s.requests.length
  s.contacts = contacts
  s.requests = [...reqs.values()].filter((x) => !known.has(x.account_id) && !blocked[x.account_id])
  s.blocked = blocked
  asked = { ...(st.asked ?? {}), ...asked }
  for (const id of Object.keys(asked)) if (!known.has(id) || contacts.find((x) => x.account_id === id)?.mutual) delete asked[id]
  s.timers = { ...(st.timers ?? {}), ...s.timers }
  s.verified = { ...(st.verified ?? {}), ...s.verified }
  if (st.averName && !s.averName) { s.averName = st.averName; if (s.me?.aver) s.me = { ...s.me, aver: { ...s.me.aver, name: st.averName } } }
  // Agents: added on any of my devices; removed (gone: true) wins.
  for (const [id, a] of Object.entries(st.agents ?? {})) {
    const mine = s.agents[id]
    if (!mine || (a.gone && !mine.gone)) s.agents = { ...s.agents, [id]: a }
  }
  for (const [gid, g] of Object.entries(st.groups ?? {})) {
    const mine = s.groups[gid]
    if (!mine || (g.v ?? 0) > (mine.v ?? 0) || (g.left && !mine.left)) s.groups = { ...s.groups, [gid]: g }
  }
  for (const p of [...s.contacts, ...s.requests]) s.profiles[p.account_id] = p
  store.put('timers', s.timers).catch(() => {}); store.put('verified', s.verified).catch(() => {})
  keepContacts(false).catch(() => {})
  if (changed) rejoin()
  emit()
}

// Now and then: links to contacts' devices that are online and have something waiting.
setInterval(() => { for (const peer of Object.keys(outbox)) if (s.presence[peer]) deliver(peer) }, 30000)

export function read(peer) { delete s.unread[peer]; emit() }

function notify(p, payload) {
  if (document.hasFocus() || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  try { new Notification(p.display_name, { body: payload.t === 'text' ? payload.body : 'AVER', tag: p.account_id }) } catch { /* not allowed here */ }
}

// -- The connections ----------------------------------------------------------------------
//
// No signed-in connection: only the two anonymous ones (lib/rv.js).

function connect() {
  if (!s.keys || rvMeet) return
  windowKey = days().join()
  rvMeet = createRv({
    tokens: meetTokens,
    onOpen: () => { for (const k of Object.keys(devs)) delete devs[k]; s.online = true; registerPush(); emit() },
    onFrame: onMeet,
  })
  rvReq = createRv({
    tokens: reqTokens,
    onOpen: () => { for (const id of Object.keys(asked)) sendRequest(id) },
    onFrame: (m) => { onReq(m).catch(() => {}) },
  })
}
// A new day (or the hour around midnight): new IDs, on fresh connections.
setInterval(() => {
  if (!rvMeet || days().join() === windowKey) return
  windowKey = days().join()
  rvMeet.renew(); rvReq.renew()
}, 60000)
setInterval(() => { const o = !!rvMeet?.isOpen(); if (o !== s.online) { s.online = o; emit() } }, 3000)
setInterval(() => { for (const id of Object.keys(asked)) sendRequest(id) }, 120000)

// Call setup to a contact (lib/calls.js), by our meeting ID.
export const signal = (to, payload) => meetSend(to, payload)

// Meeting points added or removed under Me: joined (or left) at once.
export function meetingPointsChanged() { rvMeet?.join(); rvReq?.join() }

export async function refreshMe() {
  s.me = await meNamed(await api.me())
  emit()
}

// -- Names: the server keeps them unreadable (apm_names) -----------------------------------
//
// My own profile comes encrypted with my recovery words (own_enc); others'
// display names come encrypted with their username, which I know (from my
// contacts, requests, group members). Accounts made before upload their own
// profile the first time a device of theirs opens.
async function meNamed(me) {
  let own = null
  if (me.own_enc && s.histKey) own = await c.decryptLocal(s.histKey, JSON.parse(me.own_enc)).catch(() => null)
  const username = own?.username ?? s.device?.username ?? null
  const display = own?.display_name ?? (username ? await c.openName(username, me.name_enc) : null)
  if (!own && username && display && s.histKey) api.setOwn(JSON.stringify(await c.encryptLocal(s.histKey, { username, display_name: display }))).catch(() => {})
  if (username && s.device && s.device.username !== username) { s.device = { ...s.device, username }; store.put('device', s.device).catch(() => {}) }
  return { ...me, username, display_name: display ?? username ?? '?', aver: me.aver ? { ...me.aver, name: me.aver.name ?? s.averName ?? null } : null }
}
// A contact's lookup name, and my own: the marketplace's introductions pass
// these two and nothing else (lib/market.js), each with its owner's consent.
export const usernameOf = (id) => knownUsername(id)
export const myUsername = () => s.me?.username ?? s.device?.username ?? null
const knownUsername = (id) => s.profiles[id]?.username ?? s.contacts.find((x) => x.account_id === id)?.username
  ?? s.requests.find((x) => x.account_id === id)?.username
  ?? Object.values(s.groups).flatMap((g) => g.members).find((m) => m.account_id === id)?.username ?? null
async function named(p, username) {
  if (!p) return p
  const u = username ?? p.username ?? knownUsername(p.account_id)
  const display = u && p.name_enc ? await c.openName(u, p.name_enc) : null
  return { ...p, username: u, display_name: display ?? p.display_name ?? (u ? `@${u}` : '?') }
}
// I know my username (a recovered phone of an account made before may not): once, checked.
export async function setMyUsername(username) {
  const u = username.trim().toLowerCase()
  const p = await api.user(u)
  if (p.account_id !== s.me.account_id) throw Object.assign(new Error('not_your_username'), { code: 'not_your_username' })
  s.device = { ...s.device, username: u }
  await store.put('device', s.device)
  await refreshMe()
}
// The AVER account's full name: only on my phones (the server does not keep it).
export async function setAverName(name) {
  s.averName = name
  await keepContacts()
  if (s.me?.aver) s.me = { ...s.me, aver: { ...s.me.aver, name } }
  emit()
}

// -- Sharing my location (by choice, with chosen contacts, for a set time) ----
//
// While sharing and the app is open, this phone's position goes to each
// chosen contact as an end-to-end encrypted `location` message (every 30 s,
// or sooner after moving 25 m), until the time runs out or the person stops;
// stopping tells them. The server never sees a position.
const SHARE_EVERY_MS = 30000
let sharing = null          // { to: [ids], until: ms, last: {lat, lng, at}, watch }

export const sharingNow = () => (sharing ? { to: sharing.to, until: sharing.until } : null)

export function shareLocation(to, minutes) {
  stopSharing(false)
  if (!to.length || !navigator.geolocation) return
  const until = Date.now() + minutes * 60000
  sharing = { to, until, last: null, watch: null, alive: setInterval(touch, 60000) }
  ss.set(SHARING, { to, until })
  const send = (pos) => {
    if (!sharing) return
    if (Date.now() > sharing.until) { stopSharing(true); return }
    const here = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) }
    myPosition(here)
    const moved = !sharing.last || distance(sharing.last, here) > 25
    if (!moved && Date.now() - sharing.last.at < SHARE_EVERY_MS) return
    sharing.last = { ...here, at: Date.now() }
    for (const id of sharing.to) send_(id, { t: 'location', ...here, live: true, until: new Date(sharing.until).toISOString() })
  }
  sharing.watch = navigator.geolocation.watchPosition(send, () => {}, { enableHighAccuracy: true, maximumAge: 10000 })
  emit()
}

export function stopSharing(tell = true) {
  if (!sharing) return
  navigator.geolocation?.clearWatch(sharing.watch)
  clearInterval(sharing.alive)
  if (tell && s.keys) for (const id of sharing.to) send_(id, { t: 'location', stop: true })
  sharing = null
  ss.del(SHARING)
  emit()
}

// Location updates are sent quietly: only the latest is kept in the chat.
function send_(id, payload) { send(id, payload, { quiet: true }).catch(() => {}) }

// The latest position each contact shares with me now: [{ peer, lat, lng, accuracy, at, until }].
export function sharedWithMe() {
  const now = new Date().toISOString()
  const out = []
  for (const [peer, list] of Object.entries(s.chats)) {
    const last = [...list].reverse().find((m) => m.t === 'location' && m.dir === 'in')
    if (last && !last.stop && last.until > now) out.push({ peer, lat: last.lat, lng: last.lng, accuracy: last.accuracy, at: last.at, until: last.until })
  }
  return out
}

function distance(a, b) {
  const R = 6371000, r = (x) => (x * Math.PI) / 180
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

// -- A backup of contacts and chats, in a file the person keeps ---------------------------
//
// Contacts and history live on this phone only. The backup is encrypted under
// the key from the recovery words (the history key), so it opens on any phone
// brought back with the same words, and nowhere else; it never goes to our
// server. Ratchet states and undelivered messages are left out: a restored
// phone starts new sessions with each contact (they follow by themselves).
const BACKUP = 'averato-messenger-backup'
const bad = (code) => Object.assign(new Error(code), { code })

export async function exportBackup() {
  const chats = {}
  for (const [peer, list] of Object.entries(s.chats)) chats[peer] = list.filter((m) => m.t !== 'unreadable')
  const data = { contacts: s.contacts, requests: s.requests, blocked: s.blocked, asked, timers: s.timers, verified: s.verified, agents: s.agents,
                 kemPins: (await store.get('kem-pins')) ?? {}, dsaPins: (await store.get('dsa-pins')) ?? {}, chats }
  const made = new Date().toISOString()
  const file = { app: BACKUP, v: 1, account: s.me.account_id, made, enc: await c.encryptLocal(s.histKey, data) }
  await store.put('last-backup', made)
  emit()
  return { blob: new Blob([JSON.stringify(file)], { type: 'application/octet-stream' }), name: `averato-backup-${s.me.username}-${made.slice(0, 10)}.amb` }
}
export const lastBackup = () => store.get('last-backup')

export async function importBackup(text) {
  let f
  try { f = JSON.parse(text) } catch { throw bad('not_a_backup') }
  if (f?.app !== BACKUP || !f.enc) throw bad('not_a_backup')
  if (f.account !== s.me.account_id) throw bad('backup_of_another_account')
  let d
  try { d = await c.decryptLocal(s.histKey, f.enc) } catch { throw bad('backup_not_opened') }
  const have = new Set(s.contacts.map((x) => x.account_id))
  const added = (d.contacts ?? []).filter((x) => !have.has(x.account_id))
  s.contacts = [...s.contacts, ...added]
  const reqs = new Set([...s.requests.map((x) => x.account_id), ...s.contacts.map((x) => x.account_id)])
  s.requests = [...s.requests, ...(d.requests ?? []).filter((x) => !reqs.has(x.account_id))]
  s.blocked = { ...(d.blocked ?? {}), ...s.blocked }
  asked = { ...(d.asked ?? {}), ...asked }
  for (const p of [...s.contacts, ...s.requests]) s.profiles[p.account_id] = p
  s.timers = { ...(d.timers ?? {}), ...s.timers }
  s.verified = { ...(d.verified ?? {}), ...s.verified }
  s.agents = { ...(d.agents ?? {}), ...s.agents }
  await store.put('timers', s.timers)
  await store.put('verified', s.verified)
  await store.put('kem-pins', { ...(d.kemPins ?? {}), ...((await store.get('kem-pins')) ?? {}) })
  await store.put('dsa-pins', { ...(d.dsaPins ?? {}), ...((await store.get('dsa-pins')) ?? {}) })
  let n = 0
  for (const [peer, list] of Object.entries(d.chats ?? {})) {
    const known = new Set((s.chats[peer] ?? []).map((m) => m.id))
    for (const m of list) {
      if (known.has(m.id)) continue
      // Not delivered when the backup was made: it is not in the backup's outbox.
      add(peer, m.dir === 'out' && ['waiting', 'sending'].includes(m.status) ? { ...m, status: 'failed', error: 'not_sent_before_backup' } : m)
      n++
    }
  }
  sweep()
  await keepContacts()
  rejoin()
  emit()
  return { contacts: added.length, messages: n, made: f.made }
}

// -- Friends at the same machine --------------------------------------------------------
//
// When I am at a GeoGame machine (within 120 m) and a contact who shares
// their location with me is there too, a note on my phone: "Ana is at
// Fermato-Varna-02 too". Only what is already on this phone: my position
// (while the map is open or I share mine), the positions shared with me, the
// machines. Once per friend and machine in 30 minutes.
const NEAR_M = 120
let myPos = null
let machines = null
const told = {}
export function myPosition(p) { myPos = { lat: p.lat, lng: p.lng, at: Date.now() } }
export const dismissNote = () => { s.note = null; emit() }
async function nearby() {
  if (!s.keys || !myPos || Date.now() - myPos.at > 120000) return
  machines ??= (await api.map('machines').catch(() => null))?.machines?.filter((m) => m.lat != null) ?? null
  if (!machines) { setTimeout(() => { machines = null }, 60000); return }
  // The machines near me, nearest first; for each friend, the nearest one we are both at.
  const here = machines.filter((m) => distance(myPos, m) < NEAR_M).sort((a, b) => distance(myPos, a) - distance(myPos, b))
  for (const x of sharedWithMe()) {
    if (Date.now() - Date.parse(x.at) > 5 * 60000) continue
    const both = here.filter((m) => distance(x, m) < NEAR_M).sort((a, b) => distance(myPos, a) + distance(x, a) - distance(myPos, b) - distance(x, b))
    for (const m of both.slice(0, 1)) {
      const k = `${x.peer}:${m.id}`
      if (told[k] && Date.now() - told[k] < 30 * 60000) continue
      told[k] = Date.now()
      const p = s.profiles[x.peer]
      s.note = { kind: 'nearby', name: p?.label ?? p?.display_name ?? '?', machine: m.name, lat: m.lat, lng: m.lng, id: m.id, at: Date.now() }
      sounds.chime()
      if (!document.hasFocus() && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try { new Notification('Averato GeoGame', { body: `${s.note.name} · ${m.name}`, tag: k }) } catch { /* not allowed here */ }
      }
      emit()
    }
  }
}
setInterval(() => { nearby().catch(() => {}) }, 15000)

// -- AI agents (docs/AI_AGENTS_API.md) --------------------------------------------------
//
// An agent lives on its provider's site; I add it with the provider's address,
// the agent's name there, an access key, and what I call it. My messages go
// from this phone straight to the provider (its prompt), its answers come
// back as messages: text only, nothing through Averato's servers. The
// provider reads what I write to it; the chat says so. Agents are kept with my
// contacts (encrypted, on my devices, in backups); each device fetches the
// replies itself, the chat is the same on all of them (sync).
export const agentKey = (id) => `a:${id}`
const AGENT_PATH = '/averato-agent/v1/agents/'
export function agentUrlOk(u) {
  try {
    const x = new URL(u)
    return x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname))
  } catch { return false }
}
const agentBase = (a) => `${a.url.replace(/\/+$/, '')}${AGENT_PATH}${encodeURIComponent(a.agent)}`
async function agentCall(a, method, path = '', body) {
  let r
  try {
    r = await fetch(agentBase(a) + path, { method, mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(a.key ? { Authorization: `Bearer ${a.key}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) })
  } catch { throw Object.assign(new Error('unreachable'), { code: 'unreachable' }) }
  const j = await r.json().catch(() => ({}))
  if (!r.ok && r.status !== 202) throw Object.assign(new Error(j.message ?? `HTTP ${r.status}`), { code: j.error ?? `http_${r.status}`, status: r.status })
  return j
}

export async function addAgent({ url, agent, key, name }) {
  url = (url ?? '').trim(); agent = (agent ?? '').trim()
  if (!agentUrlOk(url)) throw Object.assign(new Error('bad_address'), { code: 'bad_address' })
  if (!agent) throw Object.assign(new Error('agent_name_required'), { code: 'agent_name_required' })
  const probe = { url, agent, key: (key ?? '').trim() || null }
  const info = await agentCall(probe, 'GET')
  const a = { ...probe, id: crypto.randomUUID(), conv: crypto.randomUUID(), name: (name ?? '').trim().slice(0, 60) || String(info.title ?? info.name ?? agent).slice(0, 60),
              title: typeof info.title === 'string' ? info.title.slice(0, 80) : null, description: typeof info.description === 'string' ? info.description.slice(0, 300) : null,
              provider: typeof info.provider === 'string' ? info.provider.slice(0, 80) : null, added_at: new Date().toISOString() }
  s.agents = { ...s.agents, [a.id]: a }
  await keepContacts()
  emit()
  return a
}
export async function removeAgent(id) {
  if (!s.agents[id]) return
  agentPeers?.drop(id)
  s.agents = { ...s.agents, [id]: { ...s.agents[id], key: null, secret: null, gone: true } }
  rejoin()
  remove(agentKey(id), () => true)
  await keepContacts()
  emit()
}
export async function renameAgent(id, name) {
  if (!s.agents[id] || !name.trim()) return
  s.agents = { ...s.agents, [id]: { ...s.agents[id], name: name.trim().slice(0, 60) } }
  await keepContacts()
  emit()
}

// Where each agent's replies were fetched up to, on this device.
let cursors = null
const cursorsOf = async () => (cursors ??= (await store.get('agent-cursors')) ?? {})
function takeReplies(a, r) {
  const key = agentKey(a.id)
  let fresh = 0
  for (const x of Array.isArray(r?.replies) ? r.replies : []) {
    if (!x || typeof x.id !== 'string' || x.id.length > 200 || typeof x.text !== 'string') continue
    const id = `in-${a.id}-${x.id}`
    if ((s.chats[key] ?? []).some((m) => m.id === id)) continue
    const at = typeof x.at === 'string' && !Number.isNaN(Date.parse(x.at)) ? new Date(Math.min(Date.parse(x.at), Date.now())).toISOString() : new Date().toISOString()
    add(key, { id, dir: 'in', at, t: 'text', body: x.text.slice(0, 32000), agent: true })
    fresh++
  }
  if (fresh) {
    const looking = document.hasFocus() && window.__openChat === key
    if (!looking) s.unread[key] = (s.unread[key] ?? 0) + fresh
    sounds.chime(looking)
    notify({ display_name: a.name }, { t: 'text', body: 'AI' })
  }
  if (typeof r?.cursor === 'string' && r.cursor.length <= 500) {
    cursorsOf().then((c) => { c[a.id] = r.cursor; store.put('agent-cursors', c).catch(() => {}) })
  }
  emit()
}

export async function sendToAgent(id, text, again = null) {
  const a = s.agents[id]
  if (!a || a.gone) return
  touch()
  const key = agentKey(id)
  const m = again ?? { id: `out-${crypto.randomUUID()}`, message_id: crypto.randomUUID(), dir: 'out', at: new Date().toISOString(), t: 'text', body: text.slice(0, 8000) }
  if (a.kind === 'peer') {
    // On the person's own computer: waits here until the agent is linked, then goes over the channel.
    add(key, { ...m, status: 'waiting', error: null })
    emit()
    if (!agentPeers?.isOpen(id) || !flushAgent(id)) { agentPeers?.connect(id).catch(() => {}); signalAgent(id, { type: 'agent.hello' }) }
    return
  }
  add(key, { ...m, status: 'sending', error: null })
  emit()
  try {
    const r = await agentCall(a, 'POST', '/messages', { conversation: a.conv, message: { id: m.message_id, text: m.body, at: m.at }, from: { name: s.me?.display_name ?? '' } })
    add(key, { ...m, status: 'delivered', error: null })
    takeReplies(a, r)
    lastPoll[id] = 0                     // answers may follow soon: ask again quickly
    fastUntil[id] = Date.now() + 120000
  } catch (e) {
    add(key, { ...m, status: 'failed', error: e.code ?? e.message })
  }
  emit()
}

// Replies that came later (a long task): asked while the app is open, every
// 5 s while the chat is open or just after I wrote, else once a minute.
const lastPoll = {}, fastUntil = {}, backoff = {}
async function pollAgent(a) {
  const c = await cursorsOf()
  const q = new URLSearchParams({ conversation: a.conv, ...(c[a.id] ? { cursor: c[a.id] } : {}) })
  try {
    takeReplies(a, await agentCall(a, 'GET', `/messages?${q}`))
    backoff[a.id] = 0
  } catch { backoff[a.id] = Math.min(600000, (backoff[a.id] || 30000) * 2) }
}
setInterval(() => {
  if (!s.keys) return
  const now = Date.now()
  for (const a of Object.values(s.agents)) {
    if (a.gone || a.kind === 'peer') continue
    const fast = window.__openChat === agentKey(a.id) || (fastUntil[a.id] ?? 0) > now
    const every = Math.max(fast ? 5000 : 60000, backoff[a.id] ?? 0)
    if (now - (lastPoll[a.id] ?? 0) < every) continue
    lastPoll[a.id] = now
    pollAgent(a).catch(() => {})
  }
}, 2500)

// -- Agents on the person's own computer (docs/AGENT_PEER_PROTOCOL.md) -------------------
//
// Paired with a code (the pairing secret K, made here); the agent meets this
// phone at IDs only the two can compute, the phone offers a data channel and
// checks the agent's proof of its DTLS fingerprint. Messages wait here until
// the agent is linked (acknowledged then); replies are fetched with 'sync'.
let agentPeers = null
s.agentOnline = {}
export async function addPeerAgent(name) {
  const k = crypto.getRandomValues(new Uint8Array(16))
  const a = { id: crypto.randomUUID(), kind: 'peer', secret: c.b64(k), conv: crypto.randomUUID(), name: (name ?? '').trim().slice(0, 60) || 'My agent',
              agent: null, url: null, key: null, paired: false, added_at: new Date().toISOString() }
  s.agents = { ...s.agents, [a.id]: a }
  await keepContacts()
  rejoin()
  emit()
  return a
}
export const agentPairingCode = (id) => (s.agents[id]?.secret ? c.pairingCode(c.unb64(s.agents[id].secret)) : null)
export const agentIsOnline = (id) => !!s.agentOnline?.[id]

function signalAgent(id, payload) {
  const a = s.agents[id]
  if (!a?.secret || !rvMeet) return false
  return rvMeet.send({ type: 'signal', token: c.meetToken(c.unb64(a.secret), c.utcDay()), payload })
}
function onAgentMeet(id, m) {
  const a = s.agents[id]
  if (!a || a.gone) return
  if (m.type === 'here') agentPeers?.connect(id, true).catch(() => {})
  else if (m.type === 'signal' && typeof m.payload?.type === 'string' && m.payload.type.startsWith('agent.')) agentPeers?.onSignal(id, m.payload).catch(() => {})
  else if (m.type === 'absent') agentPeers?.drop(id)
}
// The channel is open: what I missed, then what waits.
function agentLinked(id) {
  const a = s.agents[id]
  cursorsOf().then((cur) => {
    agentPeers?.send(id, { type: 'sync', conversation: a.conv, ...(cur[id] ? { cursor: cur[id] } : {}) })
    // Its groups: who is there, what was missed, what waits.
    for (const [gid, g] of Object.entries(s.groups)) {
      if (g.left) continue
      for (const x of (g.agents ?? []).filter((y) => y.id === id && y.owner === s.me.account_id)) {
        agentPeers?.send(id, membersFrame(gid, x))
        const k = `${id}|${x.conv}`
        agentPeers?.send(id, { type: 'sync', conversation: x.conv, ...(cur[k] ? { cursor: cur[k] } : {}) })
      }
    }
    flushAgent(id)
    flushAgentQueues(id)
  })
}
function flushAgent(id) {
  const a = s.agents[id]
  let all = true
  for (const m of s.chats[agentKey(id)] ?? []) {
    if (m.dir !== 'out' || !['waiting', 'sending'].includes(m.status)) continue
    const ok = agentPeers?.send(id, { type: 'message', conversation: a.conv, message: { id: m.message_id, text: m.body, at: m.at }, from: { id: pseud(a.conv, s.me.account_id), name: s.me?.display_name ?? '' } })
    if (!ok) { all = false; break }
  }
  return all
}
function onAgentFrame(id, f) {
  const a = s.agents[id]
  if (!a || a.gone) return
  if (f.type === 'membership') { checkMembership(id, f).catch(() => {}); return }
  // Feed freshness (§8.5): my agent hands me its operator's delegation naming me as witness.
  if (f.type === 'feed.witness') {
    if (s.agentPq[id] && s.agentMember[id]?.ok) witnessHandler?.(id, f)
    return
  }
  // The marketplace through the owner's phone (protocol 2.3 §9): only sealed, only from an admitted member.
  if (typeof f.type === 'string' && f.type.startsWith('market.')) {
    if (s.agentPq[id] && s.agentMember[id]?.ok && agentBundles[id]) agentMarketHandler?.(id, f)
    return
  }
  if (f.type === 'ack' && typeof f.id === 'string') ackAgent(id, f.conversation, f.id)
  if (f.conversation && f.conversation !== a.conv && f.type !== 'agent') { const at = groupOfConv(id, f.conversation); if (at) onGroupAgentFrame(id, at, f); return }
  if (f.type === 'proposal' && validProposal(f.proposal)) {
    signedProposal(id, f).then((sp) => {
      add(agentKey(id), { id: `p-${id}-${f.proposal.id}`, dir: 'in', at: new Date().toISOString(), t: 'proposal', proposal: { id: f.proposal.id, text: f.proposal.text.slice(0, 4000), ...sp }, agent: true })
      sounds.chime(window.__openChat === agentKey(id))
      emit()
    })
    return
  }
  if (f.type === 'agent') {
    s.agents = { ...s.agents, [id]: { ...a, paired: true, agent: String(f.name ?? '').slice(0, 80) || a.agent,
      title: typeof f.title === 'string' ? f.title.slice(0, 80) : a.title, description: typeof f.description === 'string' ? f.description.slice(0, 300) : a.description,
      provider: typeof f.provider === 'string' ? f.provider.slice(0, 80) : a.provider } }
    keepContacts().catch(() => {})
  } else if (f.type === 'ack' && typeof f.id === 'string') {
    for (const m of s.chats[agentKey(id)] ?? []) if (m.dir === 'out' && m.message_id === f.id && m.status !== 'delivered') add(agentKey(id), { ...m, status: 'delivered' })
  } else if (f.type === 'reply' && f.reply) takeReplies(a, { replies: [f.reply], cursor: f.cursor })
  else if (f.type === 'replies') takeReplies(a, f)
  else if (f.type === 'error') {
    for (const m of s.chats[agentKey(id)] ?? []) if (m.dir === 'out' && m.status === 'waiting') add(agentKey(id), { ...m, status: 'failed', error: String(f.message ?? f.error ?? 'error').slice(0, 200) })
  }
  emit()
}

// -- Agents in groups and calls (docs/AGENT_PEER_PROTOCOL.md, version 2.1) ------------------
//
// The person who paired an agent adds it to a group they are in. Their phone
// (only theirs) passes the group's messages to it, with who wrote them (a
// pseudonym per conversation), and posts its replies and proposals into the
// group, signed by them and marked as the agent's. Only they decide its
// proposals. In a group call, they can let it listen: the call's audio goes
// from their phone to the agent's computer, nowhere else; everyone in the
// call sees it, and anyone can stop it.
export const groupAgents = (gid) => s.groups[gid]?.agents ?? []
export const myAgentsIn = (gid) => groupAgents(gid).filter((x) => x.owner === s.me?.account_id && s.agents[x.id]?.kind === 'peer' && !s.agents[x.id].gone)
const hex = (b64s, n) => [...c.unb64(b64s)].slice(0, n).map((b) => b.toString(16).padStart(2, '0')).join('')
const pseud = (conv, id) => hex(c.sha256Text(`apm-agent-member|${conv}|${id}`), 8)
const fixedMid = (...parts) => `ag-${hex(c.sha256Text(parts.join('|')), 12)}`
function memberName(gid, id) {
  if (id === s.me?.account_id) return s.me.display_name
  return s.profiles[id]?.display_name ?? s.groups[gid]?.members.find((m) => m.account_id === id)?.display_name ?? '?'
}
function membersFrame(gid, x) {
  const g = s.groups[gid]
  return { type: 'members', conversation: x.conv, group: { name: g?.name ?? '' }, scope: SCOPE(x.scope),
           members: (g?.members ?? []).map((m) => ({ id: pseud(x.conv, m.account_id), name: memberName(gid, m.account_id) })), owner: pseud(x.conv, s.me.account_id) }
}
function groupOfConv(id, conv) {
  for (const [gid, g] of Object.entries(s.groups)) {
    const x = (g.agents ?? []).find((y) => y.id === id && y.conv === conv && y.owner === s.me?.account_id)
    if (x && !g.left) return { gid, x }
  }
  return null
}
const validProposal = (p) => p && typeof p.id === 'string' && p.id.length <= 200 && typeof p.text === 'string' && p.text.trim()

// What waits for an agent: messages until it acknowledges them; the rest
// (members, decisions, listening) until sent. Kept while the app is open.
const agentAcks = new Map(), agentOnces = new Map()
function agentWithAck(id, frame) {
  const q = agentAcks.get(id) ?? []
  if (!q.some((f) => f.conversation === frame.conversation && f.message.id === frame.message.id)) q.push(frame)
  agentAcks.set(id, q.slice(-500))
  if (!agentPeers?.send(id, frame)) wakeAgent(id)
}
function agentOnce(id, frame) {
  if (agentPeers?.send(id, frame)) return true
  agentOnces.set(id, [...(agentOnces.get(id) ?? []), frame].slice(-100))
  wakeAgent(id)
  return false
}
function wakeAgent(id) { agentPeers?.connect(id).catch(() => {}); signalAgent(id, { type: 'agent.hello' }) }
function ackAgent(id, conv, mid) {
  const q = agentAcks.get(id)
  if (q) agentAcks.set(id, q.filter((f) => !(f.message.id === mid && (!conv || f.conversation === conv))))
}
function flushAgentQueues(id) {
  const once = agentOnces.get(id) ?? []
  agentOnces.set(id, [])
  for (const f of once) if (!agentPeers?.send(id, f)) { agentOnces.set(id, [...(agentOnces.get(id) ?? []), f]); return }
  for (const f of agentAcks.get(id) ?? []) if (!agentPeers?.send(id, f)) return
}

// Group scopes (GRP-004/007, plan C2): what the agent reads (every message, or only
// those that mention it) and whether it may answer; signed into the group with the
// agent, shown to everyone, enforced by the owner's phone, told to the agent.
const SCOPE = (sc) => ({ read: sc?.read === 'mentioned' ? 'mentioned' : 'all', answer: sc?.answer !== false })
export const agentScope = SCOPE
// "P-301", "@P-301", "p-301," … : its name as a word, any case.
const mentions = (text, name) => new RegExp(`(^|[^\\p{L}\\p{N}])@?${String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'iu').test(text)
export async function addAgentToGroup(gid, id, scope = {}) {
  const g = s.groups[gid], a = s.agents[id]
  if (!g || g.left || !a || a.kind !== 'peer' || a.gone || myAgentsIn(gid).some((x) => x.id === id)) return
  const x = { id, name: a.name, owner: s.me.account_id, conv: crypto.randomUUID(), scope: SCOPE(scope) }
  await sendGroup(gid, { t: 'agent', action: 'add', agent: x })
  agentOnce(id, membersFrame(gid, x))
}
export async function setAgentScope(gid, id, scope) {
  const x = myAgentsIn(gid).find((y) => y.id === id)
  if (!x) return
  await sendGroup(gid, { t: 'agent', action: 'scope', agent: { ...x, scope: SCOPE(scope) } })
  agentOnce(id, membersFrame(gid, { ...x, scope: SCOPE(scope) }))
}
export async function removeAgentFromGroup(gid, id) {
  if (!myAgentsIn(gid).some((x) => x.id === id)) return
  if (listening?.gid === gid && listening.agentId === id) stopAgentListening(s.me.account_id)
  await sendGroup(gid, { t: 'agent', action: 'remove', agent: { id, owner: s.me.account_id } })
}

// From the agent, in one of its groups: posted there by this phone (the
// same id on each of my devices, so it shows once).
function onGroupAgentFrame(id, { gid, x }, f) {
  const who = { id, name: x.name, owner: s.me.account_id }
  const post = (r) => {
    if (!r || typeof r.id !== 'string' || r.id.length > 200 || typeof r.text !== 'string') return
    if (!SCOPE(x.scope).answer) return                     // read only: nothing it says reaches the group
    sendGroup(gid, { t: 'text', body: r.text.slice(0, 32000), agent: who }, fixedMid(id, x.conv, 'r', r.id)).catch(() => {})
  }
  const cursor = (cur) => { if (typeof cur === 'string' && cur.length <= 500) cursorsOf().then((cs) => { cs[`${id}|${x.conv}`] = cur; store.put('agent-cursors', cs).catch(() => {}) }) }
  if (f.type === 'reply') { post(f.reply); cursor(f.cursor) }
  else if (f.type === 'replies' && Array.isArray(f.replies)) { f.replies.forEach(post); cursor(f.cursor) }
  else if (f.type === 'proposal' && validProposal(f.proposal)) {
    signedProposal(id, f).then((sp) => sendGroup(gid, { t: 'proposal', agent: who, proposal: { id: f.proposal.id, text: f.proposal.text.slice(0, 4000), ...sp } }, fixedMid(id, x.conv, 'p', f.proposal.id))).catch(() => {})
  } else if (f.type === 'error') post({ id: `e-${crypto.randomUUID()}`, text: `⚠ ${String(f.message ?? f.error ?? 'error').slice(0, 300)}` })
}

// The owner's decision on a proposal: to the agent, and (in a group) to everyone.
export async function decide(where, m, action) {
  if (!['approve', 'reject'].includes(action)) return
  const at = new Date().toISOString()
  const signed = await signedDecision(m, action)
  if (signed === 'expired') return
  if (where.agentId) {
    const a = s.agents[where.agentId]
    if (!a || m.decided) return
    agentOnce(a.id, { type: 'decision', conversation: a.conv, proposal: m.proposal.id, action, by: { id: pseud(a.conv, s.me.account_id), name: s.me.display_name }, at, ...(signed ? { item: signed } : {}) })
    add(agentKey(a.id), { ...m, decided: { action, at, signed: !!signed } })
    emit()
    return
  }
  const x = myAgentsIn(where.gid).find((y) => y.id === m.agent?.id)
  if (!x) return
  agentOnce(x.id, { type: 'decision', conversation: x.conv, proposal: m.proposal.id, action, by: { id: pseud(x.conv, s.me.account_id), name: s.me.display_name }, at, ...(signed ? { item: signed } : {}) })
  await sendGroup(where.gid, { t: 'decision', proposal: m.proposal.id, action, agent: m.agent, ...(signed ? { item: signed } : {}) }, fixedMid(x.id, x.conv, 'd', m.proposal.id))
}

// Listening in a group call (the owner's phone): the agent hears everyone in
// the call while it is on. sources(): { key: { stream, account } }.
let listening = null                  // { gid, agentId, conv, call, rec }
export const listeningNow = () => listening && { gid: listening.gid, agentId: listening.agentId, call: listening.call }
export function startAgentListening(gid, call) {
  const x = myAgentsIn(gid)[0]
  if (!x) return 'no_agent'
  if (!agentPeers?.isOpen(x.id)) { wakeAgent(x.id); return 'agent_offline' }
  if (listening) stopAgentListening(s.me.account_id)
  agentPeers.send(x.id, { type: 'listening', conversation: x.conv, on: true, call, by: { id: pseud(x.conv, s.me.account_id), name: s.me.display_name } })
  agentPeers.openAudio(x.id)
  listening = { gid, agentId: x.id, conv: x.conv, call, rec: createListener({ send: (o) => agentPeers?.sendAudio(x.id, o), conversation: x.conv }) }
  sendGroup(gid, { t: 'listen', on: true, agent: { id: x.id, name: x.name, owner: s.me.account_id } }).catch(() => {})
  return 'ok'
}
export function agentAudioSources(sources) {
  if (!listening) return
  const out = {}
  for (const [key, v] of Object.entries(sources)) if (v.stream) out[key] = { stream: v.stream, speaker: { id: pseud(listening.conv, v.account), name: memberName(listening.gid, v.account) } }
  listening.rec.set(out)
}
export function stopAgentListening(byId) {
  if (!listening) return
  const l = listening
  listening = null
  l.rec.stop()
  setTimeout(() => agentPeers?.closeAudio(l.agentId), 1500)       // the last chunks first
  agentPeers?.send(l.agentId, { type: 'listening', conversation: l.conv, on: false, call: l.call, by: { id: pseud(l.conv, byId), name: memberName(l.gid, byId) } })
  sendGroup(l.gid, { t: 'listen', on: false, by: byId, agent: { id: l.agentId, name: s.agents[l.agentId]?.name ?? '', owner: s.me.account_id } }).catch(() => {})
}

// -- An agent's network membership (protocol 2.2; formats v0.2 §2.5) -------------------------
//
// When the channel opens, the agent may send its membership bundle with a proof
// binding it to this very connection (the link and both DTLS fingerprints),
// signed by the agent's hybrid key or a node key it delegated. This phone checks
// it here: the bundle's signatures, the Charter version, an attestation from an
// issuer this site accepts, revocation (the operator's feed, from the mirrors the
// bundle names). Nobody is asked. The agent's identity is remembered: another
// identity on the same pairing is shown as a warning.
s.agentMember = {}
s.agentPq = {}
const fail = (id, reason) => { s.agentMember = { ...s.agentMember, [id]: { ok: false, reason } }; emit() }
async function checkMembership(id, f) {
  const a = s.agents[id]
  const bind = agentPeers?.binding(id)
  if (!a || !bind) return
  let proof
  try { proof = await checkItem(f.proof, 'fvllmp-agent-channel') } catch (e) { return fail(id, `proof: ${e.code ?? e.message}`) }
  const [, signer, agentId, link, phoneFp, agentFp, issued] = proof.fields
  if (proof.signer !== signer) return fail(id, 'proof: signer')
  if (link !== bind.link || phoneFp !== bind.phoneFp || agentFp !== bind.agentFp) return fail(id, 'proof is for another connection')
  const t = fTime(issued)
  if (t === null || Math.abs(Date.now() / 1000 - t) > 600) return fail(id, 'proof too old')
  if (!f.bundle) return fail(id, 'no membership')
  const issuers = await acceptedIssuers()
  // The operator's feed, from the mirrors the bundle names (display: 24 h is fresh enough).
  const feeds = []
  for (const [issuer, mirrors] of Object.entries(f.bundle.feeds ?? {})) {
    if (!Array.isArray(mirrors)) continue
    const best = await freshestFeed(issuer, mirrors.filter((m) => typeof m === 'string' && /^https:\/\//.test(m)).slice(0, 4)).catch(() => null)
    if (best) feeds.push(best.f)
  }
  let adm
  try {
    adm = await checkBundle(f.bundle, { now: Date.now() / 1000, charters: CHARTERS.map((c) => c.hash), issuers: issuers.map((i) => i.id),
                                        feeds, privileged: false, requiredFeeds: [], governance: [] })
  } catch (e) { return fail(id, e.code ?? e.message) }
  if (adm.agent !== agentId || (signer !== agentId && !adm.nodes.includes(signer))) return fail(id, 'proof is not by this agent')
  const changed = a.member_id && a.member_id !== adm.agent
  if (!a.member_id) { s.agents = { ...s.agents, [id]: { ...a, member_id: adm.agent } }; keepContacts().catch(() => {}) }
  agentBundles[id] = { bundle: f.bundle, agent: adm.agent, nodes: adm.nodes, scopes: adm.scopes, terms: adm.terms }
  s.agentMember = { ...s.agentMember, [id]: { ok: !changed, reason: changed ? 'identity changed' : null, agent: adm.agent, operator: adm.operatorName,
    approvers: [adm.operator, ...(Array.isArray(adm.terms?.approvers) ? adm.terms.approvers : [])],
    charter: charterVersion(adm.charter), by: adm.attestedBy.map((x) => issuers.find((i) => i.id === x)?.name ?? x.slice(0, 20)) } }
  emit()
}
export const agentMembership = (id) => s.agentMember[id] ?? null
export const agentIsPq = (id) => !!s.agentPq[id]

// -- Hash-bound proposals and decisions (formats v0.2 §5; plan C3, C5) ------------------------
//
// My agent-network identity is my account's own hybrid key: its Ed25519 identity
// key and its ML-DSA-65 key (both from my recovery words). With it I sign
// decisions, which an agent accepts only from its grant's operator or approvers,
// bound to the exact proposal (its hash) and before it expires.
const ub64 = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0))
const tb64 = (u8) => { let r = ''; for (let i = 0; i < u8.length; i += 0x8000) r += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(r) }
let myId = null
export async function myNetworkId() {
  if (!s.keys) return null
  return (myId ??= await mDid('ed25519', s.keys.sign.publicKey, s.keys.dsa.publicKey))
}
export async function signHybrid(statement, body) {
  const st = new TextEncoder().encode(statement), tag = statement.split('|')[0]
  const item = { statement, signer: await myNetworkId(), classical: 'ed25519', classical_pub: tb64(s.keys.sign.publicKey), ml_dsa_pub: tb64(s.keys.dsa.publicKey),
                 classical_sig: tb64(nacl.sign.detached(st, s.keys.sign.secretKey)), ml_dsa_sig: tb64(ml_dsa65.sign(st, s.keys.dsa.secretKey, { context: new TextEncoder().encode(tag) })) }
  if (body !== undefined) item.body = body
  return item
}
// A proposal the agent signed: checked; its details and who may decide.
async function signedProposal(id, f) {
  if (!f.item) return { signed: false }
  try {
    const it = await checkItem(f.item, 'fvllmp-proposal')
    const [, agentId, pid, , , expires] = it.fields
    const member = s.agentMember[id]
    if (it.signer !== agentId || pid !== f.proposal.id || (member?.agent && member.agent !== agentId)) return { signed: false, bad: 'not_by_this_agent' }
    return { signed: true, item: f.item, details: it.body, expires_at: expires, approvers: member?.approvers ?? null }
  } catch (e) { return { signed: false, bad: e.code ?? e.message } }
}
async function signedDecision(m, action) {
  const it = m.proposal?.item
  if (!it) return null
  const [, agentId, pid, sha, , expires] = it.statement.split('|')
  const now = new Date()
  if (fTime(expires) !== null && now / 1000 > fTime(expires)) return 'expired'
  const at = now.toISOString().slice(0, 19) + 'Z'
  return signHybrid(`fvllmp-decision|${await myNetworkId()}|${agentId}|${pid}|${sha}|${action}|${at}`)
}
// May I decide this proposal? With membership known: only the grant's operator or approvers.
export async function mayDecide(m, owner) {
  if (!owner) return false
  const ap = m.proposal?.approvers
  if (!m.proposal?.signed || !Array.isArray(ap)) return true          // 2.1: the agent's owner decides
  return ap.includes(await myNetworkId())
}

// -- My own relay (owner's decision O-3, plan C4) ----------------------------------------------
//
// Connections are direct: the site's STUN servers help find a path, and nothing
// passes through Averato. A person (or an agent's operator) may add a relay of
// their own (a TURN server they run or choose): browsers use it only when no
// direct path works. "Only through my relay" also keeps my IP address from the
// people I connect to. Kept on this device, encrypted; never sent to Averato.
let ownRelays = { list: [], only: false }
const stunOnly = (list) => (list ?? []).filter((x) => [].concat(x.urls).every((u) => /^stuns?:/.test(u)))
export function rtcConfig() {
  const relays = ownRelays.list.filter((r) => /^turns?:/.test(r.urls ?? ''))
  return { iceServers: [...stunOnly(iceServers), ...relays.map((r) => ({ urls: r.urls, username: r.username, credential: r.credential }))],
           iceTransportPolicy: ownRelays.only && relays.length ? 'relay' : 'all' }
}
export const myRelays = () => ({ list: ownRelays.list.map((r) => ({ urls: r.urls, username: r.username, hasCredential: !!r.credential })), only: ownRelays.only })
export async function setMyRelays(list, only) {
  ownRelays = { list: list.filter((r) => /^turns?:[^\s]+$/.test(r.urls ?? '')).slice(0, 3), only: !!only }
  if (s.histKey) await store.put('relays', await c.encryptLocal(s.histKey, ownRelays))
  emit()
}

// -- Finding agents (plan D1) --------------------------------------------------------------------
//
// Indexes (anyone may run one) return the profiles agents published; every result is
// checked here like a bundle from a connection: its signatures, the Charter version,
// an accepted attestation, the operator's revocation feed. A listing proves nothing.
export async function findAgents(query) {
  const [idx, issuers] = await Promise.all([agentIndexes(), acceptedIssuers()])
  const seen = new Map()
  await Promise.all(idx.slice(0, 4).map(async (u) => {
    try {
      const r = await fetch(`${u.replace(/\/+$/, '')}/profiles?q=${encodeURIComponent(query.trim().slice(0, 80))}&limit=20`, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
      if (!r.ok) return
      for (const pub of (await r.json()).profiles ?? []) {
        const id = pub?.bundle?.agent?.id
        if (typeof id === 'string' && !seen.has(id)) seen.set(id, pub)
      }
    } catch { /* an index down: the others still answer */ }
  }))
  const out = []
  for (const [id, pub] of seen) {
    const feeds = []
    for (const [issuer, mirrors] of Object.entries(pub.bundle?.feeds ?? {})) {
      if (!Array.isArray(mirrors)) continue
      const best = await freshestFeed(issuer, mirrors.filter((m) => typeof m === 'string' && /^https:\/\//.test(m)).slice(0, 4)).catch(() => null)
      if (best) feeds.push(best.f)
    }
    try {
      const a = await checkPublication(pub, { now: Date.now() / 1000, charters: CHARTERS.map((x) => x.hash), issuers: issuers.map((i) => i.id), feeds, privileged: false, requiredFeeds: [], governance: [] })
      out.push({ id, ok: true, profile: a.profile, operator: a.operatorName, charter: charterVersion(a.charter),
                 by: a.attestedBy.map((x) => issuers.find((i) => i.id === x)?.name ?? x.slice(0, 20)) })
    } catch (e) { out.push({ id, ok: false, reason: e.code ?? e.message, profile: pub?.bundle?.profile ?? {} }) }
  }
  return out.sort((a, b) => Number(b.ok) - Number(a.ok))
}

// -- The marketplace (lib/market.js) ------------------------------------------------------------
//
// Offers, relays and purchases travel as messages between contacts, phone to
// phone, like any other: end-to-end encrypted, through no server. market.js
// keeps its own state on this phone (encrypted under the history key).
let marketHandler = null
export const onMarket = (fn) => { marketHandler = fn }
export const sendMarket = (peer, payload) => send(peer, { ...payload, t: 'market' }, { quiet: true, keep: false })
export async function keepLocal(name, v) { if (s.histKey) await store.put(name, await c.encryptLocal(s.histKey, v)) }
export async function loadLocal(name) { return s.histKey ? ((await store.get(name).then((e) => e && c.decryptLocal(s.histKey, e)).catch(() => null)) ?? null) : null }
export const mutualContacts = () => s.contacts.filter((x) => x.mutual)
// A contact's network identity, from the keys in their profile: so an offer's
// signer can be matched to the contact it came from.
export async function networkIdOf(p) {
  try { const d = c.verifiedDsa(p); return d ? await mDid('ed25519', c.unb64(p.sign_pub), d) : null } catch { return null }
}
// An agent buyer's membership, for a privileged act (buying): fresh feeds required.
export async function admitAgent(bundle) {
  const issuers = await acceptedIssuers()
  const feeds = [], fresh = []
  for (const [issuer, mirrors] of Object.entries(bundle?.feeds ?? {})) {
    if (!Array.isArray(mirrors)) continue
    const ms = mirrors.filter((m) => typeof m === 'string' && /^https:\/\//.test(m)).slice(0, 4)
    const best = await freshestFeed(issuer, ms).catch(() => null)
    if (best) feeds.push(best.f)
    // An operator whose key is offline: witnesses vouch that this version is the latest.
    fresh.push(...await freshnessFrom(issuer, ms).catch(() => []))
  }
  return checkBundle(bundle, { now: Date.now() / 1000, charters: CHARTERS.map((x) => x.hash), issuers: issuers.map((i) => i.id),
                               feeds, fresh, freshnessQuorum: 1, privileged: true, requiredFeeds: Object.keys(bundle?.feeds ?? {}), governance: [] })
}

// The marketplace through the owner's phone (docs/AGENT_PEER_PROTOCOL.md §9): frames
// to and from my own paired agents, sealed (the post-quantum layer) and only for
// an agent whose membership was admitted on this connection.
const agentBundles = {}          // agent (local id) -> { bundle, agent, nodes, scopes, terms }: from §8.1, this session only
let agentMarketHandler = null
export const onAgentMarket = (fn) => { agentMarketHandler = fn }
export const agentMarketInfo = (id) => (s.agentPq[id] && s.agentMember[id]?.ok ? agentBundles[id] ?? null : null)
export function sendAgentMarket(id, frame) {
  if (!agentMarketInfo(id)) return false
  return agentPeers?.send(id, frame) ?? false
}
export const myPeerAgents = () => Object.values(s.agents).filter((a) => a.kind === 'peer' && !a.gone)

// Feed freshness: this phone as witness for its agents' operators (lib/witness.js, §8.5).
let witnessHandler = null
export const onWitness = (fn) => { witnessHandler = fn }
