import QRCode from 'qrcode'
import OfflineView from './OfflineView.jsx'
import BulkView from './BulkView.jsx'
import StatementsView from './StatementsView.jsx'
import CompanyView from './CompanyView.jsx'
import ReportsView, { ReportButton, ReportsCard } from './ReportsView.jsx'
import SecurityView from './SecurityView.jsx'
import SupportView, { SupportDesk } from './SupportView.jsx'
import * as offline from '../lib/offline.js'
import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import * as aver from '../lib/aver.js'
import { refusal } from '../lib/refusals.js'
import { t, cycleLabel, fmtWhen } from '../lib/i18n.js'
import * as session from '../lib/session.js'
import Scanner from './Scanner.jsx'
import Sign from './Sign.jsx'
import InvestView, { InvestCard } from './InvestView.jsx'
import ElectricityView from './ElectricityView.jsx'
import VotingView from './VotingView.jsx'
import * as rings from '../lib/rings.js'
import * as vote from '../lib/vote.js'
import { PayPanel } from './Thread.jsx'

// The person's AVER: open the account (in their full name), then balance,
// history, pay an AVER id.
// A history entry's title is the Ledger's, in English. A kind the Ledger has
// no title for comes as the bare kind ("autosettle"): name the ones we know.
// The Ledger names operations by their kind (bridge_in, market_open, …) on purpose; the words are the
// phone's (found in testing: the history showed the raw names). A kind not listed here is shown
// as "Account operation", never as its raw name.
const KIND_TITLES = {
  "transfer": "Payment",
  "at_transfer": "Payment by an agent",
  "bridge_in": "Moved into my agents (AVER to AVERa)",
  "bridge_out": "Brought back from an agent (AVERa to AVER)",
  "set_ceiling": "Ceiling for my agents set",
  "set_limits": "An agent's limits set",
  "at_limits": "An agent's limits set",
  "market_open": "Marketplace: deal opened",
  "market_pay": "Marketplace: paid into escrow",
  "market_approve": "Marketplace: vote on a deal",
  "market_settle": "Marketplace: deal settled",
  "market_dispute": "Marketplace: deal disputed",
  "market_cancel": "Marketplace: deal cancelled",
  "exchange_delivery": "AVER bought",
  "sell": "AVER sold",
  "settle": "Electricity bill settled",
  "autosettle": "Bill settled automatically",
  "autosettle_set": "Automatic bill settling changed",
  "autosettle_line": "Credit line for automatic settling changed",
  "credit_line": "Essential credit line used",
  "credit_repay": "Essential credit line repaid",
  "purse_open": "Offline purse opened",
  "purse_fund": "Set aside for paying offline",
  "purse_release_request": "Asked for the offline purse back",
  "purse_release": "Offline purse returned",
  "offline_redeem": "Offline note paid",
  "bulk_prepare": "Pay several people: list signed",
  "bulk_fund": "Pay several people: funded",
  "bulk_payout": "Pay several people: paid",
  "bulk_cancel": "Pay several people: cancelled",
  "session_open": "Agent session opened",
  "session_pay": "Agent session paid",
  "session_close": "Agent session closed",
  "session_cancel": "Agent session cancelled",
  "session_reclaim": "Agent session reclaimed",
  "recovery_contacts": "Trusted contacts set",
  "recovery_cancel": "Account move cancelled",
  "firm_keys": "Company's signers changed",
  "correction": "Correction by Averato",
  "reading": "Meter reading",
  "consumer": "Registered as an electricity consumer",
  "producer": "Registered as an electricity producer",
  "averi_issue": "Investment Ring",
  "averi_project": "Investment Ring",
  "averi_investor": "Investment Ring",
  "averi_retire": "Investment Ring"
}
const STATE_WORDS = {"final": "done", "failed": "failed", "cancelled": "cancelled", "expired": "not completed: it expired before it was signed, and nothing moved", "awaiting_signature": "waiting for a signature"}
const historyTitle = (i) => {
  if (KIND_TITLES[i.kind] && (!i.title || i.title === i.kind)) return t(KIND_TITLES[i.kind])
  if (i.title && i.title !== i.kind && !/^[a-z]+(_[a-z]+)+$/.test(i.title)) return t(i.title)
  return t('Account operation')
}
const stateWord = (st) => (STATE_WORDS[st] ? t(STATE_WORDS[st]) : String(st ?? '').replace(/_/g, ' '))

export default function AverView({ s }) {
  if (!s.me?.aver) return <Open />
  return <Account s={s} />
}

function Open() {
  const [name, setName] = useState('')
  const [state, setState] = useState(null)
  const [recovering, setRecovering] = useState(false)
  const go = async (e) => {
    e.preventDefault()
    setState({ step: '…' })
    try {
      const me = await aver.open(name.trim())
      await session.setAverName(me?.aver?.name ?? name.trim())      // kept on my phones only
      await session.refreshMe()
      setState(null)
    } catch (x) { setState({ error: refusal(x) }) }
  }
  return (
    <div className="screen">
      <form className="card" onSubmit={go}>
        <h2>{t('Your AVER account is not open yet')}</h2>
        <p className="hint">{t('AVER is Averato City\'s own currency: 1 AVER = 1 kWh of electricity used in the city. Your account is opened in your full name, as on your ID, bound to this app\'s wallet: only you can move your AVER.')}</p>
        <input className="field" placeholder={t('Your full name')} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary" disabled={name.trim().length < 3 || state?.step}>{t('Open my AVER account')}</button>
        {state?.error && <p className="error">{state.error}</p>}
      </form>
      {/* A lost phone: the account comes back through trusted contacts to this
          phone's wallet. Opening a new account with it first would stop that. */}
      {!recovering
        ? <div className="card"><button className="btn small ghost" onClick={() => setRecovering(true)}>{t('I had an account on a phone I lost')}</button></div>
        : <RecoverHere />}
    </div>
  )
}

// The new phone, while its account comes back (P-6): this phone's wallet to show
// a trusted contact, then the recovery's progress, read by the wallet alone.
function RecoverHere() {
  const [qr, setQr] = useState(null)
  const [opening, setOpening] = useState(null)
  const [st, setSt] = useState(undefined)        // undefined: not read yet; null: no recovery asked yet
  let w = null
  try { w = aver.myWallet() } catch { /* locked */ }
  useEffect(() => { if (w) QRCode.toDataURL(w, { margin: 1, width: 220 }).then(setQr).catch(() => {}) }, [w])
  useEffect(() => {
    if (!w) return undefined
    let gone = false
    const read = async () => {
      try {
        const res = await fetch(`/api/recovery-status/${w}`)
        const x = res.status === 404 ? null : await res.json()
        if (!gone) setSt(res.ok || res.status === 404 ? x : st)
      } catch { /* offline: try again */ }
    }
    read()
    const i = setInterval(read, 5000)
    return () => { gone = true; clearInterval(i) }
  }, [w])
  return (
    <div className="card">
      <h3>{t('Getting your account back')}</h3>
      <p className="faint small">{t('Do not open a new account on this phone. Show one of your trusted contacts this phone\'s wallet; they open Account security → Help someone recover, and the others confirm.')}</p>
      <div className="mono small" style={{ wordBreak: 'break-all' }}>{w ?? '…'}</div>
      {qr && <img src={qr} alt="" className="qr" />}
      {st === null && <p className="faint">{t('No trusted contact has asked yet.')}</p>}
      {st?.state === 'open' && <p>{t('Waiting for your contacts ({c} of {n} have confirmed).', { c: st.confirmed ?? 0, n: st.needed })}</p>}
      {st?.state === 'started' && <p className="good">{t('Your account moves to this phone on {date}.', { date: fmtWhen(st.ready_at) })}</p>}
      {st?.state === 'finished' && (
        <>
          <p className="good big">✓ {t('Done: your account is on this phone.')}</p>
          {/* The usual link step: for a wallet a recovery moved an account onto,
              the Ledger answers with that account, under its own name. */}
          <button className="btn primary" disabled={opening === '…'} onClick={async () => {
            setOpening('…')
            try {
              const me = await aver.open('Recovered account')
              await session.setAverName(me?.aver?.name ?? '')
              await session.refreshMe()
            } catch (x) { setOpening(refusal(x)) }
          }}>{t('Open my account')}</button>
          {opening && opening !== '…' && <p className="error">{opening}</p>}
        </>
      )}
      {['cancelled', 'expired'].includes(st?.state) && <p className="error">{st.state === 'cancelled' ? t('The recovery was cancelled from your old phone.') : t('The recovery expired before enough contacts confirmed.')}</p>}
    </div>
  )
}

function Account({ s }) {
  const [sub, setSub] = useState(null)        // 'voting' | 'offline' | 'electricity' | null
  const [helpAbout, setHelpAbout] = useState(null)   // a history item to ask support about
  const [helpHere, setHelpHere] = useState(false)
  const [bal, setBal] = useState(null)
  const [items, setItems] = useState([])
  const shown = items.filter((i) => i.kind !== 'reading')
  const [to, setTo] = useState('')
  const [error, setError] = useState(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    aver.balance().then(setBal).then(() => aver.activity()).then((r) => setItems(r.items ?? [])).catch((e) => setError(e.code ?? e.message))
  }, [tick])
  const id = s.me.aver.participant_id
  const [faucet, setFaucet] = useState(null)
  const getTest = async () => {
    setFaucet({ step: '…' })
    try { await api.testAver(10000000); setFaucet({ ok: true }); setTick((x) => x + 1) }
    catch (x) { setFaucet({ error: (x.code ?? x.message).replace(/_/g, ' ') }) }
  }
  // A view opened from a card replaces the whole tab. Rendered in place of its
  // card, it sat between the balance and the cards below as a screen inside a
  // screen — each one a scrolling area taking the height left over — so on a
  // phone it was squeezed into a small box and its text was cut off.
  if (sub === 'voting') return <VotingView onBack={() => setSub(null)} />
  if (sub === 'offline') return <OfflineView onBack={() => setSub(null)} />
  if (sub === 'desk') return <SupportDesk onBack={() => setSub(null)} />
  if (sub === 'support') return <SupportView about={helpAbout} onBack={() => { setSub(null); setHelpAbout(null) }} />
  if (sub === 'security') return <SecurityView s={s} onBack={() => setSub(null)} />
  if (sub === 'reports') return <ReportsView onBack={() => { setSub(null); setTick((x) => x + 1) }} />
  if (sub === 'company') return <CompanyView onBack={() => setSub(null)} />
  if (sub === 'statements') return <StatementsView onBack={() => setSub(null)} />
  if (sub === 'bulk') return <BulkView s={s} onBack={() => { setSub(null); setTick((x) => x + 1) }} />
  if (sub === 'invest') return <InvestView onBack={() => setSub(null)} />
  if (sub === 'electricity') return <ElectricityView onBack={() => setSub(null)} onSettled={() => setTick((x) => x + 1)} />
  return (
    <div className="screen">
      {window.__testCity && (
        <div className="card">
          <p className="faint">{t('Every new AVER account in the test city starts with 100 test AVER.')}</p>
          <div className="row"><span className="grow">{t('Test city: get test AVER to try payments.')}</span>
            <button className="btn small primary" disabled={faucet?.step} onClick={getTest}>{t('Get 10 test AVER')}</button></div>
          {faucet?.ok && <p className="faint">{t('10 test AVER are on their way to your account.')}</p>}
          {faucet?.error && <p className="error">{faucet.error}</p>}
        </div>
      )}
      <div className="card">
        <div className="faint">{s.me.aver.name}</div>
        <div className="balance">{bal ? aver.fmt(bal.available) : '…'} <small>AVER</small></div>
      <Rings />
        {bal && Number(bal.pending_out) > 0 && <div className="faint">{aver.fmt(bal.pending_out)} {t('on its way out')}</div>}
        <div className="faint">{t('Your AVER id, to be paid')}: <span className="mono">{id}</span></div>
        {error && <p className="error">{String(error).replace(/_/g, ' ')}</p>}
      </div>
      <ChainTrouble onRetry={() => setTick((x) => x + 1)} />
      {/* Scanning (a payment, a shop's code, the energy desk's sign-in) right under the balance:
          below the other cards it was hard to find. */}
      <RequestPay onPaid={() => setTick((x) => x + 1)} />
      <Decisions onOpen={() => setSub('voting')} />
      <OfflinePurse onOpen={() => setSub('offline')} />
      <BulkCard onOpen={() => setSub('bulk')} />
      <CompaniesCard onOpen={() => setSub('company')} />
      <ReportsCard onOpen={() => setSub('reports')} tick={tick} />
      <SecurityCard onOpen={() => setSub('security')} />
      <HelpCard onOpen={() => setSub('support')} onHere={setHelpHere} />
      <InvestCard onOpen={() => setSub('invest')} />
      <DeskCard onOpen={() => setSub('desk')} />
      <Electricity onSettled={() => setTick((x) => x + 1)} onOpen={() => setSub('electricity')} />
      <Exchange onDone={() => setTick((x) => x + 1)} />
      <AskPayment />
      <div className="card">
        <h3>{t('Pay')}</h3>
        <input className="field" placeholder={t('Their AVER id')} value={to} onChange={(e) => setTo(e.target.value.trim())} />
        {/^[0-9a-f-]{36}$/.test(to) && <PayPanel to={to} name="AVER" onDone={() => { setTo(''); setTick((x) => x + 1) }} />}
      </div>
      <div className="card">
        <div className="row"><h3 className="grow">{t('What happened')}</h3>
          <button className="btn small" onClick={() => setSub('statements')}>📄 {t('Statements')}</button>
          {items.length > 0 && <button className="btn small" onClick={() => exportCsv(items)}>{t('Export (CSV)')}</button>}</div>
        {/* Hourly meter readings move no money: they would bury the payments (they stay in the CSV export). */}
        {shown.length === 0 ? <p className="hint">{t('Nothing yet.')}</p> : shown.slice(0, 50).map((i) => (
          <div key={i.operation_id} className="row line" style={{ flexWrap: 'wrap' }}>
            <div className="grow">{historyTitle(i)}{i.counterparty?.name ? ` · ${i.counterparty.name}` : ''}<div className="faint">{i.at?.replace('T', ' ').slice(0, 16)} · {stateWord(i.state)}</div></div>
            <b className={Number(i.amount) < 0 ? '' : 'in'}>{Number(i.amount) > 0 ? '+' : ''}{aver.fmt(i.amount)} {i.unit}</b>
            {/* Only a final payment I made can be reported (P-7). */}
            {i.kind === 'transfer' && i.state === 'final' && Number(i.amount) < 0 && <ReportButton item={i} onDone={() => setTick((x) => x + 1)} />}
            {helpHere && i.operation_id && <button className="btn small ghost" aria-label={t('Get help with this payment')} onClick={() => { setHelpAbout(i); setSub('support') }}>?</button>}
          </div>
        ))}
      </div>
    </div>
  )
}

// The three rings side by side (Payment Rings item M-4): the person's own money
// (AVER, the Consumer Ring's CT), what their agents hold (AVERa, which a person
// never holds themselves), and their capacity shares (IT, which do not exist
// yet). They are never added up: they are different rings, and a sum would say
// something untrue.
function Rings() {
  const [r, setR] = useState(null)
  useEffect(() => { rings.balances().then((x) => setR(rings.readBalances(x))).catch(() => {}) }, [])
  if (!r) return null
  return (
    <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
      <span className="faint">◈ {aver.fmt(String(r.ct))} AVER <small>{t('mine')}</small></span>
      <span className="faint">🤖 {aver.fmt(String(r.at))} AVERa <small>{t('my agents\'')}</small></span>
      <span className="faint">◇ {r.hasIt
        ? <>{rings.fmtAveri(r.it)} AVERi <small>{t('invested')}</small></>
        : t('AVERi: not available yet')}</span>
    </div>
  )
}

// My electricity: the bill of this cycle and the essential credit line (the
// Payment Rings' items M-2 and M-3). The card shows what is owed; the screen
// behind it shows the cycle, the line and the consumption, and settles it.
// Until this city's Ledger carries the rings, nothing is shown at all.
// Decisions of this person's ring. A card rather than a tab, because a person
// should meet it where they already look — and when a ballot is open and
// unvoted it is an error, not a note, since not voting ends in exclusion
// (GV-02, GV-03).
// A business's own interest-free credit line (M-7, TR-034/TR-035): what it may
// draw, what it has drawn, and the two ways it moves. A household's essential
// line is a different thing and is read on the electricity screen, so this card
// shows itself only for a line of kind 'firm'. Nothing is shown at all where
// there is no line, as for the electricity.
// Said once, where money is shown: the chain did not answer, which is not the
// same as having nothing. The cards below stay as they are; this says why they
// may be empty, and offers to ask again.
function ChainTrouble({ onRetry }) {
  const [trouble, setTrouble] = useState(!!rings.chainUnavailable())
  useEffect(() => rings.onChainTrouble(setTrouble), [])
  if (!trouble) return null
  return (
    <div className="card">
      <p className="error" style={{ margin: 0 }}>{t('The chain did not answer just now, so some of this may be missing rather than empty.')}</p>
      <button className="btn small" onClick={() => { rings.clearChainTrouble(); onRetry?.() }}>{t('Ask again')}</button>
    </div>
  )
}
// The support desk: only for the people on the Ledger's support list (the
// queue answers 403 for anyone else); says how many cases a person must answer.
function DeskCard({ onOpen }) {
  const [q, setQ] = useState(null)
  useEffect(() => { aver.supportQueue().then(setQ).catch(() => setQ(null)) }, [])
  if (!q) return null
  const escalated = q.filter((c) => c.state === 'escalated').length
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>🎧 {t('Support desk')}</b>
          <div className={escalated ? 'warn-text small' : 'faint small'}>{escalated ? t('{n} cases handed to a person', { n: escalated }) : t('{n} open cases', { n: q.length })}</div>
        </div>
        <button className="btn small" onClick={onOpen}>{t('Open')}</button>
      </div>
    </div>
  )
}

// Help (SupportView): write to Averato support; says when support has answered.
function HelpCard({ onOpen, onHere }) {
  const [cases, setCases] = useState([])
  const [here, setHere] = useState(false)          // a Ledger without support answers 404: no Help then
  useEffect(() => { aver.myCases().then((c) => { setCases(c); setHere(true); onHere?.(true) }).catch(() => {}) }, [])
  if (!here) return null
  const answered = cases.filter((c) => c.state !== 'resolved' && (c.last_from === 'support' || c.state === 'waiting_for_you')).length
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>🛟 {t('Help')}</b>
          <div className={answered ? 'warn-text small' : 'faint small'}>{answered ? t('Support has answered {n} of your questions', { n: answered }) : t('Write to Averato support')}</div>
        </div>
        <button className="btn small" onClick={onOpen}>{t('Open')}</button>
      </div>
    </div>
  )
}

// Account security (SecurityView): always there, and loud when a recovery of
// this account is under way, so the old phone can stop it in time.
function SecurityCard({ onOpen }) {
  const [r, setR] = useState(null)
  useEffect(() => { aver.recovery().then(setR).catch(() => {}) }, [])
  const started = r?.recovery?.state === 'started'
  const asked = r?.asked_of_me?.filter((q) => q.state === 'open').length ?? 0
  return (
    <div className="card" style={started ? { borderColor: 'var(--bad, #c0392b)' } : undefined}>
      <div className="row">
        <div className="grow">
          <b>🛡 {t('Account security')}</b>
          <div className={started ? 'error small' : 'faint small'}>{started
            ? t('Someone is moving your account to a new phone. Open this now.')
            : asked ? t('{n} people ask for your help to recover their account', { n: asked })
            : r?.contacts?.length ? t('{n} trusted contacts', { n: r.contacts.length }) : t('Choose people who can help you recover your account')}</div>
        </div>
        <button className="btn small" onClick={onOpen}>{t('Open')}</button>
      </div>
    </div>
  )
}

// The companies the person works for (CompanyView): shown only to a member.
function CompaniesCard({ onOpen }) {
  const [list, setList] = useState([])
  useEffect(() => { aver.myCompanies().then(setList).catch(() => {}) }, [])
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>🏪 {t('My companies')}</b>
          <div className="faint small">{list.length ? list.map((c) => c.name).join(', ') : t('Open a company for your business')}</div>
        </div>
        <button className="btn small" onClick={onOpen}>{t('Open')}</button>
      </div>
    </div>
  )
}

// Paying several people at once (BulkView), where this chain has BulkPay.
function BulkCard({ onOpen }) {
  const [here, setHere] = useState(false)
  useEffect(() => { rings.contracts().then((c) => setHere(!!c?.bulkPay)).catch(() => {}) }, [])
  if (!here) return null
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>👥 {t('Pay several people')}</b>
          <div className="faint small">{t('Wages or a shared bill: two signatures, everyone paid at once')}</div>
        </div>
        <button className="btn small" onClick={onOpen}>{t('Open')}</button>
      </div>
    </div>
  )
}

function OfflinePurse({ onOpen }) {
  const [p, setP] = useState(null)
  useEffect(() => { offline.purse().then((x) => setP(offline.readPurse(x))).catch(() => {}) }, [])
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>💳 {t('Paying without a network')}</b>
          <div className="faint small">{p
            ? t('{amount} set aside', { amount: aver.fmt(String(p.spendable)) + ' AVER' })
            : t('Set aside some AVER now, to pay when there is no network')}</div>
        </div>
        <button className="btn small" onClick={onOpen}>{t('Open')}</button>
      </div>
    </div>
  )
}

function Decisions({ onOpen }) {
  const [list, setList] = useState(null)
  const [ring, setRing] = useState(null)
  useEffect(() => {
    vote.votes().then((x) => setList(x?.votes ?? x?.proposals ?? [])).catch(() => {})
    // A member of a ring reaches their ring from here even when nothing is
    // being decided: the register lives behind this card, and the person who
    // created the ring has to admit its first members BEFORE there can be any
    // proposal at all. Hiding the card until a proposal exists left a new ring
    // with no way in — which is what a real ring on averato.com looks like on
    // its first day.
    vote.ring().then(setRing).catch(() => {})
  }, [])
  if ((!list || list.length === 0) && !ring) return null
  if (!list || list.length === 0) {
    return (
      <div className="card">
        <div className="row">
          <div className="grow">
            <b>🗳 {vote.ringLabel(ring) ?? t('My ring')}</b>
            <div className="faint">{t('Nothing is being decided just now')}</div>
          </div>
          <button className="btn small" onClick={onOpen}>{t('Open')}</button>
        </div>
      </div>
    )
  }
  const states = list.map((p) => vote.readBallotState(p))
  const owed = states.filter((s) => !s.voted && !s.closed)
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>🗳 {t('Decisions of my ring')}</b>
          {owed.length > 0
            ? <div className="error">{owed.length === 1
                ? t('You must vote on one decision')
                : t('You must vote on {n} decisions', { n: owed.length })}</div>
            : <div className="faint">{t('You have voted on everything open')}</div>}
        </div>
        <button className="btn small primary" onClick={onOpen}>{t('Open')}</button>
      </div>
    </div>
  )
}

function Electricity({ onSettled, onOpen }) {
  const [b, setB] = useState(null)
  useEffect(() => { rings.bill().then((x) => setB(rings.readBill(x))).catch(() => {}) }, [])
  if (!b) return null
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>⚡ {t('My electricity')}</b>
          <div className="faint">{b.owed > 0n
            ? t('{amount} AVER owed for {cycle}', { amount: aver.fmt(String(b.owed)), cycle: cycleLabel(b.cycle) })
            : t('Settled for {cycle}', { cycle: cycleLabel(b.cycle) })}</div>
        </div>
        <button className="btn small primary" onClick={onOpen}>{t('Open')}</button>
      </div>
    </div>
  )
}

// Scan a payment request (a shop, a vending machine) or type its code, check, pay.
// The energy desk's sign-in (a producer's or trader's web desk): what it will
// see, for which of the person's companies, and for how long; it can't move AVER.
function DeskSignIn({ id, onDone }) {
  const [l, setL] = useState(null)
  const [cos, setCos] = useState([])
  const [co, setCo] = useState('')
  const [st, setSt] = useState(null)
  const [err, setErr] = useState(null)
  useEffect(() => {
    aver.deskLogin(id).then(setL).catch((e) => setErr(String(e.code ?? e.message).replace(/_/g, ' ')))
    // Only producers and traders can be signed in to the desk; a Ledger without
    // the flags lists every company (and answers not_a_member for the others).
    aver.myCompanies().then((c) => {
      const flagged = c.some((x) => 'producer' in x || 'trader' in x)
      const ok = c.filter((x) => ['owner', 'operator', 'viewer'].includes(x.role) && (!flagged || x.producer || x.trader))
      setCos(ok); if (ok.length === 1) setCo(ok[0].participant_id)
    }).catch(() => {})
  }, [id])
  const decide = async (approve) => {
    setErr(null)
    try { const r = await aver.deskDecide(id, co, approve); setSt(r?.state ?? (approve ? 'approved' : 'declined')) }
    catch (e) { setErr(e.code === 'not_a_member' ? t('That company is not a producer or a trader, or you are not one of its members.') : e.code === 'login_not_waiting' ? t('This sign-in has expired or was already decided. Show a new code on the desk.') : String(e.code ?? e.message).replace(/_/g, ' ')) }
  }
  const name = cos.find((x) => x.participant_id === co)?.name ?? t('the company')
  return (
    <div className="card">
      <h3>🖥 {l?.what ?? t('Averato energy desk')}</h3>
      {st === 'approved' ? <p className="good">✓ {t('Signed in. The desk can now show {name} for 8 hours.', { name })}</p>
        : st === 'declined' ? <p className="faint">{t('Not signed in.')}</p>
        : l && l.state !== 'waiting' ? <p className="error">{t('This sign-in has expired or was already decided. Show a new code on the desk.')}</p>
        : l && (
          <>
            {cos.length > 1 && (
              <select className="field" value={co} onChange={(e) => setCo(e.target.value)} aria-label={t('Which company')}>
                <option value="">{t('Which company…')}</option>
                {cos.map((c) => <option key={c.participant_id} value={c.participant_id}>{c.name}</option>)}
              </select>
            )}
            {cos.length === 0 && <p className="faint">{t('None of your companies is an energy producer or trader.')}</p>}
            <p>{t('Sign in to the Averato energy desk? It will see {name}\'s energy, customers, meters, balance and history for 8 hours. It can\'t move AVER.', { name })}</p>
            <div className="row">
              <button className="btn primary" disabled={!co} onClick={() => decide(true)}>{t('Sign in')}</button>
              <button className="btn" onClick={() => decide(false)}>{t('Not me')}</button>
            </div>
          </>
        )}
      {!l && !err && <p className="faint">…</p>}
      {err && <p className="error">{err}</p>}
      <button className="btn small ghost" onClick={onDone}>{t('Close')}</button>
    </div>
  )
}

function RequestPay({ onPaid }) {
  const [scan, setScan] = useState(false)
  const [code, setCode] = useState('')
  const [req, setReq] = useState(null)
  const [text, setText] = useState(null)
  const [chk, setChk] = useState(null)      // what this phone read in the transaction
  const [answer, setAnswer] = useState(null)
  const [state, setState] = useState(null)
  const [deskId, setDeskId] = useState(null)
  const load = async (raw) => {
    setScan(false); setState(null); setReq(null)
    // The energy desk's sign-in QR, scanned with the same camera.
    const desk = aver.parseDeskCode(raw)
    if (desk) { setDeskId(desk); return }
    const ref = aver.parsePayCode(raw)
    if (!ref) { setState({ error: t('That is not an AVER payment code.') }); return }
    try { setReq(await aver.getRequest(ref)) } catch (x) { setState({ error: t('No such payment request.') }) }
  }
  // Opened from a payment link (App.jsx): show that request at once.
  useEffect(() => {
    let id = null
    try { id = sessionStorage.getItem('apm-pay-link'); sessionStorage.removeItem('apm-pay-link') } catch { /* private mode */ }
    if (id) load(`averato-pay:${id}`)
    let desk = null
    try { desk = sessionStorage.getItem('apm-desk-link'); sessionStorage.removeItem('apm-desk-link') } catch { /* private mode */ }
    if (desk) setDeskId(desk)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const pay = async () => {
    setState({ step: '…' })
    try {
      await aver.payRequest(req, (txt, checked) => new Promise((resolve) => { setChk(checked ?? null); setText(txt); setAnswer(() => resolve); setState(null) }))
      setText(null); setReq(null); setCode(''); setState({ ok: true }); onPaid()
    } catch (x) { setText(null); setState(x.message === 'cancelled' ? null : { error: refusal(x) }) }
  }
  if (scan) return <Scanner title={t('Scan the payment QR code')} onResult={load} onClose={() => setScan(false)} />
  if (deskId) return <DeskSignIn id={deskId} onDone={() => setDeskId(null)} />
  if (text) return <div className="card"><Sign text={text} checked={chk} onAnswer={(ok) => answer(ok)} /></div>
  return (
    <div className="card">
      <h3>{t('Scan to pay')}</h3>
      {!req ? (
        <div className="row">
          <button className="btn primary" onClick={() => setScan(true)}>📷 {t('Scan to pay')}</button>
          <input className="field amount" placeholder={t('or code')} value={code} maxLength={6} onChange={(e) => setCode(e.target.value.toUpperCase())} />
          <button className="btn" disabled={code.length !== 6} onClick={() => load(code)}>{t('Find')}</button>
        </div>
      ) : (
        <div className="payreq">
          <div className="faint">{t('Payment to')}</div>
          <div className="payreq__name">{req.payee.name}</div>
          <div className="balance">{aver.fmt(req.amount)} <small>AVER</small></div>
          {req.purpose && <div>{req.purpose}</div>}
          {req.items?.length > 0 && <ul className="faint">{req.items.map((i, n) => <li key={n}>{i.quantity ? `${i.quantity} × ` : ''}{i.name}</li>)}</ul>}
          {req.state === 'open' ? (
            <div className="row">
              <button className="btn primary" onClick={pay} disabled={state?.step}>{t('Pay')} {aver.fmt(req.amount)} AVER</button>
              <button className="btn ghost" onClick={() => setReq(null)}>{t('Cancel')}</button>
            </div>
          ) : <p className="error">{t({ paid: 'Already paid.', paying: 'Being paid.', expired: 'This request has expired.', cancelled: 'This request was withdrawn.' }[req.state] ?? req.state)}</p>}
        </div>
      )}
      {state?.ok && <p className="good">✓ {t('Paid.')}</p>}
      {state?.error && <p className="error">{state.error}</p>}
    </div>
  )
}

// Ask for a payment (a shop, a friend): a QR code and a 6-character code; paid when final.
function AskPayment() {
  const [f, setF] = useState({ amount: '', purpose: '' })
  const [req, setReq] = useState(null)
  const [qr, setQr] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    if (!req || ['paid', 'cancelled', 'expired'].includes(req.state)) return undefined
    const i = setInterval(() => aver.getRequest({ id: req.request_id }).then(setReq).catch(() => {}), 2000)
    return () => clearInterval(i)
  }, [req])
  const ask = async (e) => {
    e.preventDefault(); setError(null)
    try {
      const r = await aver.requestPayment(aver.toMicro(f.amount), f.purpose)
      setReq(r)
      setQr(await QRCode.toDataURL(aver.payCode(r.request_id), { margin: 1, width: 240 }))
    } catch (x) { setError((x.code ?? x.message).replace(/_/g, ' ')) }
  }
  if (req) {
    return (
      <div className="card center">
        <h3>{t('Payment request')}</h3>
        <div className="balance">{aver.fmt(req.amount)} <small>AVER</small></div>
        {req.purpose && <div className="faint">{req.purpose}</div>}
        {req.state === 'paid' ? <p className="good big">✓ {t('Paid.')}</p> : (
          <>
            {qr && <img src={qr} alt="" className="qr" data-request-id={req.request_id} />}
            <div className="faint">{t('Code')}: <b className="mono big">{req.short_code}</b></div>
            <div className="faint">{req.state === 'paying' ? t('Being paid…') : req.state === 'open' ? t('Waiting for the payment…') : t(req.state)}</div>
          </>
        )}
        <div className="row" style={{ justifyContent: 'center' }}>
          {req.state === 'open' && <button className="btn ghost" onClick={() => aver.cancelRequest(req.request_id).then(setReq).catch(() => {})}>{t('Withdraw')}</button>}
          {['paid', 'cancelled', 'expired'].includes(req.state) && <button className="btn" onClick={() => { setReq(null); setF({ amount: '', purpose: '' }) }}>{t('New request')}</button>}
        </div>
      </div>
    )
  }
  return (
    <form className="card" onSubmit={ask}>
      <h3>{t('Request a payment')}</h3>
      <div className="row">
        <input className="field amount" inputMode="decimal" placeholder="AVER" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        <input className="field" style={{ flex: 1 }} placeholder={t('What for')} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} />
        <button className="btn primary" disabled={!aver.toMicro(f.amount)}>{t('Show QR')}</button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  )
}

const ORDER = { awaiting_payment: 'waiting for your euros', paid: 'paid, AVER on its way', delivered: 'delivered', awaiting_signature: 'waiting for your signature',
  depositing: 'going into escrow', held: 'held in escrow', releasing: 'being released', refunding: 'being returned', released: 'completed',
  refunded: 'returned', cancelled: 'cancelled' }
const eur = (v) => `€${Number(v).toFixed(2)}`

// Buying AVER from a licensed producer (euros by bank transfer, through Averato
// Payments), and selling it back (the AVER waits in escrow until you confirm
// the euros arrived). One price for both: the price of a kWh less 5 %.
function Exchange({ onDone }) {
  const [price, setPrice] = useState(undefined)
  const [list, setList] = useState([])
  const [orders, setOrders] = useState([])
  const [mode, setMode] = useState(null)              // buy | sell
  const [f, setF] = useState({ producer: '', amount: '', iban: '', holder: '' })
  const [text, setText] = useState(null)
  const [chk, setChk] = useState(null)      // what this phone read in the transaction
  const [answer, setAnswer] = useState(null)
  const [state, setState] = useState(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    aver.exchangePrice().then(setPrice).catch(() => setPrice(null))
    aver.producers().then(setList).catch(() => {})
    aver.myOrders().then(setOrders).catch(() => {})
  }, [tick])
  const micro = aver.toMicro(f.amount)
  const signing = (txt, checked) => new Promise((resolve) => { setChk(checked ?? null); setText(txt); setAnswer(() => resolve); setState(null) })
  const done = (ok) => { setText(null); setState({ ok }); setMode(null); setTick((x) => x + 1); onDone() }
  const fail = (x) => { setText(null); setState(x.message === 'cancelled' ? null : { error: refusal(x) }) }
  const buy = async (e) => { e.preventDefault(); setState({ step: '…' }); try { await aver.buy(f.producer, micro); done(t('Ordered: pay the euros as shown below.')) } catch (x) { fail(x) } }
  const sell = async (e) => {
    e.preventDefault(); setState({ step: '…' })
    try { await aver.sell(f.producer, micro, { iban: f.iban.replace(/\s+/g, ''), holder: f.holder.trim() }, signing); done(t('Your AVER is in escrow. Confirm below when the euros arrive.')) } catch (x) { fail(x) }
  }
  const confirm = async (o) => { setState({ step: '…' }); try { await aver.confirmEuros(o.order_id, signing); done(t('Confirmed: the AVER goes to the producer.')) } catch (x) { fail(x) } }
  if (text) return <div className="card"><Sign text={text} checked={chk} onAnswer={(ok) => answer(ok)} /></div>
  if (price === undefined) return null
  return (
    <div className="card">
      <h3>{t('Buy and sell AVER')}</h3>
      {!price ? <p className="hint">{t('Opens once Averato has set the price of a kWh.')}</p> : (
        <>
          <p className="hint">{t('1 AVER = {p}, for buying and selling back: the price of a kWh less {d} %. Only licensed producers sell and buy AVER.', { p: eur(price.eur_per_aver), d: price.discount_pct })}</p>
          {list.length === 0 ? <p className="hint">{t('No producer sells AVER yet.')}</p> : (
            <div className="row">
              <button className={`btn small ${mode === 'buy' ? 'primary' : ''}`} onClick={() => setMode(mode === 'buy' ? null : 'buy')}>{t('Buy')}</button>
              <button className={`btn small ${mode === 'sell' ? 'primary' : ''}`} onClick={() => setMode(mode === 'sell' ? null : 'sell')}>{t('Sell back')}</button>
            </div>
          )}
          {mode && (
            <form className="col" onSubmit={mode === 'buy' ? buy : sell}>
              <select className="field" value={f.producer} onChange={(e) => setF({ ...f, producer: e.target.value })}>
                <option value="">{t('Choose a producer')}</option>
                {list.map((p) => <option key={p.producer_id} value={p.producer_id}>{p.name}{mode === 'buy' ? ` (${aver.fmt(p.available)} AVER)` : ''}</option>)}
              </select>
              <input className="field" inputMode="decimal" placeholder="AVER" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
              {micro > 0 && <div className="faint">= {eur((micro / 1e6) * Number(price.eur_per_aver))}</div>}
              {mode === 'sell' && (
                <>
                  <input className="field" placeholder={t('Your IBAN')} value={f.iban} onChange={(e) => setF({ ...f, iban: e.target.value })} />
                  <input className="field" placeholder={t('Account holder')} value={f.holder} onChange={(e) => setF({ ...f, holder: e.target.value })} />
                  <p className="faint">{t('Your IBAN is seen by you and that producer only, never written on the chain. Your AVER waits in escrow until you confirm the euros arrived; if the producer declines, or after 7 days, it comes back.')}</p>
                </>
              )}
              <button className="btn primary" disabled={!micro || !f.producer || (mode === 'sell' && (!f.iban.trim() || !f.holder.trim())) || state?.step}>
                {mode === 'buy' ? t('Buy') : t('Sell with my wallet')}</button>
            </form>
          )}
        </>
      )}
      {state?.ok && <p className="good">{state.ok}</p>}
      {state?.error && <p className="error">{state.error}</p>}
      {orders.length > 0 && (
        <>
          <h3>{t('Your orders')}</h3>
          {orders.map((o) => (
            <div key={o.order_id} className="line col">
              <div className="row"><b className="grow">{o.kind === 'buy' ? t('Buy') : t('Sell back')} · {aver.fmt(o.amount)} AVER · {eur(o.eur_amount)}</b>
                <span className="faint">{t(ORDER[o.state] ?? o.state)}</span></div>
              <div className="faint">{o.producer_name}</div>
              {o.kind === 'buy' && o.state === 'awaiting_payment' && (
                o.pay_to?.bank
                  ? <div className="faint">{t('Pay {e} to', { e: eur(o.eur_amount) })} <span className="mono">{o.pay_to.bank.iban}</span>{o.payment_reference ? <> · {t('reference')} <span className="mono">{o.payment_reference}</span></> : null}</div>
                  : <div className="faint">{t('The payment details follow from Averato Payments.')}</div>
              )}
              {o.kind === 'sell' && o.state === 'held' && (
                <div className="row">{o.producer_paid_at && <span className="good">{t('The producer says it paid.')}</span>}
                  <button className="btn small primary" onClick={() => confirm(o)}>{t('The euros arrived')}</button></div>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

// The AVER history as a CSV file (for accounts, a spreadsheet), made on this phone.
function exportCsv(items) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const rows = [['date', 'what', 'counterparty', 'amount', 'unit', 'state', 'operation'].join(','),
    ...items.map((i) => [i.at, i.title, i.counterparty?.name, (Number(i.amount) / 1e6).toFixed(6), i.unit, i.state, i.operation_id].map(q).join(','))]
  const url = URL.createObjectURL(new Blob([`\ufeff${rows.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url; a.download = `averato-aver-history-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
