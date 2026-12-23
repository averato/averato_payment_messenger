import { useState } from 'react'
import { IntroPoints, PlatformLink } from './Intro.jsx'
import { validPhrase } from '../lib/crypto.js'
import { t } from '../lib/i18n.js'
import * as session from '../lib/session.js'
import PinPad from './PinPad.jsx'

const ERR = {
  username_or_key_taken: 'That username is taken.',
  too_like_another_username: 'That username is too like an existing one (such as mar1a next to maria). Choose another.',
  username_3_to_24_letters_digits_dot_underscore: 'Username: 3 to 24 small letters, digits, dot or underscore.',
  no_such_account: 'No account has these recovery words.',
}

// No account on this phone: create one, or bring one back with its words.
// A new account's recovery words, shown once, before anything else (App).
export function Words({ words }) {
  return (
    <div className="screen center">
      <div className="card">
        <h2>{t('Write down your recovery words')}</h2>
        <p className="hint">{t('These 12 words are your account and your AVER wallet. With them you get both back on a new phone or after a forgotten PIN; anyone who has them can read your messages and take your AVER. Write them on paper and keep them safe. They are shown only now.')}</p>
        <ol className="words">{words.split(' ').map((w, i) => <li key={i}>{w}</li>)}</ol>
        <button className="btn primary" onClick={session.wordsWritten}>{t('I have written them down')}</button>
      </div>
    </div>
  )
}

export default function Welcome() {
  const [mode, setMode] = useState(null)       // create | recover
  const [f, setF] = useState({ username: '', displayName: '', phrase: '' })
  const [step, setStep] = useState('details')   // details | pin | again | words
  const [first, setFirst] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  if (!mode) {
    return (
      <div className="screen center">
        <div className="card hero">
          <img className="logo" src="/brand/logo-horizontal-white.png" alt="Averato" />
          <h1>AI Agent Messenger</h1>
          <p className="tagline">{t('P2P messenger with post-quantum encryption')}</p>
          <IntroPoints />
          <button className="btn primary" onClick={() => setMode('create')}>{t('Create my account')}</button>
          <button className="btn" onClick={() => setMode('recover')}>{t('I have recovery words')}</button>
          <PlatformLink />
        </div>
      </div>
    )
  }

  const finish = async (pin) => {
    setBusy(true); setMsg(null)
    try {
      if (mode === 'create') await session.createAccount({ username: f.username, displayName: f.displayName, pin })
      else await session.recoverAccount(f.phrase, pin)
    } catch (e) {
      setMsg(t(ERR[e.code] ?? e.code ?? e.message)); setStep('details'); setFirst(null)
    } finally { setBusy(false) }
  }

  if (step === 'pin' || step === 'again') {
    return (
      <div className="screen center">
        <div className="card">
          {step === 'pin'
            ? <PinPad title={t('Choose a PIN (6–12 digits)')} onPin={(p) => { setFirst(p); setStep('again'); setMsg(null) }} message={msg} bad />
            : <PinPad title={t('The same PIN again')} okLabel={mode === 'create' ? t('Create my account') : t('Unlock')} busy={busy}
                      message={busy ? '…' : msg}
                      onPin={(p) => (p === first ? finish(p) : (setStep('pin'), setFirst(null), setMsg(t('The two PINs differ. Choose it again.'))))} />}
          <button className="btn ghost" onClick={() => setStep('details')}>{t('Back')}</button>
        </div>
      </div>
    )
  }

  const ready = mode === 'create'
    ? /^[a-z0-9_.]{3,24}$/.test(f.username.trim().toLowerCase()) && f.displayName.trim()
    : validPhrase(f.phrase)
  return (
    <div className="screen center">
      <form className="card" onSubmit={(e) => { e.preventDefault(); if (ready) setStep('pin') }}>
        <h2>{mode === 'create' ? t('Create my account') : t('I have recovery words')}</h2>
        {mode === 'create' ? (
          <>
            <input className="field" placeholder={t('Username')} autoCapitalize="none" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
            <input className="field" placeholder={t('Your name, as contacts see it')} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} />
          </>
        ) : (
          <>
            <textarea className="field" rows={3} autoCapitalize="none" placeholder={t('Your 12 recovery words')} value={f.phrase} onChange={(e) => setF({ ...f, phrase: e.target.value })} />
            {f.phrase.trim().split(/\s+/).length >= 12 && !ready && <p className="error">{t('These are not valid recovery words.')}</p>}
          </>
        )}
        {msg && <p className="error">{msg}</p>}
        <button className="btn primary" disabled={!ready}>{t('Next')}</button>
        <button type="button" className="btn ghost" onClick={() => { setMode(null); setMsg(null) }}>{t('Back')}</button>
      </form>
    </div>
  )
}
