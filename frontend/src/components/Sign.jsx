import { t } from '../lib/i18n.js'

// The exact text the wallet is about to sign. `label`: what the button says
// (a payment by default; "Sign" for a text that moves nothing).
// `step` ({ n, of, what }): where this signature is in an action that needs several,
// shown as "Step n of m: what" with a progress bar, so the next "Sign" is expected.
// `checked` comes from lib/txcheck.js: what this phone itself read in the
// transaction being signed, and that the signature belongs to it. ok === null
// means there is no transaction to read (a plain text, or an older Ledger).
export default function Sign({ text, onAnswer, label, step, checked }) {
  const many = step && step.of > 1
  return (
    <div className="panel">
      {step && (
        <div className="signsteps">
          {many && <div className="signsteps__bar">{Array.from({ length: step.of }, (_, i) => <span key={i} className={i < step.n ? 'on' : ''} />)}</div>}
          <b>{many ? t('Step {n} of {of}: {what}', { n: step.n, of: step.of, what: step.what }) : step.what}</b>
          <div className="faint">{many
            ? (step.n < step.of ? t('Your wallet signs each step. After this one, {left} more.', { left: step.of - step.n }) : t('The last step.'))
            : t('One signature.')}</div>
        </div>
      )}
      <b>{t('Check and sign')}</b>
      <pre className="signtext">{text}</pre>
      {checked?.ok === true && (
        <div className="faint" style={{ borderLeft: '3px solid var(--accent, #4a8)', paddingLeft: 8 }}>
          {t('This phone read the transaction itself: it {words}.', { words: checked.words })}
          <div>{t('The signature belongs to that transaction, and to no other.')}</div>
        </div>
      )}
      {checked?.ok === 'bound' && (
        <div className="faint" style={{ borderLeft: '3px solid var(--warn, #c93)', paddingLeft: 8 }}>
          {t('The signature belongs to this transaction, and to no other. This version of the app cannot read what the transaction does, so only the text above says it.')}
        </div>
      )}
      <div className="row">
        <button className="btn primary" onClick={() => onAnswer(true)}>{label ?? t('Sign and pay')}{many ? ` (${step.n}/${step.of})` : ''}</button>
        <button className="btn ghost" onClick={() => onAnswer(false)}>{t('Cancel')}</button>
      </div>
    </div>
  )
}
