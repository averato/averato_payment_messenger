// The post-quantum layer of a call: every encoded audio/video frame encrypted
// with AES-256-GCM before WebRTC sends it (WebRTC Encoded Transform), under
// keys both phones derived from ML-KEM-768 + X25519 at call setup. WebRTC's
// own DTLS-SRTP still runs underneath.
//
// A frame: its first bytes stay clear so the packetiser and the other side's
// decoder find their way (VP8: 10 bytes of a key frame, 3 of others; audio:
// 1), and are authenticated as additional data; then the ciphertext and tag;
// then the 8-byte frame counter, the IV's last 8 bytes. Each direction and
// track kind has its own key, so a counter never repeats under a key.
// Frames that do not decrypt are dropped, never played.

export function clearBytes(frame) {
  if (frame.type === undefined) return 1               // audio
  return frame.type === 'key' ? 10 : 3                 // video (VP8 layout)
}

// state: { mode: 'pass' | 'pq', key: CryptoKey | null } (changed from outside);
// it also counts frames passed, sealed, opened and dropped (for diagnosis).
export function frameTransform(state, direction) {
  state.count ??= { passed: 0, sealed: 0, opened: 0, dropped: 0 }
  let counter = 0n
  return new TransformStream({
    async transform(frame, out) {
      if (state.mode !== 'pq' || !state.key) { state.count.passed++; out.enqueue(frame); return }
      const data = new Uint8Array(frame.data)
      const clear = Math.min(clearBytes(frame), data.length)
      const iv = new Uint8Array(12)
      if (direction === 'send') {
        counter += 1n
        new DataView(iv.buffer).setBigUint64(4, counter)
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: data.subarray(0, clear) },
                                                              state.key, data.subarray(clear)))
        const res = new Uint8Array(clear + ct.length + 8)
        res.set(data.subarray(0, clear)); res.set(ct, clear); res.set(iv.subarray(4), clear + ct.length)
        frame.data = res.buffer
        state.count.sealed++
        out.enqueue(frame)
      } else {
        if (data.length < clear + 16 + 8) { state.count.dropped++; return }
        iv.set(data.subarray(data.length - 8), 4)
        try {
          const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: data.subarray(0, clear) },
                                                                state.key, data.subarray(clear, data.length - 8)))
          const res = new Uint8Array(clear + pt.length)
          res.set(data.subarray(0, clear)); res.set(pt, clear)
          frame.data = res.buffer
          state.count.opened++
          out.enqueue(frame)
        } catch { state.count.dropped++ /* not ours, or changed: dropped */ }
      }
    },
  })
}
