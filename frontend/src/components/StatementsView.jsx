// Monthly statements (P-4): for each month with movements, what the account
// held at the start, what came in and went out, and what it held at the end,
// from the Ledger's final movements only. Downloadable as PDF or CSV; the
// fingerprint (SHA-256 of the CSV) lets whoever receives one compare it, since
// a closed month never changes. The current month is marked as not over.
import { useEffect, useState } from 'react'
import * as aver from '../lib/aver.js'
import { t, language } from '../lib/i18n.js'

const LOCALE = { bg: 'bg-BG', en: 'en-GB', ru: 'ru-RU', de: 'de-DE', ro: 'ro-RO' }
const monthName = (m) => {
  const [y, mo] = String(m).split('-').map(Number)
  if (!y || !mo) return m
  return new Date(Date.UTC(y, mo - 1, 15)).toLocaleDateString(LOCALE[language()] ?? 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}
const fmt = (v) => `${aver.fmt(String(v ?? '0'))} AVER`

export default function StatementsView({ onBack }) {
  const [months, setMonths] = useState(null)
  const [open, setOpen] = useState(null)        // the month shown
  const [st, setSt] = useState(null)
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)

  useEffect(() => {
    // A Ledger without statements answers 404: say so, not "not found".
    aver.statements().then((r) => setMonths(r?.months ?? []))
      .catch((e) => { setMonths([]); setErr(e.status === 404 ? t('Statements are not kept here yet.') : (e.code ?? e.message)) })
  }, [])
  useEffect(() => {
    if (!open) return
    let gone = false
    setSt(null)
    aver.statement(open).then((r) => { if (!gone) setSt(r) }).catch((e) => { if (!gone) setErr(e.code ?? e.message) })
    return () => { gone = true }
  }, [open])

  const [ready, setReady] = useState(null)
  useEffect(() => { setReady(null) }, [open])
  useEffect(() => () => { if (ready) URL.revokeObjectURL(ready.url) }, [ready])
  const share = async () => {
    try { await navigator.share({ files: [new File([ready.blob], ready.name, { type: ready.blob.type })], title: ready.name }) } catch { /* cancelled */ }
  }
  const canShare = (r) => { try { return !!r && !!navigator.canShare?.({ files: [new File([r.blob], r.name, { type: r.blob.type })] }) } catch { return false } }
  const save = async (format) => {
    setBusy(format); setErr(null)
    try {
      const { blob, name } = await aver.statementFile(open, format)
      // A phone's browser drops a download started after a network wait (the tap that allowed it is
      // used up), and saves nothing (found in testing, Android 14). So the file is fetched first, and then
      // the person taps a real link to save it, or shares it where the phone allows sharing files.
      if (ready) URL.revokeObjectURL(ready.url)
      const file = name ?? `averato-statement-${open}.${format}`
      setReady({ url: URL.createObjectURL(blob), name: file, blob })
    } catch (e) { setErr(String(e.code ?? e.message).replace(/_/g, ' ')) }
    finally { setBusy(null) }
  }

  return (
    <div className="screen">
      <div className="row" style={{ padding: '0 4px' }}>
        <button className="btn small" onClick={open ? () => { setOpen(null); setErr(null) } : onBack}>← {t('Back')}</button>
        <b className="grow" style={{ textAlign: 'center' }}>📄 {open ? monthName(open) : t('Statements')}</b>
      </div>
      {err && <div className="card"><p className="error">{String(err).replace(/_/g, ' ')}</p></div>}

      {!open && (
        <div className="card">
          {months === null && <p className="faint">…</p>}
          {months?.length === 0 && !err && <p className="hint">{t('No statements yet.')}</p>}
          {months?.map((m) => (
            <div key={m.month} className="row line">
              <span className="grow">{monthName(m.month)}{m.provisional ? <span className="faint"> · {t('not over yet')}</span> : null}</span>
              <button className="btn small" onClick={() => setOpen(m.month)}>{t('Open')}</button>
            </div>
          ))}
        </div>
      )}

      {open && !st && !err && <div className="card faint">…</div>}
      {open && st && (
        <>
          <div className="card">
            {st.provisional && <p className="warn-text small">{t('This month is not over yet: the statement will still change.')}</p>}
            <div className="row"><span className="grow">{t('At the start')}</span><b>{fmt(st.opening_balance)}</b></div>
            <div className="row"><span className="grow">{t('Received')}</span><b className="in">+{fmt(st.received)}</b></div>
            <div className="row"><span className="grow">{t('Paid')}</span><b>{fmt(st.paid)}</b></div>
            <div className="row"><span className="grow">{t('At the end')}</span><b>{fmt(st.closing_balance)}</b></div>
            {st.energy && (
              <div className="faint small">{t('Electricity owed: {a} at the start, {b} at the end', { a: fmt(st.energy_owed_opening), b: fmt(st.energy_owed_closing) })}</div>
            )}
            <div className="row">
              <button className="btn small primary" disabled={!!busy} onClick={() => save('pdf')}>{busy === 'pdf' ? '…' : t('Download PDF')}</button>
              <button className="btn small" disabled={!!busy} onClick={() => save('csv')}>{busy === 'csv' ? '…' : t('Download CSV')}</button>
            </div>
            {ready && (
              <div className="row">
                <a className="btn small primary" href={ready.url} download={ready.name}>⬇ {t('Save {name}', { name: ready.name })}</a>
                {canShare(ready) && <button className="btn small" onClick={share}>{t('Share it')}</button>}
              </div>
            )}
            {st.fingerprint && !st.provisional && (
              <p className="faint small">{t('Fingerprint')}: <span className="mono">{st.fingerprint.slice(0, 16)}…</span> · {t('the same for every copy of this month\'s statement')}</p>
            )}
          </div>
          <div className="card">
            <h3>{t('{n} movements', { n: st.lines?.length ?? 0 })}</h3>
            {(st.lines ?? []).map((l) => (
              <div key={l.operation_id} className="row line">
                <div className="grow">{t(l.title)}{l.counterparty ? ` · ${l.counterparty}` : ''}<div className="faint small">{l.at}{l.purpose ? ` · ${l.purpose}` : ''}</div></div>
                <div style={{ textAlign: 'right' }}>
                  <b className={Number(l.amount) < 0 ? '' : 'in'}>{Number(l.amount) > 0 ? '+' : ''}{aver.fmt(String(l.amount))}</b>
                  <div className="faint small">{aver.fmt(String(l.balance))}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
