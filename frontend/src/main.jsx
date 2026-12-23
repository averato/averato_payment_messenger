import '@fontsource-variable/inter'
import '@fontsource/montserrat/600.css'
import '@fontsource/montserrat/700.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { language } from './lib/i18n.js'
import './styles.css'

document.documentElement.lang = language()
createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)

// Installable: the service worker keeps the app's own files for offline start.
// It also shows notifications when the app is closed.
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {})
