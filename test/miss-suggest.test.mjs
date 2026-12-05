// Miss replies must carry information instead of a dead end: a fault that
// names no symbol suggests the nearest indexed names (did-you-mean), and a
// query that half-matches names the terms with no match. Both keep ok:false /
// hit semantics — they only make the NEXT call land.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDir, makeCorpus } from '../scripts/test-helpers.mjs'
import { MemoryStore } from '../src/store.mjs'
import { MemoryPages } from '../src/page.mjs'

const cleanup = []
test.after(() => {
  for (const dir of cleanup) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* Windows may hold the db briefly */ }
  }
})

async function indexedProject() {
  const dir = tempDir()
  cleanup.push(dir)
  const root = path.join(dir, 'project')
  fs.mkdirSync(root, { recursive: true })
  makeCorpus(root)
  const store = new MemoryStore({ dbPath: path.join(root, '.memai', 'mem.db'), root })
  store.setMeta('root', root)
  const pages = new MemoryPages({ store, root })
  await pages.index({ maxFiles: 500 })
  return { root, store, pages }
}

test('a near-miss fault suggests the closest symbol with its location', async () => {
  const { store, pages } = await indexedProject()
  try {
    // 'verfyToken' is not an exact/prefix/substring match for anything, so the
    // lookup misses — the suggestion must bridge it to verifyToken.
    const f = pages.fault('verfyToken')
    assert.equal(f.ok, false)
    assert.ok(Array.isArray(f.suggestions) && f.suggestions.length >= 1, 'expected suggestions')
    assert.equal(f.suggestions[0].name, 'verifyToken')
    assert.equal(f.suggestions[0].path, 'src/auth.js')
    assert.match(f.text, /# fault verfyToken — no match/)
    assert.match(f.text, /did you mean: verifyToken \(src\/auth\.js:\d+\)/)
    // The suggestion must be a usable next call, not prose: faulting it lands.
    const next = pages.fault(f.suggestions[0].name)
    assert.ok(next.ok, next.error)
    assert.equal(next.symbol, 'verifyToken')
  } finally { store.close() }
})

test('a file-scoped near-miss suggests the in-file and global candidates', async () => {
  const { store, pages } = await indexedProject()
  try {
    const f = pages.fault('src/auth.js#issueTokn')
    assert.equal(f.ok, false)
    assert.ok(f.suggestions.some((s) => s.name === 'issueToken'))
    assert.match(f.text, /did you mean: .*issueToken/)
  } finally { store.close() }
})

test('a far-off name gets no wild guesses (threshold) but stays a clean miss', async () => {
  const { store, pages } = await indexedProject()
  try {
    const f = pages.fault('zzqqxx999')
    assert.equal(f.ok, false)
    assert.equal(f.suggestions, undefined)
    assert.match(f.text, /# fault zzqqxx999 — no match/)
    assert.ok(!f.text.includes('did you mean'))
  } finally { store.close() }
})

test('a query whose terms half-match names the unmatched terms', async () => {
  const { store, pages } = await indexedProject()
  try {
    const q = pages.query('verifyToken zzznomatch', { k: 5 })
    assert.ok(q.ok)
    assert.ok(q.hits.length >= 1, 'verifyToken must still hit')
    assert.deepEqual(q.unmatchedTerms, ['zzznomatch'])
    assert.match(q.text, /# terms with no match: zzznomatch/)
  } finally { store.close() }
})

test('a zero-hit query reports the unmatched terms and closest symbols', async () => {
  const { store, pages } = await indexedProject()
  try {
    const q = pages.query('billingz', { k: 5 })
    assert.ok(q.ok)
    assert.equal(q.hits.length, 0)
    assert.match(q.text, /no hits/)
    assert.match(q.text, /closest symbols:.*[Bb]illing/)
  } finally { store.close() }
})

test('all-matched queries stay byte-clean (no noise lines)', async () => {
  const { store, pages } = await indexedProject()
  try {
    const q = pages.query('verifyToken', { k: 5 })
    assert.ok(q.ok)
    assert.deepEqual(q.unmatchedTerms, [])
    assert.ok(!q.text.includes('no match'), q.text)
  } finally { store.close() }
})
