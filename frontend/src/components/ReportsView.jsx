// Reporting a payment (P-7). The payer reports a final payment they made, as
// a mistake, a fraud or not received; the receiver sees it and either returns
// it (a transfer back of the same amount, which they sign) or declines it with
// a word. Nothing is taken from anyone without their own signature.
import { refusal } from '../lib/refusals.js'
import { useEffect, useState } from 'react'
import * as aver from '../lib/aver.js'
import { t, fmtWhen } from '../lib/i18n.js'
import Sign from './Sign.jsx'

const REASONS = () => ({
  mistake: t('I sent it by mistake'),
  not_received: t('I did not get what I paid for'),
  fraud: t('It was a fraud'),
})
const STATES = () => ({
  open: t('waiting for the receiver'),
  returned: t('returned'),
  declined: t('declined by the receiver'),
  closed: t('closed'),
})
const why = (e) => refusal(e)   // a known refusal in words (lib/refusals.js), otherwise its code

// On a payment in the history: report it (the payer only, a final transfer, once).
export function ReportButton({ item, onDone }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('mistake')
  const [msg, setMsg] = useState('')
  const [state, setState] = useState(null)
  if (state === 'sent') return <div className="faint small" style={{ flexBasis: '100%' }}>⚑ {t('Reported. The receiver can return it.')}</div>
  if (!open) return <button className="btn small ghost" aria-label={t('Report this payment')} onClick={() => setOpen(true)}>⚑</button>
  const send = async (e) => {
    e.preventDefault(); setState('…')
    try { await aver.reportPayment(item.operation_id, reason, msg.trim()); setState('sent'); onDone?.() }
    catch (x) { setState(x.code === 'already_reported' ? 'sent' : why(x)) }
  }
  return (
    // A line of its own under the payment: beside it, the row squeezed into a narrow column.
    <form className="card" onSubmit={send} style={{ margin: '4px 0', flexBasis: '100%', order: 10 }}>
      <b>{t('Report this payment')}</b>
      <select className="field" value={reason} onChange={(e) => setReason(e.target.value)} aria-label={t('What happened')}>
        {Object.entries(REASONS()).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <input className="field" maxLength={500} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={t('A word for the receiver (optional)')} aria-label={t('A word for the receiver')} />
      <p className="faint small">{t('The receiver is told and can send it back. Nothing is taken from them without their signature.')}</p>
      <div className="row">
        <button className="btn small primary" disabled={state === '…'}>{t('Report')}</button>
        <button type="button" className="btn small" onClick={() => { setOpen(false); setState(null) }}>{t('Cancel')}</button>
      </div>
      {state && state !== '…' && <p className="error">{state}</p>}
    </form>
  )
}

// A card in the AVER tab, only when there are reports.
export function ReportsCard({ onOpen, tick }) {
  const [list, setList] = useState([])
  useEffect(() => { aver.paymentReports().then(setList).catch(() => {}) }, [tick])
  if (!list.length) return null
  const waiting = list.filter((r) => r.state === 'open' && !r.iPaid).length
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>⚑ {t('Reported payments')}</b>
          <div className="faint small">{waiting ? t('{n} waiting for your answer', { n: waiting }) : t('{n} in all', { n: list.length })}</div>
        </div>
        <button className="btn small" onClick={onOpen}>{t('Open')}</button>
      </div>
    </div>
  )
}

export default function ReportsView({ onBack }) {
  const [list, setList] = useState(null)
  const [tick, setTick] = useState(0)
  const [text, setText] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)
  const [declining, setDeclining] = useState(null)
  const [word, setWord] = useState('')
  useEffect(() => { aver.paymentReports().then(setList).catch((e) => { setList([]); setErr(why(e)) }) }, [tick])
  const sendBack = async (r) => {
    setBusy(r.report_id); setErr(null)
    try {
      await aver.returnReported(r.report_id, (shown) => new Promise((resolve) => { setText(shown); setAnswer(() => (ok) => { setText(null); resolve(ok) }) }))
      setTick((x) => x + 1); setTimeout(() => setTick((x) => x + 1), 6000)
    } catch (e) { if (e.code !== 'cancelled') setErr(why(e)) }
    finally { setBusy(null) }
  }
  const decline = async (r) => {
    setBusy(r.report_id); setErr(null)
    try { await aver.declineReported(r.report_id, word.trim()); setDeclining(null); setWord(''); setTick((x) => x + 1) }
    catch (e) { setErr(why(e)) }
    finally { setBusy(null) }
  }
  if (text) return <div className="screen"><div className="card"><Sign text={text} onAnswer={(ok) => answer(ok)} /></div></div>
  return (
    <div className="screen">
      <div className="row" style={{ padding: '0 4px' }}>
        <button className="btn small" onClick={onBack}>← {t('Back')}</button>
        <b className="grow" style={{ textAlign: 'center' }}>⚑ {t('Reported payments')}</b>
      </div>
      {err && <div className="card"><p className="error">{err}</p></div>}
      {list === null && <div className="card faint">…</div>}
      {list?.length === 0 && !err && <div className="card"><p className="hint">{t('No reported payments.')}</p></div>}
      {list?.map((r) => (
        <div key={r.report_id} className="card">
          <div className="row">
            <b className="grow">{r.iPaid ? t('You reported a payment to {name}', { name: r.payee?.name ?? '?' }) : t('{name} reported a payment to you', { name: r.payer?.name ?? '?' })}</b>
            <b>{aver.fmt(String(r.amount))} AVER</b>
          </div>
          <div className="faint">{REASONS()[r.reason] ?? r.reason} · {STATES()[r.state] ?? r.state}{r.created_at ? ` · ${fmtWhen(r.created_at)}` : ''}</div>
          {r.message && <p className="small">“{r.message}”</p>}
          {r.note && <p className="faint small">{r.note}</p>}
          {!r.iPaid && r.state === 'open' && declining !== r.report_id && (
            <div className="row">
              <button className="btn small primary" disabled={!!busy} onClick={() => sendBack(r)}>{busy === r.report_id ? '…' : t('Send it back')}</button>
              <button className="btn small" disabled={!!busy} onClick={() => setDeclining(r.report_id)}>{t('Decline')}</button>
            </div>
          )}
          {declining === r.report_id && (
            <form className="row" onSubmit={(e) => { e.preventDefault(); decline(r) }}>
              <input className="field grow" maxLength={500} value={word} onChange={(e) => setWord(e.target.value)} placeholder={t('Why (optional)')} aria-label={t('Why you decline')} />
              <button className="btn small primary" disabled={!!busy}>{t('Decline')}</button>
              <button type="button" className="btn small" onClick={() => setDeclining(null)}>{t('Cancel')}</button>
            </form>
          )}
        </div>
      ))}
    </div>
  )
}
