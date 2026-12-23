// Refusals a payment can meet anywhere in the app, in words. An account moved
// to new account contracts (the platform's account move) keeps its wallet but
// gets a new address; anything still naming the old address, a saved offer or
// a relay above all, is refused rather than paid into the retired account.
import { t } from './i18n.js'

const WORDS = {
  ACCOUNT_MOVED: 'This account has moved to a new address. Nothing was paid. Ask them for a new offer or payment request.',
  RECIPIENT_NOT_ALLOWED: 'This account cannot receive AVER any more (it has moved). Nothing was paid.',
}
export const refusal = (x) => (WORDS[x?.code] ? t(WORDS[x.code]) : String(x?.code ?? x?.message ?? '').replace(/_/g, ' '))
