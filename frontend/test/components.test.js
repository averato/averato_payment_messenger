// Every component a screen uses must exist in the file that uses it.
//
// This test exists because of a real fault that reached live: removing a card
// from AverView.jsx took the neighbouring ChainTrouble function with it — the
// two sat between the same markers — while the <ChainTrouble /> in the screen
// stayed. The build succeeded, 151 unit tests passed, and the AVER tab threw
// "ChainTrouble is not defined" for every signed-in person. A bundler does not
// catch a free identifier in JSX, and nothing else here renders a whole screen.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const DIR = new URL('../src/components/', import.meta.url).pathname
const HTML = /^[a-z]/                                    // <div>, <img>: the browser's own
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.jsx'))

test('no screen uses a component that is not defined or imported in it', () => {
  const missing = []
  for (const file of files) {
    const src = fs.readFileSync(path.join(DIR, file), 'utf8')
    const used = new Set([...src.matchAll(/<([A-Za-z][\w.]*)[\s/>]/g)].map((m) => m[1]))
    for (const name of used) {
      if (HTML.test(name) || name.includes('.')) continue
      const defined = new RegExp(`(function|const|class)\\s+${name}\\b`).test(src)
      const imported = new RegExp(`import[^;]*\\b${name}\\b[^;]*from`, 's').test(src)
      if (!defined && !imported) missing.push(`${file}: <${name}>`)
    }
  }
  assert.deepEqual(missing, [], `used but never defined:\n  ${missing.join('\n  ')}`)
})

test('no component file is left importing something it no longer uses', () => {
  // The other half of the same mistake: a removal that leaves the import behind.
  const stale = []
  for (const file of files) {
    const src = fs.readFileSync(path.join(DIR, file), 'utf8')
    for (const m of src.matchAll(/^import\s+(\w+)\s+from\s+'\.\/(\w+)\.jsx'/gm)) {
      const name = m[1]
      const body = src.slice(src.indexOf('\n', m.index))
      if (!new RegExp(`<${name}[\\s/>]`).test(body)) stale.push(`${file}: ${name}`)
    }
  }
  assert.deepEqual(stale, [], `imported but never used:\n  ${stale.join('\n  ')}`)
})

test('every lib function a screen calls actually exists in that lib', () => {
  // The fault this guards, which has now happened three times in one day:
  // removing something from a lib leaves the call in the screen, the bundler
  // says nothing, and the screen dies at runtime with "(void 0) is not a
  // function" — the decisions card after vote.proposals() was renamed, and the
  // whole metered-sessions section (rings.sessions, openSession, paySession,
  // cancelSession, reclaimSessions) after removing the business card took it
  // with it. Components.test.js above catches a missing <Component>; this
  // catches a missing module.function(), which no build step sees.
  const LIB = new URL('../src/lib/', import.meta.url).pathname
  const exportsOf = (file) => {
    const src = fs.readFileSync(path.join(LIB, file), 'utf8')
    const names = new Set()
    for (const m of src.matchAll(/export\s+(?:const|let|function|async function|class)\s+(\w+)/g)) names.add(m[1])
    for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
      for (const part of m[1].split(',')) names.add(part.split(/\s+as\s+/).pop().trim())
    }
    // `export * from './x.js'` re-exports everything that file exports.
    for (const m of src.matchAll(/export\s*\*\s*from\s*'\.\/([\w.-]+)'/g)) {
      for (const n of exportsOf(m[1])) names.add(n)
    }
    return names
  }
  const missing = []
  for (const file of files) {
    const src = fs.readFileSync(path.join(DIR, file), 'utf8')
    for (const imp of src.matchAll(/import\s*\*\s*as\s+(\w+)\s+from\s*'\.\.\/lib\/([\w.-]+)'/g)) {
      const [, alias, lib] = imp
      let known
      try { known = exportsOf(lib) } catch { continue }
      for (const use of src.matchAll(new RegExp(`\\b${alias}\\.(\\w+)\\s*\\(`, 'g'))) {
        if (!known.has(use[1])) missing.push(`${file}: ${alias}.${use[1]}() is not exported by lib/${lib}`)
      }
    }
  }
  assert.deepEqual(missing, [], `called but not exported:\n  ${missing.join('\n  ')}`)
})

const GLOBALS = new Set(['Math', 'JSON', 'Object', 'Array', 'Number', 'String', 'Date', 'Promise', 'BigInt',
  'Boolean', 'Symbol', 'console', 'window', 'document', 'navigator', 'crypto', 'location', 'history', 'Intl',
  'URL', 'URLSearchParams', 'Uint8Array', 'TextEncoder', 'TextDecoder', 'Error', 'Set', 'Map', 'WeakMap',
  'localStorage', 'sessionStorage', 'indexedDB', 'performance', 'Notification', 'Reflect', 'RegExp', 'atob',
  'btoa', 'fetch', 'caches', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Blob', 'File', 'FileReader',
  'Image', 'Audio', 'MediaStream', 'RTCPeerConnection', 'AbortController', 'structuredClone', 'process'])

function unknownCalls(src) {
  const out = []
    // Names that exist in this file: imports of every form, and declarations.
  const known = new Set()
  for (const m of src.matchAll(/import\s+(\w+)\s*(?:,|from)/g)) known.add(m[1])
  for (const m of src.matchAll(/import\s*\*\s*as\s+(\w+)/g)) known.add(m[1])
  for (const m of src.matchAll(/import\s*(?:\w+\s*,\s*)?\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) { const n = part.split(/\s+as\s+/).pop().trim(); if (n) known.add(n) }
  }
  for (const m of src.matchAll(/\b(?:const|let|var|function|class)\s+(\w+)/g)) known.add(m[1])
  // Destructuring: const [items, setItems] = …, const { a, b: c } = …
  for (const m of src.matchAll(/\b(?:const|let|var)\s*\[([^\]]*)\]/g)) {
    for (const part of m[1].split(',')) { const n = part.replace(/=.*/, '').replace('...', '').trim(); if (n) known.add(n) }
  }
  for (const m of src.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) { const n = part.split(':').pop().replace(/=.*/, '').replace('...', '').trim(); if (n) known.add(n) }
  }
  // Function parameters, including function name(a, b) and async (a, b) =>
  for (const m of src.matchAll(/function\s*\w*\s*\(([^)]*)\)/g)) {
    for (const part of m[1].split(',')) { const n = part.replace(/=.*/, '').replace(/[{}[\]]/g, '').split(':').pop().trim(); if (n) known.add(n) }
  }
  // for (const x of …), for (let i = …)
  for (const m of src.matchAll(/for\s*\(\s*(?:const|let|var)\s+(\w+)/g)) known.add(m[1])
  for (const m of src.matchAll(/\(\s*\{([^}]*)\}\s*\)/g)) for (const part of m[1].split(',')) known.add(part.split(/[=:]/)[0].trim())
  for (const m of src.matchAll(/\(([\w\s,]*)\)\s*=>/g)) for (const part of m[1].split(',')) known.add(part.trim())
  for (const m of src.matchAll(/(\w+)\s*=>/g)) known.add(m[1])
  for (const m of src.matchAll(/catch\s*\(\s*(\w+)\s*\)/g)) known.add(m[1])
  // Strip strings, comments and JSX text so a dotted word in prose is not a call.
  const code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/`(?:\\.|[^`\\])*`/g, '""').replace(/'(?:\\.|[^'\\])*'/g, '""').replace(/"(?:\\.|[^"\\])*"/g, '""')
  // Not after a '/': that is a regex literal's flags, as in /…/i.test(x).
  for (const m of code.matchAll(/(?<![\w.$/])([a-z_$][\w$]*)\.[\w$]+\s*\(/g)) {
    const name = m[1]
    if (!known.has(name) && !GLOBALS.has(name)) out.push(`${name}.…() `)
  }
  return out
}

test('no screen calls a method on a name it never imported or defined', () => {
  // The third shape of the same fault, caught while writing it: MarketView
  // imports marketfmt by name, and I wrote f.ringOf(...) as if it had
  // `import * as f`. The build accepts a free identifier, and the check above
  // only looks at aliases that ARE imported — so `f` would have been undefined
  // the first time somebody opened the market.
  const missing = []
  for (const file of files) {
    const src = fs.readFileSync(path.join(DIR, file), 'utf8')
    for (const n of unknownCalls(src)) missing.push(`${file}: ${n} is never imported or defined`)
  }
  assert.deepEqual([...new Set(missing)], [], `called on an unknown name:\n  ${[...new Set(missing)].join('\n  ')}`)
})

test('the guard itself catches the mistake it was written for', () => {
  // Checked against a snippet rather than by breaking a real screen and
  // restoring it: restoring from git would also discard work in progress.
  const broken = `import { CATEGORIES, ringOf } from '../lib/marketfmt.js'
    const price = (tm) => f.ringOf(tm)`
  assert.ok(unknownCalls(broken).some((x) => x.startsWith('f.')), 'f.ringOf() on a name never imported must be caught')
  const fixed = `import { CATEGORIES, ringOf } from '../lib/marketfmt.js'
    const price = (tm) => ringOf(tm)`
  assert.deepEqual(unknownCalls(fixed), [])
  // A regex literal's flags are not a call, and a destructured state is a name.
  assert.deepEqual(unknownCalls(`const ok = /^x$/i.test(s); const [items, setItems] = useState([]); items.map((x) => x)`), [])
})
