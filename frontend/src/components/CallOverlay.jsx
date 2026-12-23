import * as session from '../lib/session.js'
import { useEffect, useRef, useState } from 'react'
import * as calls from '../lib/calls.js'
import * as sounds from '../lib/sounds.js'
import { t } from '../lib/i18n.js'

const ERR = { busy: 'They are busy.', offline: 'They are not in the app now.', microphone_denied: 'Allow the microphone to call.',
              no_answer: 'No answer.',
              no_direct_path: 'A direct connection to them is not possible on this network. Try again on Wi-Fi, or write instead.' }

// Over everything: a call ringing, being made, or in progress.
export default function CallOverlay({ s }) {
  const [c, setC] = useState({ phase: 'idle' })
  const [tick, setTick] = useState(0)
  // Video in progress: the face first. One thin line on top (tap: the keys);
  // tapping the picture shows or hides the controls, which hide by themselves.
  const [details, setDetails] = useState(false)
  const [controls, setControls] = useState(true)
  const hideTimer = useRef(null)
  const showControls = () => {
    setControls(true)
    clearTimeout(hideTimer.current)
    hideTimer.current = setTimeout(() => { setControls(false); setDetails(false) }, 5000)
  }
  const remoteRef = useRef(null)
  const localRef = useRef(null)
  useEffect(() => calls.subscribe(setC), [])
  // A ringtone while someone calls me; a ringback while I call; quiet once connected.
  useEffect(() => {
    if (c.phase === 'ringing') sounds.ring()
    else if (c.phase === 'calling') sounds.ringback()
    else sounds.stopRing()
    return undefined
  }, [c.phase])
  useEffect(() => () => sounds.stopRing(), [])
  useEffect(() => {
    const { local, remote } = calls.streams()
    if (remoteRef.current && remote && remoteRef.current.srcObject !== remote) remoteRef.current.srcObject = remote
    if (localRef.current && local && localRef.current.srcObject !== local) localRef.current.srcObject = local
  })
  useEffect(() => { if (c.phase === 'connected') { const i = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(i) } return undefined }, [c.phase])
  useEffect(() => { if (c.error) { const i = setTimeout(() => setC((x) => ({ ...x, error: null })), 4000); return () => clearTimeout(i) } return undefined }, [c.error])

  const onVideo = c.video && c.phase === 'connected'
  useEffect(() => { if (onVideo) showControls(); return () => clearTimeout(hideTimer.current) }, [onVideo]) // eslint-disable-line react-hooks/exhaustive-deps

  if (c.phase === 'idle') return c.error ? <div className="toast">{t(ERR[c.error] ?? c.error)}</div> : null
  const p = s.profiles[c.peer]
  const secs = c.since ? Math.floor((Date.now() - c.since) / 1000) : 0
  const clock = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`
  void tick
  if (onVideo) {
    return (
      <div className="call video" onClick={showControls}>
        <video ref={remoteRef} className="call__remote" autoPlay playsInline />
        <video ref={localRef} className="call__local" autoPlay playsInline muted />
        {controls && (
          <>
            <button className="call__bar" onClick={(e) => { e.stopPropagation(); setDetails(!details); showControls() }}>
              <b>{p?.label ?? p?.display_name ?? ''}</b> <span className="faint">@{p?.username}</span>{session.isVerified(p ?? {}) && <span className="verified">✓</span>} · {clock} · {c.pqMedia ? <span className="good">🔒 PQ</span> : <span>🔒</span>}
            </button>
            {details && (
              <div className="call__details" onClick={(e) => e.stopPropagation()}>
                {c.pqMedia ? t('Post-quantum call') : t('Encrypted call (classical: their browser cannot add the post-quantum layer)')}
                {c.localFp && c.remoteFp && <div className="mono">{t('Encryption: you {mine} · them {theirs}', { mine: c.localFp, theirs: c.remoteFp })}</div>}
              </div>
            )}
            <div className="call__buttons" onClick={(e) => e.stopPropagation()}>
              <button className="btn round small" onClick={() => { calls.mute(); showControls() }}>{c.muted ? t('Unmute') : t('Mute')}</button>
              <button className="btn round small stop" onClick={() => calls.end(true)}>{t('Hang up')}</button>
            </div>
          </>
        )}
      </div>
    )
  }
  return (
    <div className="call">
      {c.video && <video ref={remoteRef} className="call__remote" autoPlay playsInline />}
      {!c.video && <audio ref={remoteRef} autoPlay />}
      {c.video && <video ref={localRef} className="call__local" autoPlay playsInline muted />}
      <div className="call__info">
        <div className="avatar big">{(p?.display_name ?? '?')[0]}</div>
        <h2>{p?.label ?? p?.display_name ?? ''}</h2>
        <div className="faint">@{p?.username}{session.isVerified(p ?? {}) && <> · <span className="verified">✓ {t('verified')}</span></>}</div>
        <div className="faint">
          {c.phase === 'ringing' ? t('Incoming call') : c.phase === 'calling' ? (c.ringingPhone ? t('Ringing their phone…') : t('Calling…')) : c.phase === 'connecting' ? t('Connecting…')
            : `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`}
        </div>
        {c.localFp && c.remoteFp && <div className="faint mono small">{t('Encryption: you {mine} · them {theirs}', { mine: c.localFp, theirs: c.remoteFp })}</div>}
        {['connecting', 'connected'].includes(c.phase) && (c.pqMedia
          ? <div className="good small">🔒 {t('Post-quantum call')}</div>
          : <div className="faint small">🔒 {t('Encrypted call (classical: their browser cannot add the post-quantum layer)')}</div>)}
      </div>
      <div className="call__buttons">
        {c.phase === 'ringing' ? (
          <>
            <button className="btn round go" onClick={calls.accept}>{t('Answer')}</button>
            <button className="btn round stop" onClick={() => calls.end(true)}>{t('Decline')}</button>
          </>
        ) : (
          <>
            <button className="btn round" onClick={calls.mute}>{c.muted ? t('Unmute') : t('Mute')}</button>
            <button className="btn round stop" onClick={() => calls.end(true)}>{t('Hang up')}</button>
          </>
        )}
      </div>
    </div>
  )
}
