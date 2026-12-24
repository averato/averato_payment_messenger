// The app's Content-Security-Policy: what it may load and run, nothing else.
// Served by nginx (deploy/nginx.conf, kept identical by test/csp.test.js)
// and by `vite preview`. No inline scripts, no eval; images also from
// OpenStreetMap's tiles (the map) and data: (QR codes); the GeoGame frame;
// AI agents' sites (connect-src https:).
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org",
  "font-src 'self'",
  // https: as well, for AI agents (docs/AI_AGENTS_API.md): the phone talks to
  // the agent's own site. wss: for other meeting points (docs/MEETING_POINT.md):
  // CSP's https: does not cover wss:. Only encrypted connections either way; the
  // code itself stays only from this site (script-src).
  "connect-src 'self' https: wss:",
  "worker-src 'self'",
  "media-src 'self' blob: mediastream:",
  "manifest-src 'self'",
  // 'self': the radiation monitor's map, served under /radmon/ and framed in a sandbox (MapView).
  "frame-src 'self' https://geogame.averato.com",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ')
