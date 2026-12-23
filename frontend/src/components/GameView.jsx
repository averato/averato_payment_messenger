import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import * as aver from '../lib/aver.js'
import * as session from '../lib/session.js'
import { t } from '../lib/i18n.js'
import { accountTextOk, gameNews } from '../lib/gamesign.js'
import Sign from './Sign.jsx'

// Averato GeoGame inside the messenger: the game's own pages in a frame
// (its machine page, or the city), with the phone's location allowed to it
// for checking in at a machine.
//
// Signing in to GeoGame with this account (GeoGame's lib/messenger.js): the
// game asks who I am (answered only if I allow it: the wallet's address and
// my AVER account's full name), then asks for one signature. The messenger
// signs only GeoGame's AVER account text (Sign-In with Ethereum, for this
// wallet, at the game's own address, "moves nothing"), after showing it;
// never a payment or anything else. The Ledger checks it; GeoGame's AVER
// rewards then go to my AVER account.
let gameUrl = null
// The deployment's GeoGame, from the server's settings; none built in.
const gameBase = () => (gameUrl ??= api.info().then((i) => (i.game_url ? i.game_url.replace(/\/$/, '') : null)).catch(() => null))

const TEAM = 'apm-game-team'
const savedTeam = () => { try { return localStorage.getItem(TEAM) } catch { return null } }

export default function GameView({ s, machine, path, team: teamIn, onClose }) {
  const frame = useRef(null)
  const [base, setBase] = useState(null)
  const groups = Object.values(s?.groups ?? {}).filter((g) => !g.left)
  const [team, setTeam] = useState(teamIn ?? savedTeam())
  const teamOk = groups.some((g) => g.id === team) ? team : null
  const pickTeam = (gid) => { setTeam(gid || null); try { if (gid) localStorage.setItem(TEAM, gid); else localStorage.removeItem(TEAM) } catch { /* private mode */ } }
  const teamRef = useRef(teamOk)
  teamRef.current = teamOk
  const [ask, setAsk] = useState(null)          // { kind: 'identity' | 'sign', message?, reply }
  useEffect(() => { gameBase().then(setBase) }, [])

  useEffect(() => {
    if (!base) return undefined
    const origin = new URL(base).origin
    const on = (e) => {
      if (e.origin !== origin || e.source !== frame.current?.contentWindow || typeof e.data?.id !== 'string') return
      const reply = (m) => frame.current?.contentWindow?.postMessage({ ...m, id: e.data.id }, origin)
      if (e.data.type === 'averato.identity') {
        if (!s?.me?.aver?.name) reply({ error: 'no_aver_account' })
        else setAsk({ kind: 'identity', reply })
      } else if (e.data.type === 'averato.share') {
        // To my team's group, phone to phone (nothing if no team chosen).
        const news = gameNews(e.data.event)
        if (news && teamRef.current) session.sendGroup(teamRef.current, news).catch(() => {})
      } else if (e.data.type === 'averato.sign') {
        if (!accountTextOk(e.data.message, new URL(base).host, aver.walletAddress())) reply({ error: 'not_an_account_text' })
        else setAsk({ kind: 'sign', message: e.data.message, reply })
      }
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [base, s?.me?.aver?.name])

  if (!base) return null
  const src = `${base}/${machine ? `machines/${encodeURIComponent(machine)}` : (path ?? '').replace(/^\//, '')}`
  return (
    <div className="game">
      <div className="game__head">
        <b className="grow">◆ GeoGame</b>
        {groups.length > 0 && (
          <select className="field small" value={teamOk ?? ''} onChange={(e) => pickTeam(e.target.value)} aria-label={t('Team')}>
            <option value="">{t('No team')}</option>
            {groups.map((g) => <option key={g.id} value={g.id}>👥 {g.name}</option>)}
          </select>
        )}
        <a className="btn small ghost" href={src} target="_blank" rel="noreferrer">↗</a>
        <button className="btn small" onClick={onClose}>{t('Back to the map')}</button>
      </div>
      {ask?.kind === 'identity' && (
        <div className="card game__ask">
          <b>{t('GeoGame asks to sign you in with your Averato account')}</b>
          <p className="hint">{t('It will learn your AVER account ({name}) and your wallet address, so your game rewards in AVER go to your account here.', { name: s.me.aver.name })}</p>
          <div className="row">
            <button className="btn primary" onClick={() => { ask.reply({ type: 'averato.identity', address: aver.walletAddress(), fullName: s.me.aver.name }); setAsk(null) }}>{t('Allow')}</button>
            <button className="btn ghost" onClick={() => { ask.reply({ error: 'declined' }); setAsk(null) }}>{t('Cancel')}</button>
          </div>
        </div>
      )}
      {ask?.kind === 'sign' && (
        <div className="card game__ask">
          <Sign text={ask.message} label={t('Sign')} onAnswer={async (ok) => {
            const a = ask
            setAsk(null)
            if (!ok) { a.reply({ error: 'declined' }); return }
            try { a.reply({ type: 'averato.sign', signature: await aver.signAccountText(a.message) }) } catch (x) { a.reply({ error: x.message }) }
          }} />
        </div>
      )}
      <iframe ref={frame} className="game__frame" src={src} title="Averato GeoGame" allow="geolocation" referrerPolicy="strict-origin-when-cross-origin" />
    </div>
  )
}
