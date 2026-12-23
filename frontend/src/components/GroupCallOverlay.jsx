import { useEffect, useRef, useState } from 'react'
import * as gc from '../lib/groupcall.js'
import { t } from '../lib/i18n.js'
import * as sounds from '../lib/sounds.js'
import * as session from '../lib/session.js'
import { ProposalCard } from './AgentThread.jsx'

// A group call: ringing (join or ignore), or in progress (a grid of up to 4).
export default function GroupCallOverlay({ s }) {
  const [c, setC] = useState({ phase: 'idle' })
  useEffect(() => gc.subscribe(setC), [])
  useEffect(() => { if (c.phase === 'ringing') sounds.ring(); else sounds.stopRing() }, [c.phase])
  if (c.phase === 'idle') return null
  const g = s.groups[c.gid]
  const nameOf = (id) => s.profiles[id]?.label ?? s.profiles[id]?.display_name ?? g?.members.find((m) => m.account_id === id)?.display_name ?? '?'
  if (c.phase === 'ringing' && c.kiosk) {
    return (
      <div className="gcall__ring card kiosk-ring">
        <b>🏪 {t('{machine} is calling support', { machine: c.kiosk })}</b>
        <div className="faint">{g?.name}{c.video ? ' · 🎥' : ''} · {t('A customer at the machine. The first of you to answer takes it.')}</div>
        <div className="row">
          <button className="btn primary" onClick={gc.join}>{t('Answer')}</button>
          <button className="btn ghost" onClick={gc.ignore}>{t('Ignore')}</button>
        </div>
      </div>
    )
  }
  if (c.phase === 'ringing') {
    return (
      <div className="gcall__ring card">
        <b>👥 {g?.name}</b>
        <div className="faint">{t('{name} started a group call', { name: nameOf(c.by) })}{c.video ? ' · 🎥' : ''}</div>
        <div className="row">
          <button className="btn primary" onClick={gc.join}>{t('Join')}</button>
          <button className="btn ghost" onClick={gc.ignore}>{t('Ignore')}</button>
        </div>
      </div>
    )
  }
  const { local, remote } = gc.streams()
  const mine = session.myAgentsIn(c.gid)[0]
  const hasAgents = session.groupAgents(c.gid).length > 0
  return (
    <div className="call gcall">
      <div className="gcall__head"><b>👥 {g?.name}</b> · {t('{n} in the call', { n: c.peers.length + 1 })}</div>
      <div className={`gcall__grid n${c.peers.length + 1}`}>
        <Tile stream={local} video={c.video} name={t('You')} muted />
        {c.peers.map((p) => <Tile key={p.id} stream={remote[p.id]} video={c.video} name={nameOf(p.id)} state={p.state} />)}
      </div>
      {c.peers.length === 0 && <p className="faint center">{t('Waiting for the others to join…')}</p>}
      {c.listening && (
        <div className="gcall__listening">
          <span className="grow">🎧 {t('{agent} is listening (via {owner})', { agent: c.listening.agent, owner: c.listening.owner === s.me.account_id ? t('you') : nameOf(c.listening.owner) })}</span>
          <button className="btn small" onClick={gc.stopListening}>{t('Stop')}</button>
        </div>
      )}
      {!c.listening && c.ask && <ListenRequest c={c} s={s} nameOf={nameOf} />}
      {!c.listening && !c.ask && c.refused && (
        <div className="gcall__listening"><span className="grow faint">🎧 {c.refused.by
          ? t('{who} said no: {agent} does not listen', { who: c.refused.by === s.me.account_id ? t('You') : nameOf(c.refused.by), agent: c.refused.agent })
          : `${c.refused.agent}: ${String(c.refused.error ?? '').replace(/_/g, ' ')}`}</span></div>
      )}
      {!c.listening && !c.ask && mine && <ListenButton agent={mine} s={s} />}
      {hasAgents && <CallChat s={s} gid={c.gid} nameOf={nameOf} />}
      <div className="call__buttons">
        <button className="btn round" onClick={gc.mute}>{c.muted ? t('Unmute') : t('Mute')}</button>
        <button className="btn round stop" onClick={gc.leave}>{t('Leave')}</button>
      </div>
    </div>
  )
}

function Tile({ stream, video, name, muted, state }) {
  const ref = useRef(null)
  useEffect(() => { if (ref.current && stream && ref.current.srcObject !== stream) ref.current.srcObject = stream })
  return (
    <div className="gcall__tile">
      {video ? <video ref={ref} autoPlay playsInline muted={muted} /> : <><div className="avatar big">{name[0]}</div><audio ref={ref} autoPlay muted={muted} /></>}
      <span className="gcall__name">{name}{state && state !== 'connected' ? ` · ${state === 'connecting' || state === 'new' ? '…' : state}` : ''}</span>
    </div>
  )
}

// The owner lets their agent listen: everyone in the call is told, and can stop it.
function ListenButton({ agent, s }) {
  const [err, setErr] = useState(null)
  const online = session.agentIsOnline(agent.id)
  return (
    <div className="gcall__listening">
      <button className="btn small primary" disabled={!online} onClick={() => { const r = gc.askListen(); setErr(r === 'ok' ? null : r) }}>
        🎧 {t('Ask to let {agent} listen', { agent: agent.name })}</button>
      <span className="faint small grow">{online ? t('Everyone in the call is asked first; it listens only if all say yes. The audio goes from your phone to your agent\'s computer, nowhere else.') : t('Your agent is offline.')}</span>
      {err && <span className="error small">{err.replace(/_/g, ' ')}</span>}
    </div>
  )
}

// The group's chat during the call: the last messages (the agent's answers,
// its proposals), and a line to write.
function CallChat({ s, gid, nameOf }) {
  const [draft, setDraft] = useState('')
  const msgs = (s.chats[`g:${gid}`] ?? []).filter((m) => m.t === 'text' || m.t === 'proposal').slice(-4)
  const all = s.chats[`g:${gid}`] ?? []
  const decisionOf = (pid) => { const d = all.find((x) => x.t === 'decision' && x.proposal === pid); return d && { action: d.action, by: nameOf(d.author) } }
  const label = (ag) => t('{agent} (via {owner})', { agent: ag?.name ?? '?', owner: ag?.owner === s.me.account_id ? t('you') : nameOf(ag?.owner) })
  return (
    <div className="gcall__chat">
      {msgs.map((m) => (
        <div key={m.id} className={`gcall__line${m.agent ? ' agent' : ''}`}>
          {m.t === 'proposal'
            ? <ProposalCard m={m} agentName={label(m.agent)} decision={decisionOf(m.proposal.id)} canDecide={m.agent?.owner === s.me.account_id} onDecide={(act) => session.decide({ gid }, m, act)} />
            : <><b>{m.agent ? `🤖 ${label(m.agent)}` : m.author === s.me.account_id ? t('You') : nameOf(m.author)}:</b> <span className="pre">{m.body}</span></>}
        </div>
      ))}
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { session.sendGroup(gid, { t: 'text', body: draft.trim() }); setDraft('') } }}>
        <input className="field" placeholder={t('Message')} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className="btn small primary" disabled={!draft.trim()}>➤</button>
      </form>
    </div>
  )
}

// The request to let an agent listen: each person answers; it starts only when all have said yes.
function ListenRequest({ c, s, nameOf }) {
  const me = s.me.account_id
  const mine = c.ask.answers?.[me]
  const people = [me, ...c.peers.filter((p) => p.state === 'connected').map((p) => p.id)]
  const yes = people.filter((id) => c.ask.answers?.[id] === 'yes').length
  const who = c.ask.owner === me ? t('Your agent') : t('{owner}\'s agent', { owner: nameOf(c.ask.owner) })
  return (
    <div className="gcall__listening col">
      <span>🎧 {t('{who} {agent} would like to listen to this call. Its owner\'s computer would receive everyone\'s audio.', { who, agent: c.ask.agent })}</span>
      {mine !== 'yes'
        ? <div className="row">
            <button className="btn small primary" onClick={() => gc.answerListen(true)}>{t('Allow')}</button>
            <button className="btn small" onClick={() => gc.answerListen(false)}>{t('Refuse')}</button>
          </div>
        : <div className="row"><span className="faint small grow">{t('{n} of {m} agreed. It starts when everyone has.', { n: yes, m: people.length })}</span>
            <button className="btn small" onClick={gc.stopListening}>{t('Cancel')}</button></div>}
    </div>
  )
}
