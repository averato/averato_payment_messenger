import * as kiosk from '../lib/kiosk.js'
import QRCode from 'qrcode'
import { useEffect, useRef, useState } from 'react'
import { fmtDate, fmtWhen, LANGS, language, setLanguage, t, useLanguage } from '../lib/i18n.js'
import { contactCode } from '../lib/crypto.js'
import { api } from '../lib/api.js'
import * as session from '../lib/session.js'
import { canInstall, install, installed, onInstallChange } from '../lib/install.js'
import * as sounds from '../lib/sounds.js'

// The release this device runs (built in: vite.config.js), not the newest on the
// server: an installed app that stays old shows it under Me.
// eslint-disable-next-line no-undef
const RUNNING = typeof __APM_RELEASE__ !== 'undefined' && __APM_RELEASE__ !== 'dev' ? String(__APM_RELEASE__) : null

export default function Me({ s }) {
  useLanguage()
  const [qr, setQr] = useState(null)
  const [soundOn, setSoundOn] = useState(sounds.enabled())
  const [release, setRelease] = useState(null)
  useEffect(() => { fetch('/release.json', { cache: 'no-store' }).then((r) => r.json()).then(setRelease).catch(() => {}) }, [])
  const [perm, setPerm] = useState(!session.pushSupported() ? 'unsupported' : Notification.permission)
  // While my code is on screen (with a one-time code in it), someone scanning it is added at once (in person).
  useEffect(() => {
    if (!s.me) return undefined
    const once = session.qrShown(true)
    if (!s.me?.username) return
    QRCode.toDataURL(`${contactCode(s.me.username, s.me.sign_pub, s.me.dsa_pub)}~${once}`, { margin: 1, width: 220 }).then(setQr)
    return () => session.qrShown(false)
  }, [s.me?.account_id, s.me?.username]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!s.me) return null
  return (
    <div className="screen">
      <div className="card center">
        <div className="avatar big">{s.me.display_name[0]}</div>
        <h2>{s.me.display_name}</h2>
        {s.me.username ? <div className="faint">@{s.me.username}</div> : <MyUsername />}
        {qr && <><img src={qr} alt="" className="qr" /><div className="faint">{t('Share my contact')}</div>
          <div className="faint small">{t('Someone next to you who scans this code is added at once, both ways.')}</div></>}
      </div>
      <div className="card">
        <div className="row wrap"><span className="grow">{t('Language')}</span>
          {LANGS.map(([code, name]) => <button key={code} className={`btn small ${language() === code ? 'primary' : ''}`} onClick={() => setLanguage(code)}>{name}</button>)}
        </div>
        <div className="row"><span className="grow">{t('Sounds (messages, calls)')}</span>
          <button className={`btn small ${soundOn ? 'primary' : ''}`} onClick={() => { sounds.setEnabled(!soundOn); setSoundOn(!soundOn); if (!soundOn) setTimeout(() => sounds.chime(), 50) }}>{soundOn ? t('On') : t('Off')}</button>
        </div>
        {soundOn && <Volume kind="ring" label={t('Ringtone volume')} />}
        {soundOn && <Volume kind="chime" label={t('Message sound volume')} />}
        <LockAfter />
        {perm !== 'unsupported' && (
          <div className="row"><span className="grow">{t('Notifications when the app is closed')}</span>
            {perm === 'granted' ? <span className="good">✓ {t('On')}</span>
              : perm === 'denied' ? <span className="faint">{t('Blocked in the browser settings')}</span>
                : <button className="btn small" onClick={() => session.enablePush(true).then(setPerm).catch(() => {})}>{t('Allow')}</button>}
          </div>
        )}
        <Install />
        <MeetingPoints />
        <KioskSetup s={s} />
        <NetworkId />
        <MyRelay />
      </div>
      <Devices />
      <Backup />
      {release && (
        <div className="card">
          <div className="row"><span className="grow">{t('App version')}</span><span className="mono">{(RUNNING ?? release.commit).slice(0, 12)}</span></div>
          {RUNNING && release.commit !== RUNNING && <p className="good">{t('a newer one is ready: close the app and open it again')} ({release.commit.slice(0, 12)})</p>}
          <p className="faint">{t('Every file of this app is listed with its hash in a release signed by Averato; anyone can check that this site serves exactly that release. The build is reproducible: the same source gives the same bytes. The source code is not public yet; Averato plans to publish it.')}</p>
        </div>
      )}
      <div className="card">
        <button className="btn" onClick={session.lock}>{t('Lock')}</button>
      </div>
    </div>
  )
}

// A backup of contacts and chats, in a file the person keeps (never on our server).
function Backup() {
  const [last, setLast] = useState(undefined)
  const [msg, setMsg] = useState(null)
  const file = useRef(null)
  useEffect(() => { session.lastBackup().then((x) => setLast(x ?? null)).catch(() => setLast(null)) }, [msg])
  const save = async () => {
    setMsg(null)
    try {
      const { blob, name } = await session.exportBackup()
      const f = new File([blob], name, { type: 'application/octet-stream' })
      if (navigator.canShare?.({ files: [f] }) && /Android|iPhone|iPad/.test(navigator.userAgent)) {
        await navigator.share({ files: [f], title: name }).catch(() => {})
      } else {
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 10000)
      }
      setMsg({ ok: t('Backup saved: {name}', { name }) })
    } catch (x) { setMsg({ bad: x.message }) }
  }
  const restore = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setMsg(null)
    try {
      const r = await session.importBackup(await f.text())
      setMsg({ ok: t('Restored: {c} contacts and {m} messages (backup of {d}).', { c: r.contacts, m: r.messages, d: fmtDate(r.made) }) })
    } catch (x) {
      setMsg({ bad: t({ not_a_backup: 'This is not an Averato Messenger backup.', backup_of_another_account: 'This backup belongs to another account.',
                        backup_not_opened: 'This backup does not open with this account\'s recovery words.' }[x.code] ?? x.message) })
    }
  }
  const old = last === null || (last && Date.now() - Date.parse(last) > 7 * 86400000)
  return (
    <div className="card">
      <b>{t('Backup of contacts and chats')}</b>
      <p className="hint">{t('Your contacts and chats are only on this phone. Save a backup file (encrypted with your recovery words) and keep it somewhere safe: on a new phone, after the recovery words, restore it here.')}</p>
      {last !== undefined && <p className={old ? 'warn-text' : 'faint'}>{last ? t('Last backup: {d}', { d: fmtWhen(last) }) : t('No backup yet.')}</p>}
      <div className="row">
        <button className="btn primary" onClick={save}>{t('Save a backup file')}</button>
        <button className="btn" onClick={() => file.current?.click()}>{t('Restore from a file')}</button>
        <input ref={file} type="file" accept=".amb,application/octet-stream,application/json" hidden onChange={restore} />
      </div>
      {msg?.ok && <p className="good">{msg.ok}</p>}
      {msg?.bad && <p className="error">{msg.bad}</p>}
    </div>
  )
}

// This account's devices: add one with the recovery words; remove a lost one.
function Devices() {
  const [list, setList] = useState(null)
  const [msg, setMsg] = useState(null)
  const load = () => api.devices().then((r) => setList(r.devices)).catch((x) => setMsg(x.message))
  useEffect(() => { load() }, [])
  const remove = async (d) => {
    if (!window.confirm(t('Remove {name}? It will no longer open this account; its chats there can no longer be read.', { name: d.label ?? t('that device') }))) return
    try { await api.removeDevice(d.device_id); load() } catch (x) { setMsg(x.message) }
  }
  if (!list) return null
  return (
    <div className="card">
      <b>{t('Your devices')}</b>
      {list.map((d) => (
        <div key={d.device_id} className="row line">
          <span className="grow">{d.label ?? t('Device')}{d.this && <span className="good"> · {t('this one')}</span>}
            <div className="faint">{t('added {a}', { a: fmtDate(d.added_at) })}{d.seen_at ? ` · ${t('last seen {s}', { s: fmtWhen(d.seen_at) })}` : ''}</div></span>
          {!d.this && <button className="btn small ghost" onClick={() => remove(d)}>{t('Remove')}</button>}
        </div>
      ))}
      <p className="hint">{t('To use this account on another device too (a laptop, a tablet): open this site there, choose "I have recovery words", and set a PIN for that device. Your contacts and chats then come to it from your devices directly, and messages reach whichever of your devices is online.')}</p>
      {msg && <p className="error">{msg}</p>}
    </div>
  )
}

// Installing the app: Android and desktop browsers offer it (a button);
// on iPhone and iPad it is Share, then Add to Home Screen, and only then
// do notifications work there.
const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export function Install() {
  const [, redraw] = useState(0)
  useEffect(() => onInstallChange(() => redraw((x) => x + 1)), [])
  if (installed()) return <div className="row"><span className="grow faint">✓ {t('Installed on this device.')}</span></div>
  if (ios()) {
    return (
      <div className="ios-guide">
        <b>{t('On iPhone: add the app to the home screen')}</b>
        <ol>
          <li>{t('In Safari, tap Share (the square with an arrow up).')}</li>
          <li>{t('Choose "Add to Home Screen", then "Add".')}</li>
          <li>{t('Open Averato from the home screen and allow notifications under Me.')}</li>
        </ol>
        <p className="faint">{t('Without this, iPhone shows no notifications for web apps.')}</p>
      </div>
    )
  }
  return (
    <div className="row"><span className="grow">{t('Install the app: add it to your home screen.')}</span>
      {canInstall() && <button className="btn small primary" onClick={install}>{t('Install')}</button>}
    </div>
  )
}

// An account made before names became unreadable, brought back on a new
// phone: the server no longer knows its username, so the person gives it once
// (checked: it must lead to this account).
function MyUsername() {
  const [u, setU] = useState('')
  const [err, setErr] = useState(null)
  return (
    <form className="row" onSubmit={async (e) => { e.preventDefault(); try { await session.setMyUsername(u) } catch { setErr(t('That is not your username.')) } }}>
      <p className="hint">{t('This phone does not know your username yet. Enter it once:')}</p>
      <input className="field" placeholder={t('Username')} autoCapitalize="none" value={u} onChange={(e) => setU(e.target.value)} />
      <button className="btn small primary">{t('Save')}</button>
      {err && <p className="bad">{err}</p>}
    </form>
  )
}

// A sound's volume, with a button to hear it.
function Volume({ kind, label }) {
  const [v, setV] = useState(Math.round(sounds.volume(kind) * 100))
  return (
    <div className="row volume">
      <span className="grow">{label}</span>
      <input type="range" min="0" max="100" step="5" value={v} aria-label={label}
             onChange={(e) => { const n = Number(e.target.value); setV(n); sounds.setVolume(kind, n / 100) }}
             onPointerUp={() => sounds.test(kind)} onKeyUp={() => sounds.test(kind)} />
      <span className="faint volume__n">{v}%</span>
      <button className="btn small" onClick={() => sounds.test(kind)} aria-label={t('Test')}>▶</button>
    </div>
  )
}


// Other meeting points (docs/MEETING_POINT.md): anyone may run one. This phone
// joins all of them; people meet through any they share. Nothing passes through
// them but connection setup, and they keep nothing.
// Kiosk mode (lib/kiosk.js): this device becomes a vending machine's screen, where customers can
// only call the machine's support group. For the technician setting the machine up.
function KioskSetup({ s }) {
  const groups = Object.values(s.groups ?? {}).filter((g) => !g.left)
  const [open, setOpen] = useState(false)
  const [v, setV] = useState({ gid: groups[0]?.id ?? '', machine: s.me?.display_name ?? '', pin: '' })
  const [err, setErr] = useState(null)
  if (!open) return <div className="row"><span className="grow faint small">{t('A vending machine\'s screen')}</span><button className="btn small" onClick={() => setOpen(true)}>🏪 {t('Use this device as a machine\'s screen')}</button></div>
  const go = async (e) => {
    e.preventDefault()
    if (!v.gid) return setErr(t('First make a group with the support team (and this account) in it.'))
    try { await session.checkPin(v.pin); kiosk.enable(v.gid, v.machine.trim() || s.me?.display_name) } catch { setErr(t('Wrong PIN.')) }
  }
  return (
    <form className="col" onSubmit={go}>
      <b>🏪 {t('Use this device as a machine\'s screen')}</b>
      <p className="faint" style={{ margin: 0 }}>{t('Customers at the machine will only be able to call the support group: no chats, no AVER, no wallet. The device stays unlocked. To leave: hold the logo for 5 seconds, then the PIN.')}</p>
      <label className="col faint">{t('Support group')}
        <select className="field" value={v.gid} onChange={(e) => setV({ ...v, gid: e.target.value })}>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
      <label className="col faint">{t('The machine, as support sees it')}
        <input className="field" value={v.machine} onChange={(e) => setV({ ...v, machine: e.target.value })} maxLength={80} /></label>
      <input className="field" type="password" inputMode="numeric" placeholder="PIN" value={v.pin} onChange={(e) => setV({ ...v, pin: e.target.value })} />
      <div className="row"><button className="btn primary">{t('Start kiosk mode')}</button><button type="button" className="btn ghost" onClick={() => setOpen(false)}>{t('Cancel')}</button></div>
      {err && <p className="error">{err}</p>}
    </form>
  )
}

function MeetingPoints() {
  const [list, setList] = useState(session.extraMeetingPoints())
  const [url, setUrl] = useState('')
  const save = (l) => { session.setExtraMeetingPoints(l); setList(session.extraMeetingPoints()); session.meetingPointsChanged() }
  const ok = /^wss:\/\/[a-z0-9.-]+(:\d+)?\/[^\s]*$/i.test(url.trim())
  return (
    <details className="meeting-points">
      <summary>{t('Meeting points')} ({list.length + 1})</summary>
      <p className="hint">{t('Phones find each other at meeting points, which pass only connection setup and keep nothing. This site\'s is always used; add others, run by anyone, so you are never dependent on one.')}</p>
      <div className="faint">• {location.host} ({t('this site')})</div>
      {list.map((u) => <div key={u} className="row"><span className="grow mono small">{u}</span><button className="btn ghost small" onClick={() => save(list.filter((x) => x !== u))}>{t('Remove')}</button></div>)}
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (ok) { save([...list, url.trim()]); setUrl('') } }}>
        <input className="field" placeholder="wss://example.org/ws/rv" value={url} onChange={(e) => setUrl(e.target.value)} autoCapitalize="none" />
        <button className="btn small" disabled={!ok}>{t('Add')}</button>
      </form>
    </details>
  )
}

// My identity in the agent network: my account's hybrid key (Ed25519 + ML-DSA-65).
// An agent's operator lists it in a grant to let me decide that agent's proposals.
function NetworkId() {
  const [id, setId] = useState(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => { session.myNetworkId().then(setId) }, [])
  if (!id) return null
  return (
    <div className="row network-id">
      <span className="grow faint small">{t('Your agent-network id')}: <span className="mono" title={id} data-id={id}>{id.slice(0, 24)}…</span></span>
      <button className="btn small" onClick={() => navigator.clipboard?.writeText(id).then(() => setCopied(true)).catch(() => {})}>{copied ? `✓ ${t('Copied')}` : t('Copy')}</button>
    </div>
  )
}

// My own relay (O-3): a TURN server I run or choose, used only when no direct
// path works; never one of Averato's. Kept on this device only, encrypted.
function MyRelay() {
  const cur = session.myRelays()
  const [f, setF] = useState({ urls: cur.list[0]?.urls ?? '', username: cur.list[0]?.username ?? '', credential: '', only: cur.only })
  const [saved, setSaved] = useState(false)
  const ok = !f.urls || /^turns?:[^\s]+$/.test(f.urls.trim())
  const save = async (e) => {
    e.preventDefault()
    const list = f.urls.trim() ? [{ urls: f.urls.trim(), username: f.username.trim(), credential: f.credential || undefined }] : []
    await session.setMyRelays(list, f.only)
    setSaved(true)
  }
  return (
    <details className="my-relay">
      <summary>{t('My relay (optional)')}{cur.list.length ? ` · ${cur.only ? t('only through it') : t('when needed')}` : ''}</summary>
      <p className="hint">{t('Calls and messages go directly between devices. Some networks block that: a relay of your own (a TURN server you run or choose) then carries them, still encrypted end to end. Averato runs none.')}</p>
      <form className="col" onSubmit={save}>
        <input className="field" placeholder="turns:relay.example.org:5349" value={f.urls} onChange={(e) => { setF({ ...f, urls: e.target.value }); setSaved(false) }} autoCapitalize="none" />
        <input className="field" placeholder={t('User name')} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoCapitalize="none" />
        <input className="field" type="password" placeholder={cur.list[0]?.hasCredential ? t('Password (saved; type to change)') : t('Password')} value={f.credential} onChange={(e) => setF({ ...f, credential: e.target.value })} />
        <label className="row"><input type="checkbox" checked={f.only} onChange={() => setF({ ...f, only: !f.only })} /> {t('Only through my relay (the people I connect to don\'t see my IP address)')}</label>
        <button className="btn small" disabled={!ok}>{saved ? `✓ ${t('Saved')}` : t('Save')}</button>
      </form>
    </details>
  )
}

// When the PIN is asked again: after this long without using the app (never during
// a call). Until then, closing and reopening the app doesn't ask for it.
function LockAfter() {
  const [m, setM] = useState(session.lockAfterMin())
  const label = (x) => (x < 60 ? t('{n} minutes', { n: x }) : x < 1440 ? t('{n} hours', { n: x / 60 }) : x === 1440 ? t('1 day') : x === 10080 ? t('1 week') : t('30 days'))
  return (
    <div className="col lock-after">
      <div className="row"><span className="grow">{t('Ask for the PIN after')}</span>
        <select className="field small" value={m} onChange={(e) => { const v = Number(e.target.value); session.setLockAfterMin(v); setM(v) }} aria-label={t('Ask for the PIN after')}>
          {session.LOCK_CHOICES.map((x) => <option key={x} value={x}>{label(x)}</option>)}
        </select></div>
      <p className="faint small">{t('without using the app; never during a call. Until then, anyone holding this unlocked phone can open the app.')}</p>
    </div>
  )
}
