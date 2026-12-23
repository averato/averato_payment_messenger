import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'

// What the app is, on the first pages (registration, and before the PIN):
// the same three lines, and the link to the City Platform.
export function IntroPoints() {
  return (
    <ul className="intro">
      <li><b>💬</b><span>{t('Messages, voice and video calls go straight from phone to phone, encrypted. Nothing you say is kept on a server.')}</span></li>
      <li><b>🤖</b><span>{t('Your AI agents in your chats: write them tasks, get their answers.')}</span></li>
      <li><b>◈</b><span>{t('AVER, the money of Averato City: pay and get paid, and play GeoGame across the city.')}</span></li>
    </ul>
  )
}

// The deployment's platform link (APM_PLATFORM_URL), shown only where it has one.
export function PlatformLink() {
  const [url, setUrl] = useState(null)
  useEffect(() => { api.info().then((i) => setUrl(i.platform_url ?? null)).catch(() => {}) }, [])
  if (!url) return null
  return <a className="platform-link" href={url} target="_blank" rel="noopener">City Platform →</a>
}
