import { useEffect, useRef, useState } from 'react'
import * as aver from '../lib/aver.js'
import { refusal } from '../lib/refusals.js'
import * as calls from '../lib/calls.js'
import { t } from '../lib/i18n.js'
import * as session from '../lib/session.js'
import Sign from './Sign.jsx'

// One conversation: messages, calls, AVER (pay, ask to be paid), location.
export default function Thread({ s, peerId, onBack, onMap }) {
  const p = s.profiles[peerId]
  const msgs = s.chats[peerId] ?? []
  const [draft, setDraft] = useState('')
  const [panel, setPanel] = useState(null)        // pay | ask | safety
  const [sec, setSec] = useState(null)
  const end = useRef(null)
  useEffect(() => { if (p) session.securityOf(p).then(setSec) }, [p])
  // Their details may have changed since (an AVER account just opened).
  useEffect(() => { session.refreshContacts().catch(() => {}) }, [peerId])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); session.read(peerId) }, [msgs.length, peerId])
  if (!p) return null
  const isContact = s.contacts.some((c) => c.account_id === peerId)

  const send = (e) => { e.preventDefault(); if (draft.trim()) { session.send(peerId, { t: 'text', body: draft.trim() }); setDraft('') } }
  const shareLocation = () => navigator.geolocation?.getCurrentPosition(
    (pos) => session.send(peerId, { t: 'location', lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy),
                                    until: new Date(Date.now() + 30 * 60000).toISOString() }),
    () => {}, { enableHighAccuracy: true, timeout: 10000 })

  return (
    <div className="screen thread">
      <div className="thread__head">
        <button className="btn ghost small" onClick={onBack}>←</button>
        <div className="grow" onClick={() => setPanel(panel === 'safety' ? null : 'safety')}>
          <b>{p.label ?? p.display_name}</b>
          <div className="faint">@{p.username}{sec && <> · <Shield sec={sec} fs={session.forwardSecret(peerId)} /></>}{session.isVerified(p) ? <> · <span className="verified">✓ {t('verified')}</span></> : <> · <span className="unverified">{t('not verified: scan their code when you meet')}</span></>}</div>
        </div>
        {isContact && <button className={`btn small ${s.timers[peerId] ? 'primary' : ''}`} onClick={() => setPanel(panel === 'timer' ? null : 'timer')} aria-label={t('Disappearing messages')}>⏱</button>}
        {isContact && <button className="btn small" onClick={() => calls.call(peerId, false)} aria-label={t('Call')}>📞</button>}
        {isContact && <button className="btn small" onClick={() => calls.call(peerId, true)} aria-label={t('Video')}>🎥</button>}
      </div>

      {sec && !sec.ok && <div className="warn">{t(WARN[sec.reason] ?? sec.reason)}</div>}
      <LinkState s={s} p={p} peerId={peerId} />
      {panel === 'timer' && (
        <div className="card inset">
          <b>{t('Disappearing messages')}</b>
          <p className="hint">{t('New messages disappear from both phones this long after they are sent.')}</p>
          <div className="row">
            {TIMERS.map(([sec2, label]) => (
              <button key={sec2} className={`btn small ${(s.timers[peerId] ?? 0) === sec2 ? 'primary' : ''}`}
                      onClick={() => { session.setTimer(peerId, sec2); setPanel(null) }}>{t(label)}</button>
            ))}
          </div>
        </div>
      )}
      {panel === 'safety' && s.me && (
        <div className="card inset">
          <b>{t('Safety number')}</b>
          <p className="mono big">{session.safetyNumberWith(p)}</p>
          <p className="hint">{t('Compare this number with {name}, face to face or on a call. If it matches, nobody is in between.', { name: p.display_name })}</p>
        </div>
      )}

      <div className="thread__scroll">
        {msgs.map((m) => <Bubble key={m.id} m={m} p={p} s={s} peerId={peerId} onMap={onMap} />)}
        <div ref={end} />
      </div>

      {panel === 'pay' && <PayPanel to={p.aver_id} name={p.display_name} onDone={(amount, receipt) => { setPanel(null); session.send(peerId, { t: 'aver_paid', amount, receipt }) }} />}
      {panel === 'ask' && <AskPanel s={s} onDone={(amount) => { setPanel(null); session.send(peerId, { t: 'aver_request', amount, to: s.me.aver.participant_id }) }} />}

      {isContact && (
        <div className="thread__tools">
          {p.aver_id && s.me?.aver && <button className="btn small" onClick={() => setPanel(panel === 'pay' ? null : 'pay')}>◈ {t('Pay')}</button>}
          {s.me?.aver && <button className="btn small" onClick={() => setPanel(panel === 'ask' ? null : 'ask')}>◈ {t('Ask to be paid')}</button>}
          <button className="btn small" onClick={shareLocation} title={t('Share my location for 30 minutes')}>📍</button>
          <Attach peerId={peerId} />
        </div>
      )}
      <form className="thread__compose" onSubmit={send}>
        <input className="field" placeholder={t('Message')} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className="btn primary" disabled={!draft.trim()} aria-label={t('Send')}>➤</button>
      </form>
    </div>
  )
}

const TIMERS = [[0, 'Off'], [3600, '1 hour'], [86400, '1 day'], [604800, '1 week']]
const timerLabel = (sec) => (TIMERS.find(([x]) => x === sec)?.[1] ?? `${sec} s`)

function Bubble({ m, p, s, peerId, onMap }) {
  const [paying, setPaying] = useState(false)
  const [menu, setMenu] = useState(false)
  if (m.t === 'unreadable') return <div className="sysline">🔒 {t('A message could not be read: one of your phones was restored. New messages are fine.')}</div>
  if (m.t === 'timer') {
    return <div className="sysline">⏱ {m.dir === 'out' ? t('You set disappearing messages: {v}', { v: t(timerLabel(m.seconds)) })
                                                    : t('{name} set disappearing messages: {v}', { name: p.display_name, v: t(timerLabel(m.seconds)) })}</div>
  }
  const status = m.dir === 'out' ? { sending: t('sending'), waiting: `◷ ${t('on your phone')}`, delivered: '✓✓', sent: t('sent'), failed: t('not sent') }[m.status] : ''
  let body
  if (m.t === 'text') body = <p>{m.body}</p>
  else if (m.t === 'aver_request') {
    body = m.dir === 'in' ? (
      <>
        <p>◈ {t('asks you to pay {amount} AVER', { amount: m.amount })}</p>
        {!paying && s.me?.aver && <button className="btn small primary" onClick={() => setPaying(true)}>{t('Pay')} {m.amount} AVER</button>}
        {paying && <PayPanel to={m.to} name={p.display_name} amount={m.amount}
                             onDone={(amount, receipt) => { setPaying(false); session.send(p.account_id, { t: 'aver_paid', amount, receipt }) }} />}
      </>
    ) : <p>◈ {t('You asked for {amount} AVER', { amount: m.amount })}</p>
  } else if (m.t === 'meet') body = <MeetBody m={m} who={m.dir === 'out' ? t('You') : p.display_name} onMap={onMap} />
  else if (m.t === 'file' && m.file) body = <FileBody m={m} s={s} p={p} />
  else if (m.t === 'aver_paid') body = <p>◈ {t('Paid {amount} AVER', { amount: m.amount })}</p>
  else if (m.t === 'location' && m.stop) body = <p className="faint">📍 {m.dir === 'in' ? t('{name} stopped sharing their location', { name: p.display_name }) : t('You stopped sharing your location')}</p>
  else if (m.t === 'location') body = (
    <>
      <p>📍 {m.dir === 'in'
        ? (m.live ? t('{name} shares their live location until {time}', { name: p.display_name, time: new Date(m.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }) : `${p.display_name} ${t('shared their location')}`)
        : (m.live ? t('You share your live location') : t('Share my location for 30 minutes'))}</p>
      {m.dir === 'in' && m.until > new Date().toISOString() && (
        <button className="btn small" onClick={() => onMap({ lat: m.lat, lng: m.lng, name: p.display_name, until: m.until })}>{t('Show on the map')}</button>
      )}
    </>
  )
  else body = <p className="faint">…</p>
  return (
    <div className={`bubble ${m.dir}${m.t !== 'text' && m.t !== 'file' ? ' special' : ''}${m.t === 'file' ? ' media' : ''}`} onClick={() => setMenu(!menu)}>
      {body}
      {menu && (
        <div className="row bubble__menu" onClick={(e) => e.stopPropagation()}>
          <button className="btn small ghost" onClick={() => session.deleteForMe(peerId, m.id)}>{t('Delete for me')}</button>
          {m.dir === 'out' && m.message_id && <button className="btn small danger" onClick={() => session.deleteForEveryone(peerId, m)}>{t('Delete for everyone')}</button>}
        </div>
      )}
      <span className="meta">{m.expires_in > 0 && '⏱ '}{new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} {status}{m.pq && <span className="pq" title={t('Post-quantum encrypted')}> PQ</span>}</span>
    </div>
  )
}

const WARN = {
  their_post_quantum_key_changed: 'Their post-quantum key has changed. Compare the safety number with them before writing; nothing is sent until then.',
  their_post_quantum_key_is_missing: 'Their post-quantum key is missing. Nothing is sent: someone may be trying to weaken the encryption.',
  kem_not_signed_by_its_owner: 'Their post-quantum key is not signed by them. Nothing is sent: someone may be in between.',
}

// How this chat is protected.
function Shield({ sec, fs }) {
  if (!sec.ok) return <span className="bad">⚠ {t('Not safe')}</span>
  if (!sec.pq) return <span>🔒 {t('Classical (their app is older)')}</span>
  return <span className="good">🔒 {t('Post-quantum')}{fs ? ` · ${t('forward secrecy')}` : ''}</span>
}

// Pay an AVER id: the payment's exact text is shown, then signed.
export function PayPanel({ to, name, amount: fixed, onDone }) {
  const [amount, setAmount] = useState(fixed ?? '')
  const [text, setText] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [chk, setChk] = useState(null)
  const [state, setState] = useState(null)
  const micro = aver.toMicro(amount)
  const go = async (e) => {
    e?.preventDefault()
    setState({ step: '…' })
    try {
      const done = await aver.pay(to, micro, `To ${name}`, (txt, checked) => new Promise((resolve) => { setText(txt); setChk(checked ?? null); setAnswer(() => resolve); setState(null) }))
      setText(null)
      onDone(amount, done.operation_id)
    } catch (x) {
      setText(null)
      setState(x.message === 'cancelled' ? null : { error: refusal(x) })
    }
  }
  if (text) return <Sign text={text} checked={chk} onAnswer={(ok) => answer(ok)} />
  return (
    <form className="panel row" onSubmit={go}>
      <input className="field amount" inputMode="decimal" placeholder="AVER" value={amount} readOnly={!!fixed} onChange={(e) => setAmount(e.target.value)} />
      <button className="btn primary" disabled={!micro || state?.step}>{t('Pay')}</button>
      {state?.error && <span className="error">{state.error.replace(/_/g, ' ')}</span>}
    </form>
  )
}

function AskPanel({ onDone }) {
  const [amount, setAmount] = useState('')
  return (
    <form className="panel row" onSubmit={(e) => { e.preventDefault(); if (aver.toMicro(amount)) onDone(amount) }}>
      <input className="field amount" inputMode="decimal" placeholder="AVER" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <button className="btn primary" disabled={!aver.toMicro(amount)}>{t('Send the request')}</button>
    </form>
  )
}

// How messages reach this contact: directly now, or waiting on this phone.
function LinkState({ s, p, peerId }) {
  const contact = s.contacts.find((x) => x.account_id === peerId)
  const n = session.waitingFor(peerId)
  if (!contact) return null
  if (!contact.mutual) return <div className="linkstate">{t('{name} has not added you yet. Your messages wait on your phone until they do and are online.', { name: p.display_name })}</div>
  if (session.isDirect(peerId)) return <div className="linkstate good">● {t('Direct connection: messages go phone to phone')}</div>
  if (s.presence[peerId]) return <div className="linkstate">◌ {t('Online, connecting directly…')}</div>
  if (n > 0) {
    const since = new Date(session.waitingSince(peerId))
    const when = since.toDateString() === new Date().toDateString() ? since.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : since.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    return (
      <div className="linkstate row">
        <span className="grow">{t('{name} is offline: {n} waiting on your phone since {when}, sent when you are both online.', { name: p.display_name, n, when })}</span>
        {session.canNudge(peerId)
          ? <button className="btn small" onClick={() => session.nudge(peerId)}>{t('Nudge')}</button>
          : <span className="faint small">{t('nudged')}</span>}
      </div>
    )
  }
  return <div className="linkstate">{t('{name} is offline. Messages go phone to phone when you are both online; nothing is kept on a server.', { name: p.display_name })}</div>
}

// A photo, a file, or a voice message (tap to record, tap again to send).
export function Attach({ peerId, onFile }) {
  const photo = useRef(null), doc = useRef(null)
  const [rec, setRec] = useState(null)
  const [err, setErr] = useState(null)
  const [camera, setCamera] = useState(false)
  const sendFile = (file, kind, extra) => (onFile ? onFile(file, kind, extra) : session.sendFile(peerId, file, kind, extra))
    .catch((x) => setErr(x.code === 'file_too_large' ? t(kind === 'video' ? 'Videos up to 100 MB.' : 'Files up to 25 MB.') : x.message))
  // From the gallery: a photo, or a video (sent as it is, played in the chat).
  const pick = (kind) => (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) sendFile(f, kind === 'image' && f.type.startsWith('video/') ? 'video' : kind) }
  const voice = async () => {
    setErr(null)
    if (rec) { rec.stop(); return }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg'].find((x) => MediaRecorder.isTypeSupported?.(x)) ?? ''
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
      const parts = [], started = Date.now()
      r.ondataavailable = (e) => e.data.size && parts.push(e.data)
      r.onstop = () => {
        stream.getTracks().forEach((x) => x.stop())
        setRec(null)
        const blob = new Blob(parts, { type: r.mimeType || type || 'audio/webm' })
        if (blob.size) sendFile(new File([blob], `voice.${/mp4/.test(blob.type) ? 'm4a' : /ogg/.test(blob.type) ? 'ogg' : 'webm'}`, { type: blob.type }), 'voice', { duration: Math.round((Date.now() - started) / 1000) })
      }
      r.start()
      setRec(r)
      setTimeout(() => r.state === 'recording' && r.stop(), 5 * 60 * 1000)
    } catch { setErr(t('Allow the microphone to record.')) }
  }
  return (
    <>
      <button className="btn small" onClick={() => photo.current?.click()} aria-label={t('Photo or video')}>🖼</button>
      <button className="btn small" onClick={() => setCamera(true)} aria-label={t('Video message')}>🎥</button>
      {camera && <VideoRecorder onClose={() => setCamera(false)} onSend={(file, extra) => { setCamera(false); sendFile(file, 'video', extra) }} />}
      <button className="btn small" onClick={() => doc.current?.click()} aria-label={t('File')}>📎</button>
      <button className={`btn small ${rec ? 'danger' : ''}`} onClick={voice} aria-label={t('Voice message')}>{rec ? `■ ${t('Send')}` : '🎤'}</button>
      <input ref={photo} type="file" accept="image/*,video/*" hidden onChange={pick('image')} />
      <input ref={doc} type="file" hidden onChange={pick('file')} />
      {err && <span className="error small">{err}</span>}
    </>
  )
}

// A file in the chat: here (shown, played or saved), or still coming.
export function FileBody({ m, s, p }) {
  const f = m.file
  const ready = s.progress[f.id] === 1
  const [url, setUrl] = useState(null)
  useEffect(() => { if (ready) session.fileUrl(f).then(setUrl).catch(() => {}) }, [ready, f])
  const pending = !ready && (
    <div className="faint small">{s.progress[f.id] > 0 ? t('Receiving… {p} %', { p: Math.round(s.progress[f.id] * 100) })
      : t("Comes directly from {name}'s phone when you are both online.", { name: p.display_name })}</div>
  )
  if (f.kind === 'image') {
    return (
      <div className="filemsg">
        <img className={`filemsg__img${url ? '' : ' blur'}`} src={url ?? f.thumb} alt="" style={{ aspectRatio: `${f.w} / ${f.h}` }} />
        {pending}
      </div>
    )
  }
  if (f.kind === 'video') {
    return (
      <div className="filemsg" onClick={(e) => e.stopPropagation()}>
        {url ? <video className="filemsg__img" controls playsInline preload="metadata" src={url} poster={f.thumb} style={{ aspectRatio: f.w && f.h ? `${f.w} / ${f.h}` : undefined }} />
          : <div className="filemsg__video-wait"><img className="filemsg__img blur" src={f.thumb} alt="" style={{ aspectRatio: f.w && f.h ? `${f.w} / ${f.h}` : undefined }} /><span>▶</span></div>}
        <div className="faint small">🎥 {f.duration != null ? `${f.duration} s · ` : ''}{sizeText(f.size)}</div>
        {pending}
      </div>
    )
  }
  if (f.kind === 'voice') {
    return (
      <div className="filemsg">
        {url ? <audio className="filemsg__audio" controls src={url} onClick={(e) => e.stopPropagation()} /> : <p>🎤 {t('Voice message')} · {f.duration ?? '?'} s</p>}
        {pending}
      </div>
    )
  }
  return (
    <div className="filemsg">
      <p>📄 {f.name} <span className="faint">· {sizeText(f.size)}</span></p>
      {url && <a className="btn small" href={url} download={f.name} onClick={(e) => e.stopPropagation()}>{t('Save')}</a>}
      {pending}
    </div>
  )
}
const sizeText = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`)

// Recording a video message: the camera (front or back), up to 1 minute,
// then send it, record again, or cancel. Moderate quality (about 1 Mbit/s,
// some 8 MB a minute), as it goes phone to phone.
const VIDEO_MAX_S = 60
function VideoRecorder({ onSend, onClose }) {
  const live = useRef(null)
  const [facing, setFacing] = useState('user')
  const [stream, setStream] = useState(null)
  const [rec, setRec] = useState(null)
  const [secs, setSecs] = useState(0)
  const [clip, setClip] = useState(null)        // { blob, url, secs }
  const [err, setErr] = useState(null)
  useEffect(() => {
    if (clip) return undefined
    let s = null, gone = false
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true },
                                          video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } })
      .then((x) => { if (gone) { x.getTracks().forEach((t2) => t2.stop()); return } s = x; setStream(x); if (live.current) live.current.srcObject = x })
      .catch(() => setErr(t('Allow the camera and the microphone to record.')))
    return () => { gone = true; s?.getTracks().forEach((t2) => t2.stop()) }
  }, [facing, clip])
  useEffect(() => { if (!rec) return undefined; const i = setInterval(() => setSecs((x) => x + 1), 1000); return () => clearInterval(i) }, [rec])
  useEffect(() => { if (rec && secs >= VIDEO_MAX_S) rec.stop() }, [secs, rec])
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip.url) }, [clip])
  const start = () => {
    const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((x) => MediaRecorder.isTypeSupported?.(x)) ?? ''
    const r = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 1_000_000, audioBitsPerSecond: 64_000 })
    const parts = [], started = Date.now()
    r.ondataavailable = (e) => e.data.size && parts.push(e.data)
    r.onstop = () => {
      const blob = new Blob(parts, { type: (r.mimeType || type || 'video/webm').split(';')[0] })
      setRec(null)
      setClip({ blob, url: URL.createObjectURL(blob), secs: Math.round((Date.now() - started) / 1000) })
    }
    setSecs(0)
    r.start(1000)
    setRec(r)
  }
  const send = () => {
    const ext = clip.blob.type.includes('mp4') ? 'mp4' : 'webm'
    onSend(new File([clip.blob], `video.${ext}`, { type: clip.blob.type }), { duration: clip.secs })
  }
  return (
    <div className="recorder">
      {clip ? <video className="recorder__view" src={clip.url} controls playsInline autoPlay />
        : <video ref={live} className={`recorder__view ${facing === 'user' ? 'mirror' : ''}`} autoPlay playsInline muted />}
      <div className="recorder__top">
        {rec ? <span className="recorder__rec">● {String(Math.floor(secs / 60)).padStart(2, '0')}:{String(secs % 60).padStart(2, '0')} / 01:00</span> : <span />}
        {!rec && !clip && <button className="btn small" onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')}>⟲ {t('Switch camera')}</button>}
      </div>
      {err && <p className="error center">{err}</p>}
      <div className="recorder__buttons">
        {clip ? (
          <>
            <button className="btn ghost" onClick={() => setClip(null)}>{t('Record again')}</button>
            <button className="btn primary" onClick={send}>{t('Send')} ({sizeText(clip.blob.size)})</button>
          </>
        ) : rec ? <button className="btn round stop" onClick={() => rec.stop()}>{t('Stop')}</button>
          : <button className="btn round go" disabled={!stream} onClick={start}>{t('Record')}</button>}
        <button className="btn ghost" onClick={() => { rec?.stop(); onClose() }}>{t('Cancel')}</button>
      </div>
    </div>
  )
}

// "Meet me at …": opens the map at the machine, with my own way on foot.
export function MeetBody({ m, who, onMap }) {
  return (
    <>
      <p>📍 {t('{who}: meet me at {name}', { who, name: m.name ?? '?' })}</p>
      {onMap && Number.isFinite(m.lat) && Number.isFinite(m.lng) && (
        <button className="btn small primary" onClick={(e) => { e.stopPropagation(); onMap({ lat: m.lat, lng: m.lng, name: m.name, machine: m.machine }) }}>🚶 {t('Show the way')}</button>
      )}
    </>
  )
}
