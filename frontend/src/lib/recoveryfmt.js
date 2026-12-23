// Recovery through trusted contacts (P-6): the only text a contact's wallet
// signs for it, exactly as the account contract (PersonAuth) builds it:
//   Averato recovery / Account: ak_… / New wallet: 0x<lower case> / Recovery: <n> / Network: aver
// Anything else, or any other spelling, is not a recovery text and is not signed.
const RECOVERY_TEXT = /^Averato recovery\nAccount: (ak_[1-9A-HJ-NP-Za-km-z]{30,60})\nNew wallet: (0x[0-9a-f]{40})\nRecovery: (\d{1,12})\nNetwork: aver$/
export function readRecoveryText(text) {
  const m = RECOVERY_TEXT.exec(String(text ?? ''))
  return m ? { account: m[1], newWallet: m[2], recovery: m[3] } : null
}
