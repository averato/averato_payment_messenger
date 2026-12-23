#!/usr/bin/env node
// Check that a running web app is exactly a signed Averato release:
//   node scripts/verify-release.mjs https://averato.com [--build dist]
// 1. its /release.json is, byte for byte, releases/<commit>.json of this
//    repository, signed with releases/release-key.pub;
// 2. every file it lists is served with that hash, and index.html loads only
//    listed files, with integrity hashes;
// 3. with --build: your own build of that commit (git checkout <commit>;
//    cd frontend && npm ci && APM_RELEASE=<commit> npm run build) has the
//    same files with the same hashes (the build is reproducible).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const dir = path.join(here, '..', 'releases')
const args = process.argv.slice(2)
const site = (args[0] ?? '').replace(/\/$/, '')
const build = args.includes('--build') ? args[args.indexOf('--build') + 1] : null
if (!/^https?:\/\//.test(site)) { console.error('usage: verify-release.mjs <https://site> [--build <dist>]'); process.exit(2) }
let bad = 0
const fail = (m) => { console.log('✗', m); bad++ }
const ok = (m) => console.log('✓', m)
const sha = (b, alg = 'sha256', enc = 'hex') => crypto.createHash(alg).update(b).digest(enc)
const get = async (p) => { const r = await fetch(site + '/' + p, { cache: 'no-store' }); if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`); return Buffer.from(await r.arrayBuffer()) }

const live = await get('release.json')
const rel = JSON.parse(live)
console.log(`${site} says it runs commit ${rel.commit}`)
const signedFile = path.join(dir, `${rel.commit}.json`)
if (!fs.existsSync(signedFile)) fail(`no signed release ${rel.commit} in releases/ (git pull?)`)
else {
  const signed = fs.readFileSync(signedFile)
  if (!signed.equals(live)) fail('the live release.json differs from the signed one')
  const pub = crypto.createPublicKey(fs.readFileSync(path.join(dir, 'release-key.pub')))
  const sig = Buffer.from(fs.readFileSync(path.join(dir, `${rel.commit}.sig`), 'utf8').trim(), 'base64')
  crypto.verify(null, signed, pub, sig) ? ok('signed with the Averato release key') : fail('the signature does not verify')
}
for (const [f, h] of Object.entries(rel.files)) {
  try { const b = await get(f); if (sha(b) !== h) fail(`${f}: served with another hash`) } catch (e) { fail(e.message) }
}
const served = await get('index.html').catch(() => get(''))
const html = served.toString('utf8')
for (const m of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="\/?([^"]+\.(?:js|css))"[^>]*>/g)) {
  const f = m[1]
  if (!rel.files[f]) { fail(`index.html loads ${f}, which is not in the release`); continue }
  const want = 'sha384-' + sha(await get(f), 'sha384', 'base64')
  if (!m[0].includes(`integrity="${want}"`)) fail(`${f}: no or wrong integrity hash in index.html`)
}
if (!bad) ok(`all ${Object.keys(rel.files).length} files served exactly as released, scripts and styles integrity-checked`)
if (build) {
  const mine = JSON.parse(fs.readFileSync(path.join(build, 'release.json')))
  const names = new Set([...Object.keys(mine.files), ...Object.keys(rel.files)])
  let diff = 0
  for (const f of names) if (mine.files[f] !== rel.files[f]) { diff++; if (diff <= 5) fail(`your build differs: ${f}`) }
  diff ? fail(`${diff} files differ from your build`) : ok('your own build of this commit is identical (reproducible)')
}
process.exit(bad ? 1 : 0)
