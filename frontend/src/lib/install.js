// Installing the app (owner, 29 Nov 2026: "start Averato in a separate
// browser copy, so people can use the browser for other things"): installed,
// it opens in its own window, from the desktop, start menu, dock or home
// screen, apart from the browser and its tabs. Chrome, Edge and Android offer
// it (beforeinstallprompt); on iPhone it is Share, Add to Home Screen.
let deferred = null
const subs = new Set()
const tell = () => subs.forEach((f) => f())
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; tell() })
  window.addEventListener('appinstalled', () => { deferred = null; tell() })
}
export const installed = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
export const canInstall = () => !!deferred && !installed()
export async function install() {
  if (!deferred) return
  deferred.prompt()
  await deferred.userChoice.catch(() => {})
  deferred = null
  tell()
}
export function onInstallChange(f) { subs.add(f); return () => subs.delete(f) }
