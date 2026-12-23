// WebRTC Encoded Transform in a worker (RTCRtpScriptTransform: Safari,
// Firefox, newer Chrome): the call's post-quantum frame layer. The page sends
// each transform's key and mode once the call's keys are known.
import { frameTransform } from './frame-crypto.js'

const states = new Map()

onrtctransform = (e) => {
  const { id, direction } = e.transformer.options
  const state = states.get(id) ?? { mode: 'pass', key: null }
  states.set(id, state)
  e.transformer.readable.pipeThrough(frameTransform(state, direction)).pipeTo(e.transformer.writable)
}

onmessage = async (e) => {
  if (e.data.type === 'stats') { postMessage({ type: 'stats', stats: Object.fromEntries([...states].map(([id, s]) => [id, s.count])) }); return }
  const { id, mode, rawKey } = e.data
  const state = states.get(id) ?? { mode: 'pass', key: null }
  states.set(id, state)
  if (rawKey) state.key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt', 'decrypt'])
  state.mode = mode
}
