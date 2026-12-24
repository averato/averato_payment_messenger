import { useEffect, useState } from 'react'
import * as aver from '../lib/aver.js'
import { t, fmtDate, cycleLabel } from '../lib/i18n.js'
import * as rings from '../lib/rings.js'
import Sign from './Sign.jsx'

// My electricity (Payment Rings item M-2, the owner's order OD-6): this cycle's
// consumption, the bill owed and still to come with its due date, the
// interest-free essential credit line, and whether new credit and moving AVER to agents are
// blocked. Settling it (M-3) is one signed operation that names what comes from
// the person's money and what is drawn from the line; the Ledger settles
// electricity before any money moves to agents (essential first, S-9/S-10).
//
// Wording follows the rings' rules (FI-04): no fee, no charge, no penalty, no
// "late"; credit always says interest-free; lateness only as "no new credit or
// credit until it is settled" (EnergyMint: restricted means no new credit and no bridge_in; a person's own production is not held back).
//
// Only the person sees any of this (C3). The Ledger serves it for the signed-in
// account alone; our server only relays, and keeps nothing.


// What to tell the person when the Ledger refuses: its own words where we have
// them (the rings' refusal texts, with the Ledger's own numbers), and the bare
// code only where we do not.
const why = (e) => (rings.isRefusal(e.code)
  ? rings.refusalText(e.code, e.body?.detail ?? {})
  : String(e.code ?? e.message).replace(/_/g, ' '))

export default function ElectricityView({ onBack, onSettled }) {
  const [state, setState] = useState({ step: 'loading' })
  const [text, setText] = useState(null)
  const [chk, setChk] = useState(null)      // what this phone read in the transaction
  const [answer, setAnswer] = useState(null)
  const [tick, setTick] = useState(0)
  const [repaying, setRepaying] = useState(null)
  const [label, setLabel] = useState(null)   // the Sign button's words, when no money moves

  useEffect(() => {
    let gone = false
    ;(async () => {
      try {
        const [b, c, u, bal] = await Promise.all([rings.bill(), rings.credit(), rings.consumption(), aver.balance()])
        if (gone) return
        if (!rings.available()) return setState({ step: 'not here yet' })
        setState((was) => ({ step: 'ready', bill: rings.readBill(b), credit: rings.readCredit(c),
                              days: rings.readDays(u), balance: bal?.available ?? '0', done: was.done }))
      } catch (e) {
        if (!gone) setState({ step: 'error', why: e.code ?? e.message })
      }
    })()
    return () => { gone = true }
  }, [tick])

  // Repaying what was drawn: the same one signature, the same exact text. The
  // owner decided against a standing permission (C4), so every movement on a
  // household's line is signed by the person, drawing and repaying alike.
  const repay = (micro) => async () => {
    setState((x) => ({ ...x, busy: true, why: null }))
    try {
      await rings.repay(micro, (shown, checked) => new Promise((resolve) => { setChk(checked ?? null); setText(shown); setAnswer(() => (ok) => { setText(null); resolve(ok) }) }))
      setRepaying(null)
      setState((x) => ({ ...x, busy: false }))
      setTick((x) => x + 1)
      onSettled?.()
    } catch (e) {
      setState((x) => ({ ...x, busy: false, why: e.code === 'cancelled' ? null : why(e) }))
    }
  }

  const settle = (micro) => async () => {
    setState((s) => ({ ...s, busy: true, why: null }))
    try {
      const done = rings.readSettlement(
        await rings.settle(micro, (shown, checked) => new Promise((resolve) => { setChk(checked ?? null); setText(shown); setAnswer(() => (ok) => { setText(null); resolve(ok) }) })))
      setState((s) => ({ ...s, busy: false, done }))
      setTick((x) => x + 1)
      onSettled?.()
    } catch (e) {
      setState((s) => ({ ...s, busy: false, why: e.code === 'cancelled' ? null : why(e) }))
    }
  }

  // Setting a standing instruction moves no money: its button says "Sign".
  const signingRule = (shown, checked) => new Promise((resolve) => {
    setChk(checked ?? null); setLabel(t('Sign')); setText(shown)
    setAnswer(() => (ok) => { setText(null); setLabel(null); resolve(ok) })
  })

  if (text) return <div className="screen"><div className="card"><Sign text={text} checked={chk} label={label} onAnswer={(ok) => answer(ok)} /></div></div>

  const b = state.bill, c = state.credit
  const parts = b && b.owed > 0n ? rings.split(b.owed, state.balance, c) : null
  return (
    <div className="screen">
      <div className="row" style={{ padding: '0 4px' }}>
        <button className="btn small" onClick={onBack}>← {t('Back')}</button>
        <b className="grow" style={{ textAlign: 'center' }}>⚡ {t('My electricity')}</b>
      </div>

      {state.step === 'loading' && <div className="card faint">…</div>}
      {state.step === 'not here yet' && (
        <div className="card">
          <p className="hint">{t('Electricity bills are not kept here yet. They come with the Payment Rings, once this city\'s Ledger carries them.')}</p>
        </div>
      )}
      {state.step === 'error' && <div className="card"><p className="error">{String(state.why)}</p></div>}

      {state.step === 'ready' && b && (
        <>
          <div className="card">
            {/* The cycle's id is its start time; a person reads the dates, not the id. */}
            <div className="faint">{b.to ? t('Cycle {from} – {to}', { from: fmtDate(b.from), to: fmtDate(b.to) }) : t('Cycle {cycle}', { cycle: cycleLabel(b.cycle) })}</div>
            <div className="balance">{aver.fmt(String(b.owed))} <small>AVER</small></div>
            <div className="faint">{t('owed now; 1 AVER is 1 kWh')}</div>
            {b.overdue !== null && b.overdue > 0n && (
              <div className="faint">{b.overdueFrom
                ? t('{amount} AVER of it is for {from} – {to}, due since {due}', {
                    amount: aver.fmt(String(b.overdue)), from: fmtDate(b.overdueFrom), to: fmtDate(b.overdueTo), due: fmtDate(b.due) })
                : t('{amount} AVER of it is from an earlier cycle', { amount: aver.fmt(String(b.overdue)) })}</div>
            )}
            {b.thisCycle !== null && (
              <div className="faint">{b.measured
                ? t('This cycle has added {amount} AVER so far', { amount: aver.fmt(String(b.thisCycle)) })
                : t('This cycle is not measured yet; the first hour is counted at the end of it.')}</div>
            )}
            {b.expected > 0n && <div className="faint">{t('{amount} AVER more expected by the end of this cycle', { amount: aver.fmt(String(b.expected)) })}</div>}
            {b.due && b.overdue === null && <div className="faint">{t('Due {date}', { date: fmtDate(b.due) })}</div>}
            {b.producer && <div className="faint">{t('Supplied by {producer}', { producer: b.producer })}</div>}
            {b.status === 'settled' && <p className="good">{t('Settled. Nothing is owed for this cycle.')}</p>}
          </div>

          {b.blocked && (
            <div className="card">
              <b>{t('No new credit until it is settled')}</b>
              <p className="faint">{rings.maySupplyStop(b)
                ? t('Your electricity for an earlier cycle is not settled. Nothing is added for the delay, and your payments continue. New credit and moving AVER to your agents wait until it is settled — and your producer may also stop supplying you until then.')
                : t('Your electricity for an earlier cycle is not settled. Nothing is added for the delay, your payments continue and your electricity keeps flowing. New credit and moving AVER to your agents wait until it is settled.')}</p>
            </div>
          )}

          {b.owed > 0n && (
            <div className="card">
              <h3>{t('Settle it')}</h3>
              <p className="faint">{t('Your money covers {from_balance} AVER.', { from_balance: aver.fmt(String(parts.fromBalance)) })}
                {parts.fromCredit > 0n ? ' ' + t('The rest, {from_credit} AVER, is drawn from your interest-free essential credit line, which is only ever used for electricity.', { from_credit: aver.fmt(String(parts.fromCredit)) }) : ''}
                {parts.short > 0n ? ' ' + t('{short} AVER would still be missing: settle what you can now, the rest stays owed, and nothing is added for the delay.', { short: aver.fmt(String(parts.short)) }) : ''}</p>
              <p className="faint">{t('The exact text you sign names both amounts. No interest is charged.')}</p>
              <div className="row">
                <button className="btn primary" disabled={state.busy} onClick={settle(b.owed - parts.short)}>
                  {t('Settle {amount} AVER', { amount: aver.fmt(String(b.owed - parts.short)) })}</button>
                {parts.fromBalance > 0n && parts.fromCredit > 0n &&
                  <button className="btn" disabled={state.busy} onClick={settle(parts.fromBalance)}>
                    {t('Only my own {amount} AVER', { amount: aver.fmt(String(parts.fromBalance)) })}</button>}
              </div>
              {state.why && <p className="error">{String(state.why)}</p>}
            </div>
          )}

          {state.done && (
            <div className="card">
              <p className="good">{state.done.fromCredit > 0n
                ? t('Paid: {from_balance} AVER of your own and {from_credit} AVER from your essential credit line. No interest is charged.', {
                    from_balance: aver.fmt(String(state.done.fromBalance)), from_credit: aver.fmt(String(state.done.fromCredit)) })
                : t('Paid: {from_balance} AVER of your own. No interest is charged.', { from_balance: aver.fmt(String(state.done.fromBalance)) })}</p>
            </div>
          )}

          {c && (
            <div className="card">
              <h3>{t('My essential credit line')}</h3>
              <div className="faint">{t('{available} AVER available of {limit}; {drawn} AVER drawn', {
                available: aver.fmt(String(c.room ?? c.available)), limit: aver.fmt(String(c.limit)), drawn: aver.fmt(String(c.drawn)) })}</div>
              {!c.roomAgrees && <p className="error">{t('The Ledger says {room} AVER is available, but the limit less what is drawn is {ours}. Ask before you rely on either.', {
                room: aver.fmt(String(c.room)), ours: aver.fmt(String(c.available)) })}</p>}
              <p className="faint">{t('Interest-free, and drawn only to pay your electricity when your money does not cover it. Nothing grows because time passes.')}
                {c.days ? ' ' + t('It is sized at {days} days of your own consumption.', { days: c.days }) : ''}</p>
              {c.drawn > 0n && (repaying === null
                ? <button className="btn small" onClick={() => setRepaying(aver.fmt(String(c.drawn)))}>{t('Repay it')}</button>
                : <form className="row" onSubmit={(e) => { e.preventDefault(); repay(aver.toMicro(repaying))() }}>
                    <input className="field amount" inputMode="decimal" value={repaying} onChange={(e) => setRepaying(e.target.value)} aria-label={t('Repay it')} />
                    <button className="btn small primary" disabled={!aver.toMicro(repaying) || state.busy}>{t('Repay {amount} AVER', { amount: repaying })}</button>
                    <button type="button" className="btn small" onClick={() => setRepaying(null)}>{t('Cancel')}</button>
                  </form>)}
            </div>
          )}

          <AutoSettle signing={signingRule} household={!!c && c.limit > 0n} />

          {state.days?.length > 0 && (
            <div className="card">
              <h3>{t('What I used this cycle')}</h3>
              <Days days={state.days} />
              <p className="faint">{t('Hour by hour, your meter signs its own readings; AVER exists only for energy that a producer in the city delivered and someone here used in the same hour.')}
                {state.days.some((d) => d.unmatched > 0) ? ' ' + t('The other {kwh} kWh this cycle came from the grid and is billed by your usual supplier, not in AVER.', { kwh: state.days.reduce((n, d) => n + d.unmatched, 0).toFixed(1) }) : ''}</p>
            </div>
          )}
        </>
      )}
    </div>
  )
}

// Automatic settlement (P-2): the person's own standing instruction that each
// closed cycle's bill is settled from their AVER, at most so much in 30 days.
// The token enforces the limit; the Ledger does the settling and it shows in
// the history. A household may also let it use the essential credit line for
// what the AVER does not cover. Each change is one signature; 0 stops it.
function AutoSettle({ signing, household }) {
  const [a, setA] = useState(null)
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [tick, setTick] = useState(0)
  const [moved, setMoved] = useState(false)
  useEffect(() => {
    let gone = false
    rings.autosettle().then((x) => { if (!gone) setA(x ?? null) }).catch(() => { if (!gone) setA(null) })
    return () => { gone = true }
  }, [tick])
  // An instruction belongs to the account's address: after the account moved
  // to a new one (P-6), it has to be signed again.
  useEffect(() => { aver.previousAccounts().then((p) => setMoved(p.length > 0)).catch(() => {}) }, [])
  if (!a?.supported) return null                      // a chain without it: say nothing
  const on = BigInt(a.max_per_period ?? '0') > 0n
  const run = (fn) => async () => {
    setBusy(true); setErr(null)
    try {
      await fn(); setAmount(''); setTick((x) => x + 1)
      // The change counts once the chain has it, a few seconds after signing:
      // read it again then, or the card says "Off" for what was just turned on.
      for (const ms of [5000, 15000]) setTimeout(() => setTick((x) => x + 1), ms)
    }
    catch (e) { if (e.code !== 'cancelled') setErr(why(e)) }
    finally { setBusy(false) }
  }
  return (
    <div className="card">
      <h3>{t('Settle my bills automatically')}</h3>
      {on
        ? <p>{t('On: at most {max} AVER in 30 days, {room} AVER of it left now.', { max: aver.fmt(String(a.max_per_period)), room: aver.fmt(String(a.room ?? '0')) })}
            {household ? ' ' + (a.uses_line ? t('It may use your interest-free credit line for what your AVER does not cover.') : t('It does not use your credit line.')) : ''}</p>
        : <p className="faint">{t('Off. Each cycle\'s bill waits for you to settle it.')}</p>}
      {!on && moved && <p className="warn-text small">{t('Your account moved to a new address, and its automatic settlement stayed with the old one. Set it again below.')}</p>}
      <p className="faint small">{t('When a cycle closes, the Ledger settles its bill from your AVER, never more than you allow here. Each settlement shows in your history.')}</p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const m = aver.toMicro(amount); if (m > 0n) run(() => rings.setAutosettle(m, signing))() }}>
        <input className="field amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
               placeholder={on ? aver.fmt(String(a.max_per_period)) : '50'} aria-label={t('at most this much AVER in 30 days')} />
        <span className="faint small">{t('AVER in 30 days')}</span>
        <button className="btn small" disabled={busy || !amount}>{on ? t('Change') : t('Turn on')}</button>
      </form>
      <div className="row">
        {on && <button className="btn small" disabled={busy} onClick={run(() => rings.setAutosettle(0n, signing))}>{t('Turn off')}</button>}
        {on && household && <button className="btn small" disabled={busy} onClick={run(() => rings.setAutosettleLine(!a.uses_line, signing))}>
          {a.uses_line ? t('Do not use my credit line') : t('Also use my credit line')}</button>}
      </div>
      {err && <p className="error">{err}</p>}
    </div>
  )
}

// The cycle's days as plain bars: no library, no colour but the app's own.
function Days({ days }) {
  const max = days.reduce((m, d) => Math.max(m, d.matched), 0) || 1
  return (
    <div className="col" style={{ gap: 2 }}>
      {days.slice(-31).map((d) => (
        <div className="row" key={d.day} style={{ gap: 6, alignItems: 'center' }}>
          <span className="faint mono" style={{ minWidth: 44, fontSize: 12 }}>{String(d.day).slice(5)}</span>
          <span style={{ height: 8, borderRadius: 4, background: 'var(--accent, #4a8)', width: `${Math.max(2, d.matched / max * 100)}%` }} />
          <span className="faint mono" style={{ fontSize: 12 }}>{d.matched.toFixed(1)} kWh</span>
        </div>
      ))}
    </div>
  )
}
