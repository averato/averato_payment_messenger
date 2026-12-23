import { useEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import * as gc from '../lib/groupcall.js'
import GameView from './GameView.jsx'
import * as session from '../lib/session.js'
import * as aver from '../lib/aver.js'
import { Attach, FileBody, MeetBody, PayPanel } from './Thread.jsx'
import { ProposalCard } from './AgentThread.jsx'

// A group (up to 8): messages signed by their authors and passed phone to
// phone between the members (lib/session.js, Groups).
export default function GroupThread({ s, gid, onBack, onMap }) {
  const g = s.groups[gid]
  const key = `g:${gid}`
  const msgs = s.chats[key] ?? []
  const [draft, setDraft] = useState('')
  const [panel, setPanel] = useState(null)       // members | add | split
  const [game, setGame] = useState(null)         // null | { path }: GeoGame with this group as the team
  const [scope, setScope] = useState({ read: 'all', answer: true })   // for my agent, when I add it
  const end = useRef(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); session.read(key) }, [msgs.length, key])
  if (!g) return null
  const admin = g.admin === s.me.account_id
  const nameOf = (id) => (id === s.me.account_id ? t('You') : s.profiles[id]?.label ?? s.profiles[id]?.display_name ?? g.members.find((m) => m.account_id === id)?.display_name ?? '?')
  const send = (e) => { e.preventDefault(); if (draft.trim()) { session.sendGroup(gid, { t: 'text', body: draft.trim() }); setDraft('') } }
  const candidates = s.contacts.filter((x) => x.mutual && !g.members.some((m) => m.account_id === x.account_id))
  // Agents: those in the group, and mine (paired On my computer) I could add.
  const agents = session.groupAgents(gid)
  const mineToAdd = Object.values(s.agents).filter((a) => a.kind === 'peer' && !a.gone && !agents.some((x) => x.id === a.id && x.owner === s.me.account_id))
  const agentLabel = (ag) => t('{agent} (via {owner})', { agent: ag?.name ?? '?', owner: nameOf(ag?.owner) })
  const scopeText = (sc) => { const x = session.agentScope(sc); return `${x.read === 'mentioned' ? t('reads only messages that mention it') : t('reads every message')} · ${x.answer ? t('may answer') : t('read only')}` }
  const decisionOf = (pid) => { const d = msgs.find((x) => x.t === 'decision' && x.proposal === pid); return d && { action: d.action, by: nameOf(d.author) } }
  return (
    <div className="screen thread">
      {game && <GameView s={s} team={gid} path={game.path} onClose={() => setGame(null)} />}
      <div className="thread__head">
        <button className="btn ghost small" onClick={onBack}>←</button>
        <div className="grow" onClick={() => setPanel(panel === 'members' ? null : 'members')}>
          <b>👥 {g.name}</b>
          <div className="faint">{t('{n} members', { n: g.members.length })}{g.left ? ` · ${t('you left')}` : ''}</div>
        </div>
        {!g.left && <button className="btn small" onClick={() => setGame({ path: '/relays' })} aria-label={t('Play GeoGame as a team')}>◆</button>}
        {g.key && !g.left && <button className="btn small" onClick={() => gc.start(gid, false)} aria-label={t('Group call')}>📞</button>}
        {g.key && !g.left && <button className="btn small" onClick={() => gc.start(gid, true)} aria-label={t('Group video call')}>🎥</button>}
      </div>
      {panel === 'members' && (
        <div className="card inset">
          {g.members.map((m) => <div key={m.account_id} className="faint">{nameOf(m.account_id)} <span className="faint">@{m.username}</span>{m.account_id === g.admin ? ` · ${t('admin')}` : ''}</div>)}
          {agents.map((ag) => (
            <div key={`${ag.owner}-${ag.id}`} className="faint">🤖 {agentLabel(ag)} · <span className="small">{scopeText(ag.scope)}</span>
              {ag.owner === s.me.account_id && !g.left && <>
                <button className="btn ghost small" onClick={() => { const x = session.agentScope(ag.scope); session.setAgentScope(gid, ag.id, { ...x, read: x.read === 'all' ? 'mentioned' : 'all' }) }}>{t('Change what it reads')}</button>
                <button className="btn ghost small" onClick={() => { const x = session.agentScope(ag.scope); session.setAgentScope(gid, ag.id, { ...x, answer: !x.answer }) }}>{session.agentScope(ag.scope).answer ? t('Make it read only') : t('Let it answer')}</button>
                <button className="btn ghost small" onClick={() => session.removeAgentFromGroup(gid, ag.id)}>{t('Remove')}</button></>}</div>
          ))}
          <div className="row">
            {admin && !g.left && g.members.length < session.GROUP_MAX && candidates.length > 0 && <button className="btn small" onClick={() => setPanel('add')}>{t('Add someone')}</button>}
            {!g.left && mineToAdd.length > 0 && <button className="btn small" onClick={() => setPanel('agent')}>🤖 {t('Add my agent')}</button>}
            {!g.left && <button className="btn small danger" onClick={() => { if (window.confirm(t('Leave {name}?', { name: g.name }))) session.leaveGroup(gid) }}>{t('Leave the group')}</button>}
          </div>
          <p className="hint">{t('Messages go phone to phone: each member passes them on to the members they know. Nothing is kept on a server.')}</p>
        </div>
      )}
      {panel === 'agent' && (
        <div className="card inset">
          <p className="hint">{t('Your agent will read this group\'s messages and answer here, for everyone to see. Everyone in the group is told.')}</p>
          <label className="row"><input type="radio" checked={scope.read === 'all'} onChange={() => setScope({ ...scope, read: 'all' })} /> {t('It reads every message')}</label>
          <label className="row"><input type="radio" checked={scope.read === 'mentioned'} onChange={() => setScope({ ...scope, read: 'mentioned' })} /> {t('It reads only messages that mention its name')}</label>
          <label className="row"><input type="checkbox" checked={scope.answer} onChange={() => setScope({ ...scope, answer: !scope.answer })} /> {t('It may answer in the group')}</label>
          {mineToAdd.map((a) => <button key={a.id} className="btn small" onClick={() => { session.addAgentToGroup(gid, a.id, scope); setPanel(null) }}>+ 🤖 {a.name}</button>)}
        </div>
      )}
      {panel === 'add' && (
        <div className="card inset">
          {candidates.map((x) => <button key={x.account_id} className="btn small" onClick={() => { session.addToGroup(gid, x.account_id); setPanel(null) }}>+ {x.label ?? x.display_name}</button>)}
        </div>
      )}
      <div className="thread__scroll">
        {msgs.map((m) => m.t === 'agentnote' ? (
          <div key={m.id} className="sysline">🤖 {m.action === 'add' ? `${t('{agent} joined, added by {owner}.', { agent: m.name, owner: nameOf(m.author) })} ${t('It')} ${scopeText(m.scope)}.`
            : m.action === 'scope' ? `${t('{owner} changed what {agent} may do:', { agent: m.name, owner: nameOf(m.author) })} ${scopeText(m.scope)}.`
            : t('{owner} removed {agent}', { agent: m.name, owner: nameOf(m.author) })}</div>
        ) : m.t === 'listen' ? (
          <div key={m.id} className="sysline">🎧 {m.on ? t('{agent} started listening to the call (via {owner})', { agent: m.agent?.name, owner: nameOf(m.author) })
            : t('{agent} stopped listening ({who})', { agent: m.agent?.name, who: nameOf(m.by ?? m.author) })}</div>
        ) : m.t === 'decision' ? null : m.t === 'groupnote' ? (
          <div key={m.id} className="sysline">👥 {m.action === 'create' ? t('{who} created the group {name}', { who: nameOf(m.author), name: m.name })
            : m.action === 'leave' ? t('{who} left', { who: nameOf(m.author) }) : t('{who} changed the members', { who: nameOf(m.author) })}</div>
        ) : (
          <div key={m.id} className={`bubble ${m.agent ? 'in agentmsg' : m.dir}${m.t === 'file' ? ' media' : ''}`}>
            {(m.dir === 'in' || m.agent) && m.t !== 'proposal' && <div className="bubble__author">{m.agent ? `🤖 ${agentLabel(m.agent)}` : nameOf(m.author)}</div>}
            {m.t === 'text' ? <p className="pre">{m.body}</p>
              : m.t === 'proposal' && m.proposal ? <ProposalCard m={m} agentName={agentLabel(m.agent)} decision={decisionOf(m.proposal.id)}
                  canDecide={m.agent?.owner === s.me.account_id && !g.left} onDecide={(act) => session.decide({ gid }, m, act)} />
              : m.t === 'file' && m.file ? <FileBody m={m} s={s} p={s.profiles[m.author] ?? { display_name: nameOf(m.author) }} />
              : m.t === 'split' ? <SplitBody m={m} s={s} gid={gid} nameOf={nameOf} msgs={msgs} />
              : m.t === 'meet' ? <MeetBody m={m} who={nameOf(m.author)} onMap={onMap} />
              : m.t === 'game' ? <GameNews m={m} who={nameOf(m.author)} onOpen={(path) => setGame({ path })} />
              : m.t === 'aver_paid' ? <p>◈ {t('{who} paid {amount} AVER', { who: nameOf(m.author), amount: m.amount })}{m.for ? ` · ${m.for}` : ''}</p>
              : <p className="faint">…</p>}
            <span className="meta">{new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
        ))}
        <div ref={end} />
      </div>
      {!g.left && (
        <>
          {panel === 'split' && <SplitPanel s={s} g={g} onDone={() => setPanel(null)} />}
          <div className="thread__tools">
            {s.me?.aver && <button className="btn small" onClick={() => setPanel(panel === 'split' ? null : 'split')}>◈ {t('Split a bill')}</button>}
            <Attach onFile={(f, kind, extra) => session.sendGroupFile(gid, f, kind, extra)} />
          </div>
          <form className="thread__compose" onSubmit={send}>
            <input className="field" placeholder={t('Message')} value={draft} onChange={(e) => setDraft(e.target.value)} />
            <button className="btn primary" disabled={!draft.trim()} aria-label={t('Send')}>➤</button>
          </form>
        </>
      )}
    </div>
  )
}

// A new group: a name and some of my contacts.
export function NewGroup({ s, onDone }) {
  const [name, setName] = useState('')
  const [pick, setPick] = useState([])
  const mutual = s.contacts.filter((x) => x.mutual)
  const toggle = (id) => setPick(pick.includes(id) ? pick.filter((x) => x !== id) : pick.length < session.GROUP_MAX - 1 ? [...pick, id] : pick)
  return (
    <div className="card inset">
      <b>{t('New group')}</b>
      <input className="field" placeholder={t('Group name')} value={name} onChange={(e) => setName(e.target.value)} />
      {mutual.length === 0 && <p className="hint">{t('Add contacts first.')}</p>}
      {mutual.map((x) => (
        <label key={x.account_id} className="row"><input type="checkbox" checked={pick.includes(x.account_id)} onChange={() => toggle(x.account_id)} /> {x.label ?? x.display_name} <span className="faint">@{x.username}</span></label>
      ))}
      <div className="row">
        <button className="btn primary" disabled={!name.trim() || !pick.length} onClick={() => session.createGroup(name, pick).then(onDone)}>{t('Create')}</button>
        <button className="btn ghost" onClick={() => onDone(null)}>{t('Cancel')}</button>
      </div>
      <p className="hint">{t('Up to 8 people. The group lives on the members\' phones only.')}</p>
    </div>
  )
}

// Split a bill: the total shared equally among the members (the one who
// paid included); each of the others gets a one-tap request for their share.
function SplitPanel({ s, g, onDone }) {
  const [f, setF] = useState({ total: '', what: '' })
  const micro = aver.toMicro(f.total)
  const n = g.members.length
  const share = micro ? Math.ceil(micro / n) : 0
  const go = (e) => {
    e.preventDefault()
    if (!share) return
    session.sendGroup(g.id, { t: 'split', total: String(micro), share: String(share), what: f.what.trim().slice(0, 80), to: s.me.aver.participant_id,
                              debtors: g.members.map((m) => m.account_id).filter((id) => id !== s.me.account_id) })
    onDone()
  }
  return (
    <form className="panel col" onSubmit={go}>
      <div className="row">
        <input className="field amount" inputMode="decimal" placeholder={t('Total AVER')} value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} />
        <input className="field" style={{ flex: 1 }} placeholder={t('What for')} value={f.what} onChange={(e) => setF({ ...f, what: e.target.value })} />
      </div>
      {share > 0 && <div className="faint">{t('{n} people: {share} AVER each', { n, share: aver.fmt(share) })}</div>}
      <button className="btn primary" disabled={!share}>{t('Ask everyone for their share')}</button>
    </form>
  )
}

// A shared bill in the chat: who paid it, each share, who has paid; one tap to pay mine.
function SplitBody({ m, s, gid, nameOf, msgs }) {
  const [paying, setPaying] = useState(false)
  const paid = new Set(msgs.filter((x) => x.t === 'aver_paid' && x.split === m.id).map((x) => x.author))
  const me = s.me.account_id
  const mine = m.debtors?.includes(me) && !paid.has(me)
  return (
    <>
      <p>◈ {t('{who} paid {total} AVER{what}: {share} AVER each', { who: nameOf(m.author), total: aver.fmt(m.total), share: aver.fmt(m.share), what: m.what ? ` (${m.what})` : '' })}</p>
      <p className="faint small">{(m.debtors ?? []).map((id) => `${paid.has(id) ? '✓' : '·'} ${nameOf(id)}`).join('  ')}</p>
      {mine && !paying && s.me?.aver && <button className="btn small primary" onClick={() => setPaying(true)}>{t('Pay')} {aver.fmt(m.share)} AVER</button>}
      {mine && paying && <PayPanel to={m.to} name={nameOf(m.author)} amount={String(Number(m.share) / 1e6)}
                                   onDone={(amount, receipt) => { setPaying(false); session.sendGroup(gid, { t: 'aver_paid', amount, receipt, split: m.id, for: m.what || undefined }) }} />}
    </>
  )
}

// Game news from a member's GeoGame (posted by their phone): a check-in, a
// round, a relay planned, a relay code to pass on.
function GameNews({ m, who, onOpen }) {
  const at = (x) => (x ? new Date(x).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')
  if (m.kind === 'relay_code') {
    return (
      <>
        <p>🔗 {t('{who} passes the relay code {code}: enter it at {next} before {time}.', { who, code: m.code, next: m.next ?? '?', time: at(m.until) })}</p>
        <button className="btn small primary" onClick={() => onOpen('/relays')}>◆ {t('Open the relay')}</button>
      </>
    )
  }
  if (m.kind === 'relay') return <><p>🔗 {t('{who} planned the relay {relay}', { who, relay: m.relay ?? '' })}</p>{m.machines?.length > 0 && <p className="faint small">{m.machines.join(' → ')}</p>}
    <button className="btn small" onClick={() => onOpen('/relays')}>◆ {t('Open the relay')}</button></>
  if (m.kind === 'round') return <p>◆ {m.won ? t('{who} won a round at {name} (+{c})', { who, name: m.name ?? '?', c: m.credits ?? 0 }) : t('{who} played a round at {name}', { who, name: m.name ?? '?' })}</p>
  return <p>◆ {t('{who} checked in at {name}', { who, name: m.name ?? '?' })}</p>
}
