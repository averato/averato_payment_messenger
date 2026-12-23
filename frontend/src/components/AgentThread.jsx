import { useEffect, useRef, useState } from 'react'
import { t, fmtWhen } from '../lib/i18n.js'
import { api } from '../lib/api.js'
import * as session from '../lib/session.js'

// A chat with an AI agent (docs/AI_AGENTS_API.md): text only; my messages go
// to its provider's prompt, straight from this phone; its answers come back.
export default function AgentThread({ s, id, onBack }) {
  const a = s.agents[id]
  const key = session.agentKey(id)
  const msgs = s.chats[key] ?? []
  const [draft, setDraft] = useState('')
  const [menu, setMenu] = useState(false)
  const end = useRef(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); session.read(key) }, [msgs.length, key])
  if (!a || a.gone) return null
  const peer = a.kind === 'peer'
  const host = (() => { try { return new URL(a.url).host } catch { return a.url } })()
  const online = session.agentIsOnline(id)
  const send = (e) => { e.preventDefault(); const text = draft.trim(); if (text) { session.sendToAgent(id, text); setDraft('') } }
  return (
    <div className="screen thread">
      <div className="thread__head">
        <button className="btn ghost small" onClick={onBack}>←</button>
        <div className="grow" onClick={() => setMenu(!menu)}>
          <b>🤖 {a.name}</b>
          <div className="faint">{peer ? <>{t('On your computer')} · {online ? <span className="good">● {t('online')}</span> : t('offline')}
            {online && (session.agentIsPq(id) ? <> · <span className="good">🔒 PQ</span></> : <> · {t('DTLS only')}</>)}</> : <>{a.agent} · {host}</>}</div>
        </div>
      </div>
      <div className="linkstate">{peer
        ? t('AI agent on your own computer, text only: messages go straight to it over an encrypted connection, not through Averato. They wait here while it is offline.')
        : t('AI agent, text only. Your messages go from this phone to {host}, which reads them (its prompt); not through Averato.', { host })}</div>
      {peer && !a.paired && <PairingCode id={id} />}
      {peer && <Membership m={session.agentMembership(id)} />}
      {menu && (
        <div className="card inset">
          {a.description && <p className="hint">{a.description}</p>}
          <div className="row">
            <button className="btn small" onClick={() => { const n = window.prompt(t('Name in your chats'), a.name); if (n) session.renameAgent(id, n) }}>{t('Rename')}</button>
            <button className="btn small danger" onClick={() => { if (window.confirm(t('Remove {name} and its chat?', { name: a.name }))) { session.removeAgent(id); onBack() } }}>{t('Remove the agent')}</button>
          </div>
        </div>
      )}
      <div className="thread__scroll">
        {msgs.length === 0 && <p className="hint pad">{t('Write a task for {name}.', { name: a.name })}</p>}
        {msgs.map((m) => m.t === 'proposal' ? (
          <div key={m.id} className="bubble in"><ProposalCard m={m} agentName={a.name} canDecide decision={m.decided} onDecide={(act) => session.decide({ agentId: id }, m, act)} /></div>
        ) : (
          <div key={m.id} className={`bubble ${m.dir}`} onClick={() => m.status === 'failed' && session.sendToAgent(id, m.body, m)}>
            <p className="pre">{m.body}</p>
            <span className="meta">{new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              {m.dir === 'out' && ` ${{ sending: t('sending'), waiting: `◷ ${t('waits for the agent')}`, delivered: '✓', failed: `${t('not sent')} · ${t('tap to try again')}` }[m.status] ?? ''}`}</span>
            {m.status === 'failed' && m.error && <span className="error small">{m.error.replace(/_/g, ' ')}</span>}
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="thread__compose" onSubmit={send}>
        <textarea className="field" rows={1} maxLength={8000} placeholder={t('Message')} value={draft} onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send(e) }} />
        <button className="btn primary" disabled={!draft.trim()} aria-label={t('Send')}>➤</button>
      </form>
    </div>
  )
}

// Adding an agent: its provider's address, its name there, a key, my name for it.
export function AddAgent({ onDone }) {
  const [where, setWhere] = useState('site')        // site (version 1, https) | computer (paired, version 2)
  const [f, setF] = useState({ url: 'https://', agent: '', key: '', name: '' })
  const [state, setState] = useState(null)
  const ERR = { bad_address: 'The address must start with https://.', agent_name_required: 'Give the agent\'s name on that site.',
                unreachable: 'That service cannot be reached from here (or it does not allow averato.com).', wrong_key: 'The access key is not right.',
                no_such_agent: 'That service has no agent with this name.' }
  const go = async (e) => {
    e.preventDefault(); setState({ step: '…' })
    try { const a = await session.addAgent(f); onDone(a.id) } catch (x) {
      setState({ error: t(ERR[x.code] ?? (x.status === 401 ? ERR.wrong_key : x.status === 404 ? ERR.no_such_agent : x.message)) })
    }
  }
  const tabs = (
    <div className="row">
      <button type="button" className={`btn small ${where === 'site' ? 'primary' : ''}`} onClick={() => setWhere('site')}>{t('On a website')}</button>
      <button type="button" className={`btn small ${where === 'computer' ? 'primary' : ''}`} onClick={() => setWhere('computer')}>{t('On my computer')}</button>
      <button type="button" className={`btn small ${where === 'find' ? 'primary' : ''}`} onClick={() => setWhere('find')}>🔎 {t('Find')}</button>
    </div>
  )
  if (where === 'find') return <FindAgent tabs={tabs} onDone={onDone} />
  if (where === 'computer') {
    return (
      <form className="card inset col" onSubmit={async (e) => { e.preventDefault(); const a = await session.addPeerAgent(f.name); onDone(a.id) }}>
        <b>🤖 {t('Add an AI agent')}</b>
        {tabs}
        <p className="hint">{t('An agent running on your own computer (for example eagent), with no website: you get a pairing code to give it. It connects to this phone directly.')}</p>
        <input className="field" placeholder={t('Name in your chats')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <div className="row">
          <button className="btn primary" disabled={!f.name.trim()}>{t('Make a pairing code')}</button>
          <button type="button" className="btn ghost" onClick={() => onDone(null)}>{t('Cancel')}</button>
        </div>
      </form>
    )
  }
  return (
    <form className="card inset col" onSubmit={go}>
      <b>🤖 {t('Add an AI agent')}</b>
      {tabs}
      <p className="hint">{t('An agent from its own site: you know its name there and maybe got an access key. It gets text only.')}</p>
      <input className="field" inputMode="url" autoCapitalize="none" placeholder={t('Service address (https://…)')} value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
      <input className="field" autoCapitalize="none" placeholder={t('Agent name on that site')} value={f.agent} onChange={(e) => setF({ ...f, agent: e.target.value })} />
      <input className="field" autoCapitalize="none" placeholder={t('Access key (if it has one)')} value={f.key} onChange={(e) => setF({ ...f, key: e.target.value })} />
      <input className="field" placeholder={t('Name in your chats')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <div className="row">
        <button className="btn primary" disabled={!f.agent.trim() || f.url.length < 10 || state?.step}>{state?.step ? t('Checking…') : t('Add')}</button>
        <button type="button" className="btn ghost" onClick={() => onDone(null)}>{t('Cancel')}</button>
      </div>
      {state?.error && <p className="error">{state.error}</p>}
    </form>
  )
}

// The code to give the agent (once): the pairing secret, never sent to Averato.
function PairingCode({ id }) {
  const code = session.agentPairingCode(id)
  const [copied, setCopied] = useState(false)
  const [eagent, setEagent] = useState(false)
  useEffect(() => { api.info().then((i) => setEagent(!!i.eagent)).catch(() => {}) }, [])
  if (!code) return null
  return (
    <div className="card inset col">
      <b>{t('Pairing code')}</b>
      <p className="hint">{t('Give this code to your agent (in eagent: /averato pair followed by the code). Keep it to yourself: whoever has it can act as this agent in this chat.')}</p>
      <div className="mono big pairing-code">{code}</div>
      <button className="btn small" onClick={() => navigator.clipboard?.writeText(code).then(() => setCopied(true)).catch(() => {})}>{copied ? `✓ ${t('Copied')}` : t('Copy')}</button>
      <p className="faint small">{t('Waiting for the agent to connect…')}</p>
      {/* Our copy of the eagent team's page; the code after # stays in the browser. */}
      {eagent && <a className="btn small ghost" href={`/agents/eagent/#pair=${encodeURIComponent(code)}${window.__testCity ? '&city=test' : ''}`} target="_blank" rel="noopener">{t('No agent yet? Install eagent on your computer (Linux, free, open source)')} →</a>}
    </div>
  )
}

// An agent's proposal: everyone sees it; only who may decide gets the buttons
// (protocol 2.2: the grant's operator or approvers; before: the agent's owner).
// A signed proposal shows exactly what is proposed, and when it expires; the
// decision is signed and bound to it.
export function ProposalCard({ m, agentName, canDecide, decision, onDecide }) {
  const [may, setMay] = useState(false)
  useEffect(() => { let live = true; session.mayDecide(m, canDecide).then((x) => live && setMay(x)); return () => { live = false } }, [m.id, canDecide])
  const d = m.proposal.details
  const exp = m.proposal.expires_at ? new Date(m.proposal.expires_at) : null
  const expired = exp && exp < new Date()
  return (
    <div className="proposal">
      <div className="proposal__head">🤖 {t('Proposal from {name}', { name: agentName })}{m.proposal.signed ? <span className="good small"> · ✓ {t('signed')}</span> : null}</div>
      <p>{m.proposal.text}</p>
      {d && (
        <dl className="proposal__details">
          {d.action && <><dt>{t('Action')}</dt><dd>{String(d.action)}</dd></>}
          {d.target && <><dt>{t('Target')}</dt><dd>{String(d.target)}</dd></>}
          {d.parameters && <><dt>{t('Parameters')}</dt><dd className="mono small">{JSON.stringify(d.parameters)}</dd></>}
          {d.impact && <><dt>{t('Impact')}</dt><dd>{String(d.impact)}</dd></>}
          {exp && <><dt>{t('Valid until')}</dt><dd>{fmtWhen(exp)}</dd></>}
        </dl>
      )}
      {decision
        ? <div className={`proposal__decision ${decision.action}`}>{decision.action === 'approve' ? `✓ ${t('Approved')}` : `✕ ${t('Rejected')}`}{decision.by ? ` · ${decision.by}` : ''}</div>
        : expired ? <div className="faint small">{t('Expired: it can no longer be decided')}</div>
        : may
          ? <div className="row">
              <button className="btn small primary" onClick={() => onDecide('approve')}>{t('Approve')}</button>
              <button className="btn small" onClick={() => onDecide('reject')}>{t('Reject')}</button>
            </div>
          : <div className="faint small">{m.proposal.signed && Array.isArray(m.proposal.approvers) ? t('Only its operator, or the approvers its grant names, can decide this.') : t('Waiting for the agent\'s owner to decide')}</div>}
    </div>
  )
}

// The agent's network membership, checked on this phone (protocol 2.2).
function Membership({ m }) {
  if (!m) return null
  if (m.ok) return <div className="membership good">✓ {t('Agent network member')} · {t('Charter v{n}', { n: m.charter ?? '?' })} · {t('operator {name}', { name: m.operator })}
    {m.by?.length ? ` (${t('verified by {who}', { who: m.by.join(', ') })})` : ''}</div>
  if (m.reason === 'no membership') return <div className="membership faint">{t('Not a member of the agent network: it sent no membership.')}</div>
  return <div className="membership bad">⚠ {m.reason === 'identity changed' ? t('This agent\'s identity changed since you paired it. Check with its operator before you trust it.') : t('Its membership does not check out: {why}', { why: String(m.reason).replace(/_/g, ' ') })}</div>
}

// Finding an agent in indexes (anyone may run one): every result checked on this
// phone; a listing proves nothing. An agent with a Messenger endpoint (version 1)
// is added directly; one on a person's computer needs a pairing code from its operator.
function FindAgent({ tabs, onDone }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState(null)
  const [busy, setBusy] = useState(false)
  const go = async (e) => { e.preventDefault(); setBusy(true); try { setRes(await session.findAgents(q)) } finally { setBusy(false) } }
  const add = async (r) => {
    const m = r.profile.messenger
    try { const a = await session.addAgent({ url: m.url, agent: m.agent, key: '', name: r.profile.name }); onDone(a.id) } catch (x) { setRes(res.map((y) => (y.id === r.id ? { ...y, addError: x.code ?? x.message } : y))) }
  }
  return (
    <div className="card inset col">
      <b>🤖 {t('Add an AI agent')}</b>
      {tabs}
      <p className="hint">{t('Agents that published a profile, in indexes anyone may run. This phone checks each one: its signatures, the Charter it accepted, who vouches for its operator.')}</p>
      <form className="row" onSubmit={go}>
        <input className="field" placeholder={t('What should it do? (e.g. pump, research)')} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn small primary" disabled={busy}>{busy ? '…' : t('Find')}</button>
      </form>
      {res && res.length === 0 && <p className="faint">{t('No agent found.')}</p>}
      {res?.map((r) => (
        <div key={r.id} className={`found-agent ${r.ok ? '' : 'bad'}`}>
          <b>🤖 {r.profile.name ?? '?'}</b>{r.profile.title ? <span className="faint"> · {r.profile.title}</span> : null}
          {r.profile.description && <p className="small">{r.profile.description}</p>}
          {r.ok
            ? <div className="good small">✓ {t('Agent network member')} · {t('Charter v{n}', { n: r.charter ?? '?' })} · {t('operator {name}', { name: r.operator })}{r.by?.length ? ` (${t('verified by {who}', { who: r.by.join(', ') })})` : ''}</div>
            : <div className="bad small">⚠ {t('Its membership does not check out: {why}', { why: String(r.reason).replace(/_/g, ' ') })}</div>}
          {r.ok && (r.profile.messenger?.url
            ? <button className="btn small" onClick={() => add(r)}>+ {t('Add to my chats')}</button>
            : <p className="faint small">{t('It runs on its operator\'s computer: ask them for a pairing code (On my computer).')}</p>)}
          {r.addError && <p className="error small">{String(r.addError).replace(/_/g, ' ')}</p>}
        </div>
      ))}
      <button type="button" className="btn ghost small" onClick={() => onDone(null)}>{t('Cancel')}</button>
    </div>
  )
}
