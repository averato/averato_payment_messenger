import { useEffect, useState } from 'react'
import * as aver from '../lib/aver.js'
import { fmtDate, fmtWhen, t } from '../lib/i18n.js'
import * as market from '../lib/market.js'
import * as rings from '../lib/rings.js'
import * as session from '../lib/session.js'
import { AddAgent } from './AgentThread.jsx'
import Sign from './Sign.jsx'

// My agents, all of them, in one place. A person may run several of their own
// (each paired to a machine they keep), use hosted ones, and — if they invest in
// a ring — have an Investment eAgent as well (OD-9). Before this tab they were
// scattered: a conversation each in Chats, their money and their leash under
// Market → My offers → My agents, and nothing anywhere that answered "what is
// running in my name, where, and what may each one spend?".
//
// What this screen says, it has read. Where something lives elsewhere (the
// signing flows for an agent's account and its limits) it sends the person
// there rather than showing a second, possibly different, version of it.
const KINDS = () => ({
  peer: { title: t('On my own computers'), hint: t('Each is paired to a machine you keep. They reach you directly, and nothing of what they say passes through a server.') },
  hosted: { title: t('Hosted AI agents'), hint: t('Someone else runs these. They answer over their own address.') },
  investment: { title: t('Investment'), hint: t('One agent may act for you in the Investment Ring, under the mandate you signed.') },
})

const kindOf = (a) => (a.kind === 'peer' ? 'peer' : a.kind === 'investment' ? 'investment' : 'hosted')
const host = (url) => { try { return new window.URL(url).host } catch { return url } }

export default function AgentsView({ s, onOpenChat }) {
  const [M, setM] = useState(market.state())
  const [adding, setAdding] = useState(null)          // 'peer' | 'hosted'
  const [msg, setMsg] = useState(null)
  const [ring, setRing] = useState(null)              // the Agent Ring, where the Ledger serves it
  const [asking, setAsking] = useState(typeof window !== 'undefined' && window.__rings === true)
  const [tick, setTick] = useState(0)
  const [text, setText] = useState(null)
  const [label, setLabel] = useState(null)
  const [answer, setAnswer] = useState(null)
  useEffect(() => market.subscribe((m) => setM(m ? { ...m } : null)), [])
  useEffect(() => {
    let gone = false
    rings.myAgents()
      .then((x) => { if (!gone) { setRing(x ? rings.readMyAgents(x) : null); setAsking(false) } })
      .catch(() => { if (!gone) setAsking(false) })
    return () => { gone = true }
  }, [tick])

  // Every movement between the rings is prepared by the Ledger and signed here,
  // so the person reads what moves before it moves.
  // The second argument is what lib/txcheck.js read in the transaction. It is
   // passed on to the signing screen, or the person is asked to sign a hash
   // while this phone knows perfectly well what the hash does.
  const [chk, setChk] = useState(null)
  const signing = (shown, checked) => new Promise((resolve) => { setChk(checked ?? null); setText(shown); setAnswer(() => (ok) => { setText(null); setLabel(null); resolve(ok) }) })
  // A ceiling or a limit moves no money: its button must not say "pay".
  const signingRule = (shown, checked) => { setLabel(t('Sign')); return signing(shown, checked) }
  const run = (fn) => async () => {
    setMsg(null)
    try { await fn(); setTick((x) => x + 1) }
    catch (e) {
      if (e.code === 'cancelled') return
      setMsg(rings.isRefusal(e.code) ? rings.refusalText(e.code, e.body?.detail ?? {}) : String(e.code ?? e.message).replace(/_/g, ' '))
    }
  }

  const all = Object.values(s.agents ?? {}).filter((a) => !a.gone)
  const groups = Object.values(s.groups ?? {}).filter((g) => !g.left)
  const inGroups = (id) => groups.filter((g) => (g.agents ?? []).some((x) => x.id === id && x.owner === s.me?.account_id)).length

  const addPeer = async () => {
    setMsg(null)
    try { const a = await session.addPeerAgent(t('My agent')); setAdding(null); onOpenChat?.(`a:${a.id}`) }
    catch (e) { setMsg(t(e.code ?? e.message)) }
  }

  if (text) return <div className="screen"><div className="card"><Sign text={text} checked={chk} label={label} onAnswer={(ok) => answer(ok)} /></div></div>

  return (
    <div className="screen">
      <div className="card inset" style={{ padding: 10 }}>
        <b>🤖 {t('My agents')}</b>
        <p className="faint" style={{ margin: 0 }}>{all.length
          ? t('{n} in all. Each one acts only within what you gave it, and asks you when it must.', { n: all.length })
          : t('None yet. An agent of your own runs on a computer you keep, and talks to this phone directly.')}</p>
        <div className="row">
          <button className="btn small primary" onClick={addPeer}>＋ {t('An agent on my computer')}</button>
          <button className="btn small" onClick={() => setAdding(adding === 'hosted' ? null : 'hosted')}>＋ {t('A hosted agent')}</button>
        </div>
        {msg && <p className="error">{String(msg).replace(/_/g, ' ')}</p>}
      </div>

      {adding === 'hosted' && <AddAgent onDone={(id) => { setAdding(null); if (id) onOpenChat?.(`a:${id}`) }} />}

      {ring
        ? <Ceiling ring={ring} run={run} signing={signingRule} />
        : asking && <p className="muted small">{t('Asking the Ledger what your agents hold…')}</p>}

      {['peer', 'hosted', 'investment'].map((kind) => {
        const list = all.filter((a) => kindOf(a) === kind)
        if (!list.length) return null                  // the Investment section appears when such an agent exists
        return (
          <div key={kind}>
            <h3 className="section">{KINDS()[kind].title}</h3>
            <p className="faint pad" style={{ marginTop: 0 }}>{KINDS()[kind].hint}</p>
            {list.map((a) => <Agent key={a.id} a={a} s={s} settings={M?.agents?.[a.id]} groups={inGroups(a.id)} onOpenChat={onOpenChat}
                                    ring={ring} money={ring?.agents?.find((x) => x.id === M?.agents?.[a.id]?.participant)}
                                    run={run} signing={signing} signingRule={signingRule} />)}
          </div>
        )
      })}
    </div>
  )
}

// The one ceiling over all of a person's agents, and how much may move into the
// Agent Ring now. When the electricity comes first, it says so: that is the
// rings' rule (S-10), not an accident of arithmetic.
function Ceiling({ ring, run, signing }) {
  const [editing, setEditing] = useState(null)
  const why = {
    essential_first: t('Your electricity bill comes first, so that is what may move now.'),
    ceiling: t('Your ceiling for all your agents together is what limits this.'),
    balance: t('That is all the AVER you have.'),
    // The Ledger's "restricted": an electricity bill from an earlier cycle is unpaid, and the chain refuses every
    // move into the Agent Ring until it is settled (EnergyMint.restricted).
    restricted: t('Settle your electricity bill first: until then no AVER moves to your agents.'),
  }[ring.reason]
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>{t('All my agents together')}</b>
          <div className="faint">{t('{outstanding} AVERa of a ceiling of {ceiling}', {
            outstanding: aver.fmt(String(ring.outstanding)), ceiling: aver.fmt(String(ring.ceiling)) })}</div>
          <div className="faint">{t('You can move {amount} AVER into the Agent Ring now.', { amount: aver.fmt(String(ring.headroom)) })}</div>
          {why && <div className="faint">{why}</div>}
          {!ring.agreesWithOurs && <div className="error">{t('The Ledger and this phone do not agree on how much may move. Ask before relying on either.')}</div>}
        </div>
      </div>
      {editing === null
        ? <button className="btn small" onClick={() => setEditing(aver.fmt(String(ring.ceiling)))}>{t('Change the ceiling')}</button>
        : <form className="row" onSubmit={(e) => { e.preventDefault(); run(() => rings.setCeiling(aver.toMicro(editing), signing).then(() => setEditing(null)))() }}>
            <input className="field amount" inputMode="decimal" value={editing} onChange={(e) => setEditing(e.target.value)} aria-label={t('Change the ceiling')} />
            <button className="btn small primary" disabled={aver.toMicro(editing) === null}>{t('Set it')}</button>
            <button type="button" className="btn small" onClick={() => setEditing(null)}>{t('Cancel')}</button>
          </form>}
      {ring.rules?.minPayment !== null && ring.rules?.perDay !== null && (
        <p className="faint" style={{ margin: 0 }}>{t('Each payment an agent makes is at least {min} AVERa, and it may make {count} a day. Smaller or more frequent work is grouped into a session. There is no fee either way.', {
          min: aver.fmt(String(ring.rules.minPayment)), count: ring.rules.perDay })}</p>
      )}
      <p className="faint" style={{ margin: 0 }}>{t('An agent holds AVERa, not AVER: moving money in burns your AVER and makes the same amount of AVERa, and bringing it back does the reverse. Nothing is created.')}</p>
    </div>
  )
}

const short = (a) => (a ? `${String(a).slice(0, 6)}…${String(a).slice(-4)}` : '—')

// An agent's compute sessions: what is held now, and what earlier ones cost.
function Sessions({ money, run, signing }) {
  const [s, setS] = useState(null)
  const [tick, setTick] = useState(0)
  const [opening, setOpening] = useState(false)
  const [provider, setProvider] = useState('')
  const [most, setMost] = useState('')
  useEffect(() => { rings.sessions(money.id).then((x) => setS(rings.readSessions(x))).catch(() => {}) }, [money.id, tick])
  const again = () => setTick((x) => x + 1)
  if (!s) return null
  const itsOwnKey = money.ownKey === true          // then only it can sign for its money
  const mine = s.open.filter((x) => !x.agent || x.agent === money.id)
  const days = s.byDay.filter((d) => !d.agent || d.agent === money.id)
  if (mine.length === 0 && days.length === 0 && !opening) {
    return itsOwnKey ? null : <button className="btn small" onClick={() => setOpening(true)}>{t('Pay for compute')}</button>
  }
  return (
    <div className="pad">
      <div className="faint">{t('Compute sessions')}</div>
      {mine.map((x) => (
        <div key={x.ref} className="row line">
          <div className="grow">
            <div className="faint">{x.held
              ? t('{amount} AVERa held for {provider}', { amount: aver.fmt(String(x.max)), provider: short(x.provider) })
              : t('{amount} AVERa for {provider}, not paid in yet', { amount: aver.fmt(String(x.max)), provider: short(x.provider) })}</div>
            <div className="faint small">{x.until ? t('ends {when}', { when: fmtWhen(x.until) }) : t('not opened on the chain yet')}</div>
          </div>
          {!itsOwnKey && !x.held && <button className="btn small" onClick={run(() => rings.paySession({ agent: money.id, ref: x.ref }, signing).then(again))}>{t('Pay it in')}</button>}
          {!itsOwnKey && !x.held && <button className="btn small" onClick={run(() => rings.cancelSession({ agent: money.id, ref: x.ref }, signing).then(again))}>{t('Cancel it')}</button>}
          {!itsOwnKey && rings.reclaimable(x) && <button className="btn small" onClick={run(() => rings.reclaimSessions({ agent: money.id, refs: [x.ref] }, signing).then(again))}>{t('Take it back')}</button>}
        </div>
      ))}
      {days.map((d) => (
        <div key={`${d.provider}-${d.day}`} className="faint small">
          {t('{day}: {n} session(s) with {provider} — {paid} AVERa paid, {returned} returned', {
            day: fmtDate(d.day), n: d.sessions, provider: short(d.provider),
            paid: aver.fmt(String(d.paid)), returned: aver.fmt(String(d.returned)) })}
        </div>
      ))}
      {opening
        ? <form onSubmit={(e) => {
            e.preventDefault()
            const max = aver.toMicro(most)
            run(() => rings.openSession({ agent: money.id, provider, max }, signing).then(() => { setOpening(false); setProvider(''); setMost(''); again() }))()
          }}>
            <input className="field" placeholder={t('The provider\'s id')} value={provider} onChange={(e) => setProvider(e.target.value.trim())} />
            <div className="row">
              <input className="field amount" inputMode="decimal" value={most} onChange={(e) => setMost(e.target.value)} aria-label={t('The most it may cost')} />
              <button className="btn small primary" disabled={!provider || aver.toMicro(most) === null}>{t('Open the session')}</button>
              <button type="button" className="btn small" onClick={() => setOpening(false)}>{t('Cancel')}</button>
            </div>
            <p className="faint small" style={{ margin: 0 }}>{t('The money is held until the session closes. The provider is paid only what your agent signed for, and the rest comes back at once. There is no fee.')}</p>
          </form>
        : (itsOwnKey
            ? <p className="faint small" style={{ margin: 0 }}>{t('This agent opens and closes its own sessions: its key is its own, and only it can commit its AVERa. You see them here.')}</p>
            : <button className="btn small" onClick={() => setOpening(true)}>{t('Pay for compute')}</button>)}
    </div>
  )
}

// What one agent holds, and the two ways money crosses the bridge.
function Money({ money, run, signing, signingRule }) {
  const [asked, setAsked] = useState(null)      // what was last asked of an own-key agent
  const [doing, setDoing] = useState(null)             // 'topup' | 'back' | 'limits'
  const [amount, setAmount] = useState('')
  const [held, setHeld] = useState(false)       // the electricity bill blocks moving AVER out
  const [perTx, setPerTx] = useState('')               // what it may spend of its own AVERa
  const [perDay, setPerDay] = useState('')
  const mayBack = rings.principalMayBringBack(money, money.dormantAfter ?? rings.DORMANT_DAYS)
  const still = money.dormantDays
  return (
    <>
      <div className="faint">{t('{at} AVERa', { at: aver.fmt(String(money.at)) })}
        {money.ct !== null && money.ct > 0n ? ` · ${t('{ct} AVER it still holds', { ct: aver.fmt(String(money.ct)) })}` : ''}
        {money.limits.perDay > 0n ? ` · ${t('at most {amount} AVERa a day', { amount: aver.fmt(String(money.limits.perDay)) })}` : ` · ${t('no limits set, so it moves nothing')}`}</div>
      {doing === null && (
        <div className="row">
          {/* An unpaid bill blocks moving AVER into the Agent Ring. Offering the
              form and letting the chain refuse it told a person they could. */}
          <button className="btn small" onClick={async () => {
            const b = await rings.bill().catch(() => null)
            if (b?.blocked) { setHeld(true); return }
            setHeld(false); setDoing('topup'); setAmount('')
          }}>{t('Top it up')}</button>
          <button className="btn small" onClick={() => {
            setDoing('limits')
            setPerTx(aver.fmt(String(money.limits.perTx)))
            setPerDay(aver.fmt(String(money.limits.perDay)))
          }}>{money.limits.perDay > 0n ? t('Change what it may spend') : t('Let it spend its AVERa')}</button>
          {money.at > 0n && (mayBack
            ? <button className="btn small" onClick={() => { setDoing('back'); setAmount(aver.fmt(String(money.at))) }}>{t('Bring the AVERa back')}</button>
            : <>
                {/* It holds its own key, so only it can sign for its AVERa —
                    but the person can ASK it, and it decides and signs. */}
                <button className="btn small" onClick={() => { setDoing('back'); setAmount(aver.fmt(String(money.at))) }}>{t('Ask it to bring its AVERa back')}</button>
                <span className="faint">{t('Only this agent can sign for its AVERa. You may bring them back yourself after 90 still days; it has been still {days}.', { days: still ?? 0 })}</span>
              </>)}
          {held && <p className="warn-text small" style={{ margin: 0 }}>{t('Your electricity bill is unpaid, so no AVER can move to your agent until it is settled.')}</p>}
          {asked && <p className="faint small" style={{ margin: 0 }}>{t('You asked it to bring back {amount} AVERa. It checks the request and signs; the AVER reach you when the chain has done it.', { amount: asked })}</p>}
        </div>
      )}
      {doing === 'limits' && (
        <form onSubmit={(e) => {
          e.preventDefault()
          const tx = aver.toMicro(perTx); const day = aver.toMicro(perDay)
          run(() => aver.setLimits(money.id, tx, day, day * 30, signingRule, 'AVERa').then(() => setDoing(null)))()
        }}>
          <div className="faint">{t('Of its own AVERa, this agent may spend:')}</div>
          <div className="row">
            <input className="field amount" inputMode="decimal" value={perTx} onChange={(e) => setPerTx(e.target.value)} aria-label={t('at most this much AVERa in one payment')} />
            <span className="faint small">{t('in one payment')}</span>
          </div>
          <div className="row">
            <input className="field amount" inputMode="decimal" value={perDay} onChange={(e) => setPerDay(e.target.value)} aria-label={t('at most this much AVERa a day')} />
            <span className="faint small">{t('in a day')}</span>
          </div>
          <div className="row">
            <button className="btn small primary" disabled={aver.toMicro(perTx) === null || aver.toMicro(perDay) === null}>{t('Set them')}</button>
            <button type="button" className="btn small" onClick={() => setDoing(null)}>{t('Cancel')}</button>
          </div>
          <p className="faint" style={{ margin: 0 }}>{t('These are its AVERa, not your AVER. What it may spend of your AVER is a separate budget, under Market → My offers → My agents.')}</p>
        </form>
      )}
      {doing && doing !== 'limits' && (
        <form className="row" onSubmit={(e) => {
          e.preventDefault()
          const micro = aver.toMicro(amount)
          // An agent that holds its own key is the only one who can sign for its
          // AVERa, so bringing it back is a request to the agent, not an
          // operation this phone signs. The agent checks it and signs; the AVER
          // reaches you once the chain has done it, and not before.
          if (doing === 'back' && money.ownKey && !mayBack) {
            const peer = market.peerOfParticipant(money.id)
            run(() => (peer ? market.askBringBack(peer, micro) : Promise.reject(Object.assign(new Error('agent_not_connected'), { code: 'agent_not_connected' })))
              .then(() => { setDoing(null); setAsked(aver.fmt(micro)) }))()
            return
          }
          run(() => (doing === 'topup' ? rings.topUp(money.id, micro, signing) : rings.bringBack(money.id, micro, signing))
            .then(() => setDoing(null)))()
        }}>
          <input className="field amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
                 aria-label={doing === 'topup' ? t('Top it up') : t('Bring the AVERa back')} />
          <button className="btn small primary" disabled={aver.toMicro(amount) === null}>
            {doing === 'topup' ? t('Move it in') : t('Bring it back')}</button>
          <button type="button" className="btn small" onClick={() => setDoing(null)}>{t('Cancel')}</button>
        </form>
      )}
    </>
  )
}

// One agent: what it is, where it runs, whether it is reachable, what it may do
// with money, and the way into its conversation.
function Agent({ a, s, settings, groups, onOpenChat, ring, money, run, signing, signingRule }) {
  const [renaming, setRenaming] = useState(null)
  const [busy, setBusy] = useState(null)
  const peer = a.kind === 'peer'
  const online = session.agentIsOnline(a.id)
  // Reachable is the link; a member is the agent having shown its agent-network
  // membership, which the market channel — and so opening its account — needs.
  const member = !!session.agentMarketInfo(a.id)
  const membership = session.agentMembership(a.id)
  const [accountErr, setAccountErr] = useState(null)
  const code = peer && !a.paired ? session.agentPairingCode(a.id) : null
  const last = s.chats?.[`a:${a.id}`]?.at(-1)
  const unread = s.unread?.[`a:${a.id}`] ?? 0
  const ask = { always: t('asks you before every purchase'), above: t('asks you above an amount'), never: t('buys within its limits without asking') }[settings?.ask ?? 'always']

  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>{a.name}</b>
          <div className="faint">
            {peer
              ? (a.paired ? t('on a computer of yours') + (a.agent ? ` · ${a.agent}` : '') : t('waiting to pair'))
              : t('at {host}', { host: host(a.url) })}
            {a.provider ? ` · ${a.provider}` : ''}
            {peer && a.paired ? ` · ${online ? t('reachable now') : t('not reachable now')}` : ''}
          </div>
          {a.title && a.title !== a.name && <div className="faint">{a.title}</div>}
        </div>
        {unread > 0 && <span className="badge">{unread}</span>}
      </div>

      {code && (
        <p className="faint">{t('Its pairing code: {code}. Give it to the agent on that computer; nobody else can use it.', { code })}</p>
      )}

      {money
        ? <><Money money={money} run={run} signing={signing} signingRule={signingRule} /><Sessions money={money} run={run} signing={signing} /></>
        : ring && a.paired && <div className="card thin">
            <div className="faint">{t('This agent has no account of its own yet, so no AVERa can reach it.')}</div>
            {/* Opening the account asks the agent to sign over the market
                channel, which carries nothing until the agent has shown its
                agent-network membership. Being reachable is not enough: offering
                the button then left a person pressing it to no effect, and the
                refusal was swallowed. So the screen says which it is. */}
            {online && !member
              ? <p className="faint small" style={{ margin: 0 }}>{membership?.reason && membership.reason !== 'no membership'
                  ? t('It is reachable, but its agent-network membership does not check out ({why}), so it cannot open an account.', { why: String(membership.reason).replace(/_/g, ' ') })
                  : t('It is reachable, but it has not shown its agent-network membership yet, so it cannot open an account.')}</p>
              : <button className="btn small" disabled={!online || busy === 'account'} onClick={async () => {
                  setBusy('account'); setAccountErr(null)
                  try {
                    await market.openAgentAccount(a.id, a.name)
                    // It answers within seconds, or not at all: its grant may have no market:* scope.
                    setTimeout(() => setBusy(null), 20000)
                  } catch (e) { setBusy(null); setAccountErr(String(e.code ?? e.message).replace(/_/g, ' ')) }
                }}>{online ? t('Open its own account') : t('It must be reachable to open its account')}</button>}
            {accountErr && <p className="error">{accountErr}</p>}
            <p className="faint" style={{ margin: 0 }}>{t('The account is the agent\'s own: it signs for it with its own key, and neither this phone nor the Ledger ever holds that key.')}</p>
          </div>}
      <div className="faint">
        {settings?.account
          ? t('Its own AVER account: {account}. It {ask}.', { account: `${String(settings.account).slice(0, 10)}…`, ask })
          : t('No AVER account of its own yet, so it cannot pay for anything. It {ask} if you give it one.', { ask })}
      </div>
      {groups > 0 && <div className="faint">{t('Works in {n} of your groups.', { n: groups })}</div>}

      {renaming === null ? (
        <div className="row">
          <button className="btn small primary" onClick={() => onOpenChat?.(`a:${a.id}`)}>{t('Open its chat')}</button>
          <button className="btn small" onClick={() => setRenaming(a.name)}>{t('Rename')}</button>
          <button className="btn small ghost" disabled={busy === 'remove'} onClick={async () => {
            setBusy('remove')
            try { await session.removeAgent(a.id) } finally { setBusy(null) }
          }}>{t('Remove')}</button>
        </div>
      ) : (
        <form className="row" onSubmit={(e) => { e.preventDefault(); session.renameAgent(a.id, renaming); setRenaming(null) }}>
          <input className="field" value={renaming} onChange={(e) => setRenaming(e.target.value)} maxLength={60} aria-label={t('Rename')} />
          <button className="btn small primary">{t('Save')}</button>
          <button type="button" className="btn small" onClick={() => setRenaming(null)}>{t('Cancel')}</button>
        </form>
      )}

      <p className="faint" style={{ margin: 0 }}>{t('What it may spend of your AVER is set under Market → My offers → My agents, where each step is signed by your wallet.')}</p>
      {last && <div className="faint ellipsis">{t('Last:')} {last.body ?? ''}</div>}
    </div>
  )
}
