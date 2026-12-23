// A complete "agent on my own computer" (docs/AGENT_PEER_PROTOCOL.md), in
// browser JavaScript: pairing code, IDs, the meeting point, the data channel
// with the fingerprint check, and the messages. The messenger's tests run it
// in a page (startAgent); a Go or Rust companion does the same steps.
// Its "agent" repeats what it is told, and answers again a few seconds later.
// Version 2.1 (groups and calls): in a group it answers when its name is in
// the message; "propose" gets a proposal, a decision is confirmed; while it
// listens it counts each speaker's audio, and says what it heard when it stops.
/* eslint-disable no-undef */
// 2.2 (optional): `pq` = { answer(ek) -> {frame, sharedSecret}, channelKeys({...}) } and
// `membership` = { bundle, sign(statement) -> signed item }; without them it speaks 2.1.
// `market` (2.3 §9) = { kit (simCrypto.market), chainKey (Ed25519 keypair), buy: quantity }: it signs
// its account's text and its escrow steps with its own chain key, buys `buy` of the first offer
// it's given, and, once held, says it arrived and approves the release.
// `witness' (§8.5) = { delegation, mirrors }: handed to the phone once the channel is sealed.
async function startAgent({ code, rvUrl, iceServers = [], name = 'echo', title = 'Echo on my computer', pq = null, membership = null, market = null, witness = null }) {
  const te = new TextEncoder()
  // 1. The pairing code -> K (16 bytes).
  const b32 = code.replace(/^\s*AV2[-\s]*/i, '').replace(/[-\s]/g, '').toUpperCase()
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0, val = 0
  const K = []
  for (const ch of b32) { val = (val << 5) | A.indexOf(ch); bits += 5; if (bits >= 8) { K.push((val >> (bits - 8)) & 255); bits -= 8 } }
  const key = await crypto.subtle.importKey('raw', new Uint8Array(K.slice(0, 16)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const hmac = async (text) => new Uint8Array(await crypto.subtle.sign('HMAC', key, te.encode(text)))
  // 2. IDs.
  const tag = async (text) => b64u((await hmac(text)).slice(0, 18))
  const day = (t) => new Date(t).toISOString().slice(0, 10)
  const days = () => { const n = Date.now(), h = new Date(n).getUTCHours(), d = [day(n)]; if (h === 0) d.push(day(n - 864e5)); if (h === 23) d.push(day(n + 864e5)); return d }
  const meet = async () => Promise.all(days().map((d) => tag(`apm-meet|${d}`)))
  const today = async () => tag(`apm-meet|${day(Date.now())}`)
  const fp = (sdp) => (/a=fingerprint:sha-256 ([0-9A-F:]+)/i.exec(sdp) ?? [])[1]?.toUpperCase() ?? ''
  const auth = async (role, link, sdp) => b64u(await hmac(`apm-agent|dtls|${role}|${link}|${fp(sdp)}`))

  // The agent's memory: replies per conversation, messages seen.
  const convs = new Map()
  const conv = (id) => { if (!convs.has(id)) convs.set(id, { seen: new Set(), replies: [] }); return convs.get(id) }
  const state = { log: [], channel: null, ws: null, members: {}, audio: {}, listening: {}, pq: false, kInfo: null, proposals: {} }
  const log = (x) => state.log.push(x)

  // 3. The meeting point.
  const ws = new WebSocket(rvUrl)
  state.ws = ws
  const signal = async (payload) => ws.send(JSON.stringify({ type: 'signal', token: await today(), payload }))
  let pc = null, link = null, pending = []
  ws.onopen = async () => {
    ws.send(JSON.stringify({ type: 'join', tokens: await meet() }))
    signal({ type: 'agent.hello' })
    log('joined')
  }
  setInterval(() => ws.readyState === 1 && ws.send('ping'), 25000)
  ws.onmessage = async (e) => {
    if (e.data === 'pong') return
    const m = JSON.parse(e.data)
    if (m.type === 'here') signal({ type: 'agent.hello' })
    if (m.type !== 'signal') return
    const p = m.payload
    // 4. The phone's offer: check its auth, answer with ours.
    if (p.type === 'agent.offer') {
      if (p.auth !== await auth('phone', p.link, p.sdp)) { log('bad auth on the offer'); return }
      try { pc?.close() } catch { /* closed */ }
      link = p.link
      pc = new RTCPeerConnection({ iceServers })
      pc.onicecandidate = (ev) => ev.candidate && signal({ type: 'agent.ice', link, candidate: ev.candidate.toJSON() })
      pc.ondatachannel = (ev) => (ev.channel.label === 'audio' ? hear(ev.channel) : wire(ev.channel))
      state.bind = { link, phoneFp: fp(p.sdp), K: new Uint8Array(K.slice(0, 16)) }
      await pc.setRemoteDescription({ type: 'offer', sdp: p.sdp })
      for (const c of pending.splice(0)) await pc.addIceCandidate(c).catch(() => {})
      await pc.setLocalDescription(await pc.createAnswer())
      state.bind.agentFp = fp(pc.localDescription.sdp)
      signal({ type: 'agent.answer', link, sdp: pc.localDescription.sdp, auth: await auth('agent', link, pc.localDescription.sdp) })
      log('answered')
    } else if (p.type === 'agent.ice' && p.link === link) {
      if (pc?.remoteDescription) await pc.addIceCandidate(p.candidate).catch(() => {}); else pending.push(p.candidate)
    } else if (p.type === 'agent.close' && p.link === link) { try { pc?.close() } catch { /* closed */ } }
  }

  // 5. The messages.
  function wire(dc) {
    state.channel = dc
    let keys = null, chain = Promise.resolve(), inChain = Promise.resolve()
    // In order; sealed once the post-quantum layer is on (2.2).
    const send = (o) => { chain = chain.then(async () => { if (dc.readyState === 'open') dc.send(JSON.stringify(keys ? await keys.seal(o) : o)) }) }
    state.send = send                 // for the market frames (onMarket, below)
    const membershipFrame = async () => {
      const b = state.bind
      const st = `fvllmp-agent-channel|${membership.bundle.agent.id}|${membership.bundle.agent.id}|${b.link}|${b.phoneFp}|${b.agentFp}|${new Date().toISOString().slice(0, 19)}Z`
      return { type: 'membership', bundle: membership.bundle, proof: await membership.sign(st) }
    }
    const reply = (c, conversation, text) => {
      const r = { id: `r-${crypto.randomUUID()}`, text, at: new Date().toISOString() }
      c.replies.push(r)
      send({ type: 'reply', conversation, reply: r, cursor: r.id })
      return r
    }
    dc.onopen = async () => {
      send({ type: 'agent', name, title, description: 'An example agent on its own computer.', provider: 'Averato example' })
      if (membership) send(await membershipFrame())
      log('channel open')
    }
    dc.onmessage = (e) => { inChain = inChain.then(() => onMsg(e)).catch((x) => log(`error: ${x.message}`)) }
    const onMsg = async (e) => {
      let m
      try { m = JSON.parse(e.data) } catch { return }
      if (m.type === 'pq.hello' && pq) {
        const { frame, sharedSecret } = pq.answer(m.ek)
        dc.send(JSON.stringify(frame))                         // plain: the phone needs it to derive the keys
        const base = { shared: sharedSecret, K: state.bind.K, link: state.bind.link, phoneFp: state.bind.phoneFp, agentFp: state.bind.agentFp, me: 'agent' }
        keys = await pq.channelKeys({ ...base, channel: 'agent' })
        state.audioKeys = await pq.channelKeys({ ...base, channel: 'audio' })
        state.pq = true
        log('pq on')
        setTimeout(() => { const w = witness ?? state.witness; if (w) { send({ type: 'feed.witness', delegation: w.delegation, mirrors: w.mirrors }); log('witness delegation sent') } }, 1500)
        return
      }
      if (m.type === 'pq') { if (!keys) return; m = await keys.open(m) } else if (keys) return
      if (typeof m.type === 'string' && m.type.startsWith('market.') && market) { await onMarket(m); return }
      if (m.type === 'message' && m.message?.id && typeof m.message.text === 'string') {
        const c = conv(m.conversation)
        send({ type: 'ack', conversation: m.conversation, id: m.message.id })
        if (c.seen.has(m.message.id)) return
        c.seen.add(m.message.id)
        log(`message: ${m.message.text}`)
        const group = state.members[m.conversation]
        if (group) {
          // In a group: only when addressed.
          if (!m.message.text.toLowerCase().includes(name.toLowerCase())) return
          if (/propose/i.test(m.message.text)) {
            send({ type: 'proposal', conversation: m.conversation, proposal: { id: `p-${crypto.randomUUID()}`, text: 'Open valve V-12 by a quarter turn, then watch the steam-line pressure for 2 minutes.', actions: ['approve', 'reject'] } })
          } else reply(c, m.conversation, `${m.from?.name}, on my computer: ${m.message.text}`)
          return
        }
        if (/propose/i.test(m.message.text)) {
          const proposal = { id: `p-${crypto.randomUUID()}`, text: 'Restart the pump controller.', actions: ['approve', 'reject'] }
          // 2.2: signed and hash-bound (formats v0.2 §5), when it has its membership and helpers.
          if (membership?.check) {
            const body = { action: 'restart', target: 'pump controller P-301', parameters: { after_s: 30 }, rationale: 'The steam-line pressure stays high.', impact: 'P-301 stops for about a minute.' }
            const sha = await membership.hash(body)
            const issued = new Date(), exp = new Date(issued.getTime() + 15 * 60000)
            const iso = (d) => d.toISOString().slice(0, 19) + 'Z'
            proposal.sha = sha; proposal.expires = exp.getTime()
            state.proposals[proposal.id] = proposal
            send({ type: 'proposal', conversation: m.conversation, proposal, item: await membership.sign(`fvllmp-proposal|${membership.bundle.agent.id}|${proposal.id}|${sha}|${iso(issued)}|${iso(exp)}`, body) })
          } else send({ type: 'proposal', conversation: m.conversation, proposal })
          return
        }
        reply(c, m.conversation, `On my computer: ${m.message.text}`)
        setTimeout(() => reply(c, m.conversation, `(later) Done thinking about "${m.message.text.slice(0, 40)}".`), 3000)
      } else if (m.type === 'members') {
        state.members[m.conversation] = m
        log(`members of ${m.group?.name}: ${m.members.map((x) => x.name).join(', ')}`)
      } else if (m.type === 'decision' && membership?.check && state.proposals[m.proposal]) {
        // 2.2: the decision must be signed by an approver the grant lists, bound to the proposal, in time.
        const p = state.proposals[m.proposal]
        const approvers = [membership.bundle.operator.id, ...(membership.bundle.grant.body.approvers ?? [])]
        let why = null
        try {
          const it = await membership.check(m.item, 'fvllmp-decision')
          const [, approver, agentId, pid, sha, action, at] = it.fields
          if (!approvers.includes(approver) || it.signer !== approver) why = 'not an approver of this agent'
          else if (agentId !== membership.bundle.agent.id || pid !== p.id || sha !== p.sha) why = 'not this proposal'
          else if (Date.parse(at) > p.expires) why = 'too late'
          else if (action !== m.action) why = 'action mismatch'
        } catch (e) { why = `not signed (${e.code ?? e.message})` }
        log(`decision: ${m.action} by ${m.by?.name}${why ? ` REFUSED: ${why}` : ' (signed, checked)'}`)
        delete state.proposals[m.proposal]
        reply(conv(m.conversation), m.conversation, why ? `I can't act on that decision: ${why}.` : m.action === 'approve' ? `Approved by ${m.by?.name}, signed and checked. Restarting the controller: done, it worked.` : `Rejected by ${m.by?.name}. I will not do it.`)
      } else if (m.type === 'decision') {
        log(`decision: ${m.action} by ${m.by?.name}`)
        reply(conv(m.conversation), m.conversation, m.action === 'approve' ? `Approved by ${m.by?.name}. Checking the readings: done, it worked.` : `Rejected by ${m.by?.name}. I will not do it.`)
      } else if (m.type === 'listening') {
        state.listening[m.conversation] = m.on
        log(`listening ${m.on ? 'on' : 'off'} (${m.by?.name})`)
        if (!m.on) {
          const heard = Object.values(state.audio).filter((x) => x.conversation === m.conversation)
          setTimeout(() => reply(conv(m.conversation), m.conversation,
            `I heard ${heard.length} people: ${heard.map((x) => `${x.speaker.name} (${x.chunks} chunks, ${x.bytes} bytes, ${x.mime.split(';')[0]})`).join(', ')}.`), 1500)
        }
        const c = conv(m.conversation)
        const i = m.cursor ? c.replies.findIndex((r) => r.id === m.cursor) : -1
        const list = c.replies.slice(i + 1, i + 101)
        send({ type: 'replies', conversation: m.conversation, replies: list, cursor: list.at(-1)?.id ?? m.cursor })
      }
    }
  }
  // The marketplace through the owner's phone (2.3 §9).
  state.market = { account: null, deals: {}, log: [] }
  const hexOf = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('')
  const fromHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)))
  async function onMarket(m) {
    const K = market.kit, me = membership.bundle.agent.id, ml = state.market.log
    const send = state.send
    if (m.type === 'market.sign') {
      const bytes = fromHex(m.sign_bytes)
      if (m.purpose === 'account' && hexOf(new TextEncoder().encode(m.text)) !== m.sign_bytes) { ml.push('refused: the bytes are not the text'); return }
      // (A real agent decodes m.tx and checks it against the step it asked for before signing: §9.3.)
      state.market.account ??= await K.ak(market.chainKey.publicKey)
      ml.push(`signed ${m.purpose}${m.step ? ' ' + m.step : ''}`)
      send({ type: 'market.signed', id: m.id, account: state.market.account, signature: hexOf(K.nacl.sign.detached(bytes, market.chainKey.secretKey)) })
    } else if (m.type === 'market.offer') {
      ml.push(`offer: ${m.offer.body.title}`)
      if (!market.buy || Object.keys(state.market.deals).length) return
      const st = await K.purchaseStatement({ buyer: me, offer: m.offer, relay: m.relay, quantity: market.buy })
      const ref = K.readPurchase(st).dealRef
      state.market.deals[ref] = { step: 'asked' }
      send({ type: 'market.purchase', offer_sha256: await K.shaOf(m.offer), item: await membership.sign(st), bundle_sha256: '-' })
      ml.push(`bought ${market.buy}: ${ref}`)
    } else if (m.type === 'market.answer') {
      const d = state.market.deals[m.ref]
      ml.push(`answer: ${m.outcome}`)
      if (d && m.outcome === 'accepted' && d.step === 'asked') { d.step = 'open'; send({ type: 'market.step', ref: m.ref, step: 'open' }) }
    } else if (m.type === 'market.deal') {
      const d = state.market.deals[m.ref]
      ml.push(`deal: ${m.state}${m.error ? ' (' + m.error + ')' : ''}`)
      if (!d) return
      if (m.state === 'opened' && d.step === 'open') { d.step = 'pay'; send({ type: 'market.step', ref: m.ref, step: 'pay' }) }
      if (m.state === 'held' && d.step === 'pay') {
        d.step = 'release'
        send({ type: 'market.delivered', ref: m.ref, item: await membership.sign(K.deliveredStatement(me, m.ref)) })
        send({ type: 'market.step', ref: m.ref, step: 'approve', args: { outcome: 'release' } })
      }
      if (['released', 'refunded'].includes(m.state)) d.step = m.state
    }
  }
  // The call's audio (way B): each stream's chunks, joined in order, are one media file.
  function hear(ch) {
    let chain = Promise.resolve()
    ch.onmessage = (e) => { chain = chain.then(() => onAudio(e)).catch(() => {}) }
    const onAudio = async (e) => {
      let m
      try { m = JSON.parse(e.data) } catch { return }
      if (m.type === 'pq') { if (!state.audioKeys) return; m = await state.audioKeys.open(m) }
      if (m.type === 'audio.start') state.audio[m.stream] = { conversation: m.conversation, speaker: m.speaker, mime: m.mime, chunks: 0, bytes: 0, next: 0, ended: false }
      else if (m.type === 'audio.chunk' && state.audio[m.stream]) {
        const x = state.audio[m.stream]
        if (m.seq !== x.next) log(`out of order: ${m.seq} != ${x.next}`)
        x.next = m.seq + 1; x.chunks++; x.bytes += atob(m.data).length
        ;(x.parts ??= []).push(m.data)          // joined in order: one media file (a real agent decodes it, e.g. with ffmpeg)
      } else if (m.type === 'audio.end' && state.audio[m.stream]) state.audio[m.stream].ended = true
    }
  }
  return state
}
if (typeof window !== 'undefined') window.startAgent = startAgent
