import { useEffect, useState } from 'react'
import { t } from '../lib/i18n.js'
import * as session from '../lib/session.js'
import Scanner from './Scanner.jsx'
import AgentThread, { AddAgent } from './AgentThread.jsx'
import GroupThread, { NewGroup } from './GroupThread.jsx'
import Thread from './Thread.jsx'
import * as market from '../lib/market.js'

const ERR = { no_such_user: 'No one has that username.', that_is_you: 'That is you.', not_a_contact_code: 'That is not an Averato Messenger contact code.' }

// An introduction asked of me: a contact of mine passes an offer through someone
// and asks to introduce me to them (lib/market.js). Nothing moves unless I agree:
// my name reaches them only then, and a decline is never passed on.
function Introductions({ s }) {
  const [list, setList] = useState(market.introsAskedOfMe)
  const [msg, setMsg] = useState(null)
  useEffect(() => market.subscribe(() => setList(market.introsAskedOfMe())), [])
  const waiting = list.filter((x) => x.state === 'asked')
  if (!waiting.length) return null
  const run = (fn) => () => { setMsg(null); fn().catch((x) => setMsg(t(x.code ?? x.message))) }
  return (
    <>
      <h3 className="section">{t('An introduction, if you agree')}</h3>
      {waiting.map((x) => (
        <div key={x.id} className="item">
          <div className="avatar">↪</div>
          <div className="grow">
            <b>@{x.relay}</b>
            <div className="faint">{t('{name} passes an offer through @{relay} and asks to introduce you to them.', { name: s.profiles[x.fromId]?.display_name ?? '…', relay: x.relay })}</div>
            {x.title && <div className="faint">🛒 {x.title}</div>}
            <div className="faint">{t('If you agree, @{relay} becomes a contact and may send you offers. If you decline, or do nothing, they are never told who you are.', { relay: x.relay })}</div>
          </div>
          <button className="btn small primary" onClick={run(() => market.acceptIntro(x.id))}>{t('Agree')}</button>
          <button className="btn small ghost" onClick={run(() => market.declineIntro(x.id))}>{t('No thanks')}</button>
        </div>
      ))}
      {msg && <p className="error pad">{msg}</p>}
    </>
  )
}

// The contacts and conversations; strangers who wrote appear as requests.
export default function Chats({ s, onMap, openChat, onOpened }) {
  const [open, setOpen] = useState(null)
  // Another tab (Agents) asked for a thread: open it once, and let it forget.
  useEffect(() => {
    if (!openChat) return
    setOpen(openChat); window.__openChat = openChat; session.read(openChat)
    onOpened?.()
  }, [openChat])
  const [newGroup, setNewGroup] = useState(false)
  const [newAgent, setNewAgent] = useState(false)
  const [add, setAdd] = useState('')
  const [msg, setMsg] = useState(null)
  const [scan, setScan] = useState(false)
  const scanned = async (text) => {
    setScan(false); setMsg(null)
    try {
      const r = await session.addScanned(text)
      setMsg(r.verified === false ? { bad: t('The key does not match their screen: someone may be in between. Do not trust this contact.') }
             : { ok: r.verified ? t('{name} added and verified ✓', { name: r.profile.display_name }) : t('{name} added', { name: r.profile.display_name }) })
    } catch (x) { setMsg({ bad: t(ERR[x.code] ?? x.code ?? x.message) }) }
  }
  if (scan) return <Scanner title={t('Scan their QR code (Me tab on their phone)')} onResult={scanned} onClose={() => setScan(false)} />
  if (open?.startsWith?.('a:')) return <AgentThread s={s} id={open.slice(2)} onBack={() => { setOpen(null); window.__openChat = null }} />
  if (open?.startsWith?.('g:')) return <GroupThread s={s} gid={open.slice(2)} onMap={onMap} onBack={() => { setOpen(null); window.__openChat = null }} />
  if (open) return <Thread s={s} peerId={open} onBack={() => { setOpen(null); window.__openChat = null }} onMap={onMap} />

  const contactIds = new Set(s.contacts.map((c) => c.account_id))
  const last = (id) => s.chats[id]?.at(-1)
  // People who added me (from the server's contact list; nothing they wrote is kept anywhere but on phones).
  const requests = s.requests.filter((r) => !contactIds.has(r.account_id)).map((r) => r.account_id)
  const people = [...s.contacts].sort((a, b) => ((last(b.account_id)?.at ?? '') > (last(a.account_id)?.at ?? '') ? 1 : -1))
  const preview = (m) => !m ? '' : m.t === 'text' ? m.body : m.t === 'location' ? '📍'
    : m.t === 'meet' ? `📍 ${m.name ?? ''}`
    : m.t === 'file' ? ({ image: `🖼 ${t('Photo')}`, voice: `🎤 ${t('Voice message')}` }[m.file?.kind] ?? `📄 ${m.file?.name ?? ''}`) : '◈ AVER'

  return (
    <div className="screen">
      <form className="row add" onSubmit={(e) => {
        e.preventDefault(); setMsg(null)
        session.addContact(add).then(() => setAdd('')).catch((x) => setMsg(t(ERR[x.code] ?? x.code ?? x.message)))
      }}>
        <input className="field" autoCapitalize="none" placeholder={t('Their username')} value={add} onChange={(e) => setAdd(e.target.value)} />
        <button className="btn primary" disabled={add.trim().length < 3}>{t('Add')}</button>
        <button type="button" className="btn" onClick={() => setScan(true)} aria-label={t('Scan a QR code')}>📷</button>
      </form>
      {msg?.ok && <p className="pad good">{msg.ok}</p>}
      {(msg?.bad || typeof msg === 'string') && <p className="error pad">{msg?.bad ?? msg}</p>}

      <Introductions s={s} />

      {requests.length > 0 && (
        <>
          <h3 className="section">{t('Requests')}</h3>
          {requests.map((id) => {
            const p = s.profiles[id]
            return (
              <div key={id} className="item">
                <div className="avatar">{(p?.display_name ?? '?')[0]}</div>
                <div className="grow"><b>{p?.display_name ?? id.slice(0, 8)}</b><div className="faint">@{p?.username} · {t('added you: add them back to talk')}</div></div>
                <button className="btn small primary" onClick={() => session.addContact(p.username)}>{t('Accept')}</button>
                <button className="btn small ghost" onClick={() => session.ignoreRequest(id)}>{t('Ignore')}</button>
                <button className="btn small ghost" onClick={() => session.block(id)}>{t('Block')}</button>
              </div>
            )
          })}
        </>
      )}

      <h3 className="section row"><span className="grow">{t('Chats')}</span><button className="btn small" onClick={() => setNewGroup(!newGroup)}>👥 {t('New group')}</button><button className="btn small" onClick={() => setNewAgent(!newAgent)}>🤖 {t('AI agent')}</button></h3>
      {newAgent && <AddAgent onDone={(id) => { setNewAgent(false); if (id) { setOpen(`a:${id}`); window.__openChat = `a:${id}` } }} />}
      {Object.values(s.agents).filter((a) => !a.gone).map((a) => {
        const key = `a:${a.id}`, m = last(key)
        return (
          <div key={key} className="item" onClick={() => { setOpen(key); window.__openChat = key; session.read(key) }}>
            <div className="avatar">🤖</div>
            <div className="grow"><b>{a.name}</b><div className="faint ellipsis">{m ? m.body : a.kind === 'peer' ? (a.paired ? t('On your computer') : t('waiting to pair')) : `${a.agent} · ${t('AI agent')}`}</div></div>
            {s.unread[key] > 0 && <span className="badge">{s.unread[key]}</span>}
          </div>
        )
      })}
      {newGroup && <NewGroup s={s} onDone={(gid) => { setNewGroup(false); if (gid) { setOpen(`g:${gid}`); window.__openChat = `g:${gid}` } }} />}
      {Object.values(s.groups).map((g) => {
        const key = `g:${g.id}`, m = last(key)
        return (
          <div key={key} className="item" onClick={() => { setOpen(key); window.__openChat = key; session.read(key) }}>
            <div className="avatar">👥</div>
            <div className="grow"><b>{g.name}</b><div className="faint ellipsis">{g.left ? t('you left') : m ? preview(m) : t('{n} members', { n: g.members.length })}</div></div>
            {s.unread[key] > 0 && <span className="badge">{s.unread[key]}</span>}
          </div>
        )
      })}
      {people.length === 0 && <p className="hint pad">{t('No chats yet. Add a contact by their username.')}</p>}
      {people.map((p) => (
        <div key={p.account_id} className="item" onClick={() => { setOpen(p.account_id); window.__openChat = p.account_id; session.read(p.account_id) }}>
          <div className="avatar">{p.display_name[0]}</div>
          <div className="grow">
            <b>{p.label ?? p.display_name}</b> <span className="faint">@{p.username}</span>{session.isVerified(p) && <span className="verified" title={t('verified')}>✓</span>}
            <div className="faint ellipsis">{!p.mutual ? t('waiting for them to add you back') : preview(last(p.account_id)) || ''}</div>
          </div>
          {s.presence[p.account_id] && <span className="dot-online" title={t('online')} />}
          {s.unread[p.account_id] > 0 && <span className="badge">{s.unread[p.account_id]}</span>}
        </div>
      ))}
    </div>
  )
}
