// Comment indexing: the doc comment directly above a symbol rides its
// signature (file page text + query snippets), so a natural-language query can
// reach code whose *name* never mentions the concept. EXTRACTOR_VERSION bumps
// to force a full re-index when this lands.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/test-helpers.mjs'
import { MemoryStore } from '../src/store.mjs'
import { MemoryPages } from '../src/page.mjs'
import { extractSymbols, EXTRACTOR_VERSION } from '../src/extract.mjs'

const cleanup = []
test.after(() => {
  for (const dir of cleanup) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* Windows may hold the db briefly */ }
  }
})

test('extractor version bumps for comment capture', () => {
  assert.equal(EXTRACTOR_VERSION, 'x3')
})

test('a // comment above a symbol is captured into its signature', () => {
  const src = [
    '// Computes the session budget from the char/token rate.',
    'export function budgetFor(chars) {',
    '  return Math.ceil(chars / 3.966)',
    '}',
    '',
    'export function unrelated() { return 1 }',
  ].join('\n')
  const { symbols } = extractSymbols(src, 'js')
  const b = symbols.find((s) => s.name === 'budgetFor')
  const u = symbols.find((s) => s.name === 'unrelated')
  assert.match(b.signature, /Computes the session budget/)
  assert.match(b.signature, /export function budgetFor/)
  assert.ok(!u.signature.includes('—'), `uncommented symbol must keep a plain signature: ${u.signature}`)
})

test('a JSDoc block summary is captured; the block ends at the marker line', () => {
  const src = [
    '/**',
    ' * Compare a stored row against the file on disk.',
    ' * Returns same | changed | missing.',
    ' */',
    'export function diskDiff(row) {',
    '  return "same"',
    '}',
  ].join('\n')
  const { symbols } = extractSymbols(src, 'js')
  const d = symbols.find((s) => s.name === 'diskDiff')
  assert.match(d.signature, /Compare a stored row against the file on disk/)
})

test('a blank line breaks comment attribution (no stale comments)', () => {
  const src = [
    '// This comment belongs to nothing.',
    '',
    'export function lonely() { return 1 }',
  ].join('\n')
  const { symbols } = extractSymbols(src, 'js')
  const l = symbols.find((s) => s.name === 'lonely')
  assert.ok(!l.signature.includes('—'), `blank-line-separated comment must not attach: ${l.signature}`)
})

test('end to end: a query on comment words reaches the file whose names are silent', async () => {
  const dir = tempDir()
  cleanup.push(dir)
  const root = path.join(dir, 'project')
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"comment-fixture","version":"1.0.0","type":"module"}')
  fs.writeFileSync(path.join(root, 'src', 'opaque.js'), [
    '// Throttles the flush pipeline so SQLite writes never overlap.',
    'export function gate(opts) {',
    '  return opts',
    '}',
    '',
  ].join('\n'))
  const store = new MemoryStore({ dbPath: path.join(root, '.memai', 'mem.db'), root })
  store.setMeta('root', root)
  const pages = new MemoryPages({ store, root })
  await pages.index({ maxFiles: 100 })
  try {
    // "gate" alone is generic; the comment words name the concept. auto-rg
    // would find them in bodies — the indexed page must find them first, so
    // the hit must be a ranked page/symbol hit, not an rg 'text' hit.
    const q = pages.query('throttles flush pipeline sqlite', { k: 5 })
    assert.ok(q.ok)
    assert.ok(q.hits.some((h) => h.path === 'src/opaque.js' && (h.kind === 'page' || h.kind === 'symbol')),
      `expected an indexed (non-rg) hit for the comment words, got: ${q.hits.map((h) => `${h.kind}:${h.path}`).join(', ')}`)
    // The snippet the query shows carries the comment text.
    const hit = q.hits.find((h) => h.path === 'src/opaque.js' && h.symbol === 'gate')
    if (hit) assert.match(hit.snippet, /Throttles the flush pipeline/)
  } finally { store.close() }
})
