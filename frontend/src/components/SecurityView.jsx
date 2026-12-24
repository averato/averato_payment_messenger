// Account security (P-6). Recovery through trusted contacts: the person names
// people they trust and how many of them must confirm; if the phone is lost,
// any of them asks for the account to move to the new phone's wallet, each
// confirms by signing the account contract's own text, and after 3 days the
// account answers to the new wallet. The old phone, if still in hand, can stop
// it in those 3 days. Nothing of Averato's can move an account by itself.
import { refusal } from '../lib/refusals.js'
import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import * as aver from '../lib/aver.js'
import { t, fmtWhen } from '../lib/i18n.js'
import Sign from './Sign.jsx'
import * as session from '../lib/session.js'

const why = (e) => refusal(e)   // a known refusal in words (lib/refusals.js), otherwise its code
const WALLET = /^0x[0-9a-fA-F]{40}$/

export default function SecurityView({ s, onBack }) {
  const [r, setR] = useState(null)
  const [tick, setTick] = useState(0)
  const [text, setText] = useState(null)
  const [label, setLabel] = useState(null)
  const [chk, setChk] = useState(null)       // what this phone read in the transaction
  const [answer, setAnswer] = useState(null)
  const [err, setErr] = useState(null)
  useEffect(() => { aver.recovery().then(setR).catch((e) => { setR({}); setErr(why(e)) }) }, [tick])
  const again = () => { setTick((x) => x + 1); setTimeout(() => setTick((x) => x + 1), 6000) }
  // Everything here changes who controls the account, never moves money.
  const signing = (shown, checked) => new Promise((resolve) => { setChk(checked ?? null); setLabel(t('Sign')); setText(shown); setAnswer(() => (ok) => { setText(null); setLabel(null); resolve(ok) }) })
  const run = async (fn) => { setErr(null); try { await fn(); again() } catch (e) { if (e.code !== 'cancelled' && e.message !== 'cancelled') setErr(why(e)) } }

  if (text) return <div className="screen"><div className="card"><Sign text={text} checked={chk} label={label} onAnswer={(ok) => answer(ok)} /></div></div>
  const old = r?.auth === 'company'                // an account not yet moved to the new contracts
  const rec = r?.recovery
  return (
    <div className="screen">
      <div className="row" style={{ padding: '0 4px' }}>
        <button className="btn small" onClick={onBack}>← {t('Back')}</button>
        <b className="grow" style={{ textAlign: 'center' }}>🛡 {t('Account security')}</b>
      </div>
      {err && <div className="card"><p className="error">{err}</p></div>}
      {r === null && <div className="card faint">…</div>}

      {rec?.state === 'started' && (
        <div className="card" style={{ borderColor: 'var(--bad, #c0392b)' }}>
          <p className="error big">⚠ {t('Someone is moving your account to a new phone on {date}. If it is not you, cancel now.', { date: fmtWhen(rec.ready_at) })}</p>
          <p className="faint small">{t('New wallet: {w}', { w: rec.new_eth })}</p>
          <button className="btn primary" onClick={() => run(() => aver.cancelRecovery(signing))}>{t('Cancel the move')}</button>
        </div>
      )}
      {rec?.state === 'open' && (
        <div className="card"><p className="warn-text">{t('A recovery of your account has been asked for: {c} of {n} trusted contacts have confirmed.', { c: rec.confirmed ?? 0, n: rec.needed })}</p></div>
      )}

      <Alerts />
      {r && !old && <Contacts s={s} r={r} signing={signing} run={run} />}
      {r && old && <div className="card"><p className="hint">{t('Recovery through trusted contacts comes when your account moves to the new account contracts.')}</p></div>}

      {r?.asked_of_me?.length > 0 && <AskedOfMe list={r.asked_of_me} run={run} />}
      {r && <HelpSomeone s={s} run={run} onAsked={again} />}
      <MyWallet signing={signing} run={run} />
    </div>
  )
}

// The people I trust to help me recover, and how many must confirm.
function Contacts({ s, r, signing, run }) {
  const mine = s?.me?.aver?.participant_id
  const people = (s?.contacts ?? []).filter((p) => p.aver_id && p.aver_id !== mine)
  const current = (r.contacts ?? []).map((c) => c.participant_id)
  const [edit, setEdit] = useState(false)
  const [picked, setPicked] = useState(current)
  const [needed, setNeeded] = useState(r.needed ?? 2)
  const toggle = (id) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : picked.length < 5 ? [...picked, id] : picked)
  const ok = picked.length >= 1 && needed >= 1 && needed <= picked.length
  return (
    <div className="card">
      <h3>{t('Trusted contacts')}</h3>
      {!edit && (
        <>
          {r.contacts?.length
            ? <p>{t('{n} of these people must confirm before your account can move to a new phone:', { n: r.needed })} {r.contacts.map((c) => c.name).join(', ')}</p>
            : <p className="hint">{t('No one yet. If you lose this phone and your recovery words, the people you choose here can help you get your account back.')}</p>}
          <button className="btn small" onClick={() => { setPicked(current); setNeeded(r.needed ?? Math.min(2, Math.max(1, current.length))); setEdit(true) }}>{r.contacts?.length ? t('Change') : t('Choose trusted contacts')}</button>
        </>
      )}
      {edit && (
        <>
          <p className="faint small">{t('Choose up to 5 people you trust (2 of 3 is a good choice). They can only confirm a move together; none of them alone can do anything.')}</p>
          {people.length === 0 && <p className="hint">{t('Your contacts with an AVER account appear here.')}</p>}
          {people.map((p) => (
            <label key={p.aver_id} className="row">
              <input type="checkbox" checked={picked.includes(p.aver_id)} onChange={() => toggle(p.aver_id)} />
              <span className="grow">{p.display_name}</span>
            </label>
          ))}
          <div className="row">
            <span className="grow">{t('How many must confirm')}</span>
            <select className="field" value={needed} onChange={(e) => setNeeded(Number(e.target.value))} aria-label={t('How many must confirm')}>
              {Array.from({ length: Math.max(1, picked.length) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="row">
            <button className="btn small primary" disabled={!ok} onClick={() => run(async () => { await aver.setTrustedContacts(picked, needed, signing); setEdit(false) })}>{t('Save')}</button>
            <button className="btn small" onClick={() => setEdit(false)}>{t('Cancel')}</button>
          </div>
        </>
      )}
    </div>
  )
}

// Recoveries where I am one of the trusted contacts: the exact text, then my signature.
function AskedOfMe({ list, run }) {
  return (
    <div className="card">
      <h3>{t('Someone needs your help')}</h3>
      {list.map((q) => {
        const read = aver.readRecoveryText(q.text)
        const name = q.person?.name ?? q.name ?? '?'
        return (
          <div key={q.request_id} className="line">
            {read
              ? <p>{t('You confirm that {name}\'s account moves to a new phone, with the wallet {w}. Only confirm if {name} asked you themselves.', { name, w: read.newWallet })}</p>
              : <p className="error">{t('This request does not carry a recovery text; it cannot be confirmed.')}</p>}
            <pre className="mono small" style={{ whiteSpace: 'pre-wrap' }}>{q.text}</pre>
            <div className="faint small">{t('{c} of {n} have confirmed', { c: q.confirmed ?? 0, n: q.needed })}{q.state ? ` · ${q.state}` : ''}</div>
            {read && q.state === 'open' && !q.confirmed_by_me && (
              <button className="btn small primary" onClick={() => run(() => aver.confirmRecovery(q))}>{t('Confirm')}</button>
            )}
          </div>
        )
      })}
    </div>
  )
}

// A contact lost their phone: ask for their account to move to their new wallet.
function HelpSomeone({ s, run, onAsked }) {
  const [open, setOpen] = useState(false)
  const [who, setWho] = useState('')
  const [wallet, setWallet] = useState('')
  const [asked, setAsked] = useState(null)
  const mine = s?.me?.aver?.participant_id
  const people = (s?.contacts ?? []).filter((p) => p.aver_id && p.aver_id !== mine)
  if (!open) return <div className="card"><button className="btn small" onClick={() => setOpen(true)}>{t('Help someone recover their account')}</button></div>
  if (asked) {
    const read = aver.readRecoveryText(asked.text)
    return (
      <div className="card">
        <p>{t('Asked. Now confirm it yourself, then the other trusted contacts confirm in their own messengers.')}</p>
        <pre className="mono small" style={{ whiteSpace: 'pre-wrap' }}>{asked.text}</pre>
        {read && <button className="btn small primary" onClick={() => run(async () => { await aver.confirmRecovery(asked, wallet); setAsked(null); setOpen(false); onAsked?.() })}>{t('Confirm')}</button>}
      </div>
    )
  }
  return (
    <div className="card">
      <h3>{t('Help someone recover their account')}</h3>
      <p className="faint small">{t('Only for a person who has named you as a trusted contact, and who asked you themselves. On their new phone they see their new wallet; type or paste it here.')}</p>
      <select className="field" value={who} onChange={(e) => setWho(e.target.value)} aria-label={t('Whose account')}>
        <option value="">{t('Whose account…')}</option>
        {people.map((p) => <option key={p.aver_id} value={p.aver_id}>{p.display_name}</option>)}
      </select>
      <input className="field mono" value={wallet} onChange={(e) => setWallet(e.target.value.trim())} placeholder="0x…" aria-label={t('Their new wallet')} />
      <div className="row">
        <button className="btn small primary" disabled={!who || !WALLET.test(wallet)} onClick={() => run(async () => setAsked(await aver.askRecovery(who, wallet)))}>{t('Ask for the move')}</button>
        <button className="btn small" onClick={() => setOpen(false)}>{t('Cancel')}</button>
      </div>
    </div>
  )
}

// This phone's wallet: shown for a recovery (to a trusted contact), and moving
// the account to a new phone's wallet while this one still works.
function MyWallet({ signing, run }) {
  const [qr, setQr] = useState(null)
  const [show, setShow] = useState(false)
  const [move, setMove] = useState(false)
  const [to, setTo] = useState('')
  let me = null
  try { me = aver.myWallet() } catch { /* locked */ }
  useEffect(() => { if (show && me) QRCode.toDataURL(me, { margin: 1, width: 220 }).then(setQr).catch(() => {}) }, [show, me])
  return (
    <div className="card">
      <h3>{t('This phone\'s wallet')}</h3>
      <div className="mono small" style={{ wordBreak: 'break-all' }}>{me ?? '…'}</div>
      <p className="faint small">{t('If you are recovering an account on this phone, show this to one of your trusted contacts.')}</p>
      <div className="row">
        <button className="btn small" onClick={() => setShow(!show)}>{show ? t('Hide') : t('Show as QR code')}</button>
        <button className="btn small" onClick={() => setMove(!move)}>{t('Move my account to a new phone')}</button>
      </div>
      {show && qr && <img src={qr} alt="" className="qr" />}
      {move && (
        <>
          <p className="faint small">{t('While this phone still works: on the new phone, open this screen and copy its wallet here. From then on, only the new phone signs for your account.')}</p>
          <input className="field mono" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x…" aria-label={t('The new phone\'s wallet')} />
          <button className="btn small primary" disabled={!WALLET.test(to) || to.toLowerCase() === me?.toLowerCase()} onClick={() => run(async () => { await aver.changeMyWallet(to, signing); setMove(false); setTo('') })}>{t('Move it')}</button>
        </>
      )}
    </div>
  )
}

// Account alerts (opt-in, owner 20 Dec 2026): only if switched on does the
// server keep this phone's push address under my account, to wake it when
// someone asks to move my account to a new phone, when support answers or a
// payment of mine is reported. The alert itself is empty: "open the app".
function Alerts() {
  const [st, setSt] = useState(null)
  const [err, setErr] = useState(null)
  useEffect(() => { session.accountAlerts().then(setSt).catch(() => setSt({ on: false })) }, [])
  const flip = async () => {
    setErr(null)
    try { setSt(await session.accountAlerts(!st?.on)) } catch (e) {
      // A push subscription the phone refuses (e.g. no Google Play services): no alerts while closed.
      if (e.code !== 'notifications_not_allowed' && /permission|push|registration|abort/i.test(String(e.message))) { setSt({ on: false, noPush: true }); return }
      setErr(e.code === 'notifications_not_allowed' ? t('Allow notifications for this app first, in the browser or phone settings.') : why(e))
    }
  }
  // No push on this phone (no Google push service, or notifications blocked):
  // say so plainly; the warning still shows on every screen while the app is open.
  if (st?.unsupported || st?.noPush) return (
    <div className="card">
      <b>{t('Account alerts')}</b>
      <p className="faint small">{t('This phone cannot receive alerts while the app is closed. While it is open, a warning shows on every screen if someone tries to move your account.')}</p>
    </div>
  )
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>{t('Account alerts')}</b>
          <div className="faint small">{st?.on
            ? t('On: this phone is woken if someone asks to move your account, when support answers, or a payment of yours is reported.')
            : t('Off. Switch on, so that this phone is woken at once if someone tries to move your account to another phone.')}</div>
        </div>
        <button className={`btn small${st?.on ? '' : ' primary'}`} disabled={!st} onClick={flip}>{st?.on ? t('Switch off') : t('Switch on')}</button>
      </div>
      <p className="faint small">{t('The alert says only "open the app"; the server then keeps this phone\'s notification address with your account. Chats stay anonymous.')}</p>
      {err && <p className="error small">{err}</p>}
    </div>
  )
}
