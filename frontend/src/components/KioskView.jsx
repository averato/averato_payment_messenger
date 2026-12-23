import { useEffect, useRef, useState } from 'react'
import * as gc from '../lib/groupcall.js'
import { t } from '../lib/i18n.js'
import * as kiosk from '../lib/kiosk.js'
import * as session from '../lib/session.js'

// The vending machine's screen in kiosk mode (lib/kiosk.js): call support, audio or video. The
// call itself shows over this (GroupCallOverlay), with "on air" while camera or microphone is on.
// Nothing is kept: no history, no recordings. Leaving kiosk mode: hold the logo 5 s, then the PIN.
export default function KioskView({ s }) {
  const cfg = kiosk.config()
  const [call, setCall] = useState({ phase: 'idle' })
  const [error, setError] = useState(null)
  const [leaving, setLeaving] = useState(false)
  const hold = useRef(null)
  useEffect(() => gc.subscribe(setCall), [])
  const group = s.groups[cfg.gid]
  const start = async (video) => {
    setError(null)
    try { await gc.start(cfg.gid, video, cfg.machine) } catch { setError(t('The camera or microphone is not available.')) }
  }
  if (leaving) return <LeaveKiosk onDone={() => setLeaving(false)} />
  return (
    <div className="kiosk">
      <img src="/brand/logo-horizontal-white.png" alt="Averato" className="kiosk__logo"
           onPointerDown={() => { hold.current = setTimeout(() => setLeaving(true), 5000) }}
           onPointerUp={() => clearTimeout(hold.current)} onPointerLeave={() => clearTimeout(hold.current)} />
      <h1>{t('Need help?')}</h1>
      <p className="hint">{t('Talk to the Averato support team, right here. Encrypted; nothing is recorded or kept.')}</p>
      {call.phase === 'in'
        ? <div className="kiosk__onair">● {t('On air: camera and microphone are on')}</div>
        : <div className="kiosk__buttons">
            <button className="btn primary kiosk__btn" onClick={() => start(false)} disabled={!group}>📞 {t('Call support')}</button>
            <button className="btn primary kiosk__btn" onClick={() => start(true)} disabled={!group}>🎥 {t('Video call support')}</button>
          </div>}
      {!group && <p className="error">{t('This machine is not in its support group yet.')}</p>}
      {error && <p className="error">{error}</p>}
      <p className="faint">{cfg.machine} · {t('To pay for goods, scan the QR code with your own phone.')}</p>
    </div>
  )
}

function LeaveKiosk({ onDone }) {
  const [pin, setPin] = useState('')
  const [err, setErr] = useState(null)
  const leave = async (e) => {
    e.preventDefault()
    try { await session.checkPin(pin); kiosk.disable() } catch { setErr(t('Wrong PIN.')) }
  }
  return (
    <form className="kiosk" onSubmit={leave}>
      <h1>{t('Leave kiosk mode')}</h1>
      <input className="field" type="password" inputMode="numeric" placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value)} autoFocus />
      <div className="row"><button className="btn primary">{t('Leave')}</button><button type="button" className="btn ghost" onClick={onDone}>{t('Cancel')}</button></div>
      {err && <p className="error">{err}</p>}
    </form>
  )
}
