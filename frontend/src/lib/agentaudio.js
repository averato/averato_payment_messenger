// The call's audio for an agent that listens (docs/AGENT_PEER_PROTOCOL.md,
// version 2.1, way B): on the agent owner's phone, each person in the call
// is one stream, recorded in chunks of about a second (MediaRecorder: WebM
// with Opus, or MP4 on Safari). Joined in order, a stream's chunks are one
// media file. They go only to the agent, over its own encrypted channel.
const MIME = () => (typeof MediaRecorder !== 'undefined'
  ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? ''
  : '')

const b64 = (u8) => {
  let s = ''
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000))
  return btoa(s)
}

// send(obj): to the agent's audio channel. Returns { set(sources), stop() }:
// sources is { key: { stream, speaker: { id, name } } }, the people in the
// call now; a new key starts a stream, a missing one ends it.
export function createListener({ send, conversation }) {
  const live = new Map()             // key -> { rec, stream id, seq, chain }
  const mime = MIME()

  function start(key, { stream, speaker }) {
    const tracks = stream?.getAudioTracks?.() ?? []
    if (!tracks.length || !mime) return
    const id = crypto.randomUUID()
    let rec
    try { rec = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, audioBitsPerSecond: 32000 }) } catch { return }
    const x = { rec, id, seq: 0, chain: Promise.resolve(), track: tracks[0] }
    live.set(key, x)
    send({ type: 'audio.start', conversation, stream: id, speaker, mime, at: new Date().toISOString() })
    // Chunks in order: each waits for the one before it.
    rec.ondataavailable = (e) => {
      if (!e.data?.size) return
      x.chain = x.chain.then(async () => send({ type: 'audio.chunk', stream: id, seq: x.seq++, data: b64(new Uint8Array(await e.data.arrayBuffer())) }))
    }
    rec.onstop = () => { x.chain = x.chain.then(() => send({ type: 'audio.end', stream: id, at: new Date().toISOString() })) }
    rec.start(1000)
  }
  function end(key) {
    const x = live.get(key)
    if (!x) return
    live.delete(key)
    try { x.rec.state !== 'inactive' ? x.rec.stop() : x.rec.onstop?.() } catch { /* stopped */ }
  }
  return {
    set(sources) {
      for (const key of [...live.keys()]) if (!sources[key] || sources[key].stream?.getAudioTracks?.()[0] !== live.get(key).track) end(key)
      for (const [key, src] of Object.entries(sources)) if (!live.has(key)) start(key, src)
    },
    stop() { for (const key of [...live.keys()]) end(key) },
    get size() { return live.size },
    mime,
  }
}
