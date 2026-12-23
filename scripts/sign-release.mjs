#!/usr/bin/env node
// Sign a built web app's release.json with Averato's release key (Ed25519)
// and publish it in this repository: releases/<commit>.json and .sig.
//   node scripts/sign-release.mjs <release.json> [key.pem]
// The key (default $APM_RELEASE_KEY) never leaves the signing machine; its
// public half is releases/release-key.pub, in this repository. A key
// protected with a passphrase (scripts/protect-release-key.sh) needs it in
// $APM_RELEASE_KEY_PASS (scripts/release.sh asks for it, never stored).
// With --new-key <key.pem>: make a new key pair (the private one 0600).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const dir = path.join(here, '..', 'releases')
const [a, b] = process.argv.slice(2)
if (a === '--new-key') {
  if (!b || fs.existsSync(b)) { console.error('usage: --new-key <new key.pem> (not overwriting)'); process.exit(2) }
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
  fs.writeFileSync(b, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  fs.writeFileSync(path.join(dir, 'release-key.pub'), publicKey.export({ type: 'spki', format: 'pem' }))
  console.log('new release key; public key in releases/release-key.pub')
  process.exit(0)
}
const keyFile = b ?? process.env.APM_RELEASE_KEY
if (!a || !keyFile) { console.error('usage: sign-release.mjs <release.json> [key.pem]'); process.exit(2) }
const bytes = fs.readFileSync(a)
const rel = JSON.parse(bytes)
if (!/^[0-9a-f]{40}$/.test(rel.commit)) { console.error(`not a release build (commit ${rel.commit})`); process.exit(1) }
const pem = fs.readFileSync(keyFile)
const key = /ENCRYPTED/.test(pem)
  ? crypto.createPrivateKey({ key: pem, passphrase: process.env.APM_RELEASE_KEY_PASS ?? (console.error('the release key needs its passphrase (APM_RELEASE_KEY_PASS)'), process.exit(1)) })
  : crypto.createPrivateKey(pem)
const pub = crypto.createPublicKey(fs.readFileSync(path.join(dir, 'release-key.pub')))
if (!crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).equals(pub.export({ type: 'spki', format: 'der' }))) {
  console.error('this key is not the published release key'); process.exit(1)
}
const sig = crypto.sign(null, bytes, key).toString('base64')
fs.writeFileSync(path.join(dir, `${rel.commit}.json`), bytes)
fs.writeFileSync(path.join(dir, `${rel.commit}.sig`), sig + '\n')
console.log(`signed release ${rel.commit} (${Object.keys(rel.files).length} files)`)
