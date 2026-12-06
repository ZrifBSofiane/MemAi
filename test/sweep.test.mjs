// Sweep tests (0.17): whole-file serving under a budget + the query
// small-union auto-inline (the Obsidian read-all port, bench/OBSIDIAN.md).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { SELF, tempDir, makeCorpus } from '../scripts/test-helpers.mjs'
void SELF
import { MemoryStore } from '../src/store.mjs'
import { MemoryPages } from '../src/page.mjs'

const cleanup = []
test.after(() => {
  for (const dir of cleanup) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* Windows may hold the db briefly */ }
  }
})

/** Fresh indexed project; returns { root, store, pages } with the store open. */
async function project() {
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

test('sweep all serves whole bodies from disk on a fitting store', async () => {
  const { root, store, pages } = await project()
  try {
    const r = pages.sweep({ scope: 'all' })
    assert.ok(r.ok)
    assert.equal(r.fit, true, 'the small fixture store fits the default sweep budget')
    assert.ok(r.files.includes(path.join('src', 'auth.js').replaceAll('\\', '/')), 'auth.js swept')
    assert.match(r.text, /export function verifyToken/, 'whole body served, not signatures')
    assert.match(r.text, /# file .* \(swept whole\)/, 'per-file headers')
    assert.equal(r.truncated, false)
    // The reply measures its own payload honestly.
    assert.ok(r.tokens >= Math.floor(r.text.length / 4), 'token count covers the payload')
  } finally { store.close() }
})

test('sweep excludes over-budget files by name instead of clamping them', async () => {
  const { root, store, pages } = await project()
  try {
    // Fixture store totals ~285 tokens; at budget 300 the all-scope precheck
    // passes but the per-file headers push the last file past the budget, so
    // it is excluded by name.
    const r = pages.sweep({ scope: 'all', budget: 300 })
    assert.ok(r.ok)
    assert.equal(r.fit, false, 'not everything fits a 300-token budget once headers count')
    assert.ok(r.files.length >= 1, 'smaller files still fit')
    assert.ok(r.excluded.length >= 1, 'big files excluded')
    assert.match(r.text, /# not served \(budget 300\)/, 'exclusions are named in the reply')
    // Nothing served is silently clamped: each served body matches disk exactly.
    for (const f of r.files) {
      const disk = fs.readFileSync(path.join(root, f), 'utf8')
      assert.ok(r.text.includes(disk.trim()), `body of ${f} served whole`)
    }
  } finally { store.close() }
})

test('sweep with nothing servable returns the inventory fallback', async () => {
  const { store, pages } = await project()
  try {
    // all-scope: the store precheck fires (total > budget floor 200) -> inventory.
    const all = pages.sweep({ scope: 'all', budget: 50 })
    assert.ok(all.ok)
    assert.equal(all.fit, false)
    assert.equal(all.files.length, 0)
    assert.match(all.text, /store total ~\d+ tok exceeds budget/, 'all-scope precheck message')
    assert.match(all.text, /~\d+ tok/, 'the inventory names sizes')
    // files-scope with a missing path: excluded 'missing on disk' -> inventory
    // (budget defaults to 2500 here, hence the number in the message).
    const miss = pages.sweep({ scope: 'files', files: ['src/nope.js'] })
    assert.ok(miss.ok)
    assert.equal(miss.fit, false)
    assert.equal(miss.files.length, 0)
    assert.match(miss.text, /nothing fits budget 2500/)
    assert.match(miss.text, /missing on disk/)
  } finally { store.close() }
})

test('sweep q serves the query union; unknown scope errors cleanly', async () => {
  const { store, pages } = await project()
  try {
    const q = pages.query('verifyToken issueToken', {})
    const paths = [...new Set(q.hits.map((h) => h.path).filter(Boolean))]
    const r = pages.sweep({ scope: 'q', q: 'verifyToken issueToken' })
    assert.ok(r.ok)
    for (const p of paths) assert.ok(r.files.includes(p), `hit file ${p} in the sweep`)
    assert.match(r.text, /verifyToken/, 'union bodies served')
    const bad = pages.sweep({ scope: 'q', q: null })
    assert.equal(bad.ok, false)
    const empty = pages.sweep({ scope: 'files', files: [] })
    assert.equal(empty.ok, false)
  } finally { store.close() }
})

test('query auto-inlines whole bodies when every hit file fits the sweep budget', async () => {
  const { store, pages } = await project()
  try {
    const q = pages.query('verifyToken createInvoice', {})
    const paths = [...new Set(q.hits.map((h) => h.path).filter(Boolean))]
    assert.ok(paths.length >= 2, 'fixture has multi-file hits')
    const r = pages.query('verifyToken createInvoice', {})
    assert.ok(r.swept, 'reply reports the swept files')
    assert.deepEqual(r.swept, paths)
    assert.match(r.text, /export function verifyToken/, 'auth body inline')
    assert.match(r.text, /createInvoice/, 'billing body inline')
    assert.match(r.text, /swept whole/, 'header says so')
    assert.ok(!r.body, 'no _bodyPick section beside swept bodies')
    assert.equal(r.truncated, false, 'swept replies are not clamped by the query budget')
  } finally { store.close() }
})

test('an explicitly small query budget keeps the paged reply (cheap-peek contract)', async () => {
  const { store, pages } = await project()
  try {
    const r = pages.query('verifyToken createInvoice', { budget: 200 })
    assert.equal(r.swept, undefined, 'budget < DEFAULTS.query never triggers the sweep')
    assert.match(r.text, /use fault <symbol> or get <pageId>/, 'descriptor reply shape')
  } finally { store.close() }
})

test('sweep serves fresh disk content for a file edited after indexing', async () => {
  const { root, store, pages } = await project()
  try {
    const marker = 'export function brandNewHelper() { return "swept-fresh" }'
    fs.writeFileSync(path.join(root, 'src', 'auth.js'),
      fs.readFileSync(path.join(root, 'src', 'auth.js'), 'utf8') + marker + '\n')
    const r = pages.sweep({ scope: 'all' })
    assert.ok(r.ok)
    assert.match(r.text, /brandNewHelper/, 'sweep reads from disk, not the index')
    assert.match(r.text, /swept-fresh/)
  } finally { store.close() }
})
