import { useState } from 'react'
import { t } from '../lib/i18n.js'
import * as session from '../lib/session.js'
import { IntroPoints, PlatformLink } from './Intro.jsx'
import PinPad from './PinPad.jsx'

// Opening the app on this device: first what it is (the introduction), then
// the PIN pad. Locked again after a while in the same tab: the PIN pad at once.
const SEEN = 'apm-intro-seen'
const seen = () => { try { return sessionStorage.getItem(SEEN) === '1' } catch { return false } }

export default function Locked({ device }) {
  const [intro, setIntro] = useState(!seen())
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [forgot, setForgot] = useState(false)
  const [removed, setRemoved] = useState(false)
  const go = async (pin) => {
    setBusy(true); setMsg('…')
    try {
      await session.unlock(pin)
    } catch (e) {
      if (e.status === 401) { setRemoved(true); setMsg(null); return }       // removed from another of the account's devices
      setMsg(e.status === 423 ? t('Too many wrong PINs: locked for {s} s.', { s: e.body?.locked_s }) : e.status === 403 ? t('Wrong PIN.') : e.message)
    } finally { setBusy(false) }
  }
  if (intro) {
    return (
      <div className="screen center">
        <div className="card hero">
          <img className="logo" src="/brand/logo-horizontal-white.png" alt="Averato" />
          <h1>AI Agent Messenger</h1>
          <p className="tagline">{t('P2P messenger with post-quantum encryption')}</p>
          <IntroPoints />
          {device.username && <p className="hint center">@{device.username}</p>}
          <button className="btn primary" onClick={() => { try { sessionStorage.setItem(SEEN, '1') } catch { /* private mode */ } setIntro(false) }}>{t('Unlock with my PIN')}</button>
          <PlatformLink />
        </div>
      </div>
    )
  }
  return (
    <div className="screen center">
      <div className="card">
        <img className="logo small" src="/brand/logo-horizontal-white.png" alt="Averato" />
        {device.username && <p className="hint center">@{device.username}</p>}
        {removed ? (
          <>
            <p className="error">{t('This device was removed from your account (on another of your devices). What is stored here can no longer be opened.')}</p>
            <button className="btn danger" onClick={session.forgetPhone}>{t('Clear this device')}</button>
          </>
        ) : forgot ? (
          <>
            <p className="hint">{t('Forget this phone and bring the account back with your recovery words and a new PIN.')}</p>
            <button className="btn danger" onClick={session.forgetPhone}>{t('Forget this phone')}</button>
            <button className="btn ghost" onClick={() => setForgot(false)}>{t('Back')}</button>
          </>
        ) : (
          <>
            <PinPad title={t('Your PIN')} okLabel={t('Unlock')} onPin={go} busy={busy} message={msg} bad={!!msg && msg !== '…'} />
            <button className="btn ghost" onClick={() => setForgot(true)}>{t('Forgot the PIN?')}</button>
          </>
        )}
      </div>
    </div>
  )
}
