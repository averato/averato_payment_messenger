import jsQR from 'jsqr'
import { useEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'

// A QR scanner over the camera (the rear one on phones). jsQR decodes the
// frames on this phone (a few per second); nothing leaves it. onResult gets
// the text of the first code read; onClose when the person cancels.
export default function Scanner({ title, onResult, onClose }) {
  const video = useRef(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let stream = null, stop = false, timer = null
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const tick = () => {
      if (stop) return
      const v = video.current
      if (v && v.readyState >= 2 && v.videoWidth) {
        const scale = Math.min(1, 640 / v.videoWidth)
        canvas.width = Math.round(v.videoWidth * scale); canvas.height = Math.round(v.videoHeight * scale)
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
        const code = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })
        if (code?.data) { stop = true; onResult(code.data); return }
      }
      timer = setTimeout(tick, 200)
    }
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((s) => { stream = s; if (stop) { s.getTracks().forEach((x) => x.stop()); return } video.current.srcObject = s; video.current.play().catch(() => {}); tick() })
      .catch((e) => setError(e.name === 'NotAllowedError' ? t('Allow the camera to scan.') : e.message))
    return () => { stop = true; clearTimeout(timer); stream?.getTracks().forEach((x) => x.stop()) }
  }, [onResult])
  return (
    <div className="scanner">
      <div className="scanner__head"><b>{title}</b><button className="btn small ghost" onClick={onClose}>✕</button></div>
      <video ref={video} className="scanner__video" playsInline muted />
      <div className="scanner__frame" />
      {error && <p className="error">{error}</p>}
    </div>
  )
}
