// Which TLS key exchange a real browser negotiates with each site (expect
// X25519MLKEM768, post-quantum hybrid):  node test/browser-tls.cjs https://messenger.averato.com/
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
;(async () => {
  const b = await chromium.launch({ headless: true })
  const p = await b.newPage()
  const cdp = await p.context().newCDPSession(p)
  await cdp.send('Network.enable')
  const seen = {}
  cdp.on('Network.responseReceived', (e) => { const d = e.response.securityDetails; if (d) seen[new URL(e.response.url).host] = `${d.protocol} · key exchange: ${d.keyExchangeGroup || d.keyExchange} · cipher: ${d.cipher}` })
  for (const u of process.argv.slice(2)) { try { await p.goto(u, { waitUntil: 'domcontentloaded', timeout: 20000 }) } catch (e) { seen[u] = 'error ' + e.message.split('\n')[0] } }
  console.log(JSON.stringify(seen, null, 1))
  await b.close()
})()
