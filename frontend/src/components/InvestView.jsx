// Investing from the Messenger (Averato Investment Platform; docs/INVESTMENT_IN_THE_MESSENGER.md
// on the platform). Opt-in ("I am an investor"); proposals with Interested / Not interested;
// the mandate for the person's Investment eAgent, signed by the wallet; the agent's
// investments, each cancellable for 4 days. Amounts are in euros.
import { useEffect, useState } from 'react'
import * as aver from '../lib/aver.js'
import { t, fmtWhen, fmtDate } from '../lib/i18n.js'
import { KINDS, RISKS } from '../lib/mandatefmt.js'

const why = (e) => (e.code === 'mandate_text_differs' ? t('The platform sent a different mandate text than the one you filled in, so it was not signed.') : String(e.code ?? e.message).replace(/_/g, ' '))
const KIND = () => ({ vending: t('vending machines'), car_wash: t('car washes') })
const RISK = () => ({ low: t('low risk'), medium: t('medium risk'), high: t('high risk') })
const QUESTIONS = () => [
  { q: t('If the machines earn less than planned, what happens to your dividends?'), a: [t('They stay the same'), t('They are lower'), t('Averato pays the difference')], ok: 1 },
  { q: t('Can you sell your participation at any time, like a share on the stock exchange?'), a: [t('Yes, at any time'), t('No, it is meant to be held for the full term')], ok: 1 },
  { q: t('Could you lose part or all of the money you invest?'), a: [t('No, it is guaranteed'), t('Yes')], ok: 1 },
]
// The platform gives plain days (YYYY-MM-DD) for most dates: no time is made up for them.
const when = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? fmtDate(v) : fmtWhen(v))
const testCity = () => window.location.hostname.startsWith('test-city')
const list = (v, words) => (v === 'any' ? t('any') : v.map((x) => words?.[x] ?? x).join(', '))

export function InvestCard({ onOpen }) {
  const [st, setSt] = useState(null)
  useEffect(() => { aver.investMe().then((m) => setSt({ unread: m?.unread ?? 0 })).catch((e) => setSt(e.code === 'not_enrolled' ? 'off' : null)) }, [])
  if (!st) return null
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>📈 {t('Investments')}</b>
          <div className="faint small">{st === 'off' ? t('Projects in the city looking for investors') : st.unread ? t('{n} new', { n: st.unread }) : t('Proposals, your mandate, your agent\'s investments')}</div>
        </div>
        <button className="btn small" onClick={onOpen}>{t('Open')}</button>
      </div>
    </div>
  )
}

function MandateWords({ m }) {
  return (
    <ul className="small">
      <li>{t('Kinds of project')}: {list(m.kinds, KIND())}</li>
      <li>{t('Cities')}: {list(m.cities)}</li>
      <li>{t('Highest risk')}: {RISK()[m.risk] ?? m.risk}</li>
      <li>{t('Longest term')}: {t('{n} months', { n: m.term })}</li>
      <li>{t('At most per project')}: €{m.perProject}</li>
      <li>{t('Budget')}: €{m.budget}</li>
      <li>{t('Valid until')}: {m.until}</li>
    </ul>
  )
}

function MandateForm({ current, onDone, onCancel }) {
  // Changing a mandate starts from the one in force.
  const [f, setF] = useState(current ? {
    kinds: current.kinds === 'any' || !current.kinds ? [...KINDS] : current.kinds, cities: current.cities === 'any' || !current.cities ? '' : current.cities.join(', '),
    risk: current.max_risk, term: current.max_term_months, perProject: Math.round(Number(current.max_per_project)), budget: Math.round(Number(current.budget)), until: current.valid_until ?? '',
  } : { kinds: [...KINDS], cities: '', risk: 'medium', term: 36, perProject: 500, budget: 2000, until: '' })
  const [ask, setAsk] = useState(null)
  const [err, setErr] = useState(null)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  if (ask) return (
    <div className="card">
      <b>{t('Your Investment eAgent may invest for you within this mandate:')}</b>
      <MandateWords m={ask.m} />
      <p className="faint small">{t('You can cancel each of its investments for 4 days. Your wallet signs this mandate.')}</p>
      <div className="row">
        <button className="btn small primary" onClick={() => ask.resolve(true)}>{t('Sign')}</button>
        <button className="btn small" onClick={() => ask.resolve(false)}>{t('Cancel')}</button>
      </div>
    </div>
  )
  const send = async (e) => {
    e.preventDefault(); setErr(null)
    const form = { kinds: f.kinds.length === KINDS.length ? 'any' : f.kinds, cities: f.cities.trim() ? f.cities.split(',').map((x) => x.trim()).filter(Boolean) : 'any',
                   risk: f.risk, term: Number(f.term), perProject: Number(f.perProject), budget: Number(f.budget), until: f.until }
    if (!f.kinds.length) return setErr(t('Choose at least one kind of project.'))
    try {
      await aver.investSignMandate(form, (m) => new Promise((resolve) => setAsk({ m, resolve: (ok) => { setAsk(null); resolve(ok) } })))
      onDone()
    } catch (x) { if (x.code !== 'cancelled') setErr(why(x)) }
  }
  return (
    <form className="card" onSubmit={send}>
      <b>{t('The mandate for your Investment eAgent')}</b>
      <div className="faint small">{t('Kinds of project')}</div>
      {KINDS.map((k) => (
        <label key={k} className="row small"><input type="checkbox" checked={f.kinds.includes(k)} onChange={(e) => setF({ ...f, kinds: e.target.checked ? [...f.kinds, k] : f.kinds.filter((x) => x !== k) })} /> {KIND()[k]}</label>
      ))}
      <input className="field" value={f.cities} onChange={set('cities')} placeholder={t('Cities, separated by commas (empty: any)')} aria-label={t('Cities')} />
      <label className="small">{t('Highest risk')} <select className="field" value={f.risk} onChange={set('risk')}>{RISKS.map((r) => <option key={r} value={r}>{RISK()[r]}</option>)}</select></label>
      <label className="small">{t('Longest term')} ({t('months')}) <input className="field" type="number" min="1" max="999" value={f.term} onChange={set('term')} /></label>
      <label className="small">{t('At most per project')} (€) <input className="field" type="number" min="1" value={f.perProject} onChange={set('perProject')} /></label>
      <label className="small">{t('Budget')} (€) <input className="field" type="number" min="1" value={f.budget} onChange={set('budget')} /></label>
      <label className="small">{t('Valid until')} <input className="field" type="date" required value={f.until} onChange={set('until')} /></label>
      <div className="row">
        <button className="btn small primary">{t('Review and sign')}</button>
        <button type="button" className="btn small" onClick={onCancel}>{t('Cancel')}</button>
      </div>
      {err && <p className="error">{err}</p>}
    </form>
  )
}

function Proposal({ p, onAnswered }) {
  const [more, setMore] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const answer = async (type) => {
    setBusy(true); setErr(null)
    try { await aver.investAction(type, { slug: p.slug }); onAnswered() } catch (e) { setErr(why(e)) } finally { setBusy(false) }
  }
  const details = () => (more ? setMore(null) : aver.investProject(p.slug).then((d) => setMore(d?.project ?? d)).catch((e) => setErr(why(e))))
  const docs = more?.documents ?? []
  return (
    <div className="card">
      <b>{p.name}</b>
      <div className="faint small">{[p.city, KIND()[p.kind] ?? p.kind, RISK()[p.risk] ?? p.risk].filter(Boolean).join(' · ')}</div>
      {p.goal != null && <div className="small">{t('Goal')} €{p.goal}{p.raised != null ? ` · ${t('raised')} €${p.raised}` : ''}{p.deadline ? ` · ${t('until')} ${when(p.deadline)}` : ''}</div>}
      {p.goal == null && <div className="faint small">{p.state === 'upcoming' ? t('Coming soon: the terms are shown when it opens.') : t('The terms are shown once your identity and the investor check are done.')}</div>}
      {p.summary && <p className="small">{p.summary}</p>}
      {more && docs.length > 0 && <div className="small"><div className="faint">{t('Documents')}</div>{docs.slice(0, 4).map((d) => <div key={d.id ?? d.title}>📄 {d.url ? <a href={d.url} target="_blank" rel="noreferrer">{d.title}</a> : d.title}{d.pages ? <span className="faint"> · {t('{n} pages', { n: d.pages })}</span> : null}</div>)}{docs.length > 4 && <div className="faint">{t('and {n} more on the investment platform', { n: docs.length - 4 })}</div>}</div>}
      {more?.description && <p className="small">{more.description}</p>}
      <div className="row">
        <button className="btn small ghost" onClick={details}>{more ? t('Less') : t('Details')}</button>
        {p.answer === 'invested' ? <span className="faint small">{t('You invested')}</span> : <>
          <button className={`btn small${p.answer === 'interested' ? ' primary' : ''}`} disabled={busy} onClick={() => answer('interest')}>{t('Interested')}</button>
          <button className={`btn small${p.answer === 'not_interested' ? ' primary' : ''}`} disabled={busy} onClick={() => answer('interest_decline')}>{t('Not interested')}</button>
        </>}
      </div>
      {err && <p className="error">{err}</p>}
    </div>
  )
}

export default function InvestView({ onBack }) {
  const [me, setMe] = useState(undefined)
  const [props, setProps] = useState([])
  const [notices, setNotices] = useState([])
  const [tick, setTick] = useState(0)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  useEffect(() => {
    aver.investMe().then((m) => {
      setMe(m?.me ?? m)
      aver.investProposals().then((r) => setProps(r?.proposals ?? r ?? [])).catch(() => {})
      aver.investNotices().then((r) => setNotices(r?.notices ?? r ?? [])).catch(() => {})
    }).catch((e) => { setMe(e.code === 'not_enrolled' ? null : false); if (e.code !== 'not_enrolled') setErr(why(e)) })
  }, [tick])
  const act = async (fn) => { setBusy(true); setErr(null); try { await fn(); setTick((x) => x + 1) } catch (e) { setErr(why(e)) } finally { setBusy(false) } }
  const kyc = me?.kyc?.state ?? me?.kyc
  const [ans, setAns] = useState([null, null, null])
  const [worth, setWorth] = useState(40000)
  const mandate = me?.mandate && me.mandate.state !== 'revoked' ? me.mandate : null
  const agentOnes = (me?.investments ?? []).filter((i) => i.by_agent)
  return (
    <div className="screen">
      <div className="row" style={{ padding: '0 4px' }}>
        <button className="btn small" onClick={onBack}>← {t('Back')}</button>
        <b className="grow" style={{ textAlign: 'center' }}>📈 {t('Investments')}</b>
      </div>
      {err && <div className="card"><p className="error">{err}</p></div>}
      {me === undefined && <div className="card faint">…</div>}
      {me === null && (
        <div className="card">
          <p>{t('Projects in Averato City looking for investors. You are told about new proposals; your Investment eAgent invests only within a mandate you sign, and you can cancel each of its investments for 4 days.')}</p>
          <button className="btn primary" disabled={busy} onClick={() => act(() => aver.investEnroll())}>{t('Switch on: I am an investor')}</button>
        </div>
      )}
      {me && <>
        {notices.slice(0, 5).map((n) => <div key={n.notice_id ?? n.id} className="card small">{n.text ?? n.title ?? n.kind}{n.created_at ? <span className="faint"> · {when(n.created_at)}</span> : null}</div>)}
        {kyc !== 'approved' && (
          <div className="card">
            <b>{t('Confirm your identity')}</b>
            <p className="faint small">{testCity() ? t('On the test city this is simulated: one tap.') : t('Needed before you can invest.')}</p>
            <button className="btn small" disabled={busy} onClick={() => act(() => aver.investAction('kyc_submit'))}>{t('Confirm my identity')}</button>
          </div>
        )}
        {kyc === 'approved' && !me.suitability && (
          <div className="card">
            <b>{t('Investor check')}</b>
            <p className="faint small">{t('Three questions about this kind of investment, and how much loss you could carry.')}</p>
            {QUESTIONS().map((q, i) => (
              <div key={i} className="small" style={{ margin: '6px 0' }}>
                <b>{i + 1}. {q.q}</b>
                {q.a.map((a, k) => <label key={k} className="row"><input type="radio" name={`q${i}`} checked={ans[i] === k} onChange={() => setAns(ans.map((x, j) => (j === i ? k : x)))} /> {a}</label>)}
                {ans[i] != null && ans[i] !== q.ok && <div className="error">{t('Not quite: please read the risk statement before investing.')}</div>}
              </div>
            ))}
            <label className="small">{t('Your net worth in euros (savings and investments, without your home)')} <input className="field" type="number" min="0" step="1000" value={worth} onChange={(e) => setWorth(Number(e.target.value))} /></label>
            <p className="faint small">{t('Loss you could carry: €{n} (10% of your net worth).', { n: Math.round(worth * 0.1) })}</p>
            <button className="btn small primary" disabled={busy || !ans.every((x, i) => x === QUESTIONS()[i].ok)} onClick={() => act(() => aver.investAction('suitability', { result: { netWorth: worth, sophisticated: false } }))}>{t('Continue')}</button>
          </div>
        )}
        <h3 style={{ padding: '0 4px' }}>{t('Proposals')}</h3>
        {props.length === 0 && <div className="card faint small">{t('No proposals right now.')}</div>}
        {props.map((p) => <Proposal key={p.slug} p={p} onAnswered={() => setTick((x) => x + 1)} />)}
        <h3 style={{ padding: '0 4px' }}>{t('My mandate')}</h3>
        {editing ? <MandateForm current={mandate} onDone={() => { setEditing(false); setTick((x) => x + 1) }} onCancel={() => setEditing(false)} /> : (
          <div className="card">
            {mandate ? <MandateWords m={{ kinds: mandate.kinds ?? 'any', cities: mandate.cities ?? 'any', risk: mandate.max_risk, term: mandate.max_term_months, perProject: mandate.max_per_project, budget: mandate.budget, until: mandate.valid_until }} />
              : <p className="faint small">{t('No mandate: your agent can\'t invest for you.')}</p>}
            {mandate?.left != null && <p className="small">{t('Left in the budget: €{n}', { n: mandate.left })}{mandate.pending ? ` · ${t('€{n} can still be cancelled', { n: mandate.pending })}` : ''}</p>}
            <div className="row">
              <button className="btn small" onClick={() => setEditing(true)}>{mandate ? t('Change') : t('Give a mandate')}</button>
              {mandate && <button className="btn small" disabled={busy} onClick={() => act(() => aver.investAction('mandate_revoke'))}>{t('End it')}</button>}
            </div>
          </div>
        )}
        <h3 style={{ padding: '0 4px' }}>{t('My agent\'s investments')}</h3>
        {agentOnes.length === 0 && <div className="card faint small">{t('None yet.')}</div>}
        {agentOnes.map((i) => {
          // The platform's own calendar decides (on the test city it runs on a demo date); it sends
          // cancellable_until only while the investment can still be cancelled.
          const open = i.state === 'delegated' && !!i.cancellable_until
          return (
            <div key={i.id} className="card">
              <div className="row"><b className="grow">{i.project_name ?? i.name ?? i.slug}</b><b>€{i.amount}</b></div>
              <div className="faint small">{open ? t('can be cancelled until {when}', { when: when(i.cancellable_until) })
                : i.state === 'final' ? t('final, paid from your budget') : i.state === 'lapsed' ? t('lapsed, nothing paid') : i.state === 'cancelled' ? t('cancelled by you') : i.state}</div>
              {open && <button className="btn small" disabled={busy} onClick={() => act(() => aver.investAction('delegated_cancel', { id: i.id }))}>{t('Cancel this investment')}</button>}
            </div>
          )
        })}
        <div className="card"><button className="btn small ghost" disabled={busy} onClick={() => act(() => aver.investLeave())}>{t('Switch off: I am not an investor')}</button></div>
      </>}
    </div>
  )
}
