// The data channel to an agent on a person's own computer
// (docs/AGENT_PEER_PROTOCOL.md): the phone makes the offer, both prove their
// DTLS fingerprint with the pairing secret, one ordered channel 'agent'.
// 2.2: a post-quantum layer on top (lib/agentpq.js): the phone sends pq.hello
// when the channel opens and waits up to 3 s for pq.ct; from then on every frame,
// both ways and on the audio channel too, is sealed. An agent that doesn't answer
// (before 2.2) keeps working over DTLS alone; the chat says so.
import * as c from './crypto.js'
import * as pq from './agentpq.js'

const PQ_WAIT_MS = 3000

export function createAgentPeers({ signal, keyOf, iceServers, policy = () => 'all', onOpen, onFrame, onDown, onPq = () => {} }) {
  const peers = new Map()           // agent id -> { pc, dc, link, pending, started, pq, outq, keys, audio }
  const isOpen = (id) => peers.get(id)?.dc?.readyState === 'open'

  function drop(id) {
    const x = peers.get(id)
    if (!x) return
    peers.delete(id)
    clearTimeout(x.pqTimer)
    try { x.dc?.close() } catch { /* closed */ }
    try { x.pc.close() } catch { /* closed */ }
    onDown(id)
  }

  // Frames go out in order: sealing is async, so one chain per peer.
  const ship = (x, dc, obj, keys) => {
    x.chain = (x.chain ?? Promise.resolve()).then(async () => {
      if (dc.readyState !== 'open') return
      dc.send(JSON.stringify(keys ? await keys.seal(obj) : obj))
    }).catch(() => {})
  }

  const fps = (x) => ({ phoneFp: c.sdpFingerprint(x.pc.localDescription?.sdp), agentFp: c.sdpFingerprint(x.pc.remoteDescription?.sdp) })

  function settle(id, x, on) {
    clearTimeout(x.pqTimer)
    x.pq = on ? 'on' : 'off'
    for (const obj of x.outq.splice(0)) ship(x, x.dc, obj, x.keys)
    onPq(id, on)
    onOpen(id)
  }

  // Offer a channel (the agent is at our meeting ID, or said hello).
  // fresh: the agent has just (re)joined or said hello: an older channel may be
  // dead without our knowing (its computer went away), so start anew.
  async function connect(id, fresh = false) {
    const old = peers.get(id)
    if (old && Date.now() - old.started < 5000) return
    if (old && !fresh && (isOpen(id) || Date.now() - old.started < 15000)) return
    if (old) drop(id)
    const k = keyOf(id)
    if (!k) return
    const link = crypto.randomUUID()
    const pc = new RTCPeerConnection({ iceServers: iceServers(), iceTransportPolicy: policy() })
    const x = { pc, dc: null, link, pending: [], started: Date.now(), pq: 'waiting', outq: [], keys: null, audioKeys: null, inChain: Promise.resolve() }
    peers.set(id, x)
    pc.onicecandidate = (e) => e.candidate && signal(id, { type: 'agent.ice', link, candidate: e.candidate.toJSON() })
    pc.onconnectionstatechange = () => { if (peers.get(id) === x && ['failed', 'closed'].includes(pc.connectionState)) drop(id) }
    const dc = pc.createDataChannel('agent', { ordered: true })
    x.dc = dc
    dc.onopen = () => {
      const h = pq.hello()
      x.pqSecret = h.secretKey
      dc.send(JSON.stringify(h.frame))
      x.pqTimer = setTimeout(() => { if (x.pq === 'waiting') settle(id, x, false) }, PQ_WAIT_MS)
    }
    dc.onclose = () => { if (peers.get(id) === x) drop(id) }
    dc.onmessage = (e) => {
      let m
      try { m = JSON.parse(e.data) } catch { return }
      if (!m || typeof m !== 'object') return
      // In order: opening a sealed frame is async.
      x.inChain = x.inChain.then(async () => {
        if (m.type === 'pq.ct' && x.pq === 'waiting' && typeof m.ct === 'string') {
          const shared = pq.sharedFromCt(x.pqSecret, m.ct)
          x.pqSecret = null
          const base = { shared, K: keyOf(id), link, ...fps(x), me: 'phone' }
          x.keys = await pq.channelKeys({ ...base, channel: 'agent' })
          x.audioKeys = await pq.channelKeys({ ...base, channel: 'audio' })
          settle(id, x, true)
          return
        }
        if (m.type === 'pq') {
          if (!x.keys) return
          let inner
          try { inner = await x.keys.open(m) } catch { drop(id); return }       // tampered, replayed or reordered: the channel is dropped
          if (inner && typeof inner === 'object') onFrame(id, inner)
          return
        }
        // Plain frames: only before the layer is on (the agent's card and membership may come first).
        if (x.pq !== 'on') onFrame(id, m)
      }).catch(() => {})
    }
    await pc.setLocalDescription(await pc.createOffer())
    const sdp = pc.localDescription.sdp
    signal(id, { type: 'agent.offer', link, sdp, auth: c.agentAuth(k, 'phone', link, sdp) })
  }

  async function onSignal(id, p) {
    if (p.type === 'agent.hello') { connect(id, true).catch(() => {}); return }
    const x = peers.get(id)
    if (!x || p.link !== x.link) return
    if (p.type === 'agent.answer' && typeof p.sdp === 'string') {
      // The agent's proof of its fingerprint: else someone is in between.
      if (x.pc.signalingState !== 'have-local-offer' || p.auth !== c.agentAuth(keyOf(id), 'agent', x.link, p.sdp)) { drop(id); return }
      await x.pc.setRemoteDescription({ type: 'answer', sdp: p.sdp })
      for (const cand of x.pending.splice(0)) await x.pc.addIceCandidate(cand).catch(() => {})
    } else if (p.type === 'agent.ice' && p.candidate) {
      if (x.pc.remoteDescription) await x.pc.addIceCandidate(p.candidate).catch(() => {})
      else x.pending.push(p.candidate)
    } else if (p.type === 'agent.close') drop(id)
  }

  const send = (id, obj) => {
    const x = peers.get(id)
    if (x?.dc?.readyState !== 'open') return false
    if (x.pq === 'waiting') x.outq.push(obj)
    else ship(x, x.dc, obj, x.keys)
    return true
  }
  const closeAll = () => { for (const id of [...peers.keys()]) drop(id) }
  // The channel's identity, for the agent's membership proof: link and both fingerprints.
  const binding = (id) => { const x = peers.get(id); return x ? { link: x.link, ...fps(x) } : null }
  const isPq = (id) => peers.get(id)?.pq === 'on'

  // The call's audio while the agent listens (version 2.1): a second channel,
  // 'audio', on the same connection (no renegotiation: the SCTP association
  // is there already). Sealed too when the layer is on (its own keys and counter).
  function openAudio(id) {
    const x = peers.get(id)
    if (!x || x.dc?.readyState !== 'open') return false
    if (x.audio && ['connecting', 'open'].includes(x.audio.readyState)) return true
    x.audio = x.pc.createDataChannel('audio', { ordered: true })
    x.audioQueue = []
    x.audioChain = Promise.resolve()
    x.audio.onopen = () => { for (const m of x.audioQueue.splice(0)) shipAudio(x, m) }
    return true
  }
  const shipAudio = (x, obj) => {
    x.audioChain = x.audioChain.then(async () => {
      if (x.audio?.readyState !== 'open') return
      x.audio.send(JSON.stringify(x.audioKeys ? await x.audioKeys.seal(obj) : obj))
    }).catch(() => {})
  }
  function sendAudio(id, obj) {
    const x = peers.get(id)
    if (!x?.audio) return false
    if (x.audio.readyState === 'open') {
      // A slow link: drop rather than buffer without end (about 1 MB queued).
      if (x.audio.bufferedAmount > 1 << 20) return false
      shipAudio(x, obj)
    } else if (x.audio.readyState === 'connecting') x.audioQueue.push(obj)
    else return false
    return true
  }
  function closeAudio(id) { const x = peers.get(id); if (x?.audio) { try { x.audio.close() } catch { /* closed */ } x.audio = null } }
  return { connect, onSignal, send, isOpen, isPq, binding, drop, closeAll, openAudio, sendAudio, closeAudio }
}
