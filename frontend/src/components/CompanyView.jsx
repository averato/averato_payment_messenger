// A company the person is a member of (P-9): its owner, operator or viewer.
// Operators and owners run the TILL: an amount and a note become a payment
// request to the company, shown as the payment page's QR code and the short
// code, until "Paid ✓". Owners also manage MERCHANT KEYS (each shown once),
// WEBHOOKS (the secret shown once) and MEMBERS. None of this moves the
// company's AVER: that is signed by the company's own wallet.
import { refusal } from '../lib/refusals.js'
import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import * as aver from '../lib/aver.js'
import { t, fmtWhen } from '../lib/i18n.js'
import Sign from './Sign.jsx'

const ROLES = () => ({ owner: t('owner'), operator: t('operator'), viewer: t('viewer') })
const listOf = (r, ...keys) => (Array.isArray(r) ? r : keys.map((k) => r?.[k]).find(Array.isArray) ?? [])
const why = (e) => refusal(e)   // a known refusal in words (lib/refusals.js), otherwise its code
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export default function CompanyView({ onBack }) {
  const [list, setList] = useState(null)
  const [co, setCo] = useState(null)
  const [part, setPart] = useState('till')
  const [err, setErr] = useState(null)
  useEffect(() => { aver.myCompanies().then(setList).catch((e) => { setList([]); setErr(why(e)) }) }, [])
  const owner = co?.role === 'owner', till = ['owner', 'operator'].includes(co?.role)
  return (
    <div className="screen">
      <div className="row" style={{ padding: '0 4px' }}>
        <button className="btn small" onClick={co ? () => setCo(null) : onBack}>← {t('Back')}</button>
        <b className="grow" style={{ textAlign: 'center' }}>🏪 {co ? co.name : t('My companies')}</b>
      </div>
      {err && <div className="card"><p className="error">{err}</p></div>}
      {!co && (
        <div className="card">
          {list === null && <p className="faint">…</p>}
          {list?.length === 0 && !err && <p className="hint">{t('You are not a member of any company.')}</p>}
          {list?.map((c) => (
            <div key={c.participant_id} className="row line">
              <span className="grow" role="button" style={{ cursor: 'pointer' }} onClick={() => { setCo(c); setPart(['owner', 'operator'].includes(c.role) ? 'till' : 'members') }}>{c.name}<span className="faint"> · {ROLES()[c.role] ?? c.role}{c.verified === false ? ` · ${t('Not verified yet')}` : ''}</span></span>
              <button className="btn small" onClick={() => { setCo(c); setPart(['owner', 'operator'].includes(c.role) ? 'till' : 'members') }}>{t('Open')}</button>
            </div>
          ))}
        </div>
      )}
      {!co && <OpenCompany onOpened={(c) => { setList((l) => [...(l ?? []), { ...c, role: 'owner' }]) }} />}
      {co && (
        <>
          {co.verified === false && <div className="card"><p className="warn-text small">{t('Not verified yet: Averato checks a new company before it is shown as verified.')}</p></div>}
          <div className="row" style={{ flexWrap: 'wrap', padding: '0 4px' }}>
            {till && <button className={`btn small${part === 'till' ? ' primary' : ''}`} onClick={() => setPart('till')}>{t('Till')}</button>}
            {owner && <button className={`btn small${part === 'keys' ? ' primary' : ''}`} onClick={() => setPart('keys')}>{t('Merchant keys')}</button>}
            {owner && <button className={`btn small${part === 'hooks' ? ' primary' : ''}`} onClick={() => setPart('hooks')}>{t('Webhooks')}</button>}
            <button className={`btn small${part === 'members' ? ' primary' : ''}`} onClick={() => setPart('members')}>{t('Members')}</button>
            {till && <button className={`btn small${part === 'sign' ? ' primary' : ''}`} onClick={() => setPart('sign')}>{t('To sign')}</button>}
            {till && <button className={`btn small${part === 'refunds' ? ' primary' : ''}`} onClick={() => setPart('refunds')}>{t('Refunds')}</button>}
            {till && <button className={`btn small${part === 'payroll' ? ' primary' : ''}`} onClick={() => setPart('payroll')}>{t('Payroll')}</button>}
          </div>
          {part === 'till' && till && <Till co={co} />}
          {part === 'keys' && owner && <Keys co={co} />}
          {part === 'hooks' && owner && <Hooks co={co} />}
          {part === 'members' && <Members co={co} owner={owner} />}
          {part === 'members' && owner && <Signers co={co} />}
          {part === 'sign' && till && <ToSign co={co} />}
          {part === 'refunds' && till && <Refunds co={co} />}
          {part === 'payroll' && till && <Payroll co={co} />}
        </>
      )}
    </div>
  )
}

// The till: an amount and a note; the payment page's QR code (a phone camera
// or the messenger's scanner both take it) and the short code; then "Paid ✓".
function Till({ co }) {
  const [f, setF] = useState({ amount: '', purpose: '' })
  const [req, setReq] = useState(null)
  const [qr, setQr] = useState(null)
  const [err, setErr] = useState(null)
  const done = req && ['paid', 'cancelled', 'expired'].includes(req.state)
  useEffect(() => {
    if (!req || done) return undefined
    const i = setInterval(() => aver.tillRead(co.participant_id, req.request_id).then(setReq).catch(() => {}), 2000)
    return () => clearInterval(i)
  }, [req, done, co.participant_id])
  const ask = async (e) => {
    e.preventDefault(); setErr(null)
    try {
      const r = await aver.tillRequest(co.participant_id, aver.toMicro(f.amount), f.purpose)
      setReq(r)
      setQr(await QRCode.toDataURL(`${window.location.origin}/pay/${r.request_id}`, { margin: 1, width: 280 }))
    } catch (x) { setErr(why(x)) }
  }
  if (req) {
    return (
      <div className="card center">
        <div className="faint">{co.name}</div>
        <div className="balance">{aver.fmt(req.amount)} <small>AVER</small></div>
        {req.purpose && <div className="faint">{req.purpose}</div>}
        {req.state === 'paid' ? <p className="good big">✓ {t('Paid.')}</p> : !done && (
          <>
            {qr && <img src={qr} alt="" className="qr" data-request-id={req.request_id} />}
            <div className="faint">{t('Code')}: <b className="mono big">{req.short_code}</b></div>
            <div className="faint">{req.state === 'paying' ? t('Being paid…') : t('Waiting for the payment…')}</div>
          </>
        )}
        {['cancelled', 'expired'].includes(req.state) && <p className="faint">{t(req.state)}</p>}
        <div className="row" style={{ justifyContent: 'center' }}>
          {req.state === 'open' && <button className="btn ghost" onClick={() => aver.tillCancel(co.participant_id, req.request_id).then(setReq).catch((x) => setErr(why(x)))}>{t('Withdraw')}</button>}
          {done && <button className="btn primary" onClick={() => { setReq(null); setQr(null); setF({ amount: '', purpose: '' }) }}>{t('Next sale')}</button>}
        </div>
        {err && <p className="error">{err}</p>}
      </div>
    )
  }
  return (
    <form className="card" onSubmit={ask}>
      <h3>{t('Till')}</h3>
      <div className="row">
        <input className="field amount" inputMode="decimal" placeholder="AVER" value={f.amount} aria-label={t('Amount in AVER')}
               onChange={(e) => setF({ ...f, amount: e.target.value })} />
        <input className="field" style={{ flex: 1 }} maxLength={200} placeholder={t('What for')} aria-label={t('What for')}
               value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} />
      </div>
      <button className="btn primary" disabled={!aver.toMicro(f.amount)}>{t('Show the QR code')}</button>
      {err && <p className="error">{err}</p>}
    </form>
  )
}

// A secret shown once: with a copy button, and gone when the screen closes.
function ShownOnce({ label, value, onDone }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="card">
      <p className="warn-text">{t('{what}: shown only now. Copy it to the shop\'s server; it cannot be shown again.', { what: label })}</p>
      <div className="mono" style={{ wordBreak: 'break-all' }}>{value}</div>
      <div className="row">
        <button className="btn small" onClick={() => navigator.clipboard?.writeText(value).then(() => setCopied(true)).catch(() => {})}>{copied ? t('Copied') : t('Copy')}</button>
        <button className="btn small primary" onClick={onDone}>{t('Done')}</button>
      </div>
    </div>
  )
}

function Keys({ co }) {
  const [keys, setKeys] = useState(null)
  const [label, setLabel] = useState('')
  const [fresh, setFresh] = useState(null)
  const [err, setErr] = useState(null)
  const [tick, setTick] = useState(0)
  useEffect(() => { aver.merchantKeys(co.participant_id).then((r) => setKeys(listOf(r, 'keys'))).catch((e) => { setKeys([]); setErr(why(e)) }) }, [co.participant_id, tick])
  const create = async (e) => {
    e.preventDefault(); setErr(null)
    try { const r = await aver.createMerchantKey(co.participant_id, label.trim()); setFresh(r.key); setLabel(''); setTick((x) => x + 1) } catch (x) { setErr(why(x)) }
  }
  if (fresh) return <ShownOnce label={t('The merchant key')} value={fresh} onDone={() => setFresh(null)} />
  return (
    <div className="card">
      <p className="faint small">{t('A key lets one shop or till ask for payments to this company, read them and be told when they are paid. It cannot move money. One key per place, so one can be revoked alone.')}</p>
      <form className="row" onSubmit={create}>
        <input className="field grow" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('Where it is used, e.g. Web shop')} aria-label={t('Where the key is used')} />
        <button className="btn small primary" disabled={!label.trim()}>{t('New key')}</button>
      </form>
      {keys === null && <p className="faint">…</p>}
      {keys?.map((k) => (
        <div key={k.key_id} className="row line">
          <div className="grow">{k.label} <span className="mono faint">{k.hint}</span>
            <div className="faint small">{k.revoked_at ? t('revoked {when}', { when: fmtWhen(k.revoked_at) }) : k.last_used_at ? t('last used {when}', { when: fmtWhen(k.last_used_at) }) : t('not used yet')}</div></div>
          {!k.revoked_at && <button className="btn small" onClick={() => aver.revokeMerchantKey(co.participant_id, k.key_id).then(() => setTick((x) => x + 1)).catch((x) => setErr(why(x)))}>{t('Revoke')}</button>}
        </div>
      ))}
      {err && <p className="error">{err}</p>}
    </div>
  )
}

function Hooks({ co }) {
  const [subs, setSubs] = useState(null)
  const [url, setUrl] = useState('')
  const [fresh, setFresh] = useState(null)
  const [err, setErr] = useState(null)
  const [tick, setTick] = useState(0)
  useEffect(() => { aver.webhooks(co.participant_id).then((r) => setSubs(listOf(r, 'subscriptions', 'webhooks'))).catch((e) => { setSubs([]); setErr(why(e)) }) }, [co.participant_id, tick])
  const add = async (e) => {
    e.preventDefault(); setErr(null)
    if (!/^https:\/\//.test(url.trim())) return setErr(t('The address must start with https://'))
    try { const r = await aver.addWebhook(co.participant_id, url.trim()); setFresh(r.secret); setUrl(''); setTick((x) => x + 1) } catch (x) { setErr(why(x)) }
  }
  if (fresh) return <ShownOnce label={t('The webhook secret')} value={fresh} onDone={() => setFresh(null)} />
  return (
    <div className="card">
      <p className="faint small">{t('Your shop\'s server is told here when a payment to this company is final, signed with a secret only it knows.')}</p>
      <form className="row" onSubmit={add}>
        <input className="field grow" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://shop.example/averato" aria-label={t('The shop server\'s address')} />
        <button className="btn small primary" disabled={!url.trim()}>{t('Add')}</button>
      </form>
      {subs === null && <p className="faint">…</p>}
      {subs?.length === 0 && <p className="hint">{t('No webhooks yet.')}</p>}
      {subs?.map((w) => (
        <div key={w.subscription_id} className="row line">
          <div className="grow mono small" style={{ wordBreak: 'break-all' }}>{w.url}{w.active === false ? <span className="faint"> · {t('off')}</span> : null}</div>
          {w.active !== false && <button className="btn small" onClick={() => aver.rotateWebhook(co.participant_id, w.subscription_id).then((r) => setFresh(r.secret)).catch((x) => setErr(why(x)))}>{t('New secret')}</button>}
          {w.active !== false && <button className="btn small" onClick={() => aver.removeWebhook(co.participant_id, w.subscription_id).then(() => setTick((x) => x + 1)).catch((x) => setErr(why(x)))}>{t('Remove')}</button>}
        </div>
      ))}
      {err && <p className="error">{err}</p>}
    </div>
  )
}

function Members({ co, owner }) {
  const [list, setList] = useState(null)
  const [who, setWho] = useState('')
  const [role, setRole] = useState('operator')
  const [err, setErr] = useState(null)
  const [tick, setTick] = useState(0)
  useEffect(() => { aver.members(co.participant_id).then((r) => setList(listOf(r, 'members'))).catch((e) => { setList([]); setErr(why(e)) }) }, [co.participant_id, tick])
  const add = async (e) => {
    e.preventDefault(); setErr(null)
    if (!UUID.test(who.trim())) return setErr(t('That is not an AVER id.'))
    try { await aver.addMember(co.participant_id, who.trim(), role); setWho(''); setTick((x) => x + 1) } catch (x) { setErr(why(x)) }
  }
  return (
    <div className="card">
      {list === null && <p className="faint">…</p>}
      {list?.map((m) => (
        <div key={m.person_id} className="row line">
          <span className="grow">{m.name ?? m.person_id}<span className="faint"> · {ROLES()[m.role] ?? m.role}</span></span>
          {owner && <button className="btn small" onClick={() => aver.removeMember(co.participant_id, m.person_id).then(() => setTick((x) => x + 1)).catch((x) => setErr(why(x)))}>{t('Remove')}</button>}
        </div>
      ))}
      {owner && (
        <form className="row" onSubmit={add}>
          <input className="field grow mono" value={who} onChange={(e) => setWho(e.target.value)} placeholder={t('Their AVER id')} aria-label={t('The new member\'s AVER id')} />
          <select className="field" value={role} onChange={(e) => setRole(e.target.value)} aria-label={t('Role')}>
            {Object.entries(ROLES()).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button className="btn small primary" disabled={!who.trim()}>{t('Add')}</button>
        </form>
      )}
      {err && <p className="error">{err}</p>}
    </div>
  )
}

// The company's signers (FirmAuth): which members sign for it, and how many
// must (2 of 3 suggested: the owner, an operator, a backup person). Changing
// them is itself signed by the company's current signers.
function Signers({ co }) {
  const [members, setMembers] = useState([])
  const [picked, setPicked] = useState([])
  const [need, setNeed] = useState(1)
  const [text, setText] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [msg, setMsg] = useState(null)
  useEffect(() => { aver.members(co.participant_id).then((r) => setMembers(listOf(r, 'members').filter((m) => ['owner', 'operator'].includes(m.role)))).catch(() => {}) }, [co.participant_id])
  const [chk, setChk] = useState(null)
  const signing = (shown, checked) => new Promise((resolve) => { setChk(checked ?? null); setText(shown); setAnswer(() => (ok) => { setText(null); resolve(ok) }) })
  const save = async () => {
    setMsg(null)
    try {
      const r = await aver.setFirmSigners(co.participant_id, picked, need, signing)
      setMsg(r?.waiting_for_others ? t('Signed. It waits for the other signers.') : t('Saved.'))
    } catch (e) { if (e.message !== 'cancelled') setMsg(why(e)) }
  }
  if (text) return <div className="card"><Sign text={text} checked={chk} label={t('Sign')} onAnswer={(ok) => answer(ok)} /></div>
  return (
    <div className="card">
      <h3>{t('Who signs for the company')}</h3>
      <p className="faint small">{t('Each payment of the company then needs this many of these members to sign, each on their own phone. 2 of 3 means no one alone can move the company\'s money, and one lost phone stops nothing.')}</p>
      {members.map((m) => (
        <label key={m.person_id} className="row">
          <input type="checkbox" checked={picked.includes(m.person_id)} onChange={() => setPicked(picked.includes(m.person_id) ? picked.filter((x) => x !== m.person_id) : [...picked, m.person_id])} />
          <span className="grow">{m.name ?? m.person_id}<span className="faint"> · {ROLES()[m.role] ?? m.role}</span></span>
        </label>
      ))}
      <div className="row">
        <span className="grow">{t('How many must sign')}</span>
        <select className="field" value={need} onChange={(e) => setNeed(Number(e.target.value))} aria-label={t('How many must sign')}>
          {Array.from({ length: Math.max(1, picked.length) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </div>
      <button className="btn small primary" disabled={!picked.length || need > picked.length} onClick={save}>{t('Save')}</button>
      {msg && <p className="faint">{msg}</p>}
    </div>
  )
}

// The company's payments waiting for its signers: each member reads exactly
// what it does (from the transaction itself) and adds their signature.
function ToSign({ co }) {
  const [items, setItems] = useState(null)
  const [tick, setTick] = useState(0)
  const [text, setText] = useState(null)
  const [chk, setChk] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [msg, setMsg] = useState(null)
  useEffect(() => {
    aver.companyActivity(co.participant_id).then((r) => setItems((r?.items ?? []).filter((i) => i.state === 'awaiting_signature'))).catch((e) => { setItems([]); setMsg(why(e)) })
  }, [co.participant_id, tick])
  const signing = (shown, checked) => new Promise((resolve) => { setChk(checked ?? null); setText(shown); setAnswer(() => (ok) => { setText(null); resolve(ok) }) })
  const sign = async (i) => {
    setMsg(null)
    try {
      const r = await aver.signWaiting(co.participant_id, i.operation_id, signing)
      setMsg(r?.waiting_for_others ? t('Signed. It waits for the other signers.') : t('Signed: it is done.'))
      setTick((x) => x + 1)
    } catch (e) { if (e.message !== 'cancelled') setMsg(why(e)) }
  }
  if (text) return <div className="card"><Sign text={text} checked={chk} onAnswer={(ok) => answer(ok)} /></div>
  return (
    <div className="card">
      {items === null && <p className="faint">…</p>}
      {items?.length === 0 && <p className="hint">{t('Nothing waits for your signature.')}</p>}
      {items?.map((i) => (
        <div key={i.operation_id} className="row line">
          <div className="grow">{t(i.title)}{i.counterparty?.name ? ` · ${i.counterparty.name}` : ''}<div className="faint small">{fmtWhen(i.at)}</div></div>
          <b>{aver.fmt(i.amount)} {i.unit}</b>
          <button className="btn small primary" onClick={() => sign(i)}>{t('Read and sign')}</button>
        </div>
      ))}
      {msg && <p className="faint">{msg}</p>}
    </div>
  )
}

// Opening a company (P-10): its legal name and EIK; the person becomes its
// owner, and the company's account is signed by the person's own wallet until
// they name its signers (Members → Who signs for the company).
function OpenCompany({ onOpened }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [eik, setEik] = useState('')
  const [address, setAddress] = useState('')
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const eikOk = !eik || /^(\d{9}|\d{13})$/.test(eik.trim())
  if (!open) return <div className="card"><button className="btn" onClick={() => setOpen(true)}>＋ {t('Open a company')}</button></div>
  const go = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null)
    try { const c = await aver.openCompany(name.trim(), eik.trim(), address.trim()); onOpened?.(c); setOpen(false); setName(''); setEik(''); setAddress('') }
    catch (x) { setErr(why(x)) }
    finally { setBusy(false) }
  }
  return (
    <form className="card" onSubmit={go}>
      <h3>{t('Open a company')}</h3>
      <p className="faint small">{t('You become its owner. Its account answers to your wallet until you name more signers; you can add members, a till and keys for a web shop.')}</p>
      <input className="field" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Its legal name, e.g. Ivanov Trade EOOD')} aria-label={t('The company\'s legal name')} />
      <input className="field mono" inputMode="numeric" maxLength={13} value={eik} onChange={(e) => setEik(e.target.value.replace(/\D/g, ''))} placeholder={t('EIK (9 or 13 digits), if it has one')} aria-label={t('EIK')} />
      <input className="field" maxLength={200} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={t('Its registered address (optional)')} aria-label={t('The company\'s address')} />
      {!eikOk && <p className="error small">{t('An EIK has 9 or 13 digits.')}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy || name.trim().length < 3 || !eikOk}>{busy ? '…' : t('Open it')}</button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>{t('Cancel')}</button>
      </div>
      {err && <p className="error">{err}</p>}
    </form>
  )
}

// Refunds (owner and operators): find a paid request (the company's list where
// the Ledger gives it, or its 6-character code or id from the receipt), refund
// all or part of it with a reason, and sign: the company's wallet signs, so the
// owner's own phone (a company opened here) or its signers in turn. What was
// already refunded is shown, and no more than the rest is offered.
function Refunds({ co }) {
  const [list, setList] = useState(null)
  const [ref, setRef] = useState('')
  const [req, setReq] = useState(null)
  const [err, setErr] = useState(null)
  useEffect(() => { aver.companyRequests(co.participant_id).then(setList).catch(() => setList(null)) }, [co.participant_id])
  const find = async (e) => {
    e?.preventDefault(); setErr(null); setReq(null)
    // The code lookup and the list name the request's id differently (id / request_id).
    try { const r = await aver.companyRequest(co.participant_id, ref.trim()); setReq({ ...r, request_id: r.request_id ?? r.id }) } catch (x) { setErr(x.status === 404 ? t('No such payment of this company.') : why(x)) }
  }
  if (req) return <RefundOne co={co} req={req} onBack={() => setReq(null)} />
  return (
    <div className="card">
      <h3>{t('Refunds')}</h3>
      <p className="faint small">{t('A refund goes back to whoever paid, from the company\'s account; the company never learns who that was. Find the payment by the code on the receipt.')}</p>
      <form className="row" onSubmit={find}>
        <input className="field grow mono" value={ref} onChange={(e) => setRef(e.target.value.trim())} placeholder={t('Code (6 characters) or payment id')} aria-label={t('The payment\'s code or id')} />
        <button className="btn small primary" disabled={!ref}>{t('Find')}</button>
      </form>
      {err && <p className="error small">{err}</p>}
      {list?.length > 0 && (
        <>
          <div className="faint small" style={{ marginTop: 8 }}>{t('Paid recently')}</div>
          {list.map((r) => (
            <div key={r.request_id} className="row line">
              <div className="grow">{r.purpose ?? r.short_code}<div className="faint small">{r.short_code}{r.ref ? ` · ${r.ref}` : ''}{r.paid_at ? ` · ${fmtWhen(r.paid_at)}` : ''}
                {BigInt(r.refunded ?? '0') > 0n ? ` · ${t('refunded {a} of {b}', { a: aver.fmt(String(r.refunded)), b: aver.fmt(String(r.amount)) })}` : ''}</div></div>
              <b>{aver.fmt(String(r.amount))} AVER</b>
              {BigInt(r.refunded ?? '0') < BigInt(r.amount ?? '0') && <button className="btn small" onClick={() => setReq({ ...r, request_id: r.request_id ?? r.id })}>{t('Refund')}</button>}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

function RefundOne({ co, req, onBack }) {
  const paid = BigInt(req.amount ?? '0')
  const done = BigInt(req.refunded ?? '0')
  const left = paid > done ? paid - done : 0n
  const [all, setAll] = useState(true)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  // A fresh key per attempt; the same key only to retry an answer that was
  // lost on the way (the Ledger then returns that same refund, never a second).
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [text, setText] = useState(null)
  const [chk, setChk] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const micro = all ? left : BigInt(aver.toMicro(amount) ?? 0)
  const ok = req.state === 'paid' && micro > 0n && micro <= left && reason.trim().length > 0
  const signing = (shown, checked) => new Promise((resolve) => { setChk(checked ?? null); setText(shown); setAnswer(() => (y) => { setText(null); resolve(y) }) })
  const go = async () => {
    setBusy(true); setMsg(null)
    try {
      const r = await aver.refund(co.participant_id, req.request_id, key, all ? 'full' : micro, reason.trim(), signing)
      setMsg(r?.not_my_signature
        ? t('Prepared. The company\'s account is signed by its signers, and this phone is not one of them: it waits for them (operation {id}).', { id: r.operation_id })
        : r?.waiting_for_others ? t('Signed. It waits for the company\'s other signers (under "To sign").')
          : t('Refunded: {amount} AVER go back to whoever paid.', { amount: aver.fmt(String(micro)) }))
      setKey(crypto.randomUUID())
    } catch (e) {
      if (e.message !== 'cancelled') setMsg(why(e))
      if (e.code !== 'offline') setKey(crypto.randomUUID())       // keep the key only to retry a lost answer
    }
    finally { setBusy(false) }
  }
  if (text) return <div className="card"><Sign text={text} checked={chk} onAnswer={(y) => answer(y)} /></div>
  return (
    <div className="card">
      <button className="btn small" onClick={onBack}>← {t('Back')}</button>
      <h3>{req.purpose ?? req.short_code}</h3>
      <div className="faint small">{req.short_code}{req.ref ? ` · ${req.ref}` : ''}{req.paid_at ? ` · ${fmtWhen(req.paid_at)}` : ''} · {req.state}</div>
      <div className="row"><span className="grow">{t('Paid')}</span><b>{aver.fmt(String(paid))} AVER</b></div>
      {done > 0n && <div className="row"><span className="grow">{t('Refunded already')}</span><b>{aver.fmt(String(done))} AVER</b></div>}
      {req.state !== 'paid'
        ? <p className="faint">{t('Only a paid payment can be refunded.')}</p>
        : left === 0n ? <p className="faint">{t('All of it has been refunded.')}</p> : (
          <>
            <label className="row"><input type="radio" checked={all} onChange={() => setAll(true)} /> <span>{t('All that is left: {amount} AVER', { amount: aver.fmt(String(left)) })}</span></label>
            <label className="row"><input type="radio" checked={!all} onChange={() => setAll(false)} /> <span>{t('Part of it')}</span>
              {!all && <input className="field amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label={t('How much to refund')} placeholder="AVER" />}</label>
            <input className="field" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('Why, e.g. Returned goods')} aria-label={t('Reason for the refund')} />
            {!all && micro > left && <p className="error small">{t('At most {amount} AVER can still be refunded.', { amount: aver.fmt(String(left)) })}</p>}
            <button className="btn primary" disabled={!ok || busy} onClick={go}>{busy ? '…' : t('Refund {amount} AVER', { amount: aver.fmt(String(micro)) })}</button>
          </>
        )}
      {msg && <p className="faint">{msg}</p>}
    </div>
  )
}

// Recurring payroll (owner and operators): saved payrolls with their day of the
// month and total; the runs that are due, approved with the company's signature
// (the list) and then funded (the money), or skipped this month.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
function Payroll({ co }) {
  const [list, setList] = useState(null)
  const [runs, setRuns] = useState([])
  const [making, setMaking] = useState(false)
  const [tick, setTick] = useState(0)
  const [text, setText] = useState(null)
  const [chk, setChk] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(null)
  useEffect(() => {
    aver.payrolls(co.participant_id).then(setList).catch((e) => { setList([]); setMsg(why(e)) })
    aver.payrollRuns(co.participant_id).then(setRuns).catch(() => {})
  }, [co.participant_id, tick])
  const signing = (shown, checked) => new Promise((resolve) => { setChk(checked ?? null); setText(shown); setAnswer(() => (y) => { setText(null); resolve(y) }) })
  const approve = async (r) => {
    setBusy(r.run_id); setMsg(null)
    try {
      const a = await aver.approveRun(co.participant_id, r.run_id, signing)
      const batch = a?.batch_id ?? r.batch_id
      if (a?.waiting_for_others) { setMsg(t('Signed. It waits for the company\'s other signers (under "To sign").')); return }
      // The funding comes once the list is on the chain: wait for it, then sign the money.
      for (let i = 0; i < 20; i++) {
        const b = await aver.companyBatch(co.participant_id, batch).catch(() => null)
        if (b?.state === 'prepared' || b?.fund_op) break
        await new Promise((ok) => setTimeout(ok, 3000))
      }
      const f = await aver.fundCompanyBatch(co.participant_id, batch, signing)
      setMsg(f?.waiting_for_others ? t('Signed. It waits for the company\'s other signers (under "To sign").') : t('Approved and funded: everyone on the payroll is paid together.'))
    } catch (e) { if (e.message !== 'cancelled') setMsg(why(e)) }
    finally { setBusy(null); setTick((x) => x + 1) }
  }
  const fundOnly = async (r) => {
    setBusy(r.run_id); setMsg(null)
    try {
      const f = await aver.fundCompanyBatch(co.participant_id, r.batch_id, signing)
      setMsg(f?.waiting_for_others ? t('Signed. It waits for the company\'s other signers (under "To sign").') : t('Approved and funded: everyone on the payroll is paid together.'))
    } catch (e) { if (e.message !== 'cancelled') setMsg(why(e)) }
    finally { setBusy(null); setTick((x) => x + 1) }
  }
  if (text) return <div className="card"><Sign text={text} checked={chk} onAnswer={(y) => answer(y)} /></div>
  // Due, or approved with its money still to sign (the list signed, the funding not yet).
  const due = runs.filter((r) => r.state === 'due' || (r.state === 'approved' && !['paid', 'funded', 'cancelled'].includes(r.batch_state)))
  return (
    <>
      {due.length > 0 && (
        <div className="card">
          <h3>{t('Due now')}</h3>
          {due.map((r) => (
            <div key={r.run_id} className="row line">
              <div className="grow">{r.name}<div className="faint small">{r.month}</div></div>
              {r.state === 'due'
                ? <button className="btn small primary" disabled={!!busy} onClick={() => approve(r)}>{busy === r.run_id ? '…' : t('Approve and pay')}</button>
                : <button className="btn small primary" disabled={!!busy} onClick={() => fundOnly(r)}>{busy === r.run_id ? '…' : t('Sign the payment')}</button>}
              {r.state === 'due' && <button className="btn small" disabled={!!busy} onClick={() => aver.skipRun(co.participant_id, r.run_id).then(() => setTick((x) => x + 1)).catch((e) => setMsg(why(e)))}>{t('Skip this month')}</button>}
            </div>
          ))}
        </div>
      )}
      <div className="card">
        <h3>{t('Payroll')}</h3>
        <p className="faint small">{t('Saved once; on its day each month a run is due here. Nothing is paid until the company approves it with its signature, and everyone is paid together.')}</p>
        {list === null && <p className="faint">…</p>}
        {list?.map((p) => (
          <div key={p.schedule_id} className="row line">
            <div className="grow">{p.name}<div className="faint small">{t('day {d} of each month', { d: p.day_of_month })} · {((p.payees ?? p.items?.length ?? 0) === 1 ? t('1 payee') : t('{n} payees', { n: p.payees ?? p.items?.length ?? 0 }))}{p.total ? ` · ${aver.fmt(String(p.total))} AVER` : ''}{p.active === false ? ` · ${t('paused')}` : ''}</div></div>
            <button className="btn small" onClick={() => aver.updatePayroll(co.participant_id, p.schedule_id, { active: p.active === false }).then(() => setTick((x) => x + 1)).catch((e) => setMsg(why(e)))}>{p.active === false ? t('Resume') : t('Pause')}</button>
          </div>
        ))}
        {!making && <button className="btn small" onClick={() => setMaking(true)}>＋ {t('New payroll')}</button>}
        {msg && <p className="faint">{msg}</p>}
      </div>
      {making && <NewPayroll co={co} onDone={() => { setMaking(false); setTick((x) => x + 1) }} onCancel={() => setMaking(false)} />}
      {runs.filter((r) => !due.includes(r)).length > 0 && (
        <div className="card">
          <div className="faint small">{t('Earlier runs')}</div>
          {runs.filter((r) => !due.includes(r)).map((r) => <div key={r.run_id} className="faint small">{r.month} · {r.name} · {r.state}</div>)}
        </div>
      )}
    </>
  )
}

function NewPayroll({ co, onDone, onCancel }) {
  const [name, setName] = useState('')
  const [day, setDay] = useState(25)
  const [rows, setRows] = useState([{ id: '', amount: '' }])
  const [err, setErr] = useState(null)
  const items = rows.map((r) => ({ participant_id: r.id.trim(), amount: aver.toMicro(r.amount) }))
  const ok = name.trim() && items.length > 0 && items.every((x) => UUID_RE.test(x.participant_id) && x.amount > 0)
  const save = async (e) => {
    e.preventDefault(); setErr(null)
    try { await aver.savePayroll(co.participant_id, name.trim(), day, items); onDone() } catch (x) { setErr(why(x)) }
  }
  return (
    <form className="card" onSubmit={save}>
      <h3>{t('New payroll')}</h3>
      <input className="field" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Its name, e.g. Wages')} aria-label={t('The payroll\'s name')} />
      <div className="row">
        <span className="grow">{t('Day of the month')}</span>
        <select className="field" value={day} onChange={(e) => setDay(Number(e.target.value))} aria-label={t('Day of the month')}>
          {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </div>
      {rows.map((r, i) => (
        <div key={i} className="row">
          <input className="field grow mono" value={r.id} onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, id: e.target.value } : x)))} placeholder={t('Their AVER id')} aria-label={t('Payee {n}', { n: i + 1 })} />
          <input className="field amount" inputMode="decimal" value={r.amount} onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, amount: e.target.value } : x)))} placeholder="AVER" aria-label={t('Amount for payee {n}', { n: i + 1 })} />
          {rows.length > 1 && <button type="button" className="btn small" onClick={() => setRows(rows.filter((_, k) => k !== i))}>✕</button>}
        </div>
      ))}
      <button type="button" className="btn small" disabled={rows.length >= 100} onClick={() => setRows([...rows, { id: '', amount: '' }])}>＋ {t('Add a payee')}</button>
      <div className="row">
        <button className="btn primary" disabled={!ok}>{t('Save')}</button>
        <button type="button" className="btn" onClick={onCancel}>{t('Cancel')}</button>
      </div>
      {err && <p className="error">{err}</p>}
    </form>
  )
}
