import { useEffect, useState } from 'react'
import { t } from '../lib/i18n.js'

// A PIN pad (6–12 digits), with the keyboard too.
export default function PinPad({ title, okLabel, onPin, busy, message, bad }) {
  const [digits, setDigits] = useState('')
  const press = (d) => { if (!busy) setDigits((x) => (x.length < 12 ? x + d : x)) }
  const back = () => { if (!busy) setDigits((x) => x.slice(0, -1)) }
  const ok = () => { if (digits.length >= 6 && !busy) { const d = digits; setDigits(''); onPin(d) } }
  useEffect(() => {
    const onKey = (e) => {
      if (/^[0-9]$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') back()
      else if (e.key === 'Enter') ok()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return (
    <div className="pin">
      <div className="pin__title">{title}</div>
      <div className="pin__dots">{digits ? '●'.repeat(digits.length) : <span className="faint">••••••</span>}</div>
      {message && <div className={`pin__msg ${bad ? 'bad' : ''}`}>{message}</div>}
      <div className="pin__keys">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'back', '0', 'ok'].map((k) =>
          k === 'back' ? <button key={k} type="button" className="pin__key fn" onClick={back} aria-label="Delete">⌫</button>
          : k === 'ok' ? <button key={k} type="button" className="pin__key ok" onClick={ok} disabled={digits.length < 6 || busy}>{okLabel ?? t('Next')}</button>
          : <button key={k} type="button" className="pin__key" onClick={() => press(k)}>{k}</button>)}
      </div>
    </div>
  )
}
