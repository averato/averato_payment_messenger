// Connections to anonymous meeting points (the server's apm_rv, /ws/rv): no
// sign-in; each stands for the IDs it joins. Two are used per meeting point, so
// a meeting point cannot tie a phone's contact IDs to its public request ID: one
// for contacts, one for contact requests.
//
// Several meeting points (strict decentralization, docs/MEETING_POINT.md): this
// site's, and any others the person adds under Me. The same IDs are joined on
// each, and each signal goes through each; two people meet as long as they share
// one. Every signal carries an id (`sid`), so copies arriving through several
// meeting points are passed on once; "absent" counts only when every meeting
// point the signal went through says so.
export const EXTRA_KEY = 'apm-meeting-points'
export function extraMeetingPoints() {
  try { return JSON.parse(localStorage.getItem(EXTRA_KEY) ?? '[]').filter((u) => typeof u === 'string' && /^wss?:\/\/[^\s]+$/.test(u)) } catch { return [] }
}
export function setExtraMeetingPoints(list) {
  try { localStorage.setItem(EXTRA_KEY, JSON.stringify([...new Set(list)].slice(0, 5))) } catch { /* private mode */ }
}
const home = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/rv`
export const meetingPoints = () => [home(), ...extraMeetingPoints().filter((u) => u !== home())]

// Signal ids seen recently: a copy within the window is dropped.
export function createDedup(windowMs = 60000) {
  const seen = new Map()
  return (sid) => {
    const now = Date.now()
    if (seen.size > 2000) for (const [k, t] of seen) if (now - t > windowMs) seen.delete(k)
    if (seen.has(sid) && now - seen.get(sid) < windowMs) return false
    seen.set(sid, now)
    return true
  }
}

export function createRv({ tokens, onFrame, onOpen, urls = meetingPoints }) {
  const socks = new Map()                  // url -> { ws, wait }
  let closed = false
  const fresh = createDedup()
  const absent = new Map()                 // token -> { sent, absent, at }

  const deliver = (m) => {
    if (m.type === 'signal' && m.payload && typeof m.payload.sid === 'string' && !fresh(`${m.token}|${m.payload.sid}`)) return
    if (m.type === 'absent') {
      const a = absent.get(m.token)
      if (a && Date.now() - a.at < 5000) {
        a.absent += 1
        if (a.absent < a.sent) return          // another meeting point may have them
        absent.delete(m.token)
      }
    }
    onFrame(m)
  }

  const open = (url) => {
    if (closed) return
    const x = socks.get(url) ?? { ws: null, wait: 1000 }
    socks.set(url, x)
    if (x.ws) return
    let ws
    try { ws = new WebSocket(url) } catch { return }
    x.ws = ws
    ws.onopen = () => { x.wait = 1000; ws.send(JSON.stringify({ type: 'join', tokens: tokens() })); onOpen?.() }
    ws.onmessage = (e) => {
      if (e.data === 'pong') return
      let m
      try { m = JSON.parse(e.data) } catch { return }
      if (m && typeof m === 'object') deliver(m)
    }
    ws.onclose = () => {
      if (x.ws === ws) x.ws = null
      if (!closed && urls().includes(url)) { setTimeout(() => open(url), x.wait); x.wait = Math.min(x.wait * 2, 30000) }
    }
  }
  const openAll = () => { for (const u of urls()) open(u) }
  const live = () => [...socks.values()].filter((x) => x.ws?.readyState === WebSocket.OPEN)

  const send = (m) => {
    const up = live()
    if (!up.length) return false
    const out = m.type === 'signal' && m.payload ? { ...m, payload: { ...m.payload, sid: m.payload.sid ?? crypto.randomUUID() } } : m
    if (out.type === 'signal') absent.set(out.token, { sent: up.length, absent: 0, at: Date.now() })
    const text = JSON.stringify(out)
    for (const x of up) x.ws.send(text)
    return true
  }
  const join = () => {
    const text = JSON.stringify({ type: 'join', tokens: tokens() })
    for (const x of live()) x.ws.send(text)
    // Meeting points added or removed under Me since.
    for (const u of [...socks.keys()]) if (!urls().includes(u)) { const x = socks.get(u); socks.delete(u); x.ws?.close() }
    openAll()
  }
  const ping = setInterval(() => { for (const x of live()) x.ws.send('ping') }, 25000)
  openAll()
  return {
    send, join,
    isOpen: () => live().length > 0,
    // Fresh connections (new day's IDs): no meeting point can link them to yesterday's by the connection.
    renew: () => { for (const [u, x] of socks) { const old = x.ws; x.ws = null; if (old) { old.onclose = null; old.close() } open(u) } },
    close: () => { closed = true; clearInterval(ping); for (const x of socks.values()) x.ws?.close() },
  }
}
