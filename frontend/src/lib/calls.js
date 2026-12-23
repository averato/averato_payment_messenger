// Calls: WebRTC directly between the two browsers. Media is DTLS-SRTP,
// encrypted end to end, and never passes through our servers: the server
// only relays the setup between two contacts, and our STUN server only tells
// each phone its public address. There is no relay (TURN), so phones that
// cannot reach each other directly (some mobile networks, strict company
// Wi-Fi) do not connect, and the app says so on both sides. Both sides see
// the encryption's fingerprints, to compare aloud.
//
// Post-quantum layer: the caller puts a fresh ML-KEM-768 encapsulation for
// the callee's (signed) key into the offer; with X25519 both phones derive
// the call's keys, and every audio/video frame is encrypted with AES-256-GCM
// before WebRTC sends it (lib/frame-crypto.js), on top of DTLS-SRTP. Both
// browsers must support WebRTC Encoded Transform (RTCRtpScriptTransform, or
// Chrome's Insertable Streams); otherwise the call is DTLS-SRTP only, and
// the screen says so.
import { api } from './api.js'
import * as c from './crypto.js'
import { frameTransform } from './frame-crypto.js'
import * as session from './session.js'

// Chrome: Insertable Streams (createEncodedStreams), the route production
// messengers use there (its RTCRtpScriptTransform did not apply on received
// frames in our test). Safari and Firefox: RTCRtpScriptTransform in a worker.
const STREAMS = typeof RTCRtpSender !== 'undefined' && 'createEncodedStreams' in RTCRtpSender.prototype
const SCRIPT = !STREAMS && typeof RTCRtpScriptTransform !== 'undefined'
export const pqMediaSupported = SCRIPT || STREAMS
let worker = null
let layers = []             // each sender's / receiver's frame layer: { direction, kind, set(mode, rawKey) }
let mediaKeys = null        // { send: {audio, video}, recv: {audio, video} } once both sides agree

let st = { phase: 'idle' }          // idle | calling | ringing | connected
let pc = null
let local = null
let remote = null
let pendingIce = []
let offer = null
let directTimer = null
let pendingKeys = null      // the caller's keys, used once the callee agrees
const DIRECT_WAIT_MS = 25000        // no direct path by then: it will not come
const listeners = new Set()

export const subscribe = (fn) => { listeners.add(fn); fn(st); return () => listeners.delete(fn) }
// A call keeps the app unlocked: nobody taps the screen while they talk.
session.keepAwakeWhile(() => st.phase !== 'idle')
const set = (p) => { st = { ...st, ...p }; listeners.forEach((fn) => fn(st)) }
export const streams = () => ({ local, remote })
// The call's statistics (frames sent, received, decoded), for diagnosis.
export const stats = async () => (pc ? [...(await pc.getStats()).values()] : [])
globalThis.__averatoCallStats = stats

// The frame layer's counters per track and direction, for diagnosis.
export async function layerStats() {
  let byId = {}
  if (SCRIPT && worker) {
    byId = await new Promise((resolve) => {
      const on = (e) => { if (e.data?.type === 'stats') { worker.removeEventListener('message', on); resolve(e.data.stats) } }
      worker.addEventListener('message', on)
      worker.postMessage({ type: 'stats' })
    })
  }
  return layers.map((l) => ({ direction: l.direction, kind: l.kind, ...(l.state?.count ?? byId[l.id] ?? {}) }))
}
globalThis.__averatoLayerStats = layerStats

const fingerprint = (sdp) => (/a=fingerprint:\S+ ([0-9A-F:]+)/i.exec(sdp ?? '')?.[1] ?? '').replace(/:/g, '').slice(0, 16).match(/.{4}/g)?.join(' ') ?? ''

async function peer(peerId, callId) {
  // The site's STUN only (no Averato relay), plus my own relay if I set one (session.rtcConfig).
  const config = session.rtcConfig()
  if (STREAMS) config.encodedInsertableStreams = true          // Chrome: frames through our layer
  pc = new RTCPeerConnection(config)
  remote = new MediaStream()
  pc.ontrack = (e) => {
    layer(e.receiver, 'recv', e.track.kind)
    e.streams[0]?.getTracks().forEach((t) => remote.addTrack(t))
    set({ remoteReady: true })
  }
  pc.onicecandidate = (e) => e.candidate && session.signal(peerId, { type: 'call.ice', call_id: callId, candidate: e.candidate.toJSON() })
  pc.onconnectionstatechange = () => {
    if (pc?.connectionState === 'connected') { clearTimeout(directTimer); set({ phase: 'connected', since: st.since ?? Date.now() }) }
    if (pc?.connectionState === 'failed') noDirectPath()
    if (pc?.connectionState === 'closed') end(false)
  }
}

async function media(video) {
  local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { facingMode: 'user' } : false })
  local.getTracks().forEach((t) => layer(pc.addTrack(t, local), 'send', t.kind))
}

// The frame layer on a sender or receiver: passes frames through until both
// phones agree, then encrypts (send) or decrypts (recv) them.
function layer(senderOrReceiver, direction, kind) {
  if (!pqMediaSupported) return
  let l
  if (SCRIPT) {
    worker ??= new Worker(new URL('./e2ee-worker.js', import.meta.url), { type: 'module' })
    const id = crypto.randomUUID()
    senderOrReceiver.transform = new RTCRtpScriptTransform(worker, { id, direction })
    l = { id, direction, kind, set: (mode, rawKey) => worker.postMessage({ id, mode, rawKey }) }
  } else {
    const state = { mode: 'pass', key: null }
    const { readable, writable } = senderOrReceiver.createEncodedStreams()
    readable.pipeThrough(frameTransform(state, direction)).pipeTo(writable).catch(() => {})
    l = { direction, kind, state, set: async (mode, rawKey) => {
      if (rawKey) state.key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt', 'decrypt'])
      state.mode = mode
    } }
  }
  layers.push(l)
  if (mediaKeys) l.set('pq', mediaKeys[l.direction][l.kind])
}

// Both phones agreed: every frame from now on through the post-quantum layer.
function pqOn(keys) {
  mediaKeys = keys
  for (const l of layers) l.set('pq', keys[l.direction][l.kind])
  set({ pqMedia: true })
}

export async function call(peerId, video = false) {
  if (st.phase !== 'idle') return
  const callId = crypto.randomUUID()
  set({ phase: 'calling', peer: peerId, call_id: callId, video, muted: false, remoteReady: false, error: null, pqMedia: false })
  try {
    await peer(peerId, callId)
    await media(video)
    const callee = session.snapshot().profiles[peerId]
    pendingKeys = pqMediaSupported && callee ? await c.callerKeys(session.keys(), callee, callId).catch(() => null) : null
    const o = await pc.createOffer()
    await pc.setLocalDescription(o)
    session.signal(peerId, { type: 'call.offer', call_id: callId, sdp: o.sdp, video,
                             ...(pendingKeys ? { kem_ct: pendingKeys.kem_ct, pq_media: true } : {}) })
    set({ localFp: fingerprint(o.sdp) })
  } catch (e) {
    cleanup({ error: e.name === 'NotAllowedError' ? 'microphone_denied' : e.message })
  }
}

export async function accept() {
  if (st.phase !== 'ringing' || !offer) return
  try {
    await peer(st.peer, st.call_id)
    await media(st.video)
    // The post-quantum layer, when the caller offered it and this browser can.
    const caller = session.snapshot().profiles[st.peer]
    const keys = offer.pq_media && offer.kem_ct && pqMediaSupported && caller
      ? await c.calleeKeys(session.keys(), caller, st.call_id, offer.kem_ct).catch(() => null) : null
    if (keys) pqOn(keys)
    await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp })
    await flushIce()
    const a = await pc.createAnswer()
    await pc.setLocalDescription(a)
    session.signal(st.peer, { type: 'call.answer', call_id: st.call_id, sdp: a.sdp, pq_media: !!keys })
    // The connection may already be up (it can complete while we answer).
    set({ phase: pc.connectionState === 'connected' ? 'connected' : 'connecting', localFp: fingerprint(a.sdp), remoteFp: fingerprint(offer.sdp) })
    if (pc.connectionState !== 'connected') waitForDirect()
  } catch (e) {
    end(true)
    set({ error: e.name === 'NotAllowedError' ? 'microphone_denied' : e.message })
  }
}

// The two phones could not reach each other directly: end it on both sides.
function noDirectPath() {
  if (st.peer && st.phase !== 'idle') session.signal(st.peer, { type: 'call.end', call_id: st.call_id, reason: 'no_direct_path' })
  cleanup({ error: 'no_direct_path' })
}

// Once both sides have the setup, a direct path comes within seconds, or not at all.
function waitForDirect() {
  clearTimeout(directTimer)
  directTimer = setTimeout(() => { if (pc && pc.connectionState !== 'connected') noDirectPath() }, DIRECT_WAIT_MS)
}

export function end(tell = true) {
  if (tell && st.peer && st.phase !== 'idle') session.signal(st.peer, { type: 'call.end', call_id: st.call_id })
  cleanup()
}

export function mute() {
  local?.getAudioTracks().forEach((t) => { t.enabled = st.muted })
  set({ muted: !st.muted })
}

function cleanup(extra = {}) {
  clearTimeout(directTimer)
  clearTimeout(ringTimer)
  local?.getTracks().forEach((t) => t.stop())
  pc?.close()
  pc = null; local = null; remote = null; pendingIce = []; offer = null
  layers = []; mediaKeys = null; pendingKeys = null
  st = { phase: 'idle', ...extra }
  listeners.forEach((fn) => fn(st))
}

async function flushIce() {
  for (const c of pendingIce) await pc.addIceCandidate(c).catch(() => {})
  pendingIce = []
}

// The setup from the other side (session's live connection).
let ringTimer = null
const RING_MS = 45000

session.onSignal(async (m) => {
  // Their app is closed: the server rings their phone and holds the call.
  if (m.type === 'ringing') {
    if (m.call_id === st.call_id && st.phase === 'calling' && !st.ringingPhone) {
      set({ ringingPhone: true })
      clearTimeout(ringTimer)
      ringTimer = setTimeout(() => { if (st.phase === 'calling') { end(true); set({ error: 'no_answer' }) } }, RING_MS)
    }
    return
  }
  if (m.type === 'error') {
    if (m.call_id === st.call_id) cleanup({ error: m.error })
    return
  }
  const p = m.payload
  if (p.type === 'call.offer') {
    if (st.phase !== 'idle') { session.signal(m.from, { type: 'call.busy', call_id: p.call_id }); return }
    offer = p
    set({ phase: 'ringing', peer: m.from, call_id: p.call_id, video: !!p.video, muted: false, remoteReady: false, error: null, pqMedia: false })
    return
  }
  if (p.call_id !== st.call_id || m.from !== st.peer) return
  if (p.type === 'call.answer' && pc) {
    if (p.pq_media && pendingKeys) pqOn({ send: pendingKeys.send, recv: pendingKeys.recv })
    await pc.setRemoteDescription({ type: 'answer', sdp: p.sdp })
    await flushIce()
    // The connection may already be up (it can complete during the steps above).
    set({ ...(pc.connectionState === 'connected' ? {} : { phase: 'connecting' }), remoteFp: fingerprint(p.sdp) })
    if (pc.connectionState !== 'connected') waitForDirect()
  } else if (p.type === 'call.ice') {
    if (pc?.remoteDescription) await pc.addIceCandidate(p.candidate).catch(() => {})
    else pendingIce.push(p.candidate)
  } else if (p.type === 'call.end') cleanup(p.reason === 'no_direct_path' ? { error: 'no_direct_path' } : {})
  else if (p.type === 'call.busy') cleanup({ error: 'busy' })
})
