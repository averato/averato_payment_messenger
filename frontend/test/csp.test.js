// The policy nginx sends is the one the app was tested with. Every nginx config in deploy/ is checked
// (a deployment's own nginx.conf where it has one, the example, the local installation's); only the GeoGame
// frame's address is a deployment's own.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { CSP } from '../csp.js'

const same = (policy) => policy.replace(/frame-src ('self' )?https:\/\/[a-z0-9.-]+/, 'frame-src $1<game>')
const confs = ['nginx.conf', 'nginx.example.conf', 'nginx.install.conf']
  .map((f) => [f, new URL(`../../deploy/${f}`, import.meta.url)]).filter(([, u]) => fs.existsSync(u))

test('every nginx config sends exactly frontend/csp.js', () => {
  assert.ok(confs.length >= 2, 'the example and the installation configs are part of the repository')
  for (const [name, url] of confs) {
    const m = /add_header Content-Security-Policy "([^"]+)" always;/.exec(fs.readFileSync(url, 'utf8'))
    assert.ok(m, `no Content-Security-Policy in deploy/${name}`)
    assert.equal(same(m[1]), same(CSP), `deploy/${name}`)
  }
  assert.match(CSP, /script-src 'self'(;|$)/)                 // no inline scripts, no eval
  assert.doesNotMatch(CSP, /unsafe-inline|unsafe-eval/)
})
