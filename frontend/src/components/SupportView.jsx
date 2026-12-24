// Help: the person's cases with Averato support (P-8). Open one (about a
// payment of theirs, from the history, if it is), read support's replies,
// write again, close it. Every case shows that support never asks for
// recovery words or keys and cannot move or reverse a payment.
import { refusal } from '../lib/refusals.js'
import { useEffect, useState } from 'react'

// An open case follows the conversation by itself (found in testing: the answers
// appeared only after leaving and reopening it): a look every 8 s while on screen.
function useFollow(setTick, open) {
  useEffect(() => {
    if (!open) return undefined
    const h = setInterval(() => { if (document.visibilityState === 'visible') setTick((x) => x + 1) }, 8000)
    return () => clearInterval(h)
  }, [setTick, open])
}
import * as aver from '../lib/aver.js'
import { t, fmtWhen } from '../lib/i18n.js'

const TOPICS = () => ({
  payment: t('A payment'),
  account: t('My account'),
  recovery: t('Getting my account back'),
  electricity: t('Electricity'),
  shop: t('A shop or company'),
  other: t('Something else'),
})
const STATES = () => ({ open: t('open'), waiting_for_you: t('waiting for you'), resolved: t('resolved'), escalated: t('A person from Averato will answer') })
const NOTICE = 'Averato support never asks for your recovery words or keys, and cannot move or reverse a payment.'
const why = (e) => refusal(e)   // a known refusal in words (lib/refusals.js), otherwise its code

// `about`: a history item to ask about (its operation), from "Get help with this payment".
export default function SupportView({ onBack, about }) {
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(null)        // a case id
  const [writing, setWriting] = useState(!!about)
  const [tick, setTick] = useState(0)
  const [err, setErr] = useState(null)
  useEffect(() => { aver.myCases().then(setList).catch((e) => { setList([]); setErr(why(e)) }) }, [tick])
  return (
    <div className="screen">
      <div className="row" style={{ padding: '0 4px' }}>
        <button className="btn small" onClick={open ? () => { setOpen(null); setTick((x) => x + 1) } : onBack}>← {t('Back')}</button>
        <b className="grow" style={{ textAlign: 'center' }}>🛟 {t('Help')}</b>
      </div>
      {!open && <div className="card"><p className="warn-text small">{t(NOTICE)}</p></div>}
      {err && <div className="card"><p className="error">{err}</p></div>}
      {open
        ? <Case id={open} />
        : (
          <>
            {writing
              ? <NewCase about={about} onDone={(c) => { setWriting(false); setTick((x) => x + 1); if (c?.case_id) setOpen(c.case_id) }} onCancel={() => setWriting(false)} />
              : <div className="card"><button className="btn primary" onClick={() => setWriting(true)}>{t('Write to Averato support')}</button></div>}
            {list === null && <div className="card faint">…</div>}
            {list?.map((c) => (
              <div key={c.case_id} className="card">
                <div className="row">
                  <b className="grow">#{c.number} · {c.subject}</b>
                  <button className="btn small" onClick={() => setOpen(c.case_id)}>{t('Open')}</button>
                </div>
                <div className={c.state === 'waiting_for_you' || c.last_from === 'support' ? 'warn-text small' : 'faint small'}>
                  {TOPICS()[c.topic] ?? c.topic} · {STATES()[c.state] ?? c.state}{c.last_from === 'support' && c.state !== 'resolved' ? ` · ${t('support has answered')}` : ''} · {fmtWhen(c.updated_at)}
                </div>
              </div>
            ))}
          </>
        )}
    </div>
  )
}

function NewCase({ about, onDone, onCancel }) {
  const [topic, setTopic] = useState(about ? 'payment' : 'other')
  const [subject, setSubject] = useState(about ? `${about.title ?? t('A payment')}${about.counterparty?.name ? ` · ${about.counterparty.name}` : ''}` : '')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const send = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null)
    try { onDone(await aver.openCase(topic, subject.trim().slice(0, 120), msg.trim(), about?.operation_id)) }
    catch (x) { setErr(why(x)) }
    finally { setBusy(false) }
  }
  return (
    <form className="card" onSubmit={send}>
      {about && <p className="faint small">{t('About: {what}, {amount} {unit}, {when}', { what: about.title, amount: aver.fmt(about.amount), unit: about.unit ?? 'AVER', when: fmtWhen(about.at) })}</p>}
      <select className="field" value={topic} onChange={(e) => setTopic(e.target.value)} aria-label={t('What it is about')}>
        {Object.entries(TOPICS()).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <input className="field" maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={t('In a few words')} aria-label={t('Subject')} />
      <textarea className="field" rows={5} maxLength={4000} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={t('What happened, and what you need')} aria-label={t('Your message')} />
      <div className="row">
        <button className="btn primary" disabled={busy || !subject.trim() || !msg.trim()}>{busy ? '…' : t('Send')}</button>
        <button type="button" className="btn" onClick={onCancel}>{t('Cancel')}</button>
      </div>
      {err && <p className="error">{err}</p>}
    </form>
  )
}

function Case({ id }) {
  const [c, setC] = useState(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState(null)
  const [tick, setTick] = useState(0)
  useEffect(() => { aver.supportCase(id).then(setC).catch((e) => setErr(why(e))) }, [id, tick])
  useFollow(setTick, c?.state !== 'closed')
  const write = async (e) => {
    e.preventDefault(); setErr(null)
    try { await aver.writeCase(id, msg.trim()); setMsg(''); setTick((x) => x + 1) } catch (x) { setErr(why(x)) }
  }
  if (!c) return <div className="card">{err ? <p className="error">{err}</p> : <span className="faint">…</span>}</div>
  return (
    <>
      <div className="card">
        <b>#{c.number} · {c.subject}</b>
        <div className="faint small">{TOPICS()[c.topic] ?? c.topic} · {STATES()[c.state] ?? c.state}</div>
        {c.operation && <div className="faint small">{t('About a payment')}: {c.operation.title ?? c.operation.kind ?? ''} {c.operation.amount ? `· ${aver.fmt(c.operation.amount)} AVER` : ''}</div>}
        {c.notice && <p className="warn-text small">{c.notice}</p>}
      </div>
      {(c.messages ?? []).map((m, i) => (
        <div key={i} className="card" style={m.from === 'support' ? { borderLeft: '3px solid var(--accent, #3b82f6)' } : undefined}>
          {/* An automated reply says so (the EU AI Act): an "AI" label beside its author. */}
          <div className="faint small">{m.from === 'support' ? m.author ?? t('Averato support') : t('You')}{m.ai ? <span className="tag" style={{ marginLeft: 6 }}>{t('AI')}</span> : null} · {fmtWhen(m.at)}</div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
        </div>
      ))}
      <form className="card" onSubmit={write}>
        <textarea className="field" rows={3} maxLength={4000} value={msg} onChange={(e) => setMsg(e.target.value)}
                  placeholder={c.state === 'resolved' ? t('Write again to reopen it') : t('Write to support')} aria-label={t('Your message')} />
        <div className="row">
          <button className="btn small primary" disabled={!msg.trim()}>{t('Send')}</button>
          {c.state !== 'resolved' && <button type="button" className="btn small" onClick={() => aver.closeCase(id).then(() => setTick((x) => x + 1)).catch((x) => setErr(why(x)))}>{t('My question is answered')}</button>}
        </div>
        {err && <p className="error">{err}</p>}
      </form>
    </>
  )
}

// The support desk (P-8): for the people on the Ledger's support list only.
// Escalated cases first (the AI assistant handed them to a person), then open
// ones; read the thread and the operation it is about, reply as "Averato
// support", mark it resolved or open again. It reaches nothing else.
export function SupportDesk({ onBack }) {
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(null)
  const [tick, setTick] = useState(0)
  const [err, setErr] = useState(null)
  useEffect(() => { aver.supportQueue().then(setList).catch((e) => { setList([]); setErr(why(e)) }) }, [tick])
  const order = (c) => (c.state === 'escalated' ? 0 : c.state === 'open' ? 1 : 2)
  return (
    <div className="screen">
      <div className="row" style={{ padding: '0 4px' }}>
        <button className="btn small" onClick={open ? () => { setOpen(null); setTick((x) => x + 1) } : onBack}>← {t('Back')}</button>
        <b className="grow" style={{ textAlign: 'center' }}>🎧 {t('Support desk')}</b>
      </div>
      {err && <div className="card"><p className="error">{err}</p></div>}
      {open ? <DeskCase id={open} onDone={() => { setOpen(null); setTick((x) => x + 1) }} /> : (
        <>
          {list === null && <div className="card faint">…</div>}
          {list?.length === 0 && !err && <div className="card"><p className="hint">{t('Nothing waits for an answer.')}</p></div>}
          {[...(list ?? [])].sort((a, b) => order(a) - order(b)).map((c) => (
            <div key={c.case_id} className="card">
              <div className="row">
                <b className="grow">#{c.number} · {c.subject}</b>
                <button className="btn small" onClick={() => setOpen(c.case_id)}>{t('Open')}</button>
              </div>
              <div className={c.state === 'escalated' ? 'warn-text small' : 'faint small'}>
                {c.state === 'escalated' ? t('Handed to a person') : STATES()[c.state] ?? c.state} · {TOPICS()[c.topic] ?? c.topic}
                {c.participant?.name ? ` · ${c.participant.name}` : ''}{c.language ? ` · ${c.language}` : ''} · {fmtWhen(c.updated_at)}
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  )
}

function DeskCase({ id, onDone }) {
  const [c, setC] = useState(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState(null)
  const [tick, setTick] = useState(0)
  useEffect(() => { aver.queueCase(id).then(setC).catch((e) => setErr(why(e))) }, [id, tick])
  useFollow(setTick, c?.state !== 'closed')
  const reply = async (e) => {
    e.preventDefault(); setErr(null)
    try { await aver.replyCase(id, msg.trim()); setMsg(''); setTick((x) => x + 1) } catch (x) { setErr(why(x)) }
  }
  const state = (st) => aver.setCaseState(id, st).then(() => (st === 'resolved' ? onDone() : setTick((x) => x + 1))).catch((x) => setErr(why(x)))
  if (!c) return <div className="card">{err ? <p className="error">{err}</p> : <span className="faint">…</span>}</div>
  return (
    <>
      <div className="card">
        <b>#{c.number} · {c.subject}</b>
        <div className="faint small">{TOPICS()[c.topic] ?? c.topic} · {c.state === 'escalated' ? t('Handed to a person') : STATES()[c.state] ?? c.state}{c.participant?.name ? ` · ${c.participant.name}` : ''}{c.language ? ` · ${t('answer in {l}', { l: c.language === 'bg' ? 'Български' : 'English' })}` : ''}</div>
        {c.operation && <div className="faint small">{t('About a payment')}: {c.operation.title ?? c.operation.kind ?? ''} {c.operation.amount ? `· ${aver.fmt(c.operation.amount)} AVER` : ''}{c.operation.state ? ` · ${c.operation.state}` : ''}</div>}
        {c.note && <p className="faint small">{t('Note for support')}: {c.note}</p>}
        <p className="warn-text small">{t('Never ask for recovery words, keys or a signature, and never promise to move or reverse a payment.')}</p>
      </div>
      {(c.messages ?? []).map((m, i) => (
        <div key={i} className="card" style={m.from === 'support' ? { borderLeft: '3px solid var(--accent, #3b82f6)' } : undefined}>
          {/* The desk sees who wrote: the person by name, support by its own login (or the AI assistant). */}
          <div className="faint small">{m.from === 'support' ? (m.ai ? t('Averato support assistant') : String(m.author ?? t('Averato support')).replace(/^support:/, '').replace(/^citizen:.*/, t('a support person'))) : (c.participant?.name ?? t('The person'))}{m.ai ? <span className="tag" style={{ marginLeft: 6 }}>{t('AI')}</span> : null} · {fmtWhen(m.at)}</div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
        </div>
      ))}
      <form className="card" onSubmit={reply}>
        <textarea className="field" rows={4} maxLength={4000} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={t('Your answer, as Averato support')} aria-label={t('Your answer')} />
        <div className="row">
          <button className="btn small primary" disabled={!msg.trim()}>{t('Send')}</button>
          {c.state !== 'resolved' && <button type="button" className="btn small" onClick={() => state('resolved')}>{t('Mark resolved')}</button>}
          {c.state === 'resolved' && <button type="button" className="btn small" onClick={() => state('open')}>{t('Open again')}</button>}
        </div>
        {err && <p className="error">{err}</p>}
      </form>
    </>
  )
}
