// Kiosk mode: this device is a vending machine's screen (owner's decision, 3 Dec 2026).
// A customer there can only call the machine's support group (audio or video): no chats,
// no contacts, no AVER, no wallet in sight (the account never opens one). The device never
// locks itself while in kiosk mode (no PIN is stored: the unlock keeps renewing while the
// page runs). Set up and left by the technician, with the account's PIN.
import * as session from './session.js'

const KEY = 'apm-kiosk'          // { gid, machine }: on this device only
export function config() { try { const c = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return c?.gid ? c : null } catch { return null } }
const changed = () => window.dispatchEvent(new Event('apm-kiosk'))
export function enable(gid, machine) {
  try { localStorage.setItem(KEY, JSON.stringify({ gid, machine: String(machine).slice(0, 80) })) } catch { /* private mode */ }
  session.setLockAfterMin(43200)
  changed()
}
// Back to an ordinary device (the PIN was just checked): its usual lock time again.
export function disable() {
  try { localStorage.removeItem(KEY) } catch { /* private mode */ }
  session.setLockAfterMin(1440)
  changed()
}
export const onChange = (fn) => { window.addEventListener('apm-kiosk', fn); return () => window.removeEventListener('apm-kiosk', fn) }
// Never lock in kiosk mode (the screen is public; the account can do nothing but call support).
session.keepAwakeWhile(() => !!config())
