// Sounds, made in the browser (Web Audio; no sound files): a chime when a
// message arrives, a ringtone while someone calls, a soft ringback while I
// call. On by default; switched off under Me. Browsers allow sound only
// after the person has touched the page once, so the first tap unlocks it.
let ctx = null
const ON = 'apm-sounds'
export const enabled = () => { try { return localStorage.getItem(ON) !== 'off' } catch { return true } }
export function setEnabled(on) { try { localStorage.setItem(ON, on ? 'on' : 'off') } catch { /* private mode */ } if (!on) stopRing() }
// Volumes, 0 to 1, chosen under Me (owner, 30 Nov 2026: the ringtone was too
// quiet). The ringtone's default is far louder than before; the phone's own
// volume still applies on top.
const VOL = { ring: ['apm-ring-volume', 1], chime: ['apm-chime-volume', 0.6] }
export function volume(kind) {
  const [key, dflt] = VOL[kind]
  try { const v = parseFloat(localStorage.getItem(key)); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : dflt } catch { return dflt }
}
export function setVolume(kind, v) { try { localStorage.setItem(VOL[kind][0], String(Math.min(1, Math.max(0, v)))) } catch { /* private mode */ } }

let out = null                        // a limiter before the speakers: loud, without distortion
function audio() {
  if (!ctx) {
    const A = window.AudioContext ?? window.webkitAudioContext
    if (!A) return null
    ctx = new A()
    out = ctx.createDynamicsCompressor()
    out.threshold.value = -3; out.knee.value = 3; out.ratio.value = 20; out.attack.value = 0.002; out.release.value = 0.1
    out.connect(ctx.destination)
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  return ctx
}
if (typeof document !== 'undefined') {
  const unlock = () => { audio(); document.removeEventListener('pointerdown', unlock); document.removeEventListener('keydown', unlock) }
  document.addEventListener('pointerdown', unlock)
  document.addEventListener('keydown', unlock)
}

// One soft note: frequency, start (s from now), length, loudness.
function note(a, f, at, len, vol = 0.18, type = 'sine') {
  const o = a.createOscillator(), g = a.createGain()
  o.type = type; o.frequency.value = f
  const t0 = a.currentTime + at
  g.gain.setValueAtTime(0, t0)
  g.gain.linearRampToValueAtTime(vol, t0 + 0.015)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + len)
  o.connect(g).connect(out ?? a.destination)
  o.start(t0); o.stop(t0 + len + 0.05)
}

// A message: two rising notes (quieter when that chat is already open).
export function chime(quiet = false) {
  const a = enabled() && audio()
  if (!a || a.state !== 'running') return
  const v = (quiet ? 0.25 : 1) * 0.45 * volume('chime')
  if (v <= 0) return
  note(a, 880, 0, 0.18, v); note(a, 1318.5, 0.11, 0.28, v)
}

let ringing = null
function loop(play, every, vibrate) {
  stopRing()
  const a = enabled() && audio()
  const tick = () => { if (a && a.state === 'running') play(a); if (vibrate) navigator.vibrate?.(vibrate) }
  tick()
  ringing = setInterval(tick, every)
}
// Someone calls me: a three-note phrase every 2.2 s, and the phone vibrates.
// Loudness: the triangle tone, with a quieter square an octave up so it cuts
// through a room. At 100% (the default) it peaks near full scale, about
// 12 dB louder than before (0.2, triangle only); the limiter keeps it clean.
const ringPhrase = (a, v) => [659.3, 830.6, 987.8, 830.6, 987.8].forEach((f, i) => {
  note(a, f, i * 0.16, 0.3, 1.1 * v, 'triangle')
  note(a, f * 2, i * 0.16, 0.22, 0.15 * v, 'square')
})
export const ring = () => loop((a) => { const v = volume('ring'); if (v > 0) ringPhrase(a, v) }, 2200, [400, 200, 400])
// Under Me: hear the volume chosen.
export function test(kind) {
  const a = audio()
  if (!a) return
  const go = () => (kind === 'ring' ? ringPhrase(a, volume('ring')) : chime())
  if (a.state === 'running') go(); else a.resume().then(go).catch(() => {})
}
// I call: a quiet tone, 1 s on, 3 s off (as on a phone line).
export const ringback = () => loop((a) => { note(a, 425, 0, 1.0, 0.07) }, 4000, null)
export function stopRing() { if (ringing) { clearInterval(ringing); ringing = null } navigator.vibrate?.(0) }
