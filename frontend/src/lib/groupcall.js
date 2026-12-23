// Group calls (up to 4 people): each participant connects directly to each
// other one (a mesh; STUN only, no relay), audio and video encrypted by
// DTLS-SRTP between each pair. The setup goes through the group's own
// meeting ID (lib/session.js); each offer and answer is signed by the
// member (Ed25519, over the call, both people and the DTLS fingerprint), so
// only a member of the group can take part, and nobody can sit in between.
// The one with the smaller account id makes the offer for each pair.
import * as session from './session.js'

export const MAX = 4
let st = { phase: 'idle' }          // idle | ringing | in
const peers = new Map()             // account -> { pc, remote: MediaStream, pending: [], state }
let local = null
let ringTimer = null
const listeners = new Set()
export const subscribe = (fn) => { listeners.add(fn); fn(st); return () => listeners.delete(fn) }
// A group call keeps the app unlocked.
session.keepAwakeWhile(() => st.phase !== 'idle')
const set = (p) => {
  st = { ...st, ...p, peers: [...peers.entries()].map(([id, x]) => ({ id, state: x.state })) }
  listeners.forEach((fn) => fn(st))
  feedAgent()
}
export const streams = () => ({ local, remote: Object.fromEntries([...peers.entries()].map(([id, x]) => [id, x.remote])) })

const fp = (sdp) => (/a=fingerprint:\S+ ([0-9A-F:]+)/i.exec(sdp ?? '')?.[1] ?? '')
const text = (gid, callId, from, to, sdp) => `apm-gcall|${gid}|${callId}|${from}|${to}|${fp(sdp)}`

async function media(video) {
  local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { facingMode: 'user', width: 640, height: 480 } : false })
}

function connection(id) {
  const pc = new RTCPeerConnection(session.rtcConfig())
  const x = { pc, remote: new MediaStream(), pending: [], state: 'connecting' }
  peers.set(id, x)
  local?.getTracks().forEach((t) => pc.addTrack(t, local))
  pc.ontrack = (e) => { x.remote.addTrack(e.track); set({}) }
  pc.onicecandidate = (e) => e.candidate && session.groupSignal(st.gid, { type: 'gcall.ice', call_id: st.call_id, candidate: e.candidate.toJSON() }, id)
  pc.onconnectionstatechange = () => {
    x.state = pc.connectionState
    if (['failed', 'closed'].includes(pc.connectionState)) drop(id)
    set({})
  }
  return x
}
function drop(id) { const x = peers.get(id); if (x) { try { x.pc.close() } catch { /* closed */ } peers.delete(id); set({}) } }

async function offerTo(id) {
  if (peers.has(id) || peers.size >= MAX - 1) return
  const x = connection(id)
  await x.pc.setLocalDescription(await x.pc.createOffer())
  const sdp = x.pc.localDescription.sdp
  session.groupSignal(st.gid, { type: 'gcall.offer', call_id: st.call_id, sdp, sig: session.signText(text(st.gid, st.call_id, session.meId(), id, sdp)) }, id)
}

// kiosk: a machine's screen calling its support group (lib/kiosk.js): its members see which machine
// calls, and the first to answer takes it (the others stop ringing).
export async function start(gid, video, kiosk = null) {
  if (st.phase !== 'idle') return
  const callId = crypto.randomUUID()
  await media(video)
  set({ phase: 'in', gid, call_id: callId, video, muted: false, by: session.meId(), error: null, kiosk })
  session.groupSignal(gid, { type: 'gcall.ring', call_id: callId, video, ...(kiosk ? { kiosk: String(kiosk).slice(0, 80) } : {}) })
}
export async function join() {
  if (st.phase !== 'ringing') return
  clearTimeout(ringTimer)
  try { await media(st.video) } catch { set({ phase: 'idle', error: 'microphone_denied' }); return }
  set({ phase: 'in' })
  session.groupSignal(st.gid, { type: 'gcall.join', call_id: st.call_id })
}
export function ignore() { clearTimeout(ringTimer); set({ phase: 'idle' }) }
export function leave() {
  if (st.listening?.owner === session.meId() || st.ask?.owner === session.meId()) stopListening()
  if (st.phase === 'in') session.groupSignal(st.gid, { type: 'gcall.leave', call_id: st.call_id })
  for (const id of [...peers.keys()]) drop(id)
  local?.getTracks().forEach((t) => t.stop()); local = null
  set({ phase: 'idle', listening: null, ask: null, refused: null })
}
// An agent listening to the call (docs/AGENT_PEER_PROTOCOL.md 2.1). The owner's
// decision O-2 (30 Nov 2026): EVERY participant opts in before the agent hears
// anything, and one "no" stops it. The agent's owner asks; each person in the
// call answers; the owner's phone opens the agent's audio only when everyone
// present has said yes. Someone who joins pauses it until they say yes too.
// Anyone can stop it at any time.
const me = () => session.meId()
const present = () => [me(), ...[...peers.entries()].filter(([, x]) => x.state === 'connected').map(([id]) => id)]
const everyoneAgreed = (answers) => present().every((id) => answers[id] === 'yes')

export function askListen() {
  if (st.phase !== 'in' || st.listening || st.ask) return 'busy'
  const x = session.myAgentsIn(st.gid)[0]
  if (!x) return 'no_agent'
  if (!session.agentIsOnline(x.id)) return 'agent_offline'
  const ask = { req: crypto.randomUUID(), agent: x.name, owner: me(), answers: { [me()]: 'yes' } }
  set({ ask, refused: null })
  session.groupSignal(st.gid, { type: 'gcall.listen', call_id: st.call_id, ask: true, req: ask.req, agent: x.name, owner: me(), answers: ask.answers })
  settle()
  return 'ok'
}
// My answer to the request on the screen.
export function answerListen(yes) {
  if (!st.ask) return
  const answer = yes ? 'yes' : 'no'
  session.groupSignal(st.gid, { type: 'gcall.listen', call_id: st.call_id, req: st.ask.req, answer })
  onAnswer(me(), st.ask.req, answer)
}
function onAnswer(from, req, answer) {
  if (!st.ask || st.ask.req !== req || !['yes', 'no'].includes(answer)) return
  if (answer === 'no') {
    // One "no": nobody's agent listens.
    if (st.listening?.owner === me()) session.stopAgentListening(from)
    set({ ask: null, listening: null, refused: { by: from, agent: st.ask.agent } })
    return
  }
  set({ ask: { ...st.ask, answers: { ...st.ask.answers, [from]: 'yes' } } })
  settle()
}
// The owner's phone: start when everyone present agreed; pause when someone present hasn't.
function settle() {
  if (st.phase !== 'in' || st.ask?.owner !== me()) return
  const agreed = everyoneAgreed(st.ask.answers)
  if (agreed && !st.listening) {
    const r = session.startAgentListening(st.gid, st.call_id)
    if (r !== 'ok') { set({ ask: null, refused: { by: null, agent: st.ask.agent, error: r } }); return }
    const listening = { agent: st.ask.agent, owner: me(), by: me() }
    session.groupSignal(st.gid, { type: 'gcall.listen', call_id: st.call_id, on: true, req: st.ask.req, agent: st.ask.agent, owner: me() })
    set({ listening })
  } else if (!agreed && st.listening) {
    // Someone new is in the call who hasn't agreed: the agent stops hearing, until they do.
    session.stopAgentListening(me())
    session.groupSignal(st.gid, { type: 'gcall.listen', call_id: st.call_id, on: false, paused: true, req: st.ask.req, by: me() })
    set({ listening: null })
    session.groupSignal(st.gid, { type: 'gcall.listen', call_id: st.call_id, ask: true, req: st.ask.req, agent: st.ask.agent, owner: me(), answers: st.ask.answers })
  }
}
// Anyone: stop it (and the request with it).
export function stopListening() {
  if (!st.listening && !st.ask) return
  session.groupSignal(st.gid, { type: 'gcall.listen', call_id: st.call_id, on: false, by: me() })
  if (st.listening?.owner === me()) session.stopAgentListening(me())
  set({ listening: null, ask: null })
}
// The owner's phone: who is in the call now, for the agent; only people who said yes.
function feedAgent() {
  if (st.phase !== 'in' || st.listening?.owner !== me()) return
  const answers = st.ask?.answers ?? {}
  const sources = { me: { stream: local, account: me() } }
  for (const [id, x] of peers) if (x.state === 'connected' && answers[id] === 'yes' && x.remote.getAudioTracks().length) sources[id] = { stream: x.remote, account: id }
  session.agentAudioSources(sources)
  if (!everyoneAgreed(answers)) queueMicrotask(settle)
}

export function mute() {
  const on = !st.muted
  local?.getAudioTracks().forEach((t) => { t.enabled = !on })
  set({ muted: on })
}

session.onGroupSignal(async (gid, from, p, mine) => {
  const me = session.meId()
  if (mine) {
    // My other device joined or started this call: stop ringing here.
    if (st.phase === 'ringing' && p.call_id === st.call_id && ['gcall.join', 'gcall.ring'].includes(p.type)) ignore()
    return
  }
  if (p.type === 'gcall.ring') {
    if (st.phase !== 'idle') return
    set({ phase: 'ringing', gid, call_id: p.call_id, video: !!p.video, by: from, muted: false, error: null,
          kiosk: typeof p.kiosk === 'string' ? p.kiosk.slice(0, 80) : null })
    ringTimer = setTimeout(() => { if (st.phase === 'ringing') set({ phase: 'idle' }) }, 45000)
    return
  }
  // A machine's call that a colleague answered: it is theirs; stop ringing here.
  if (st.phase === 'ringing' && st.kiosk && p.type === 'gcall.join' && p.call_id === st.call_id && from !== st.by) { ignore(); return }
  if (st.phase !== 'in' || st.gid !== gid || p.call_id !== st.call_id) return
  if (p.type === 'gcall.listen') {
    if (p.ask && typeof p.req === 'string' && typeof p.agent === 'string' && p.owner === from) {
      // The agent's owner asks (or asks again, after someone joined): my earlier answer stands.
      const answers = { ...(st.ask?.req === p.req ? st.ask.answers : {}), ...(typeof p.answers === 'object' && p.answers ? p.answers : {}), [from]: 'yes' }
      set({ ask: { req: p.req, agent: p.agent.slice(0, 60), owner: from, answers }, refused: null })
    } else if (typeof p.answer === 'string') onAnswer(from, p.req, p.answer)
    else if (p.on && typeof p.agent === 'string' && p.owner === from) set({ listening: { agent: p.agent.slice(0, 60), owner: from, by: from } })
    else if (!p.on) {
      if (st.listening?.owner === me) session.stopAgentListening(from)
      if (p.paused) set({ listening: null })
      else set({ listening: null, ask: null })
    }
    return
  }
  if (p.type === 'gcall.join') {
    // Someone joins while my agent listens or asks: they are asked too, and it waits for them.
    if (st.ask?.owner === me) session.groupSignal(gid, { type: 'gcall.listen', call_id: st.call_id, ask: true, req: st.ask.req, agent: st.ask.agent, owner: me, answers: st.ask.answers }, from)
    if (peers.size >= MAX - 1) return
    if (me < from) offerTo(from)
    else session.groupSignal(gid, { type: 'gcall.here', call_id: st.call_id }, from)
  } else if (p.type === 'gcall.here') {
    if (me < from) offerTo(from)
  } else if (p.type === 'gcall.offer') {
    if (peers.has(from) || peers.size >= MAX - 1) return
    if (!(await session.verifyMember(from, text(gid, p.call_id, from, me, p.sdp), p.sig))) return
    const x = connection(from)
    await x.pc.setRemoteDescription({ type: 'offer', sdp: p.sdp })
    for (const c of x.pending.splice(0)) await x.pc.addIceCandidate(c).catch(() => {})
    await x.pc.setLocalDescription(await x.pc.createAnswer())
    const sdp = x.pc.localDescription.sdp
    session.groupSignal(gid, { type: 'gcall.answer', call_id: st.call_id, sdp, sig: session.signText(text(gid, st.call_id, me, from, sdp)) }, from)
  } else if (p.type === 'gcall.answer') {
    const x = peers.get(from)
    if (!x || x.pc.signalingState !== 'have-local-offer') return
    if (!(await session.verifyMember(from, text(gid, p.call_id, from, me, p.sdp), p.sig))) { drop(from); return }
    await x.pc.setRemoteDescription({ type: 'answer', sdp: p.sdp })
    for (const c of x.pending.splice(0)) await x.pc.addIceCandidate(c).catch(() => {})
  } else if (p.type === 'gcall.ice') {
    const x = peers.get(from)
    if (!x) return
    if (x.pc.remoteDescription) await x.pc.addIceCandidate(p.candidate).catch(() => {})
    else x.pending.push(p.candidate)
  } else if (p.type === 'gcall.leave') {
    drop(from)
    // The owner of the agent left: it stops listening, and the request ends.
    if (st.listening?.owner === from || st.ask?.owner === from) set({ listening: null, ask: null })
    else settle()                 // one fewer to wait for
  }
})
