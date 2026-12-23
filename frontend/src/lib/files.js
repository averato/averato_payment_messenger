// Photos, voice messages and files, phone to phone (no server ever holds
// them). Each file has its own AES-256-GCM key; it is cut into pieces of
// 48 KB, each encrypted with the piece number as its nonce, so a piece cannot
// be changed, swapped or dropped unnoticed. The key, the number of pieces and
// the file's details travel in the (end-to-end encrypted) message; the pieces
// go over the direct link when the other phone asks for them, and are kept
// encrypted on each phone.
import * as store from './store.js'

export const PIECE = 48 * 1024
export const MAX_BYTES = 25 * 1024 * 1024          // files, photos, voice
export const MAX_VIDEO = 100 * 1024 * 1024         // videos (recorded or chosen)
export const maxFor = (kind) => (kind === 'video' ? MAX_VIDEO : MAX_BYTES)
const subtle = crypto.subtle
const b64 = (u) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s) }
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const iv = (i) => { const v = new Uint8Array(12); new DataView(v.buffer).setUint32(8, i); return v }
const importKey = (k) => subtle.importKey('raw', unb64(k), 'AES-GCM', false, ['encrypt', 'decrypt'])

// A photo: at most 1600 px, JPEG; and a tiny preview shown at once.
async function photo(file) {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const draw = (w, h, q) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(bmp, 0, 0, w, h); return new Promise((r) => cv.toBlob(r, 'image/jpeg', q)) }
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
  const big = await draw(w, h, 0.85)
  const t = Math.min(1, 48 / Math.max(w, h))
  const small = await draw(Math.max(1, Math.round(w * t)), Math.max(1, Math.round(h * t)), 0.6)
  return { blob: big, w, h, thumb: `data:image/jpeg;base64,${b64(new Uint8Array(await small.arrayBuffer()))}` }
}

// A video: its size, length and a small frame to show while it comes.
export async function videoInfo(blob) {
  const url = URL.createObjectURL(blob)
  try {
    const v = document.createElement('video')
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url
    await new Promise((ok, bad) => { v.onloadeddata = ok; v.onerror = () => bad(new Error('not_a_video')); setTimeout(ok, 5000) })
    // Recorded webm often reports no length until sought to the end.
    if (!Number.isFinite(v.duration)) { v.currentTime = 1e9; await new Promise((ok) => { v.ontimeupdate = ok; setTimeout(ok, 2000) }); v.currentTime = 0 }
    await new Promise((ok) => { v.onseeked = ok; v.currentTime = Math.min(0.1, (v.duration || 1) / 2); setTimeout(ok, 1500) })
    const w = v.videoWidth || 320, h = v.videoHeight || 240, t = Math.min(1, 96 / Math.max(w, h))
    const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(w * t)); cv.height = Math.max(1, Math.round(h * t))
    cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height)
    return { w, h, duration: Number.isFinite(v.duration) ? Math.round(v.duration) : null, thumb: cv.toDataURL('image/jpeg', 0.6) }
  } finally { URL.revokeObjectURL(url) }
}

// Prepare a file to send: encrypted pieces stored here; the message payload.
export async function prepare(file, kind, extra = {}) {
  let blob = file, more = {}
  if (kind === 'image') { const p = await photo(file); blob = p.blob; more = { w: p.w, h: p.h, thumb: p.thumb } }
  if (kind === 'video') more = await videoInfo(file).catch(() => ({}))
  if (blob.size > maxFor(kind)) throw Object.assign(new Error('file_too_large'), { code: 'file_too_large' })
  const raw = new Uint8Array(await blob.arrayBuffer())
  const keyBytes = crypto.getRandomValues(new Uint8Array(32))
  const key = await subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
  const id = crypto.randomUUID()
  const n = Math.max(1, Math.ceil(raw.length / PIECE))
  for (let i = 0; i < n; i++) {
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: iv(i), additionalData: new TextEncoder().encode(id) }, key, raw.subarray(i * PIECE, (i + 1) * PIECE)))
    await store.putChunk(id, i, ct)
  }
  return { t: 'file', file: { kind, id, n, key: b64(keyBytes), size: raw.length, mime: blob.type || 'application/octet-stream',
                                    name: (file.name || `${kind}`).slice(0, 120), ...more, ...extra } }
}

// The pieces here (the sender's, or downloaded).
export const have = async (f) => (await store.chunkCount(f.id)) >= f.n
export const piece = (id, i) => store.getChunk(id, i)

// A piece received: kept only if it opens with the file's key (and its number).
export async function accept(f, i, data) {
  const ct = unb64(data)
  try {
    await subtle.decrypt({ name: 'AES-GCM', iv: iv(i), additionalData: new TextEncoder().encode(f.id) }, await importKey(f.key), ct)
  } catch { return false }
  await store.putChunk(f.id, i, ct)
  return true
}
export const pieceData = (bytes) => b64(bytes)

// The whole file, decrypted, as a URL for an <img>, <audio> or a download.
const urls = new Map()
export async function url(f) {
  if (urls.has(f.id)) return urls.get(f.id)
  const key = await importKey(f.key)
  const parts = []
  for (let i = 0; i < f.n; i++) {
    const ct = await store.getChunk(f.id, i)
    if (!ct) return null
    parts.push(new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: iv(i), additionalData: new TextEncoder().encode(f.id) }, key, ct)))
  }
  const u = URL.createObjectURL(new Blob(parts, { type: f.mime }))
  urls.set(f.id, u)
  return u
}
export async function forget(f) {
  if (urls.has(f.id)) { URL.revokeObjectURL(urls.get(f.id)); urls.delete(f.id) }
  await store.deleteFile(f.id)
}
export const sizeText = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`)
