import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { leafletLayer } from 'protomaps-leaflet'
import { PMTiles } from 'pmtiles'
import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { t, language } from '../lib/i18n.js'
import * as session from '../lib/session.js'
import GameView from './GameView.jsx'

// The map: where I am (this phone's GPS, sent nowhere); the contacts who
// share their position with me, by their choice, until it runs out; sharing
// mine with chosen contacts for a set time (end-to-end encrypted, like a
// message); and, for players, Averato GeoGame's vending machines (a layer
// switched on by choice). The way to a chosen point: an arrow and the
// distance, from the phone's own GPS and compass.
const VARNA = [43.2141, 27.9147]

export function distanceM(a, b) {
  const R = 6371000, r = (x) => (x * Math.PI) / 180
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export function bearing(a, b) {
  const r = (x) => (x * Math.PI) / 180
  const y = Math.sin(r(b.lng - a.lng)) * Math.cos(r(b.lat))
  const x = Math.cos(r(a.lat)) * Math.sin(r(b.lat)) - Math.sin(r(a.lat)) * Math.cos(r(b.lat)) * Math.cos(r(b.lng - a.lng))
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

// Our own map of the whole world (OpenStreetMap data as vector tiles, one file
// served by this site, read in pieces), so no third party learns where people
// look. Bulgaria's file where the world's isn't there yet; OpenStreetMap's own
// tiles only where neither is (development).
const WORLD_MAP = '/maps/world.pmtiles'
const OWN_MAP = '/maps/bulgaria.pmtiles'
const VARNA_MAP = '/maps/varna.pmtiles'     // saved by earlier versions; still shown offline
const MAPS_CACHE = 'averato-maps'
const AREA_KEY = 'map-saved-areas'          // [{ lat, lng, km, at }] saved on this phone
const own = (url) => leafletLayer({ url, flavor: 'light', lang: language(), maxDataZoom: 15, attribution: '© OpenStreetMap contributors · Protomaps' })
const has = (url) => fetch(url, { method: 'HEAD' }).then((r) => r.ok).catch(() => false)
const varnaSaved = () => (typeof caches === 'undefined' ? Promise.resolve(false) : caches.open(MAPS_CACHE).then((c) => c.match(VARNA_MAP)).then((r) => !!r).catch(() => false))
export const savedAreas = () => { try { return JSON.parse(localStorage.getItem(AREA_KEY) ?? '[]') } catch { return [] } }
let shown = WORLD_MAP                      // the map file in use: areas are saved from it
async function baseLayer() {
  if (navigator.onLine && await has(WORLD_MAP)) return own(shown = WORLD_MAP)
  if (navigator.onLine && await has(OWN_MAP)) return own(shown = OWN_MAP)
  // No connection: the areas saved on this phone (the service worker answers from them), or an older saved Varna.
  const saved = savedAreas().find((a) => a.map)
  if (saved) return own(shown = saved.map)
  if (await varnaSaved()) return own(VARNA_MAP)
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' })
}

// Save the map around a point for use without a connection: every piece of the world
// file covering `km` around it, zoom 0-15, read once through the service worker, which
// keeps them (only while saving). -> megabytes saved. onProgress(done, total).
const tile = (lat, lng, z) => {
  const n = 2 ** z, x = Math.floor(((lng + 180) / 360) * n)
  const y = Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n)
  return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))]
}
export async function saveArea({ lat, lng }, km = 8, onProgress = () => {}) {
  const sw = navigator.serviceWorker?.controller
  if (!sw) throw new Error('no_service_worker')
  const dLat = km / 111, dLng = km / (111 * Math.cos((lat * Math.PI) / 180))
  const list = []
  for (let z = 0; z <= 15; z++) {
    const [x0, y0] = tile(lat + dLat, lng - dLng, z), [x1, y1] = tile(lat - dLat, lng + dLng, z)
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) list.push([z, x, y])
  }
  sw.postMessage({ maps: 'save-start' })
  try {
    const p = new PMTiles(shown)
    let done = 0, bytes = 0
    const next = async () => {
      while (list.length) {
        const [z, x, y] = list.pop()
        const t = await p.getZxy(z, x, y).catch(() => null)
        bytes += t?.data?.byteLength ?? 0
        onProgress(++done, done + list.length)
      }
    }
    await Promise.all(Array.from({ length: 6 }, next))
    const areas = [...savedAreas().filter((a) => distanceM(a, { lat, lng }) > 1000), { lat, lng, km, map: shown, at: new Date().toISOString(), mb: Math.round(bytes / 1e5) / 10 }]
    try { localStorage.setItem(AREA_KEY, JSON.stringify(areas)) } catch { /* private mode */ }
    return Math.round(bytes / 1e5) / 10
  } finally { sw.postMessage({ maps: 'save-end' }) }
}
const VIEW_KEY = 'map-view'
const lastView = () => { try { const v = JSON.parse(localStorage.getItem(VIEW_KEY)); return v && Number.isFinite(v.lat) ? v : null } catch { return null } }

// The way on foot (our own OSRM per country: Bulgaria and its neighbours): the line and
// the walking time. The countries whose area holds both ends are tried in turn. null when
// there is no way (or no routing there): the map then shows the direction and distance only.
const ROUTE_AREAS = [            // [path, west, south, east, north]
  ['', 22.35, 41.23, 28.61, 44.22], ['mk/', 20.45, 40.85, 23.04, 42.37], ['rs/', 18.81, 42.23, 23.01, 46.19],
  ['ro/', 20.26, 43.62, 29.74, 48.27], ['gr/', 19.37, 34.80, 29.65, 41.75], ['tr/', 25.66, 35.81, 44.83, 42.11]]
const inside = (p, [, w, so, e, n]) => p.lng >= w && p.lng <= e && p.lat >= so && p.lat <= n
async function walkingRoute(from, to) {
  for (const area of ROUTE_AREAS.filter((x) => inside(from, x) && inside(to, x))) {
    const r = await fetch(`/api/route/${area[0]}${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}`).catch(() => null)
    if (!r?.ok) continue
    const route = (await r.json().catch(() => ({}))).routes?.[0]
    if (route) return { line: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]), m: route.distance, s: route.duration }
  }
  return null
}
const fmtMin = (s) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`)

const fmtDist = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`)
const hhmm = (d) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const ago = (d) => { const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 1 ? t('now') : t('{m} min ago', { m }) }
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v) } catch { /* private mode */ } return null }
const dot = (cls, label = '') => L.divIcon({ className: '', html: `<div class="mk ${cls}">${label}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] })

export default function MapView({ s, focus }) {
  const box = useRef(null)
  const map = useRef(null)
  const layer = useRef(null)
  const meMarker = useRef(null)
  const routeLine = useRef(null)
  const routeFrom = useRef(null)
  const routeAsk = useRef(0)
  const routeFit = useRef(null)
  const [route, setRoute] = useState(null)
  const [machines, setMachines] = useState([])
  const [me, setMe] = useState(null)
  const [heading, setHeading] = useState(null)
  const [target, setTarget] = useState(null)
  const [error, setError] = useState(null)
  const [game, setGame] = useState(pref('map-geogame') === 'on')
  const [sharePanel, setSharePanel] = useState(false)
  const [playing, setPlaying] = useState(null)          // null | { machine } (GeoGame in the app)
  const [meet, setMeet] = useState(false)               // choosing who to meet at the chosen machine
  const [area, setArea] = useState(null)               // null | { done, total } while saving | { mb } once saved
  const moved = useRef(false)                           // the person moved the map: don't jump to their position
  // Already saved around here (this phone)?
  useEffect(() => {
    if (!me || area) return
    const a = savedAreas().find((x) => distanceM(x, me) < x.km * 1000 * 0.6)
    if (a) setArea({ mb: a.mb ?? '?' })
  }, [me]) // eslint-disable-line react-hooks/exhaustive-deps
  const [, tick] = useState(0)
  const shared = session.sharedWithMe()
  const sharing = session.sharingNow()
  const sharedKey = shared.map((x) => `${x.peer}${x.lat}${x.lng}${x.at}`).join('|')
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 30000); return () => clearInterval(i) }, [])

  useEffect(() => {
    // Where I last looked, else Varna until my position is known (then there, once).
    const v = lastView()
    const m = L.map(box.current, { zoomControl: false, maxZoom: 19 }).setView(v ? [v.lat, v.lng] : VARNA, v?.z ?? 14)
    map.current = m
    m.on('dragstart zoomstart', () => { moved.current = true })
    m.on('moveend', () => { const c = m.getCenter(); try { localStorage.setItem(VIEW_KEY, JSON.stringify({ lat: c.lat, lng: c.lng, z: m.getZoom() })) } catch { /* private mode */ } })
    let gone = false
    baseLayer().then((b) => { if (!gone) b.addTo(m) })
    layer.current = L.layerGroup().addTo(m)
    return () => { gone = true; m.remove() }
  }, [])

  // GeoGame's machines, when the person wants to play.
  useEffect(() => {
    pref('map-geogame', game ? 'on' : 'off')
    if (game && machines.length === 0) api.map('machines').then((r) => setMachines(r.machines ?? [])).catch((e) => setError(e.message))
  }, [game]) // eslint-disable-line react-hooks/exhaustive-deps

  // Where I am, while the map is open.
  useEffect(() => {
    if (!navigator.geolocation) return undefined
    const id = navigator.geolocation.watchPosition((p) => { session.myPosition({ lat: p.coords.latitude, lng: p.coords.longitude }); setMe({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }) },
                                                   () => {}, { enableHighAccuracy: true, maximumAge: 5000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [])

  // The compass (iPhone: webkitCompassHeading; others: absolute alpha).
  useEffect(() => {
    const on = (e) => {
      const h = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null)
      if (h != null) setHeading(h)
    }
    window.addEventListener('deviceorientationabsolute', on)
    window.addEventListener('deviceorientation', on)
    return () => { window.removeEventListener('deviceorientationabsolute', on); window.removeEventListener('deviceorientation', on) }
  }, [])

  // GeoGame's machines (if on) and the contacts sharing with me.
  useEffect(() => {
    if (!layer.current) return
    layer.current.clearLayers()
    if (game) {
      for (const m of machines) {
        if (m.lat == null) continue
        L.marker([m.lat, m.lng], { icon: dot(m.simulated ? 'sim' : 'real', '◆') })
          .bindTooltip(`${m.name}${m.simulated ? ` (${t('simulated')})` : ''}`).on('click', () => setTarget({ lat: m.lat, lng: m.lng, name: m.name, machine: m.id }))
          .addTo(layer.current)
      }
    }
    for (const x of shared) {
      const p = s.profiles[x.peer]
      const name = p?.label ?? p?.display_name ?? '?'
      L.marker([x.lat, x.lng], { icon: dot('friend', name[0]), zIndexOffset: 500 })
        .bindTooltip(`${name} · ${ago(x.at)}`, { permanent: true, direction: 'top', offset: [0, -12], className: 'mk-label' })
        .on('click', () => setTarget({ lat: x.lat, lng: x.lng, name })).addTo(layer.current)
    }
  }, [machines, game, sharedKey, s.profiles]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!me || !map.current) return
    if (!meMarker.current) {
      meMarker.current = L.marker([me.lat, me.lng], { icon: dot('me'), zIndexOffset: 1000 }).addTo(map.current)
      // The first fix: show where I am, wherever in the world (unless I've moved the map, or came here for a point).
      if (!moved.current && !focus) map.current.setView([me.lat, me.lng], Math.max(map.current.getZoom(), 15))
    }
    else meMarker.current.setLatLng([me.lat, me.lng])
  }, [me])

  // The way on foot to the chosen place; again when I have walked 30 m away from
  // where it was worked out.
  useEffect(() => {
    // Only the latest request's answer counts (a GPS update must not drop it).
    if (!target || !me) { routeFrom.current = null; routeAsk.current++; setRoute(null); return }
    const key = `${target.lat},${target.lng}`
    if (routeFrom.current?.key === key && distanceM(routeFrom.current, me) < 30) return
    if (routeFrom.current?.key !== key) setRoute(null)
    routeFrom.current = { ...me, key }
    const ask = ++routeAsk.current
    walkingRoute(me, target).then((r) => { if (ask === routeAsk.current) setRoute(r) }).catch(() => {})
  }, [target, me])

  useEffect(() => {
    if (!map.current) return
    routeLine.current?.remove()
    routeLine.current = route ? L.polyline(route.line, { color: '#2f6bff', weight: 5, opacity: 0.8, dashArray: '1 9', lineCap: 'round' }).addTo(map.current) : null
    // A new place chosen: show the whole way once (not again while walking).
    if (route && routeFit.current !== routeFrom.current?.key) {
      routeFit.current = routeFrom.current?.key
      map.current.fitBounds(routeLine.current.getBounds(), { paddingTopLeft: [30, 120], paddingBottomRight: [30, 150], maxZoom: 17 })
    }
  }, [route])

  useEffect(() => {
    if (focus && map.current) { setTarget(focus); map.current.setView([focus.lat, focus.lng], 16) }
  }, [focus])

  const way = me && target ? { d: distanceM(me, target), b: bearing(me, target) } : null
  const askCompass = () => DeviceOrientationEvent?.requestPermission?.().catch(() => {})
  return (
    <div className="screen map">
      {playing && <GameView s={s} machine={playing.machine} onClose={() => setPlaying(null)} />}
      <div ref={box} className="map__box" />
      <div className="map__top">
        <button className={`chip ${game ? 'on' : ''}`} onClick={() => setGame(!game)}>◆ {t('GeoGame machines')}</button>
        {game && <button className="chip" onClick={() => setPlaying({ machine: null })}>{t('Play GeoGame')}</button>}
        <button className={`chip ${sharing ? 'on' : ''}`} onClick={() => setSharePanel(!sharePanel)}>📍 {sharing ? t('Sharing') : t('Share my location')}</button>
        {typeof caches !== 'undefined' && navigator.serviceWorker?.controller && (area?.mb != null
          ? <span className="chip on">✓ {t('Map around you saved for offline use ({mb} MB)', { mb: area.mb })}</span>
          : <button className="chip" disabled={!!area} onClick={() => {
              const at = me ?? map.current.getCenter()
              setArea({ done: 0, total: 1 })
              saveArea({ lat: at.lat, lng: at.lng }, 8, (done, total) => setArea({ done, total })).then((mb) => setArea({ mb })).catch((x) => { setArea(null); setError(x.message) })
            }}>⬇ {area ? t('Saving… {p} %', { p: Math.round((100 * area.done) / Math.max(1, area.total)) }) : t('Save the map around me (offline)')}</button>)}
      </div>
      {sharing && (
        <div className="map__banner">
          <span className="grow">{t('Sharing your location with {names} until {time}', { names: sharing.to.map((id) => s.profiles[id]?.display_name ?? '?').join(', '), time: hhmm(sharing.until) })}</span>
          <button className="btn small danger" onClick={() => session.stopSharing(true)}>{t('Stop')}</button>
        </div>
      )}
      {sharePanel && <SharePanel s={s} onDone={() => setSharePanel(false)} />}
      {meet && target?.machine && <MeetPanel s={s} place={target} onDone={() => setMeet(false)} />}
      <div className="map__panel">
        {error && <p className="error">{error}</p>}
        {way ? (
          <div className="row way" onClick={askCompass}>
            <div className="arrow" style={{ transform: `rotate(${way.b - (heading ?? 0)}deg)` }}>➤</div>
            <div className="grow"><b>{t('{d} to {name}', { d: fmtDist(way.d), name: target.name })}</b>
              {route && <div>🚶 {t('{t} on foot, {d}', { t: fmtMin(route.s), d: fmtDist(route.m) })}</div>}
              {heading == null && <div className="faint">N ↑ · {Math.round(way.b)}°</div>}</div>
            {target.machine && <button className="btn small primary" onClick={(e) => { e.stopPropagation(); setPlaying({ machine: target.machine }) }}>{t('Play here')}</button>}
            {target.machine && <button className="btn small" onClick={(e) => { e.stopPropagation(); setMeet(!meet) }}>📍 {t('Meet here')}</button>}
            <button className="btn small ghost" onClick={(e) => { e.stopPropagation(); setTarget(null) }}>✕</button>
          </div>
        ) : (
          <div className="row">
            <span className="grow faint">{target ? '…' : t('Choose a machine on the map for the way there.')}</span>
            <button className="btn small" onClick={() => me && map.current.setView([me.lat, me.lng], 16)}>{t('Where am I?')}</button>
          </div>
        )}
      </div>
    </div>
  )
}

// Choose who sees my position, and for how long.
function SharePanel({ s, onDone }) {
  const [to, setTo] = useState(session.sharingNow()?.to ?? [])
  const toggle = (id) => setTo(to.includes(id) ? to.filter((x) => x !== id) : [...to, id])
  const mutual = s.contacts.filter((c) => c.mutual && !c.blocked)
  return (
    <div className="map__share">
      <b>{t('Who may see where I am?')}</b>
      <p className="hint">{t('Only the contacts you choose, only while you share, encrypted from phone to phone. Nobody else, not even Averato, sees it.')}</p>
      {mutual.length === 0 && <p className="hint">{t('No contacts yet: add someone in Chats first.')}</p>}
      {mutual.map((c) => (
        <label key={c.account_id} className="row check">
          <input type="checkbox" checked={to.includes(c.account_id)} onChange={() => toggle(c.account_id)} /> {c.label ?? c.display_name}
        </label>
      ))}
      <div className="row">
        {[[15, t('15 min')], [60, t('1 hour')], [480, t('8 hours')]].map(([m, label]) => (
          <button key={m} className="btn small primary" disabled={to.length === 0} onClick={() => { session.shareLocation(to, m); onDone() }}>{label}</button>
        ))}
        <button className="btn small ghost" onClick={onDone}>{t('Cancel')}</button>
      </div>
    </div>
  )
}

// "Meet me at this machine": to a contact or a group; on their phone a card
// that opens the map there, with their own way on foot.
function MeetPanel({ s, place, onDone }) {
  const [sent, setSent] = useState(null)
  const payload = { t: 'meet', machine: place.machine, name: place.name, lat: place.lat, lng: place.lng }
  const to = (fn, label) => fn.then(() => setSent(label)).catch((x) => setSent(x.message))
  const groups = Object.values(s.groups).filter((g) => !g.left)
  const people = s.contacts.filter((x) => x.mutual)
  return (
    <div className="map__share card">
      <b>{t('Meet at {name}', { name: place.name })}</b>
      {sent ? <p className="good">✓ {t('Sent to {who}', { who: sent })}</p> : (
        <div className="row wrap">
          {groups.map((g) => <button key={g.id} className="btn small" onClick={() => to(session.sendGroup(g.id, payload), g.name)}>👥 {g.name}</button>)}
          {people.map((p) => <button key={p.account_id} className="btn small" onClick={() => to(session.send(p.account_id, payload), p.label ?? p.display_name)}>{p.label ?? p.display_name}</button>)}
          {!groups.length && !people.length && <p className="hint">{t('No contacts yet: add someone in Chats first.')}</p>}
        </div>
      )}
      <button className="btn ghost small" onClick={onDone}>{sent ? t('Done') : t('Cancel')}</button>
    </div>
  )
}
