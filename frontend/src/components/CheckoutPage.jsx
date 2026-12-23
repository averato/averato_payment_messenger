// The payment page of merchant checkout (P-9): https://<city>/pay/<request id>.
// A shop sends its customer here, or shows this page's QR code at a till. It
// needs no account to view: it reads only what the customer sees (who asks,
// how much, what for, the items, the time left) from the public view of the
// request, and pays through the messenger's own payment link (/r/<id>), where
// the customer signs as for any payment request. When the payment is final it
// returns to the shop's success address; the shop itself learns it is paid
// from the signed webhook, never from this page.
import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import * as aver from '../lib/aver.js'
import { t } from '../lib/i18n.js'

const POLL_MS = 3000
// Only a shop's own https address (or localhost while it develops) is followed.
const safeUrl = (u) => (typeof u === 'string' && /^(https:\/\/|http:\/\/localhost(:\d+)?\/)/.test(u) ? u : null)
const withId = (u, id) => `${u}${u.includes('?') ? '&' : '?'}request_id=${encodeURIComponent(id)}`
const left = (until, now) => {
  const s = Math.max(0, Math.floor((Date.parse(until) - now) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export default function CheckoutPage({ id }) {
  const [r, setR] = useState(null)
  const [err, setErr] = useState(null)
  const [qr, setQr] = useState(null)
  const [now, setNow] = useState(Date.now())
  const here = `${window.location.origin}/pay/${id}`
  const phone = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

  useEffect(() => { QRCode.toDataURL(here, { margin: 1, width: 240 }).then(setQr).catch(() => {}) }, [here])
  useEffect(() => {
    let gone = false, timer = null
    const read = async () => {
      try {
        const res = await fetch(`/api/checkout/${id}`, { headers: { Accept: 'application/json' } })
        if (res.status === 404) { if (!gone) setErr('not_found'); return }
        if (!res.ok) throw new Error(String(res.status))
        const x = await res.json()
        if (gone) return
        setR(x); setErr(null)
        if (x.state === 'paid') {
          const back = safeUrl(x.success_url)
          if (back) timer = setTimeout(() => { window.location.href = withId(back, id) }, 1500)
          return
        }
        if (['expired', 'cancelled'].includes(x.state)) return
      } catch { if (!gone) setErr('offline') }
      if (!gone) timer = setTimeout(read, POLL_MS)
    }
    read()
    return () => { gone = true; clearTimeout(timer) }
  }, [id])
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i) }, [])

  const cancelUrl = safeUrl(r?.cancel_url)
  return (
    <div className="screen checkout">
      <div className="card center">
        <div className="faint">{t('Averato payment')}</div>
        {err === 'not_found' && <p className="error">{t('There is no such payment request.')}</p>}
        {!r && !err && <p className="faint">…</p>}
        {r && (
          <>
            <h2 style={{ margin: '4px 0' }}>{r.payee?.name}</h2>
            <div className="balance">{aver.fmt(String(r.amount))} <small>AVER</small></div>
            {r.purpose && <div>{r.purpose}</div>}
            {r.items?.length > 0 && (
              <ul className="faint" style={{ textAlign: 'left' }}>
                {r.items.map((x, i) => <li key={i}>{x.quantity ? `${x.quantity} × ` : ''}{x.name}</li>)}
              </ul>
            )}
            {r.state === 'paid' && <p className="good big">✓ {t('Paid')}{safeUrl(r.success_url) ? ` · ${t('back to the shop…')}` : ''}</p>}
            {r.state === 'expired' && <p className="error">{t('This payment request has expired. Ask the shop for a new one.')}</p>}
            {r.state === 'cancelled' && <p className="error">{t('The shop has withdrawn this payment request.')}</p>}
            {['open', 'paying'].includes(r.state) && (
              <>
                {r.state === 'paying' && <p className="faint">{t('Being paid…')}</p>}
                {r.expires_at && <div className="faint small">{t('Time left: {t}', { t: left(r.expires_at, now) })}</div>}
                {/* The same tab: a new one lost the payment on phones (found in testing); Back returns to this page, which then shows it paid. */}
                <a className="btn primary" href={`/r/${id}`}>
                  ◈ {t('Pay with Averato Messenger')}
                </a>
                {!phone && qr && (
                  <>
                    <p className="faint small">{t('Or scan this with the phone that has your Averato Messenger:')}</p>
                    <img src={qr} alt="" className="qr" />
                  </>
                )}
                {r.short_code && <div className="faint">{t('Code')}: <b className="mono big">{r.short_code}</b></div>}
              </>
            )}
            {cancelUrl && r.state !== 'paid' && <a className="btn ghost" href={cancelUrl}>← {t('Back to the shop')}</a>}
          </>
        )}
        {err === 'offline' && r && <p className="faint small">{t('Reconnecting…')}</p>}
        <p className="faint small">{t('The shop is told it is paid by Averato itself, not by this page. No fee.')}</p>
      </div>
    </div>
  )
}
