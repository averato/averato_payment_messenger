import { useEffect, useRef, useState } from 'react'
import * as aver from '../lib/aver.js'
import { t, fmtDate, fmtWhen } from '../lib/i18n.js'
import { refusal } from '../lib/refusals.js'
import * as market from '../lib/market.js'
import { CATEGORIES, MAX_LOCK_HOURS, MAX_RELAY_CONTACTS, ringOf } from '../lib/marketfmt.js'
import { CHARTER_PRINCIPLES } from '../lib/network.js'
import * as session from '../lib/session.js'
import Sign from './Sign.jsx'

// The marketplace (lib/market.js): offers from contacts (directly, or through a
// relay they trust), my own offers and the relays I do, and my deals, each held
// by the chain's escrow with no admin. Test AVER only, on the test city.
const TABS = () => [['offers', t('Offers')], ['mine', t('My offers')], ['deals', t('Purchases')]]
const CATS = () => ({ food: t('Food'), goods: t('Goods'), services: t('Services'), energy: t('Energy'), transport: t('Transport'), housing: t('Housing'), other: t('Other') })
const pick = (k, d) => { try { return localStorage.getItem(k) ?? d } catch { return d } }
const keep = (k, v) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }
// The Ledger's market refusals that concern rings, in words that say what to do.
// Anything else is shown as the code, as before.
const RING_WORDS = {
  bad_ring: 'This offer names a ring that does not exist.',
  RING_NOT_SERVED_HERE: 'This city has no Agent Ring yet, so nothing priced in AVERa can be bought here.',
  ring_not_served_here: 'This city has no Agent Ring yet, so nothing priced in AVERa can be bought here.',
  RING_NOT_THE_DEALS: 'This step names a different ring from the deal it belongs to, so it was refused.',
  RING_AMBIGUOUS: 'Two deals share this reference in different rings; it cannot be told which one is meant.',
  // A person or company never holds AVERa, so an AVERa deal with one as seller
  // could never pay out. The platform refuses it at open (c84a6ba) — before it
  // did, the buyer's AVERa would have been taken and then held for good.
  SELLER_CANNOT_HOLD_AVERA: 'This seller cannot be paid in AVERa: only agents hold AVERa. Nothing was taken.',
}
const err = (x) => (RING_WORDS[x.code] ? t(RING_WORDS[x.code]) : refusal(x))

export default function MarketView({ s }) {
  const [M, setM] = useState(market.state())
  const [tab, setTab] = useState(() => pick('apm-market-tab', 'offers'))
  useEffect(() => market.subscribe((m) => setM(m ? { ...m } : null)), [])
  useEffect(() => keep('apm-market-tab', tab), [tab])
  // After the account moved to a new address, re-sign my offers that name the old one.
  useEffect(() => { if (window.__market) market.resignMoved().catch(() => {}) }, [])
  if (!window.__market) {
    return <div className="screen"><div className="card"><b>🛒 {t('Market')}</b>
      <p className="hint">{t('The marketplace is being tried on the test city first, with test AVER. It comes here once real AVER is reviewed.')}</p></div></div>
  }
  if (!s.me?.aver) {
    return <div className="screen"><div className="card"><b>🛒 {t('Market')}</b>
      <p className="hint">{t('Open your AVER account first (the AVER tab): offers name it, and the escrow pays it.')}</p></div></div>
  }
  if (!M) return <div className="screen"><div className="card faint">…</div></div>
  const deals = Object.values(M.deals)
  const waiting = deals.filter((d) => (d.role === 'seller' && d.state === 'asked') || (d.role === 'buyer' && d.state === 'agreed')).length
    + (M.waiting ?? []).filter((w) => w.kind === 'purchase').length
  const asks = Object.values(M.asks).filter((a) => a.state === 'asked').length + (M.waiting?.length ?? 0)
  return (
    <div className="screen">
      <div className="card inset" style={{ padding: 10 }}>
        <div className="row">
          {TABS().map(([k, label]) => (
            <button key={k} className={`chip ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
              {label}{k === 'mine' && asks ? ` · ${asks}` : ''}{k === 'deals' && waiting ? ` · ${waiting}` : ''}
            </button>
          ))}
        </div>
        <p className="faint" style={{ margin: 0 }}>{window.__testCity
          ? t('Test AVER only. Offers come from your contacts, phone to phone; the money waits on the chain, which no one, not even Averato, can move alone.')
          : t('Offers come from your contacts, phone to phone; the money waits on the chain, which no one, not even Averato, can move alone. Real AVER: check an offer before you pay.')}</p>
      </div>
      {tab === 'offers' && <Offers M={M} onBought={() => setTab('deals')} />}
      {tab === 'mine' && <Mine M={M} />}
      {tab === 'deals' && <Deals M={M} />}
    </div>
  )
}

// -- Offers ---------------------------------------------------------------------------------------

function Offers({ M, onBought }) {
  const [settings, setSettings] = useState(false)
  const list = market.visibleOffers()
  return (
    <>
      <div className="card inset" style={{ padding: 10 }}>
        <button className="btn small" onClick={() => setSettings(!settings)}>⚙ {t('What I receive')}</button>
        {settings && <Controls M={M} />}
      </div>
      {!list.length && <div className="card"><p className="hint">{t('No offers yet. Offers your contacts send you, or pass on to you, appear here.')}</p></div>}
      {list.map((o) => <Offer key={o.sha} o={o} M={M} onBought={onBought} />)}
    </>
  )
}

function Offer({ o, onBought }) {
  const tm = o.offer.body
  const [qty, setQty] = useState('1')
  const [state, setState] = useState(null)
  const n = Math.max(1, Math.min(tm.quantity, Number(qty) || 1))
  const price = BigInt(tm.price) * BigInt(n)
  const relay = o.relay?.[0].statement.split('|')
  const buy = async () => { setState('…'); try { await market.buy(o.sha, n); setState(null); onBought() } catch (x) { setState(err(x)) } }
  return (
    <div className="card offer">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>{tm.title}</b><span className="tag">{CATS()[tm.category] ?? tm.category}</span>
      </div>
      {tm.description && <p className="hint" style={{ margin: 0 }}>{tm.description}</p>}
      <div className="faint">{t('{price} {ring} each · {n} available', { price: aver.fmt(tm.price), ring: ringOf(tm), n: tm.quantity })}</div>
      {tm.delivery && <div className="faint">🚚 {tm.delivery}</div>}
      {tm.charter_categories?.length > 0 && <div className="faint">⚖ {t('Charter:')} {tm.charter_categories.join(', ')}</div>}
      <div className="faint">
        {o.via
          ? t('Passed on by {name}. Nothing of what you pay goes to them: they are paid in introductions by the seller.', { name: o.fromName })
          : o.byAgent
            ? t("From {name}'s agent, signed with its own key.", { name: o.fromName })
            : t('From {name}, directly.', { name: o.fromName })}
      </div>
      {/* Rounding hours to days said "0 days" for a one-hour lock. */}
      <div className="faint">{tm.lock_hours < 48
        ? t('Paid to the seller {hours} hours after you pay, unless you dispute before then.', { hours: tm.lock_hours })
        : t('Paid to the seller {days} days after you pay, unless you dispute before then.', { days: Math.round(tm.lock_hours / 24) })}</div>
      {/* An AVERa offer is paid through AgentToken, so only an agent holding
          AVERa within its limits can buy it. A person who pressed "Buy" would
          be refused every time; the screen says who buys it instead. */}
      {ringOf(tm) === 'AVERa'
        ? <p className="faint small" style={{ margin: 0 }}>{t('Priced in AVERa, so it is bought by agents, from the AVERa they hold. Your own AVER cannot pay for it.')}</p>
        : <div className="row">
            <input className="field amount" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))} aria-label={t('Quantity')} />
            <button className="btn primary" onClick={buy} disabled={state === '…'}>{t('Buy for {amount} {ring}', { amount: aver.fmt(price), ring: ringOf(tm) })}</button>
          </div>}
      {state && state !== '…' && <p className="error">{state}</p>}
      <div className="row">
        <button className="btn small" onClick={() => market.hideOffer(o.sha)}>{t('Hide')}</button>
        <button className="btn small" onClick={() => market.setControl('muted', o.offer.signer, true)}>{t('Mute this seller')}</button>
        {o.via && <button className="btn small" onClick={() => market.setControl('noRelayFrom', o.from, true)}>{t('No offers passed on by {name}', { name: o.fromName })}</button>}
      </div>
      {session.myPeerAgents().filter((x) => session.agentMarketInfo(x.id)).map((x) => (
        <button key={x.id} className="btn small" onClick={() => setState(market.offerToAgent(x.id, o.sha) ? t('Passed to {name}.', { name: x.name }) : t('{name} is not connected.', { name: x.name }))}>
          🤖 {t('Pass to {name}', { name: x.name })}</button>))}
    </div>
  )
}

function Controls({ M }) {
  const c = M.controls
  const names = Object.fromEntries(session.mutualContacts().map((x) => [x.account_id, x.display_name]))
  return (
    <div className="col" style={{ gap: 8, marginTop: 8 }}>
      <div className="faint">{t('Hide these categories:')}</div>
      <div className="row">
        {CATEGORIES.map((k) => (
          <button key={k} className={`chip ${c.hideCats[k] ? 'on' : ''}`} onClick={() => market.setControl('hideCats', k, !c.hideCats[k])}>{CATS()[k]}</button>
        ))}
      </div>
      <div className="faint">{t('Hide offers that touch these Charter principles:')}</div>
      <div className="row">
        {CHARTER_PRINCIPLES.map(([id, title]) => (
          <button key={id} className={`chip ${c.hideCharter?.[id] ? 'on' : ''}`} title={t(title)} onClick={() => market.setControl('hideCharter', id, !c.hideCharter?.[id])}>{id} · {t(title)}</button>
        ))}
      </div>
      <label className="row faint">{t('Offers each relay may pass on to me per day:')}
        <input className="field amount" inputMode="numeric" value={c.relayPerDay} onChange={(e) => market.setControl('relayPerDay', e.target.value.replace(/\D/g, ''))} />
      </label>
      {Object.keys(c.noRelayFrom).map((id) => (
        <div className="row" key={id}><span className="faint">{t('No offers passed on by {name}', { name: names[id] ?? '…' })}</span>
          <button className="btn small" onClick={() => market.setControl('noRelayFrom', id, false)}>{t('Undo')}</button></div>
      ))}
      {Object.keys(c.muted).length > 0 && (
        <div className="row"><span className="faint">{t('{n} muted', { n: Object.keys(c.muted).length })}</span>
          <button className="btn small" onClick={() => Object.keys(c.muted).forEach((k) => market.setControl('muted', k, false))}>{t('Unmute all')}</button></div>
      )}
      <p className="faint" style={{ margin: 0 }}>{t('These choices stay on this phone.')}</p>
    </div>
  )
}

// -- My offers, and relaying for others ------------------------------------------------------------

function Contacts({ chosen, setChosen, exclude = [] }) {
  const list = session.mutualContacts().filter((x) => !exclude.includes(x.account_id))
  const all = list.length > 0 && list.every((x) => chosen.includes(x.account_id))
  if (!list.length) return exclude.length ? null : <p className="faint">{t('No contacts yet.')}</p>
  return (
    <div className="row">
      <button type="button" className={`chip ${all ? 'on' : ''}`} onClick={() => setChosen(all ? [] : list.map((x) => x.account_id))}>{t('All contacts')}</button>
      {list.map((x) => (
        <button type="button" key={x.account_id} className={`chip ${chosen.includes(x.account_id) ? 'on' : ''}`}
                onClick={() => setChosen(chosen.includes(x.account_id) ? chosen.filter((y) => y !== x.account_id) : [...chosen, x.account_id])}>{x.display_name}</button>
      ))}
    </div>
  )
}

function Mine({ M }) {
  const [form, setForm] = useState(false)
  const mine = Object.entries(M.mine).sort((a, b) => b[1].at - a[1].at)
  const asks = Object.entries(M.asks).filter(([, a]) => a.state !== 'declined').sort((a, b) => b[1].at - a[1].at)
  return (
    <>
      <div className="card inset" style={{ padding: 10 }}>
        {form ? <NewOffer onDone={() => setForm(false)} /> : <button className="btn primary" onClick={() => setForm(true)}>＋ {t('New offer')}</button>}
      </div>
      {(M.waiting ?? []).map((w) => <Waiting key={w.id} w={w} />)}
      <MyAgents M={M} />
      {mine.map(([sha, x]) => <MyOffer key={sha} sha={sha} x={x} />)}
      {asks.length > 0 && <div className="card inset" style={{ padding: 10 }}><b>{t('Asked to pass on')}</b></div>}
      {asks.map(([sha, a]) => <Ask key={sha} sha={sha} a={a} />)}
    </>
  )
}

function NewOffer({ onDone }) {
  const [v, setV] = useState({ title: '', description: '', category: 'food', price: '', quantity: '1', delivery: '', relays: true, introductions: '3', days: '14', charter: [] })
  const [to, setTo] = useState(session.mutualContacts().map((x) => x.account_id))
  const [state, setState] = useState(null)
  const set = (k) => (e) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const price = aver.toMicro(v.price)
  const lockHours = Math.max(1, Math.min(MAX_LOCK_HOURS / 24, Number(v.days) || 14)) * 24
  const go = async (e) => {
    e.preventDefault()
    if (!v.title.trim()) return setState(t('Write what you offer (the title).'))
    if (!price) return setState(`${t('The price: a number of AVER, e.g. 2 or 2.5 (no other text).')} (${t('Price each (AVER)')}: "${v.price}")`)
    if (!to.length) return setState(session.mutualContacts().length
      ? t('Choose at least one contact under "Send to".')
      : t('No contacts to send it to yet: an offer goes only to contacts who added you too.'))
    setState('…')
    try {
      await market.publish({
        title: v.title.trim(), description: v.description.trim() || undefined, category: v.category, charter_categories: v.charter, price: String(price), quantity: Math.max(1, Number(v.quantity) || 1),
        delivery: v.delivery.trim(), lock_hours: lockHours,
        relay_contacts_max: v.relays ? Math.max(1, Math.min(MAX_RELAY_CONTACTS, Number(v.introductions) || 1)) : null,
      }, to)
      onDone()
    } catch (x) { setState(err(x)) }
  }
  return (
    <form className="col" style={{ gap: 8 }} onSubmit={go}>
      <input className="field" placeholder={t('What you offer')} value={v.title} onChange={set('title')} maxLength={120} />
      <textarea className="field" placeholder={t('Details (optional)')} value={v.description} onChange={set('description')} rows={2} maxLength={2000} />
      <div className="row">
        <label className="col faint" style={{ gap: 2 }}>{t('Category')}
          <select className="field" style={{ width: 'auto' }} value={v.category} onChange={set('category')}>{CATEGORIES.map((k) => <option key={k} value={k}>{CATS()[k]}</option>)}</select></label>
        <label className="col faint" style={{ gap: 2 }}>{t('Price each (AVER)')}
          <input className="field amount" placeholder="2.5" inputMode="decimal" value={v.price} onChange={set('price')} aria-label={t('Price each (AVER)')} /></label>
        <label className="col faint" style={{ gap: 2 }}>{t('How many')}
          <input className="field amount" placeholder="10" inputMode="numeric" value={v.quantity} onChange={set('quantity')} aria-label={t('How many')} /></label>
      </div>
      <input className="field" placeholder={t('Delivery or pick-up')} value={v.delivery} onChange={set('delivery')} maxLength={500} />
      <label className="row faint">{t('Paid to me this many days after the buyer pays, unless disputed:')}
        <input className="field amount" inputMode="numeric" value={v.days} onChange={set('days')} /></label>
      <label className="row faint"><input type="checkbox" checked={v.relays} onChange={set('relays')} /> {t('Contacts may pass it on, for at most')}
        <input className="field amount" inputMode="numeric" value={v.introductions} onChange={set('introductions')} disabled={!v.relays} aria-label={t('Introductions')} /> {t('introductions')}</label>
      <details><summary className="faint">{t('Charter principles it touches (optional)')}</summary>
        <div className="row">
          {CHARTER_PRINCIPLES.map(([id, title]) => (
            <button type="button" key={id} className={`chip ${v.charter.includes(id) ? 'on' : ''}`}
                    onClick={() => setV({ ...v, charter: v.charter.includes(id) ? v.charter.filter((x) => x !== id) : [...v.charter, id] })}>{id} · {t(title)}</button>
          ))}
        </div>
        <p className="faint" style={{ margin: 0 }}>{t('Recipients may hide offers by principle. What the Charter forbids absolutely can never be offered.')}</p>
      </details>
      <div className="faint">{t('Send to:')}</div>
      <Contacts chosen={to} setChosen={setTo} />
      <div className="row">
        <button className="btn primary" disabled={state === '…'}>{t('Sign and send')}</button>
        <button type="button" className="btn ghost" onClick={onDone}>{t('Cancel')}</button>
      </div>
      {state && state !== '…' && <p className="error">{state}</p>}
    </form>
  )
}

function MyOffer({ sha, x }) {
  const tm = x.offer.body
  const [asking, setAsking] = useState(false)
  const [who, setWho] = useState([])
  const max = tm.relay_contacts_max ?? 0
  const [howMany, setHowMany] = useState(String(max))
  const [state, setState] = useState(null)
  const names = Object.fromEntries(session.mutualContacts().map((c) => [c.account_id, c.display_name]))
  const ask = async () => {
    setState('…')
    try {
      const count = Math.max(1, Math.min(max, Number(howMany) || 1))
      for (const id of who) await market.askRelay(sha, id, count)
      setAsking(false); setWho([]); setState(null)
    } catch (e) { setState(err(e)) }
  }
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}><b>{tm.title}</b><span className="faint">{aver.fmt(tm.price)} {ringOf(tm)}</span></div>
      <div className="faint">{t('Sent to {n} contacts', { n: x.sentTo.length })}</div>
      {Object.entries(x.relays).map(([id, r]) => (
        <Relay key={id} sha={sha} id={id} r={r} name={names[id] ?? '…'} />
      ))}
      {tm.relay_contacts_max && (asking ? (
        <div className="col" style={{ gap: 8 }}>
          <div className="faint">{t('Ask to pass it on (each once, to their own contacts):')}</div>
          <Contacts chosen={who} setChosen={setWho} exclude={Object.keys(x.relays)} />
          <label className="col faint" style={{ gap: 2 }}>{t('Introductions you give them')}
            <input className="field amount" inputMode="numeric" value={howMany} onChange={(e) => setHowMany(e.target.value.replace(/\D/g, ''))} aria-label={t('Introductions you give them')} /></label>
          <p className="faint" style={{ margin: 0 }}>{t('That many of your contacts are asked whether they will be introduced to this relay. Each one decides; nobody is introduced without agreeing, and you never learn more than how many said yes.', { max })}</p>
          <div className="row"><button className="btn small primary" onClick={ask} disabled={!who.length}>{t('Ask')}</button>
            <button className="btn small" onClick={() => setAsking(false)}>{t('Cancel')}</button></div>
        </div>
      ) : <button className="btn small" onClick={() => setAsking(true)}>↪ {t('Ask a contact to pass it on')}</button>)}
      <button className="btn small" onClick={() => market.withdraw(sha)}>{t('Withdraw')}</button>
      {state && state !== '…' && <p className="error">{state}</p>}
    </div>
  )
}

// One relay of my offer: what it agreed to, and the introductions I owe it.
function Relay({ sha, id, r, name }) {
  const [open, setOpen] = useState(false)
  const [who, setWho] = useState([])
  const [state, setState] = useState(null)
  const owed = (r.contacts ?? 0) - (r.asked?.length ?? 0)
  const ask = async () => {
    setState('…')
    try { await market.askIntros(sha, id, who); setWho([]); setOpen(false); setState(null) } catch (e) { setState(err(e)) }
  }
  return (
    <div className="col" style={{ gap: 4 }}>
      <div className="faint">↪ {name}: {r.declined && !r.contract ? t('declined')
        : r.contract ? t('passes it on, for {n} introductions', { n: r.contacts })
        : t('asked')}</div>
      {r.contract && <div className="faint">{t('Asked: {asked} of {owed}; agreed: {yes}', { asked: r.asked?.length ?? 0, owed: r.contacts, yes: r.accepted?.length ?? 0 })}</div>}
      {r.contract && owed > 0 && (open ? (
        <div className="col" style={{ gap: 8 }}>
          <div className="faint">{t('Which of your contacts may be asked? Each decides for themselves; you can ask {owed} more.', { owed })}</div>
          <Contacts chosen={who} setChosen={setWho} exclude={[id, ...(r.asked ?? [])]} />
          <div className="row"><button className="btn small primary" onClick={ask} disabled={!who.length}>{t('Ask them')}</button>
            <button className="btn small" onClick={() => setOpen(false)}>{t('Cancel')}</button></div>
        </div>
      ) : <button className="btn small" onClick={() => setOpen(true)}>{t('Give {owed} introductions', { owed })}</button>)}
      {state && state !== '…' && <p className="error">{state}</p>}
    </div>
  )
}

function Ask({ sha, a }) {
  const f = a.ask.statement.split('|')
  const [to, setTo] = useState([])
  const [state, setState] = useState(null)
  const names = Object.fromEntries(session.mutualContacts().map((c) => [c.account_id, c.display_name]))
  const run = (fn) => async () => { setState('…'); try { await fn(); setState(null) } catch (e) { setState(err(e)) } }
  return (
    <div className="card">
      <b>{a.title}</b>
      <div className="faint">{t('{name} asks you to pass this offer on to your contacts, for {n} introductions.', { name: names[a.from] ?? '…', n: market.fmtPay(f[4], f[5]) })}</div>
      <div className="faint">{t('No money comes to you: the seller asks that many of their contacts whether they will be introduced to you, and introduces those who agree. In a dispute, yours is one of three votes.')}</div>
      {a.contract && <div className="faint">{t('Asked so far: {asked}; introduced to you: {got}.', { asked: a.introsAsked ?? 0, got: a.introsGot ?? 0 })}</div>}
      {a.state === 'asked' && <div className="row">
        <button className="btn small primary" onClick={run(() => market.acceptRelay(sha))}>{t('Accept and sign')}</button>
        <button className="btn small" onClick={run(() => market.declineRelay(sha))}>{t('Decline')}</button></div>}
      {a.state === 'signed' && <div className="faint">{t('Signed; waiting for the seller to countersign.')}</div>}
      {a.contract && <>
        <div className="faint">{a.sentTo.length ? t('Passed on to {n} contacts', { n: a.sentTo.length }) : t('In force: choose whom to pass it on to.')}</div>
        <Contacts chosen={to} setChosen={setTo} exclude={[a.from, ...a.sentTo]} />
        {session.mutualContacts().some((x) => ![a.from, ...a.sentTo].includes(x.account_id)) &&
          <button className="btn small primary" disabled={!to.length} onClick={run(async () => { await market.passOn(sha, to); setTo([]) })}>{t('Pass on')}</button>}
      </>}
      {state && state !== '…' && <p className="error">{state}</p>}
    </div>
  )
}

// -- Deals ------------------------------------------------------------------------------------------

const ROLES = () => ({ buyer: t('You buy'), seller: t('You sell'), relay: t('You passed it on') })
const STATES = () => ({
  asked: t('Asked'), agreed: t('Agreed: to be paid into escrow'), opened: t('Opened on the chain'), paid: t('Paid in'),
  held: t('Held in escrow'), released: t('Released to the seller'), refunded: t('Refunded to the buyer'), declined: t('Declined'), cancelled: t('Cancelled'),
})

function Deals({ M }) {
  const list = Object.values(M.deals).sort((a, b) => b.at - a.at)
  // My agents' purchases waiting for my say: here too, where an owner looks for purchases.
  const waiting = (M.waiting ?? []).filter((w) => w.kind === 'purchase')
  if (!list.length && !waiting.length) return <div className="card"><p className="hint">{t('No purchases or sales yet.')}</p></div>
  return <>{waiting.map((w) => <Waiting key={w.id} w={w} />)}{list.map((d) => <Deal key={d.ref} d={d} />)}</>
}

// v0.5: the seller delivers the goods (text) inside the deal, once the price is held.
function GoodsForm({ d }) {
  const [text, setText] = useState('')
  const [state, setState] = useState(null)
  const send = async () => {
    setState('…')
    try { await market.deliverGoods(d.ref, text); setText(''); setState(null) } catch (e) { setState(String(e.code ?? e.message).replace(/_/g, ' ')) }
  }
  return (
    <div style={{ margin: '6px 0' }}>
      <textarea className="field" rows={3} maxLength={65536} value={text} onChange={(e) => setText(e.target.value)}
        placeholder={d.goods ? t('Send a correction (it replaces what the buyer sees)') : t('The goods, as text (a translation, a code, a key)')} aria-label={t('The goods')} />
      <button className="btn small primary" disabled={!text.trim() || state === '…'} onClick={send}>{d.goods ? t('Send the correction') : t('Deliver it in the deal')}</button>
      {state && state !== '…' && <p className="error small">{state}</p>}
    </div>
  )
}

function Deal({ d }) {
  const [text, setText] = useState(null)
  const [chk, setChk] = useState(null)      // what this phone read in the transaction
  const [answer, setAnswer] = useState(null)
  const [state, setState] = useState(null)
  useEffect(() => { if (['paid', 'held', 'opened'].includes(d.state)) market.refresh(d.ref).catch(() => {}) }, [d.ref])
  const p = market.dealNumbers(d)
  const c = d.chain
  const now = Date.now()
  const plan = useRef({ steps: [], n: 0 })            // the signatures this action needs, and which one we're at
  const signing = (txt, checked) => new Promise((resolve) => { plan.current.n++; setChk(checked ?? null); setText(txt); setAnswer(() => (ok) => { setText(null); resolve(ok) }) })
  const run = (fn, steps = [t('Sign')]) => async () => { plan.current = { steps, n: 0 }; setState('…'); try { await fn(signing); setState(null) } catch (e) { setText(null); setState(e.message === 'cancelled' ? null : err(e)) } }
  const stepNow = () => ({ n: plan.current.n, of: plan.current.steps.length, what: plan.current.steps[plan.current.n - 1] ?? '' })
  if (text) return <div className="card"><Sign text={text} checked={chk} onAnswer={(ok) => answer(ok)} label={t('Sign')} step={stepNow()} /></div>
  const held = c?.state === 'held' && d.matches
  const lockOver = c?.lock_until && now > c.lock_until
  const disputeOver = c?.disputed && c.dispute_until && now > c.dispute_until
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}><b>{d.title}</b><span className="tag">{ROLES()[d.role]}</span></div>
      <div className="faint">{t('{q} × · {price} {ring}', { q: p.quantity, price: aver.fmt(p.price), ring: ringOf(d?.offer?.body) })}</div>
      <div><b>{STATES()[d.state] ?? d.state}</b>{d.why ? ` · ${d.why}` : ''}</div>
      {d.agent && <div className="faint">🤖 {d.agent.for
        ? t("{name}'s agent buys; its budget allows this.", { name: d.agent.for })
        : t('An agent buys, for {operator}; its budget allows this.', { operator: d.agent.operator })}</div>}
      {d.by && <div className="faint">🤖 {t('Your agent {name} acts on this deal; only its own key signs its steps.', { name: agentName(d.by) })}</div>}
      {c && !d.matches && <p className="error">{t('The deal on the chain is not this purchase: do nothing with it.')}</p>}
      {c?.state === 'held' && <div className="faint">
        {c.disputed
          ? t('Disputed. Unless two agree before {date}, it goes back to the buyer then.', { date: fmtDate(c.dispute_until) })
          : t('Paid to the seller after {date}, unless the buyer disputes before.', { date: fmtWhen(c.lock_until) })}
        {(c.release_by.length + c.refund_by.length) > 0 && ` · ${t('release: {a}, refund: {b}', { a: c.release_by.length, b: c.refund_by.length })}`}
      </div>}
      {d.delivered && d.role === 'seller' && <div className="faint">✓ {t('The buyer confirmed it arrived.')}</div>}
      {d.goods && (
        <div className="card inset" style={{ padding: 8 }}>
          <div className="faint small">{d.role === 'seller' ? `📦 ${t('Delivered:')}` : `📦 ${t('Delivered by the seller, signed and checked:')}`}</div>
          <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{d.goods.text}</div>
          <div className="faint small mono">sha256 {String(d.goods.sha).slice(0, 16)}…</div>
        </div>
      )}
      {d.goodsRefused && <p className="error small">{t('Goods arrived but did not check out ({why}), so they are not shown.', { why: String(d.goodsRefused).replace(/_/g, ' ') })}</p>}
      {!d.by && held && d.role === 'seller' && <GoodsForm d={d} />}
      {d.receipt && <div className="faint">🧾 {t('Receipt signed by the seller.')}</div>}
      <div className="row">
        {!d.by && d.role === 'seller' && d.state === 'asked' && <>
          <button className="btn small primary" onClick={run(() => market.acceptPurchase(d.ref))}>{t('Accept and sign')}</button>
          <button className="btn small" onClick={run(() => market.declinePurchase(d.ref))}>{t('Decline')}</button></>}
        {!d.by && d.role === 'buyer' && ['agreed', 'opened'].includes(d.state) &&
          <button className="btn small primary" onClick={run((sg) => market.payIn(d.ref, sg), d.state === 'agreed'
            ? [t('Open the escrow on the chain'), t('Pay {amount} AVER in', { amount: aver.fmt(p.price) })]
            : [t('Pay {amount} AVER in', { amount: aver.fmt(p.price) })])}>{t('Pay {amount} AVER into escrow', { amount: aver.fmt(p.price) })}</button>}
        {!d.by && held && d.role === 'buyer' && <button className="btn small primary" onClick={run((sg) => market.approve(d.ref, 'release', sg), [t('It arrived: release')])}>{t('It arrived: release')}</button>}
        {!d.by && held && d.role === 'buyer' && !c.disputed && !lockOver && <button className="btn small" onClick={run((sg) => market.dispute(d.ref, sg), [t('Dispute')])}>{t('Dispute')}</button>}
        {!d.by && held && d.role !== 'buyer' && <>
          <button className={`btn small ${c.release_by.length ? 'primary' : ''}`} onClick={run((sg) => market.approve(d.ref, 'release', sg), [t('Vote: release')])}>{t('Vote: release')}</button>
          <button className="btn small" onClick={run((sg) => market.approve(d.ref, 'refund', sg), [t('Vote: refund')])}>{t('Vote: refund')}</button></>}
        {!d.by && held && d.role === 'buyer' && c.disputed && <button className="btn small" onClick={run((sg) => market.approve(d.ref, 'refund', sg), [t('Vote: refund')])}>{t('Vote: refund')}</button>}
        {!d.by && held && ((!c.disputed && lockOver) || disputeOver) && <button className="btn small primary" onClick={run((sg) => market.settle(d.ref, sg), [t('Settle now')])}>{t('Settle now')}</button>}
        {!d.by && ['agreed', 'opened', 'paid'].includes(d.state) && d.role !== 'relay' && c?.state !== 'held' &&
          <button className="btn small" onClick={run((sg) => market.cancel(d.ref, sg), [t('Cancel')])}>{t('Cancel')}</button>}
        <button className="btn small" onClick={run(() => market.refresh(d.ref))}>{t('Check the chain')}</button>
      </div>
      {state && state !== '…' && <p className="error">{state}</p>}
      <div className="faint mono" style={{ fontSize: 11 }}>{d.ref}</div>
    </div>
  )
}


// -- My own agents (docs/AGENT_PEER_PROTOCOL.md §9) ---------------------------------------------------

const agentName = (id) => session.myPeerAgents().find((a) => a.id === id)?.name ?? '…'

function Waiting({ w }) {
  const [to, setTo] = useState([])
  const [state, setState] = useState(null)
  const run = (fn) => async () => { setState('…'); try { await fn(); setState(null) } catch (e) { setState(err(e)) } }
  return (
    <div className="card">
      <b>🤖 {agentName(w.agent)}</b>
      {w.kind === 'purchase'
        ? <div>{t('wants to buy {title} for {amount} {ring}, from its own account.', { title: w.title, amount: aver.fmt(w.price), ring: w.ring ?? 'AVER' })}</div>
        : <div>{t('offers {title} at {amount} {ring} each. Whom should it go to?', { title: w.title, amount: aver.fmt(w.price), ring: w.ring ?? 'AVER' })}</div>}
      {w.kind === 'offer' && <Contacts chosen={to} setChosen={setTo} />}
      <div className="row">
        <button className="btn small primary" disabled={w.kind === 'offer' && !to.length} onClick={run(() => market.decideWaiting(w.id, true, to))}>{w.kind === 'purchase' ? t('Let it buy') : t('Send it')}</button>
        <button className="btn small" onClick={run(() => market.decideWaiting(w.id, false))}>{t('Decline')}</button>
      </div>
      {state && state !== '…' && <p className="error">{state}</p>}
    </div>
  )
}

function MyAgents({ M }) {
  const agents = session.myPeerAgents()
  if (!agents.length) return null
  return (
    <>
      <div className="card inset" style={{ padding: 10 }}><b>{t('My agents')}</b>
        <p className="faint" style={{ margin: 0 }}>{t('An agent buys and sells through this phone, from its own account: you fund it and set its limits; only its own key signs its payments.')}</p></div>
      {agents.map((a) => <MyAgent key={a.id} a={a} M={M} />)}
    </>
  )
}

function MyAgent({ a }) {
  const st = market.agentSettings(a.id) ?? {}
  const online = !!session.agentMarketInfo(a.id)
  const [text, setText] = useState(null)
  const [chk, setChk] = useState(null)      // what this phone read in the transaction
  const [answer, setAnswer] = useState(null)
  const [v, setV] = useState({ fund: '', per: '', day: '', above: st.above && st.above !== '0' ? aver.fmt(st.above) : '' })
  const [state, setState] = useState(null)
  const plan = useRef({ steps: [], n: 0 })
  const signing = (txt, checked) => new Promise((resolve) => { plan.current.n++; setChk(checked ?? null); setText(txt); setAnswer(() => (ok) => { setText(null); resolve(ok) }) })
  const run = (fn, steps = [t('Sign')]) => async () => { plan.current = { steps, n: 0 }; setState('…'); try { setState((await fn()) ?? null) } catch (e) { setText(null); setState(e.message === 'cancelled' ? null : err(e)) } }
  const stepNow = () => ({ n: plan.current.n, of: plan.current.steps.length, what: plan.current.steps[plan.current.n - 1] ?? '' })
  if (text) return <div className="card"><Sign text={text} checked={chk} onAnswer={(ok) => answer(ok)} label={t('Sign')} step={stepNow()} /></div>
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}><b>🤖 {a.name}</b>
        <span className="faint">{online ? t('connected, a member') : t('not connected')}</span></div>
      {!st.account
        ? <button className="btn small primary" disabled={!online} onClick={run(async () => {
            await market.openAgentAccount(a.id, a.name)
            // The agent answers within seconds, or not at all (its grant has no market:* scope, say).
            setTimeout(() => { if (!market.agentSettings(a.id)?.account) setState(t('No answer from the agent. Its grant may not allow it to buy or sell (market:buy or market:sell).')) }, 20000)
          })}>{t('Open an AVER account for this agent')}</button>
        : <>
          <div className="faint mono" style={{ fontSize: 11 }}>{st.account}</div>
          <div className="row">
            <input className="field amount" placeholder="AVER" inputMode="decimal" value={v.fund} onChange={(e) => setV({ ...v, fund: e.target.value })} />
            <button className="btn small" disabled={!aver.toMicro(v.fund)} onClick={run(async () => { await market.fundAgent(a.id, aver.toMicro(v.fund), signing); return t('Funded.') }, [t('Send {amount} AVER to its account', { amount: v.fund })])}>{t('Fund its budget')}</button>
          </div>
          <div className="row">
            <input className="field amount" placeholder={t('per purchase')} inputMode="decimal" value={v.per} onChange={(e) => setV({ ...v, per: e.target.value })} />
            <input className="field amount" placeholder={t('per day')} inputMode="decimal" value={v.day} onChange={(e) => setV({ ...v, day: e.target.value })} />
            <button className="btn small" disabled={!aver.toMicro(v.per) || !aver.toMicro(v.day)}
                    onClick={() => {
                      // The token's rule: per purchase <= per day <= per period (30 days).
                      if (aver.toMicro(v.per) > aver.toMicro(v.day)) { setState(t('The limit per purchase can\'t be above the limit per day.')); return }
                      run(async () => { await aver.setLimits(st.participant, aver.toMicro(v.per), aver.toMicro(v.day), aver.toMicro(v.day) * 30, signing); return t('Limits set.') }, [t('Set its limits')])()
                    }}>{t('Set its limits')}</button>
          </div>
        </>}
      <label className="row faint">{t('Offers I receive:')}
        <select className="field" style={{ width: 'auto' }} value={st.forward ?? 'none'} onChange={(e) => market.setAgent(a.id, { forward: e.target.value })}>
          <option value="none">{t('keep them to myself')}</option><option value="all">{t('pass them all to it')}</option></select></label>
      <label className="row faint">{t('Ask me before it buys:')}
        <select className="field" style={{ width: 'auto' }} value={st.ask ?? 'always'} onChange={(e) => market.setAgent(a.id, { ask: e.target.value })}>
          <option value="always">{t('always')}</option><option value="above">{t('above an amount')}</option><option value="never">{t('never, within its limits')}</option></select>
        {st.ask === 'above' && <input className="field amount" placeholder="AVER" inputMode="decimal" value={v.above}
          onChange={(e) => { setV({ ...v, above: e.target.value }); const m = aver.toMicro(e.target.value); if (m !== null) market.setAgent(a.id, { above: String(m) }) }} />}</label>
      {market.witnessFor().map((w) => (
        <div key={w.issuer} className="faint">🛡 {t('This phone vouches for its operator\'s revocation feed (witness)')}{w.last?.at ? ` · ${new Date(w.last.at).toLocaleTimeString()}${w.last.error ? ` · ${w.last.error}` : ` · ${w.last.published}/${w.last.of}`}` : ''}</div>))}
      {market.agentNotes(a.id).length > 0 && <details><summary className="faint">{t('What this phone did with its market messages')}</summary>
        {market.agentNotes(a.id).map((n) => <div key={n.at + n.text} className="faint mono" style={{ fontSize: 11 }}>{new Date(n.at).toLocaleTimeString()} · {n.text}</div>)}</details>}
      {state && state !== '…' && <p className={[t('Funded.'), t('Limits set.')].includes(state) ? 'good' : 'error'}>{state}</p>}
    </div>
  )
}
