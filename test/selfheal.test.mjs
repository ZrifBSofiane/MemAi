// Serve-time self-heal: a stale file that is the *direct serve target* of
// fault/get must be re-distilled in-process so the reply is fresh instead of a
// [STALE] pointer that costs the agent another request. A total symbol/query
// miss may also be caused by an unindexed edit, so the bounded stale sweep runs
// once before giving up. Finders keep their staleness labels (query), card/map
// keep the corpus-level scan, and disabled/read-only stores keep the old
// honest-stale behaviour.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { SELF, tempDir, makeCorpus, runNode } from '../scripts/test-helpers.mjs'
import { MemoryStore } from '../src/store.mjs'
import { MemoryPages } from '../src/page.mjs'

const cleanup = []
test.after(() => {
  for (const dir of cleanup) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* Windows may hold the db briefly */ }
  }
})

/** An indexed corpus fixture; returns { root, store, pages } with the store left open. */
async function indexedProject({ selfHeal } = {}) {
  const dir = tempDir()
  cleanup.push(dir)
  const root = path.join(dir, 'project')
  fs.mkdirSync(root, { recursive: true })
  makeCorpus(root)
  const store = new MemoryStore({ dbPath: path.join(root, '.memai', 'mem.db'), root })
  store.setMeta('root', root)
  const opts = selfHeal === undefined ? {} : { selfHeal }
  const pages = new MemoryPages({ store, root, ...opts })
  await pages.index({ maxFiles: 500 })
  return { root, store, pages }
}

test('fault of a brand-new symbol finds it by healing the changed file first', async () => {
  const { root, store, pages } = await indexedProject()
  try {
    fs.appendFileSync(path.join(root, 'src', 'auth.js'), '\nexport function freshHelper() { return 1 }\n')
    // The stale index cannot know freshHelper — only a serve-time heal can.
    const f = pages.fault('freshHelper')
    assert.ok(f.ok, f.error ?? 'expected the miss-heal retry to find freshHelper')
    assert.equal(f.symbol, 'freshHelper')
    assert.equal(f.stale, false)
    assert.ok(!f.text.includes('[STALE]'))
  } finally { store.close() }
})

test('fault path:line after a shifting edit serves the moved span, healed', async () => {
  const { root, store, pages } = await indexedProject()
  try {
    const file = path.join(root, 'src', 'auth.js')
    fs.writeFileSync(file, '// shifted\n// shifted\n' + fs.readFileSync(file, 'utf8'))
    // verifyToken moved from 4-7 to 6-9; line 8 is mid-symbol.
    const f = pages.fault('src/auth.js:8')
    assert.ok(f.ok, f.error)
    assert.equal(f.symbol, 'verifyToken')
    assert.equal(f.line, 6)
    assert.equal(f.lineEnd, 9)
    assert.match(f.text, /\(complete\)/)
    assert.ok(!f.text.includes('[STALE]'))
    assert.ok(!f.text.includes('(window)'))
  } finally { store.close() }
})

test('get file:<path> heals the page instead of reporting stale', async () => {
  const { root, store, pages } = await indexedProject()
  try {
    fs.appendFileSync(path.join(root, 'src', 'auth.js'), '\nexport function freshHelper() { return 1 }\n')
    const g = pages.get('file:src/auth.js')
    assert.equal(g.stale, false)
    assert.ok(!g.text.includes('[STALE]'))
    assert.match(g.text, /freshHelper/, 'healed page text must carry the new symbol')
  } finally { store.close() }
})

test('selfHeal:false keeps the honest-stale behaviour on fault and get', async () => {
  const { root, store, pages } = await indexedProject({ selfHeal: false })
  try {
    fs.appendFileSync(path.join(root, 'src', 'auth.js'), '\nexport function freshHelper() { return 1 }\n')
    const f = pages.fault('verifyToken')
    assert.ok(f.ok, f.error)
    assert.equal(f.stale, true)
    assert.match(f.text, /STALE: file changed since index/)
    const g = pages.get('file:src/auth.js')
    assert.equal(g.stale, true)
    assert.match(g.text, /STALE: file changed on disk/)
    const miss = pages.fault('freshHelper')
    assert.equal(miss.ok, false, 'without heal the new symbol is unreachable')
  } finally { store.close() }
})

test('staleCheck=false disables the heal too', async () => {
  const { root, store, pages } = await indexedProject()
  try {
    fs.appendFileSync(path.join(root, 'src', 'auth.js'), '\nexport function freshHelper() { return 1 }\n')
    pages.staleCheck = false
    const f = pages.fault('freshHelper')
    assert.equal(f.ok, false, 'no stale check -> no heal -> symbol stays unknown')
  } finally { store.close() }
})

test('query marks stale hits without healing (finder stays honest)', async () => {
  const { root, store, pages } = await indexedProject()
  try {
    fs.appendFileSync(path.join(root, 'src', 'auth.js'), '\nexport function freshHelper() { return 1 }\n')
    const q = pages.query('verifyToken', { k: 5 })
    assert.ok(q.ok)
    assert.equal(q.hits[0].stale, true)
    assert.match(q.text, /\[STALE\]/)
  } finally { store.close() }
})

test('card/map keep the corpus scan (they never heal)', async () => {
  const { root, store, pages } = await indexedProject()
  try {
    fs.appendFileSync(path.join(root, 'src', 'auth.js'), '\nexport function freshHelper() { return 1 }\n')
    const card = pages.card()
    assert.equal(card.stale, true)
    assert.match(card.text, /STALE: 1 changed/)
  } finally { store.close() }
})

test('a read-only store cannot heal and keeps the stale label', async () => {
  const dir = tempDir()
  cleanup.push(dir)
  const root = path.join(dir, 'project')
  fs.mkdirSync(root, { recursive: true })
  makeCorpus(root)
  const { indexPath } = await import('../scripts/test-helpers.mjs')
  await indexPath(root)
  fs.appendFileSync(path.join(root, 'src', 'auth.js'), '\nexport function freshHelper() { return 1 }\n')
  const res = await runNode([SELF.bin, 'fault', 'verifyToken', '--text', '--read-only', '--root', root], { cwd: root })
  assert.equal(res.code, 0, res.stderr)
  assert.match(res.stdout, /\[STALE/, 'read-only fault must serve the stored (stale) slice')
  assert.ok(!res.stdout.includes('freshHelper'))
})
