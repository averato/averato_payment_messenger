// The radiation monitor's own map (github.com/quanterall/radiation_monitor: stations, wind, forecasts, release simulations),
// served by this site under /radmon/ and framed over the map tab.
//
// The frame's sandbox has NO allow-same-origin: although the page comes from this site, it runs in an opaque
// origin and cannot reach the app's storage, cookies or keys. Its API allows any origin, and its own settings fall
// back when storage is refused. Popups are allowed for its links (sources, simulations).
import { useState } from 'react'
import { t } from '../lib/i18n.js'

const dark = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches

export default function RadiationView({ at, onClose }) {
  const [about, setAbout] = useState(false)
  const q = new URLSearchParams({
    lat: (at?.lat ?? 42.7).toFixed(3), lng: (at?.lng ?? 23.3).toFixed(3), zoom: String(Math.min(8, Math.max(4, at?.zoom ?? 6))),
    layers: 'stations,wind,points', theme: dark() ? 'dark' : 'light',
    basemap: 'sat',                    // satellite by default (the owner); the map's own selector still changes it
  })
  return (
    <div className="game">
      <div className="game__head">
        <button className="btn small" onClick={onClose}>← {t('Back')}</button>
        <b className="grow">☢ {t('Radiation')}</b>
        <button className="btn small ghost" aria-label={t('What is this?')} onClick={() => setAbout(!about)}>ⓘ</button>
      </div>
      {about && (
        <div className="card small" style={{ margin: 8 }}>
          <p><b>{t('Radiation around you')}</b></p>
          <p>{t('The dots are measuring stations of national radiation networks and of citizens, across Europe. Each shows the dose rate in the air now, in microsieverts per hour (µSv/h), compared with what is usual at that station. Readings are about 10 minutes to an hour old.')}</p>
          <p>{t('Normal is about 0.05 to 0.3 µSv/h: it varies with the rock and soil, the height, and rain, which briefly raises it by washing natural radon products down. An hour at 0.3 µSv/h is far less than a single dental X-ray.')}</p>
          <p>{t('The levels: normal up to 0.3, slightly raised above 0.3, raised above 0.5, high above 1, very high above 10 µSv/h. A single raised station is most often rain or a local cause.')}</p>
          <p>{t('The moving lines are the wind forecast. The ringed points are cities with a 48-hour forecast from the wind and rain forecast. It is a screening estimate, not an official warning.')}</p>
          <p><b>{t('If your area shows high: follow your national authorities and civil protection, not this map. They give the warnings and what to do.')}</b></p>
          <p className="faint">{t('Data from BfS (Germany), ASNR Téléray (France), STUK (Finland), Safecast and Radmon.org (citizens), through the Radiation Monitor; updated every few minutes.')}</p>
        </div>
      )}
      <iframe className="game__frame" src={`/radmon/embed.html?${q}`} title={t('Radiation')}
        sandbox="allow-scripts allow-popups" referrerPolicy="no-referrer" allow="fullscreen" />
    </div>
  )
}
