import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { CSP } from './csp.js'
import release from './release.js'

// Averato Messenger. The server is the averato_payment_messanger Nova service
// (port 8590); /api and the live connection (/ws) are proxied to it, so the
// browser sees one origin.
const api = {
  '/api': { target: 'http://localhost:8590', changeOrigin: true },
  '/ws': { target: 'ws://localhost:8590', ws: true },
}

export default defineConfig({
  plugins: [react(), release()],
  // @aeternity/aepp-calldata (lib/txcheck.js reads the transaction being signed)
  // reaches for Node's Buffer through safe-buffer, which a browser does not have.
  resolve: { alias: { 'safe-buffer': 'buffer/' } },
  // The release this build is (deploy/Dockerfile.frontend's APM_RELEASE): shown under Me.
  define: { global: 'globalThis', __APM_RELEASE__: JSON.stringify(process.env.APM_RELEASE ?? 'dev') },
  server: { port: 5195, host: '0.0.0.0', proxy: api },
  preview: { port: 5195, host: '0.0.0.0', proxy: api, headers: { 'Content-Security-Policy': CSP } },
})
