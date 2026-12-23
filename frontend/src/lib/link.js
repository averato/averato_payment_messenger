// Direct links to contacts, for messages: one WebRTC data channel per
// contact, phone to phone (STUN only, never a relay). Our server only passes
// the setup (link.* signals) between two mutual contacts' open apps and
// keeps nothing (apm_link). What travels on a link is already end-to-end
// encrypted by the post-quantum ratchet; DTLS around it is a second layer.
// The server could interfere with the setup, but not read or forge a
// message: the ratchet ties each one to the contact's verified keys.
//
// No offer clash: the contact with the smaller account id makes the offer;
// the other asks for one (link.want). A link idle for 5 minutes is closed.

const IDLE_MS = 5 * 60 * 1000
const SETUP_MS = 20000

export function createLinks({ me, signal, iceServers, policy = () => 'all', onFrame, onOpen, onDown }) {
  const links = new Map()           // peer -> { pc, dc, id, started, last, pending: [ice] }
  const offers = () => me()

  const isOpen = (peer) => links.get(peer)?.dc?.readyState === 'open'

  function send(peer, frame) {
    const l = links.get(peer)
    if (l?.dc?.readyState !== 'open') return false
    try { l.dc.send(JSON.stringify(frame)) } catch { return false }
    l.last = Date.now()
    return true
  }

  // Wanted (something to send, or the chat is open): set one up if there is none.
  function connect(peer) {
    const l = links.get(peer)
    if (l && (isOpen(peer) || Date.now() - l.started < SETUP_MS)) return
    if (offers() < peer) offer(peer).catch(() => drop(peer, 'failed'))
    else signal(peer, { type: 'link.want' })
  }

  function drop(peer, why) {
    const l = links.get(peer)
    if (!l) return
    links.delete(peer)
    try { l.dc?.close() } catch { /* closed */ }
    try { l.pc.close() } catch { /* closed */ }
    onDown(peer, why)
  }

  function setup(peer, id) {
    if (links.has(peer)) drop(peer, 'replaced')
    const pc = new RTCPeerConnection({ iceServers: iceServers(), iceTransportPolicy: policy(), bundlePolicy: 'max-bundle' })
    const l = { pc, dc: null, id, started: Date.now(), last: Date.now(), pending: [] }
    links.set(peer, l)
    pc.onicecandidate = (e) => { if (e.candidate) signal(peer, { type: 'link.ice', link_id: id, candidate: e.candidate.toJSON() }) }
    pc.onconnectionstatechange = () => {
      if (links.get(peer) === l && ['failed', 'closed'].includes(pc.connectionState)) drop(peer, pc.connectionState)
    }
    return l
  }

  function wire(peer, l, dc) {
    l.dc = dc
    dc.onopen = () => { l.last = Date.now(); onOpen(peer) }
    dc.onmessage = (e) => {
      l.last = Date.now()
      let f
      try { f = JSON.parse(e.data) } catch { return }
      if (f && typeof f === 'object') onFrame(peer, f)
    }
    dc.onclose = () => { if (links.get(peer) === l) drop(peer, 'closed') }
  }

  async function offer(peer) {
    const id = crypto.randomUUID()
    const l = setup(peer, id)
    wire(peer, l, l.pc.createDataChannel('messages', { ordered: true }))
    await l.pc.setLocalDescription(await l.pc.createOffer())
    signal(peer, { type: 'link.offer', link_id: id, sdp: l.pc.localDescription.sdp })
  }

  async function addPending(l) {
    for (const c of l.pending.splice(0)) await l.pc.addIceCandidate(c).catch(() => {})
  }

  async function onSignal(peer, p) {
    if (!p || typeof p.type !== 'string') return
    if (p.type === 'link.want') { if (offers() < peer) connect(peer); return }
    if (p.type === 'link.offer') {
      if (offers() < peer || typeof p.sdp !== 'string') return          // only the smaller id offers
      const l = setup(peer, p.link_id)
      l.pc.ondatachannel = (e) => wire(peer, l, e.channel)
      await l.pc.setRemoteDescription({ type: 'offer', sdp: p.sdp })
      await addPending(l)
      await l.pc.setLocalDescription(await l.pc.createAnswer())
      signal(peer, { type: 'link.answer', link_id: p.link_id, sdp: l.pc.localDescription.sdp })
      return
    }
    const l = links.get(peer)
    if (!l || l.id !== p.link_id) return
    if (p.type === 'link.answer' && typeof p.sdp === 'string') {
      if (l.pc.signalingState !== 'have-local-offer') return
      await l.pc.setRemoteDescription({ type: 'answer', sdp: p.sdp })
      await addPending(l)
    } else if (p.type === 'link.ice' && p.candidate) {
      if (l.pc.remoteDescription) await l.pc.addIceCandidate(p.candidate).catch(() => {})
      else l.pending.push(p.candidate)
    } else if (p.type === 'link.close') drop(peer, 'closed')
  }

  // The other phone is not online (the server said so): give up this setup.
  function offline(peer) {
    const l = links.get(peer)
    if (l && !isOpen(peer)) drop(peer, 'offline')
  }

  const sweep = setInterval(() => {
    const now = Date.now()
    for (const [peer, l] of links) {
      if (isOpen(peer) ? now - l.last > IDLE_MS : now - l.started > SETUP_MS * 3) drop(peer, 'idle')
    }
  }, 30000)

  function closeAll() {
    clearInterval(sweep)
    for (const peer of [...links.keys()]) drop(peer, 'closed')
  }

  // How much is still queued on the link (to send pieces of a file without flooding it).
  const buffered = (peer) => links.get(peer)?.dc?.bufferedAmount ?? Infinity

  return { send, connect, onSignal, offline, isOpen, closeAll, buffered }
}
