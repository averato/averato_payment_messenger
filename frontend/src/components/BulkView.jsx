// Paying several people at once (P-3, BulkPay): wages, a shared bill, a list of
// suppliers. Two signatures whatever the number of payees: the first prepares
// the batch, and the phone reads every payee and amount from the transaction
// before it is signed; the second funds it with exactly its total. The Ledger
// then pays everyone in one transaction, all or none. Until the payout a batch
// can be cancelled, and whatever was funded comes back.
import { useEffect, useState } from 'react'
import * as aver from '../lib/aver.js'
import * as rings from '../lib/rings.js'
import { t, fmtWhen } from '../lib/i18n.js'
import Sign from './Sign.jsx'

const MAX = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const STATES = () => ({
  preparing: t('Being written to the chain'),
  prepared: t('Prepared: fund it to pay'),
  funded: t('Funded: being paid out'),
  paid: t('Paid out to everyone'),
  cancelled: t('Cancelled'),
})
const listOf = (r) => (Array.isArray(r) ? r : r?.items ?? r?.batches ?? [])
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const payeesText = (n) => (n === 1 ? t('1 payee') : t('{n} payees', { n }))

export default function BulkView({ s, onBack }) {
  const [list, setList] = useState(null)
  const [tick, setTick] = useState(0)
  const [making, setMaking] = useState(false)
  const [text, setText] = useState(null)
  const [chk, setChk] = useState(null)
  const [label, setLabel] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)

  useEffect(() => {
    let gone = false
    rings.bulkPayments().then((r) => { if (!gone) setList(listOf(r)) }).catch((e) => { if (!gone) { setList([]); setErr(e.code ?? e.message) } })
    return () => { gone = true }
  }, [tick])

  // The signing screen, with its button's words: preparing moves no money.
  const signing = (words) => (shown, checked) => new Promise((resolve) => {
    setChk(checked ?? null); setLabel(words); setText(shown)
    setAnswer(() => (ok) => { setText(null); setLabel(null); resolve(ok) })
  })
  const why = (e) => String(e.code ?? e.message).replace(/_/g, ' ')

  // Funding needs the prepare on the chain first (the chain refuses NO_BATCH
  // before), so the phone waits for it, at most about a minute.
  const fund = async (id) => {
    setBusy(id); setErr(null)
    try {
      for (let i = 0; i < 20; i++) {
        const b = await rings.bulkPayment(id).catch(() => null)
        if (b?.state === 'prepared') break
        if (b && b.state !== 'preparing') throw Object.assign(new Error(b.state), { code: `the batch is ${b.state}` })
        await sleep(3000)
      }
      await rings.fundBulk(id, signing(null))
      setTick((x) => x + 1)
      for (const ms of [4000, 12000]) setTimeout(() => setTick((x) => x + 1), ms)
    } catch (e) { if (e.code !== 'cancelled') setErr(why(e)) }
    finally { setBusy(null) }
  }
  const cancel = async (id) => {
    setBusy(id); setErr(null)
    try { await rings.cancelBulk(id, signing(t('Sign'))); setTick((x) => x + 1); setTimeout(() => setTick((x) => x + 1), 5000) }
    catch (e) { if (e.code !== 'cancelled') setErr(why(e)) }
    finally { setBusy(null) }
  }
  const made = async (purpose, items) => {
    setErr(null)
    const r = await rings.prepareBulk(purpose, items, signing(t('Sign')))
    setMaking(false)
    setTick((x) => x + 1)
    if (r?.batch_id) await fund(r.batch_id)
  }

  if (text) return <div className="screen"><div className="card"><Sign text={text} checked={chk} label={label} onAnswer={(ok) => answer(ok)} /></div></div>

  return (
    <div className="screen">
      <div className="row" style={{ padding: '0 4px' }}>
        <button className="btn small" onClick={onBack}>← {t('Back')}</button>
        <b className="grow" style={{ textAlign: 'center' }}>👥 {t('Pay several people')}</b>
      </div>
      <div className="card">
        <p className="faint">{t('Up to {n} people in one go, with two signatures: one for the list, one for the money. Everyone is paid at once, or nobody is. No fee.', { n: MAX })}</p>
        {!making && <button className="btn primary" onClick={() => setMaking(true)}>{t('A new list of payments')}</button>}
      </div>
      {making && <NewBatch s={s} onCancel={() => setMaking(false)} onMade={made} why={why} />}
      {err && <div className="card"><p className="error">{err}</p></div>}
      {list === null && <div className="card faint">…</div>}
      {list?.map((b) => (
        <div key={b.batch_id} className="card">
          <div className="row"><b className="grow">{b.purpose}</b><b>{aver.fmt(String(b.total ?? '0'))} AVER</b></div>
          <div className="faint">{payeesText(b.payees ?? b.items?.length ?? 0)} · {STATES()[b.state] ?? b.state}{b.created_at ? ` · ${fmtWhen(b.created_at)}` : ''}</div>
          {b.items?.length > 0 && (
            <details><summary className="faint small">{t('Who is paid')}</summary>
              <ul className="faint small">{b.items.map((x, i) => <li key={i}>{nameOf(s, x)}: {aver.fmt(String(x.amount))} AVER</li>)}</ul>
            </details>
          )}
          {['prepared', 'funded'].includes(b.state) && (
            <div className="row">
              {b.state === 'prepared' && <button className="btn small primary" disabled={!!busy} onClick={() => fund(b.batch_id)}>{busy === b.batch_id ? '…' : t('Fund it: {amount} AVER', { amount: aver.fmt(String(b.total)) })}</button>}
              <button className="btn small" disabled={!!busy} onClick={() => cancel(b.batch_id)}>{b.state === 'funded' ? t('Cancel and get it back') : t('Cancel')}</button>
            </div>
          )}
        </div>
      ))}
      {list?.length === 0 && !making && <div className="card"><p className="hint">{t('No lists of payments yet.')}</p></div>}
    </div>
  )
}

// A payee's name: a contact's, or their AVER id shortened.
function nameOf(s, x) {
  const id = x.participant_id ?? x.account ?? ''
  const c = s?.contacts?.find((p) => p.aver_id && p.aver_id === id)
  return c?.display_name ?? (id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id)
}

function NewBatch({ s, onCancel, onMade, why }) {
  const [purpose, setPurpose] = useState('')
  const [rows, setRows] = useState([])            // { id, name, amount }
  const [pick, setPick] = useState('')
  const [other, setOther] = useState('')
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const mine = s?.me?.aver?.participant_id
  const contacts = (s?.contacts ?? []).filter((p) => p.aver_id && p.aver_id !== mine && !rows.some((r) => r.id === p.aver_id))
  const add = (id, name) => {
    if (!UUID.test(id)) return setErr(t('That is not an AVER id.'))
    if (id === mine) return setErr(t('You cannot pay yourself.'))
    if (rows.some((r) => r.id === id)) return setErr(t('Already on the list.'))
    if (rows.length >= MAX) return setErr(t('At most {n} people in one list.', { n: MAX }))
    setErr(null); setRows([...rows, { id, name, amount: '' }])
  }
  const micro = rows.map((r) => aver.toMicro(r.amount))
  const total = micro.reduce((n, m) => n + (m ?? 0), 0)
  const ready = purpose.trim().length > 0 && purpose.trim().length <= 120 && rows.length > 0 && micro.every((m) => m && m > 0)
  const go = async (e) => {
    e.preventDefault()
    if (!ready) return
    setBusy(true); setErr(null)
    try { await onMade(purpose.trim(), rows.map((r, i) => ({ participant_id: r.id, amount: micro[i] }))) }
    catch (x) { if (x.code !== 'cancelled') setErr(why(x)) }
    finally { setBusy(false) }
  }
  return (
    <form className="card" onSubmit={go}>
      <input className="field" maxLength={120} value={purpose} onChange={(e) => setPurpose(e.target.value)}
             placeholder={t('What it is for, e.g. Wages, December 2026')} aria-label={t('What it is for')} />
      {rows.map((r, i) => (
        <div key={r.id} className="row">
          <span className="grow">{r.name}</span>
          <input className="field amount" inputMode="decimal" value={r.amount} aria-label={t('AVER for {name}', { name: r.name })}
                 onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, amount: e.target.value } : x)))} placeholder="0" />
          <span className="faint small">AVER</span>
          <button type="button" className="btn small" aria-label={t('Remove')} onClick={() => setRows(rows.filter((_, k) => k !== i))}>✕</button>
        </div>
      ))}
      {contacts.length > 0 && (
        <div className="row">
          <select className="field grow" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={t('Add a contact')}>
            <option value="">{t('Add a contact…')}</option>
            {contacts.map((p) => <option key={p.aver_id} value={p.aver_id}>{p.display_name}</option>)}
          </select>
          <button type="button" className="btn small" aria-label={t('Add this contact')} disabled={!pick}
                  onClick={() => { const p = contacts.find((x) => x.aver_id === pick); if (p) add(p.aver_id, p.display_name); setPick('') }}>{t('Add')}</button>
        </div>
      )}
      <div className="row">
        <input className="field grow mono" value={other} onChange={(e) => setOther(e.target.value.trim())}
               placeholder={t('or an AVER id')} aria-label={t('An AVER id to add')} />
        <button type="button" className="btn small" aria-label={t('Add this AVER id')} disabled={!other} onClick={() => { add(other, `${other.slice(0, 8)}…${other.slice(-4)}`); setOther('') }}>{t('Add')}</button>
      </div>
      <div className="row"><span className="grow faint">{payeesText(rows.length)}</span><b>{t('Total: {amount} AVER', { amount: aver.fmt(String(total)) })}</b></div>
      {err && <p className="error">{err}</p>}
      <div className="row">
        <button className="btn primary" disabled={!ready || busy}>{busy ? '…' : t('Sign the list, then fund it')}</button>
        <button type="button" className="btn" onClick={onCancel}>{t('Cancel')}</button>
      </div>
    </form>
  )
}
