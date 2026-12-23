// Trusting the web app's code. After the build:
// - every script and stylesheet in index.html gets Subresource Integrity
//   (sha384): the browser refuses a file that is not the one built;
// - dist/release.json lists the SHA-256 of every file served, with the git
//   commit it was built from. Averato signs it (scripts/sign-release.mjs);
//   anyone checks the live site against the signature and against their own
//   build of the same commit (scripts/verify-release.mjs). The build is
//   reproducible: the same commit, lockfile and Node give the same bytes.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

const commit = () => {
  if (process.env.APM_RELEASE) return process.env.APM_RELEASE
  try { return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return 'dev' }
}
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])
export const UNLISTED = new Set(['release.json', 'release.sig'])

export default function release() {
  let out
  return {
    name: 'averato-release',
    apply: 'build',
    configResolved(c) { out = path.resolve(c.root, c.build.outDir) },
    closeBundle() {
      const index = path.join(out, 'index.html')
      const html = fs.readFileSync(index, 'utf8').replace(/<(script|link)\b([^>]*?)\s(src|href)="(\/assets\/[^"]+\.(?:js|css))"([^>]*)>/g,
        (tag, el, pre, attr, url, post) => {
          if (/\bintegrity=/.test(tag)) return tag
          const sri = 'sha384-' + createHash('sha384').update(fs.readFileSync(path.join(out, url))).digest('base64')
          const cors = /\bcrossorigin\b/.test(tag) ? '' : ' crossorigin'
          return `<${el}${pre} ${attr}="${url}"${post} integrity="${sri}"${cors}>`
        })
      fs.writeFileSync(index, html)
      const files = {}
      for (const f of walk(out).map((f) => path.relative(out, f).split(path.sep).join('/')).sort()) {
        if (!UNLISTED.has(f)) files[f] = createHash('sha256').update(fs.readFileSync(path.join(out, f))).digest('hex')
      }
      fs.writeFileSync(path.join(out, 'release.json'), JSON.stringify({ app: 'averato-messenger', commit: commit(), files }, null, 1) + '\n')
    },
  }
}
