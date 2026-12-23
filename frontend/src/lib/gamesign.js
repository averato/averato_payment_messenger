// The only text the messenger signs for GeoGame (components/GameView.jsx):
// the Ledger's AVER account text (Sign-In with Ethereum, al_citizen:
// link_challenge), for this wallet, at the game's own address, which moves
// nothing. Anything else (a payment, another wallet, another site) is refused.
export function accountTextOk(text, host, address) {
  const lines = String(text ?? '').split('\n')
  return lines[0] === `${host} wants you to sign in with your Ethereum account:`
    && lines[1]?.toLowerCase() === address.toLowerCase()
    && /^Open my Averato AVER account in the name of .{3,120}, bound to this wallet, for [a-z0-9_.-]+\. This signature costs nothing and moves nothing\.$/.test(lines[3] ?? '')
    && lines.some((l) => /^Nonce: [0-9a-f]{8,}$/.test(l))
}


// Game news from GeoGame (a check-in, a round, a relay, a relay code),
// checked and kept short, for the team's group.
const KINDS = ['checkin', 'round', 'relay', 'relay_code']
const str = (v) => (typeof v === 'string' ? v.slice(0, 80) : undefined)
export function gameNews(e) {
  if (!e || !KINDS.includes(e.kind)) return null
  return {
    t: 'game', kind: e.kind, machine: str(e.machine), name: str(e.name), relay: str(e.relay), next: str(e.next),
    won: e.won === true, credits: Number.isInteger(e.credits) && e.credits >= 0 && e.credits <= 100 ? e.credits : undefined,
    code: typeof e.code === 'string' && /^[A-Z0-9]{6}$/.test(e.code) ? e.code : undefined,
    until: typeof e.until === 'string' && !Number.isNaN(Date.parse(e.until)) ? e.until : undefined,
    machines: Array.isArray(e.machines) ? e.machines.slice(0, 5).map(str).filter(Boolean) : undefined,
  }
}
