import { useEffect, useState } from 'react'
import AgentsView from './components/AgentsView.jsx'
import AverView from './components/AverView.jsx'
import MarketView from './components/MarketView.jsx'
import KioskView from './components/KioskView.jsx'
import * as kiosk from './lib/kiosk.js'
import CallOverlay from './components/CallOverlay.jsx'
import GroupCallOverlay from './components/GroupCallOverlay.jsx'
import Chats from './components/Chats.jsx'
import Locked from './components/Locked.jsx'
import MapView from './components/MapView.jsx'
import Me from './components/Me.jsx'
import Welcome, { Words } from './components/Welcome.jsx'
import { api } from './lib/api.js'
import * as averLib from './lib/aver.js'
import { t, useLanguage } from './lib/i18n.js'
import CheckoutPage from './components/CheckoutPage.jsx'
import * as rings from './lib/rings.js'
import * as session from './lib/session.js'
import { canInstall, install, onInstallChange } from './lib/install.js'

// No account on this phone -> Welcome; locked -> the PIN; unlocked -> the
// tabs. A call shows over everything.
// A shop's payment page (merchant checkout): viewed without an account, so it
// is decided before anything of the session.
const CHECKOUT = /^\/pay\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(window.location.pathname)

// Someone moving this account to a new phone (P-6): warned on every screen
// while the app is open, read every two minutes, whether or not this phone can
// receive pushes (a phone without Google's push service, or with notifications
// blocked, still sees it here). The old phone has 3 days to cancel.
function RecoveryWarning({ aver: hasAver, onOpen }) {
  const [r, setR] = useState(null)
  useEffect(() => {
    if (!hasAver) return undefined
    let gone = false
    const read = () => averLib.recovery().then((x) => { if (!gone) setR(x?.recovery ?? null) }).catch(() => {})
    read()
    const i = setInterval(read, 120000)
    const onVis = () => { if (document.visibilityState === 'visible') read() }
    document.addEventListener('visibilitychange', onVis)
    return () => { gone = true; clearInterval(i); document.removeEventListener('visibilitychange', onVis) }
  }, [hasAver])
  if (r?.state !== 'started') return null
  return (
    <div className="offline" role="alert" style={{ cursor: 'pointer' }} onClick={onOpen}>
      ⚠ {t('Someone is moving your account to a new phone. If it is not you, open Account security and cancel now.')}
    </div>
  )
}

// Operations alerts (the platform's monitors): for the people told about them
// (the owner), the latest from the last six hours as a red line until dismissed.
// Everyone else's server answers an empty list. Read every two minutes.
function OpsAlert() {
  const [a, setA] = useState(null)
  const [gone, setGone] = useState(() => { try { return Number(localStorage.getItem('apm-ops-seen')) || 0 } catch { return 0 } })
  useEffect(() => {
    let off = false
    const read = () => api.opsAlerts().then((r) => { if (!off) setA((r?.alerts ?? [])[0] ?? null) }).catch(() => {})
    read()
    const i = setInterval(read, 120000)
    return () => { off = true; clearInterval(i) }
  }, [])
  if (!a || a.at <= gone || Date.now() / 1000 - a.at > 6 * 3600) return null
  const dismiss = () => { setGone(a.at); try { localStorage.setItem('apm-ops-seen', String(a.at)) } catch { /* private mode */ } }
  return (
    <div className="offline" role="alert">
      🛠 {a.text} <button className="btn ghost small" onClick={dismiss} aria-label={t('Dismiss')}>✕</button>
    </div>
  )
}

export default function App() {
  useLanguage()
  if (CHECKOUT) return <CheckoutPage id={CHECKOUT[1]} />
  return <Messenger />
}

function Messenger() {
  const [s, setS] = useState(session.snapshot())
  // A payment link (a vending machine's QR scanned with the phone's own camera: https://…/r/<request id>):
  // kept until paid or looked at (the PIN may come first), and the AVER tab opened at it.
  const [tab, setTab] = useState(() => {
    // The energy desk's sign-in as a link (/d/<login id>), for a desk on the same device.
    const d = /^\/d\/([A-Za-z0-9_-]{8,64})$/.exec(window.location.pathname)
    if (d) {
      try { sessionStorage.setItem('apm-desk-link', d[1]) } catch { /* private mode */ }
      window.history.replaceState(null, '', '/')
      return 'aver'
    }
    const m = /^\/r\/([0-9a-f-]{36})$/.exec(window.location.pathname)
    // A link already taken but not yet shown (the app restarted around the PIN): still the AVER tab.
    if (!m) { try { if (sessionStorage.getItem('apm-pay-link') || sessionStorage.getItem('apm-desk-link')) return 'aver' } catch { /* private mode */ } return 'chats' }
    try { sessionStorage.setItem('apm-pay-link', m[1]) } catch { /* private mode */ }
    window.history.replaceState(null, '', '/')
    return 'aver'
  })
  const [focus, setFocus] = useState(null)
  const [openChat, setOpenChat] = useState(null)       // a thread another tab asked for
  const [testCity, setTestCity] = useState(false)
  useEffect(() => { const off = session.subscribe(setS); session.load(); return off }, [])
  useEffect(() => {
    api.info().then((i) => {
      setTestCity(!!i.test_city)
      window.__testCity = !!i.test_city
      // The marketplace is its own setting (a test city always has it); an
      // older server sends none, and then it followed the test city.
      window.__market = i.market === undefined ? !!i.test_city : !!i.market
      // The Payment Rings: only where this site's Ledger serves them.
      window.__rings = !!i.rings
      // Which contracts this chain holds is learned by lib/rings.js on its first
      // call that works: here there is no session yet, so asking would only fail.
    }).catch(() => {})
  }, [])
  useEffect(() => {
    // Using the app: taps, typing, scrolling.
    const touch = () => session.touch()
    const evs = ['pointerdown', 'keydown', 'wheel', 'touchmove']
    evs.forEach((e) => window.addEventListener(e, touch, { passive: true }))
    return () => evs.forEach((e) => window.removeEventListener(e, touch))
  }, [])

  const [, redraw] = useState(0)
  useEffect(() => onInstallChange(() => redraw((x) => x + 1)), [])
  useEffect(() => kiosk.onChange(() => redraw((x) => x + 1)), [])
  if (s.device === undefined) return null
  const banner = testCity && <div className="testcity">{t('TEST CITY: test AVER only, not real money. Accounts here are separate from averato.com.')}</div>
  if (!s.device) return <>{banner}<Welcome /></>
  if (!s.unlocked) return <>{banner}<Locked device={s.device} /></>
  if (s.words) return <>{banner}<Words words={s.words} /></>
  // A vending machine's screen: only calling its support group.
  if (kiosk.config()) return <>{banner}<KioskView s={s} /><GroupCallOverlay s={s} /></>
  const unread = Object.values(s.unread).reduce((a, b) => a + b, 0)
  return (
    <div className="app">
      <header className="brandbar">
        <img src="/brand/logo-horizontal-white.png" alt="Averato" />
        <span className="brandbar__name">Averato</span>
        <span className="brandbar__end">
          {canInstall() && <button className="btn small brandbar__install" onClick={install} title={t('Open Averato in its own window, apart from the browser')}>⤓ {t('Install')}</button>}
        </span>
      </header>
      {/* On every screen of a test city, signed in or not, in the browser or installed:
          nothing there is real money, and a film or a screenshot must say so. */}
      {banner}
      {!s.online && <div className="offline">{t('Offline: reconnecting…')}</div>}
      {s.note?.kind === 'nearby' && Date.now() - s.note.at < 60000 && (
        <div className="note" onClick={() => { setFocus({ lat: s.note.lat, lng: s.note.lng, name: s.note.machine, machine: s.note.id }); setTab('map'); session.dismissNote() }}>
          ◆ {t('{name} is at {machine} too', { name: s.note.name, machine: s.note.machine })}
          <button className="btn ghost small" onClick={(e) => { e.stopPropagation(); session.dismissNote() }}>✕</button>
        </div>
      )}
      <RecoveryWarning aver={!!s.me?.aver} onOpen={() => setTab('aver')} />
      <OpsAlert />
      <main className="app__main">
        {tab === 'chats' && <Chats s={s} onMap={(f) => { setFocus(f); setTab('map') }}
                                   openChat={openChat} onOpened={() => setOpenChat(null)} />}
        {tab === 'agents' && <AgentsView s={s} onOpenChat={(key) => { setOpenChat(key); setTab('chats') }} />}
        {tab === 'map' && <MapView s={s} focus={focus} />}
        {tab === 'market' && <MarketView s={s} />}
        {tab === 'aver' && <AverView s={s} />}
        {tab === 'me' && <Me s={s} />}
      </main>
      <nav className="tabs">
        {[['chats', '💬', t('Chats')], ['agents', '🤖', t('Agents')], ['map', '🗺', t('Map')], ['market', '🛒', t('Market')], ['aver', '◈', 'AVER'], ['me', '☺', t('Me')]].map(([k, icon, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            <span className="icon">{icon}</span>{label}{k === 'chats' && unread > 0 && <span className="badge">{unread}</span>}
          </button>
        ))}
      </nav>
      <CallOverlay s={s} />
      <GroupCallOverlay s={s} />
    </div>
  )
}
