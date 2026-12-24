// Paying when the Ledger cannot be reached (F-28, F-30).
//
// A person sets aside some of its own AVER while online; offline, its phone
// signs a note and hands it over as a code the payee scans; back online, the
// payee redeems it and the purse pays once.
//
// What these screens must not do is make an accepted note look like money
// received. It is a promise backed by a purse the payee cannot see at that
// moment, so the screen says what it is, shows how fresh the purse certificate
// is, and never shows a tick for "paid" until the chain has actually paid.
import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import * as offline from '../lib/offline.js'
import * as aver from '../lib/aver.js'
import * as rings from '../lib/rings.js'
import { refusalText, readBill } from '../lib/ringsfmt.js'
import { t, fmtWhen } from '../lib/i18n.js'
import Sign from './Sign.jsx'
import Scanner from './Scanner.jsx'

// AVER has six decimals, and aver.fmt / aver.toMicro are where the whole app
// says so. This screen carried its own eighteen-decimal constant for a while,
// which made "0.000001 AVER" ask the contract for a million of them and earned
// an INSUFFICIENT_BALANCE every time. There is one scale in this app, and it is
// not defined here.
const fmt = (micro) => `${aver.fmt(micro)} AVER`
// µAVER as a plain decimal for the amount field (no thousands separators, which the field would misread).
const plainAver = (micro) => { const m = BigInt(micro); return `${m / 1000000n}.${String(m % 1000000n).padStart(6, '0')}`.replace(/\.?0+$/, '') }
const toMicro = (text) => {
  const n = aver.toMicro(text)
  return n === null ? null : BigInt(n)
}

export default function OfflineView({ onBack }) {
  const [tab, setTab] = useState('purse')
  return (
    <div className="screen">
      <div className="row">
        <button className="btn small" onClick={onBack}>{t('← Back')}</button>
        <b className="grow">💳 {t('Paying without a network')}</b>
      </div>
      <div className="row tabs">
        <button className={`btn small ${tab === 'purse' ? 'primary' : ''}`} onClick={() => setTab('purse')}>{t('My purse')}</button>
        <button className={`btn small ${tab === 'pay' ? 'primary' : ''}`} onClick={() => setTab('pay')}>{t('Pay')}</button>
        <button className={`btn small ${tab === 'take' ? 'primary' : ''}`} onClick={() => setTab('take')}>{t('Take a note')}</button>
      </div>
      {tab === 'purse' && <Purse />}
      {tab === 'pay' && <Pay />}
      {tab === 'take' && <Take />}
    </div>
  )
}

// What is set aside, what is on its way back, and what this phone has already
// promised against it while offline.
function Purse() {
  const [p, setP] = useState(undefined)
  const [out, setOut] = useState(0n)
  const [amount, setAmount] = useState('')
  // The size the phone proposes (F-30): about 14 days of this person's own spending; they decide.
  const [suggest, setSuggest] = useState(null)
  useEffect(() => { aver.activity().then((r) => setSuggest(offline.suggestedPurse(r.items ?? []))).catch(() => {}) }, [])
  const [text, setText] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [chk, setChk] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)
  const [own, setOwn] = useState(null)
  const [owed, setOwed] = useState(0n)
  useEffect(() => {
    aver.balance().then((b) => setOwn(BigInt(b?.available ?? 0))).catch(() => {})
    rings.bill().then((x) => setOwed(readBill(x)?.owed ?? 0n)).catch(() => {})
  }, [tick])
  useEffect(() => {
    offline.purse().then((x) => setP(offline.readPurse(x))).catch((e) => { setP(null); setMsg(refusalText(e.code) ?? String(e.code ?? e.message).replace(/_/g, ' ')) })
    // First what is still out according to the chain (when it answers), then the sum.
    offline.refreshRedeemed().catch(() => {}).finally(() => offline.committed().then(setOut).catch(() => {}))
  }, [tick])

  const signing = (txt, checked) => new Promise((resolve) => { setChk(checked ?? null); setText(txt); setAnswer(() => resolve) })
  const run = async (fn) => {
    setMsg(null); setBusy(true)
    try { await fn(signing); setText(null); setTick((x) => x + 1); setAmount('') }
    catch (e) { setText(null); setMsg(String(e.code ?? e.message).replace(/_/g, ' ')) }
    finally { setBusy(false) }
  }
  if (text) return <div className="card"><Sign text={text} checked={chk} onAnswer={(ok) => answer(ok)} /></div>
  if (p === undefined) return <div className="card faint">…</div>

  if (p === null) {
    return (
      <div className="card">
        <b>{t('No purse yet')}</b>
        <p className="faint small">{t('A purse holds some of your own AVER so you can pay when there is no network. It stays yours, it earns nothing, and you can take it back after a notice period.')}</p>
        {own === 0n
          ? <p className="faint small">{t('There is no AVER in your account yet, so there is nothing to set aside. AVER is created only when metered electricity is delivered.')}</p>
          : null}
        <button className="btn primary" disabled={busy || own === 0n} onClick={() => run((sign) => offline.open(sign))}>{t('Open a purse')}</button>
        {msg && <p className="error">{msg}</p>}
      </div>
    )
  }
  return (
    <>
      <div className="card">
        <b>{fmt(p.spendable)}</b> <span className="faint">{t('set aside for paying offline')}</span>
        {!offline.signsForThisWallet(p) && (
          <div className="small" style={{ margin: '6px 0' }}>
            <p className="warn-text">{t('Your account moved to this phone, but this purse still signs for your old phone\'s wallet. Notes your old phone handed out are still paid. Notes from this phone would not be, until you open the purse here; once you do, notes your old phone handed out and nobody has redeemed yet can no longer be paid.')}</p>
            <button className="btn small" disabled={busy} onClick={() => run((sign) => offline.open(sign))}>{t('Open the purse for this phone')}</button>
          </div>
        )}
        {p.offlineFrom && <div className="small">📴 {t('No network: this is the purse as this phone last saw it, {when}. You can still pay from it; the notes you hand out are counted against it.', { when: fmtWhen(p.offlineFrom) })}</div>}
        {p.releasing > 0n && (
          <div className="faint small">{t('{amount} is on its way back to your ordinary balance{when}', {
            amount: fmt(p.releasing),
            when: p.releaseAt ? t(', available {when}', { when: fmtWhen(p.releaseAt) }) : '',
          })}</div>
        )}
        {out > 0n && <div className="small">{t('You have handed out notes worth {amount} that have not been redeemed yet.', { amount: fmt(out) })}</div>}
        <p className="faint small">{t('1 AVER is 1 kWh. Money in a purse is still yours and earns nothing.')}</p>
      </div>
      <div className="card">
        <b>{t('Set aside more')}</b>
        {/* A purse pays people, never the electricity bill. Somebody with a
            carried debt should know that before they set money aside, because
            the bill is what keeps their credit and their issuance open. */}
        {owed > 0n && <p className="faint small">{t('You still owe {amount} for electricity. A purse does not pay that, and the bill comes first for your credit.', { amount: fmt(owed) })}</p>}
        {suggest && (p.balance >= suggest.total
          ? <p className="faint small">{t('Your purse already covers about {days} days of your own spending.', { days: suggest.cover })}</p>
          : <p className="small">{t('Suggested: about {total} in all, {days} days of your own spending (about {perDay} a day over the last {last} days). You decide.', { total: fmt(suggest.total), days: suggest.cover, perDay: fmt(suggest.perDay), last: suggest.days })}{' '}
              <button className="btn small ghost" onClick={() => setAmount(plainAver(suggest.total - p.balance))}>{t('Use it')}</button></p>)}
        <input className="field" inputMode="decimal" placeholder={t('How much, in AVER')} value={amount} onChange={(e) => setAmount(e.target.value)} />
        <div className="row">
          <button className="btn small primary" disabled={busy || !toMicro(amount)}
            onClick={() => run((sign) => offline.fund(toMicro(amount), sign))}>{t('Set aside')}</button>
          <button className="btn small" disabled={busy || !toMicro(amount)}
            onClick={() => run((sign) => offline.releaseRequest(toMicro(amount), sign))}>{t('Ask for it back')}</button>
        </div>
        {p.noticeMs ? <p className="faint small">{t('Money you ask back arrives after {hours} hours, so notes already handed over can still be paid.', { hours: Math.round(p.noticeMs / 3600000) })}</p> : null}
        {p.releasable && (
          <button className="btn small primary" disabled={busy} onClick={() => run((sign) => offline.release(sign))}>
            {t('Take back {amount} now', { amount: fmt(p.releasing) })}
          </button>
        )}
        {msg && <p className="error">{msg}</p>}
      </div>
    </>
  )
}

// Signing a note and showing it as a code. This is the part that must work with
// nothing: no Ledger, no gateway, no network at all.
function Pay() {
  const [p, setP] = useState(undefined)
  const [me, setMe] = useState(null)
  const [payee, setPayee] = useState('')
  const [amount, setAmount] = useState('')
  const [text, setText] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [made, setMade] = useState(null)
  const [qr, setQr] = useState(null)
  const [asText, setAsText] = useState(false)
  const [msg, setMsg] = useState(null)
  const [scanning, setScanning] = useState(false)
  useEffect(() => {
    offline.purse().then((x) => setP(offline.readPurse(x))).catch(() => setP(null))
    aver.myAccount().then(setMe).catch(() => {})
  }, [])
  useEffect(() => { if (made?.code) QRCode.toDataURL(made.code, { margin: 1, width: 300 }).then(setQr).catch(() => {}) }, [made])

  const amountMicro = toMicro(amount)
  const tooMuch = p && amountMicro !== null && amountMicro > p.spendable
  const make = async () => {
    setMsg(null)
    try {
      const r = await offline.sign({
        purse: p.purse, owner: p.owner ?? me, payee: payee.trim(), amount: amountMicro,
        network: p.network ?? (await rings.contracts())?.network, certificate: p.certificate, eth: p.eth,
      }, (txt) => new Promise((resolve) => { setText(txt); setAnswer(() => resolve) }))
      setText(null); setMade(r)
    } catch (e) { setText(null); setMsg(String(e.code ?? e.message).replace(/_/g, ' ')) }
  }
  if (text) return <div className="card"><Sign text={text} onAnswer={(ok) => answer(ok)} /></div>
  if (p === undefined) return <div className="card faint">…</div>
  if (!p) return <div className="card"><p className="faint">{t('Open a purse first, while you still have a network.')}</p></div>
  if (!offline.signsForThisWallet(p)) return <div className="card"><p className="warn-text">{t('This purse still signs for the wallet of the phone your account was on before, so a note from this phone would not be paid. Open it for this phone under My purse first.')}</p></div>

  if (made) {
    return (
      <div className="card">
        <b>{t('Show this to the person you are paying')}</b>
        {qr && <img className="qr" src={qr} alt={t('The payment note as a code')} />}
        <div className="small">{fmt(made.note.amount)} → <span className="mono">{made.note.payee}</span></div>
        <p className="faint small">{t('They scan it now and are paid when either of you has a network again. Your purse covers it until then.')}</p>
        <button className="btn small" onClick={() => setAsText(!asText)}>{asText ? t('Hide the words') : t('Send it as words instead')}</button>
        {asText && <textarea className="field mono" rows="3" readOnly value={made.code}
          onFocus={(e) => e.target.select()} data-note="1" />}
        <button className="btn small" onClick={() => { setMade(null); setQr(null); setAsText(false); setAmount(''); setPayee('') }}>{t('Another note')}</button>
      </div>
    )
  }
  return (
    <>
      {scanning && <Scanner title={t('Scan their AVER code')} onClose={() => setScanning(false)}
        onResult={(r) => { const m = String(r).match(/ak_[1-9A-HJ-NP-Za-km-z]{40,60}/); if (m) { setPayee(m[0]); setScanning(false) } }} />}
      <div className="card">
        <b>{t('Pay without a network')}</b>
        <p className="faint small">{t('You sign a note here and they scan it. Nothing is sent now: the purse pays them when there is a network again.')}</p>
        <div className="row">
          <input className="field grow" placeholder={t('Their account')} value={payee} onChange={(e) => setPayee(e.target.value.trim())} />
          <button className="btn small" onClick={() => setScanning(true)}>{t('Scan')}</button>
        </div>
        <input className="field" inputMode="decimal" placeholder={t('How much, in AVER')} value={amount} onChange={(e) => setAmount(e.target.value)} />
        <div className="faint small">{t('{amount} set aside', { amount: fmt(p.spendable) })}</div>
        {tooMuch && <p className="error">{t('That is more than your purse holds. A note beyond the purse would not be paid.')}</p>}
        <button className="btn primary" disabled={!payee || !amountMicro || tooMuch} onClick={make}>{t('Sign a note')}</button>
        {msg && <p className="error">{msg}</p>}
      </div>
    </>
  )
}

// Taking somebody's note: read the code, check the certificate here rather than
// believing it, and redeem when there is a Ledger again.
function Take() {
  const [scanning, setScanning] = useState(false)
  const [taken, setTaken] = useState(null)
  const [height, setHeight] = useState(null)
  const [msg, setMsg] = useState(null)
  const [paid, setPaid] = useState(null)
  const [pasted, setPasted] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { rings.chainTop().then(setHeight).catch(() => {}) }, [])

  const onCode = async (code) => {
    setMsg(null); setScanning(false)
    try { setTaken(offline.take(code, { network: (await rings.contracts())?.network, chainHeight: height })) }
    catch (e) { setMsg(String(e.code ?? e.message).replace(/_/g, ' ')) }
  }
  const claim = async () => {
    setBusy(true); setMsg(null)
    try { setPaid(await offline.redeem(taken)) }
    catch (e) { setMsg(offline.noteRefusal(e.code) ?? String(e.code ?? e.message).replace(/_/g, ' ')) }
    finally { setBusy(false) }
  }
  if (scanning) return <Scanner title={t('Scan the payment note')} onResult={onCode} onClose={() => setScanning(false)} />
  if (paid) {
    return (
      <div className="card">
        <b>{t('Paid')}</b>
        <div className="small">{fmt(taken.note.amount)}</div>
        <p className="faint small">{t('The purse has paid you. This note cannot be used again.')}</p>
        {/* Somebody taking notes all day has to be able to take the next one:
            without this, the receipt was the end of the road. */}
        <button className="btn primary" onClick={() => { setPaid(null); setTaken(null); setPasted(''); setMsg(null) }}>
          {t('Take another note')}
        </button>
      </div>
    )
  }
  return (
    <div className="card">
      {!taken && (
        <>
          <button className="btn primary" onClick={() => setScanning(true)}>{t('Scan a note')}</button>
          <textarea className="field" rows="2" placeholder={t('or paste the note here')} value={pasted}
            onChange={(e) => setPasted(e.target.value)} />
          <button className="btn small" disabled={!pasted.trim()} onClick={() => onCode(pasted.trim())}>{t('Read it')}</button>
        </>
      )}
      {taken && (
        <>
          <b>{fmt(taken.note.amount)}</b>
          <div className="faint small mono">{t('from')} {taken.note.owner}</div>
          {/* What the payee is actually holding, said plainly. */}
          <p className="small">{t('This is a promise backed by a purse, not money in your account yet. It pays only if the purse still covers it when you redeem it.')}</p>
          {taken.certificate
            ? (taken.cert?.ok
                ? <div className="small">
                    {t('The purse held {amount} when this was certified', { amount: fmt(taken.cert.balance) })}
                    {taken.behind !== null && <div className="faint small">{taken.behind === 0
                      ? t('certified at the current block')
                      : t('certified {n} blocks ago', { n: taken.behind })}</div>}
                  </div>
                : <p className="error">{t('The purse certificate on this note does not check out: {why}', { why: String(taken.cert?.why ?? '').replace(/_/g, ' ') })}</p>)
            : <p className="faint small">{t('This note carries no purse certificate, so there is nothing here to say what is behind it.')}</p>}
          <button className="btn primary" disabled={busy} onClick={claim}>{t('Get paid')}</button>
          <button className="btn small" onClick={() => { setTaken(null); setScanning(true) }}>{t('Scan another')}</button>
        </>
      )}
      {msg && <p className="error">{msg}</p>}
    </div>
  )
}
