// The policy nginx sends is the one the app was tested with.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { CSP } from '../csp.js'

test('nginx sends exactly frontend/csp.js', () => {
  const conf = fs.readFileSync(new URL('../../deploy/nginx.conf', import.meta.url), 'utf8')
  const m = /add_header Content-Security-Policy "([^"]+)" always;/.exec(conf)
  assert.ok(m, 'no Content-Security-Policy in deploy/nginx.conf')
  assert.equal(m[1], CSP)
  assert.match(CSP, /script-src 'self'(;|$)/)                 // no inline scripts, no eval
  assert.doesNotMatch(CSP, /unsafe-inline|unsafe-eval/)
})
