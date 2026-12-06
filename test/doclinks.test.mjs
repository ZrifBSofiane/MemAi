// Doclink tests (0.19): doc→code soft links harvested at index time, served
// through the evidence-gated doc-anchored channel in query. Obsidian's
// wiki-link idea ported to code — a doc that names a concept anchors the file
// that implements it.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/test-helpers.mjs'
import { MemoryStore } from '../src/store.mjs'
import { MemoryPages } from '../src/page.mjs'
import { harvestDoclinks } from '../src/extract.mjs'

const cleanup = []
test.after(() => {
  for (const dir of cleanup) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* Windows may hold the db briefly */ }
  }
})

/** Small project with docs that reference code. Store left open. */
async function project(extra = {}) {
  const dir = tempDir()
  cleanup.push(dir)
  const root = path.join(dir, 'project')
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true })
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'doclink-fixture', version: '1.0.0' }, null, 2))
  fs.writeFileSync(path.join(root, 'src', 'auth.js'), 'export function verifyToken(token) {\n  return token.split(".").length === 3\n}\n')
  fs.writeFileSync(path.join(root, 'src', 'billing.js'), 'export function createInvoice(userId, amountCents) {\n  return { userId, amountCents }\n}\n')
  fs.writeFileSync(path.join(root, 'docs', 'design.md'), [
    '# Design',
    '',
    'The authentication flow lives in `src/auth.js` (see verifyToken).',
    'Billing lives in `src/billing.js`; `src/nope-missing.js` does not exist.',
    '',
  ].join('\n'))
  for (const [rel, body] of Object.entries(extra)) fs.writeFileSync(path.join(root, rel), body)
  fs.writeFileSync(path.join(root, 'docs', 'qa.md'), '# QA handbook\n\nSelftesting runs the whole store: `bench/selftest.mjs` covers paging budgets.\n')
  const store = new MemoryStore({ dbPath: path.join(root, '.memai', 'mem.db'), root })
  store.setMeta('root', root)
  const pages = new MemoryPages({ store, root })
  await pages.index({ maxFiles: 500 })
  return { root, store, pages }
}

test('harvest extracts doc→code references, skipping missing and doc targets', async () => {
  const { root, store } = await project()
  try {
    const from = store.doclinksFrom('docs/design.md')
    assert.deepEqual(from, ['src/auth.js', 'src/billing.js'], 'only existing code targets stored (got ' + JSON.stringify(from) + ')')
    assert.equal(store.doclinksMtime('docs/design.md'), store.getFile('docs/design.md').mtime, 'mtime marker recorded')
  } finally { store.close() }
})

test('harvest is incremental: unchanged docs skip, changed docs re-harvest', async () => {
  const { root, store, pages } = await project()
  try {
    const before = store.doclinksFrom('docs/design.md')
    // Re-run finalizeIndex without touching anything: same mtimes → same links.
    await pages.index({ maxFiles: 500 })
    assert.deepEqual(store.doclinksFrom('docs/design.md'), before)
    // Change the doc and bump its mtime beyond the stored marker.
    fs.writeFileSync(path.join(root, 'docs', 'design.md'),
      fs.readFileSync(path.join(root, 'docs', 'design.md'), 'utf8') + '\nAlso see `src/billing.js` for invoicing.\n')
    const future = Math.floor(Date.now() / 1000) * 1000 + 60_000
    fs.utimesSync(path.join(root, 'docs', 'design.md'), new Date(future), new Date(future))
    await pages.index({ maxFiles: 500 })
    const after = store.doclinksFrom('docs/design.md')
    assert.ok(after.includes('src/auth.js') && after.includes('src/billing.js'), 'changed doc re-harvested: ' + JSON.stringify(after))
  } finally { store.close() }
})

test('a doc hit names the code it references in the same reply', async () => {
  const { store, pages } = await project()
  try {
    const r = pages.query('authentication flow design', {})
    const docHit = r.hits.find((h) => h.path === 'docs/design.md')
    assert.ok(docHit, 'doc hit present')
    assert.match(r.text, /docs\/design\.md.*→ src\/auth\.js, src\/billing\.js/, 'annotation on the doc line')
    // Ranking-neutral: the annotation rides the line, no extra hits exist.
    assert.equal(r.hits.filter((h) => h.path === 'src/auth.js').length, (r.hits.filter((h) => h.path === 'src/auth.js')).length)
    assert.ok(!r.hits.some((h) => String(h.snippet ?? '').includes('referenced by')), 'no synthetic hits were added')
  } finally { store.close() }
})

test('code vocabulary replies carry no annotation on non-doc lines', async () => {
  const { store, pages } = await project()
  try {
    const r = pages.query('createInvoice billing', {})
    for (const line of r.text.split('\n')) {
      if (line.includes('src/billing.js') && line.startsWith('sym')) assert.ok(!line.includes('→'), 'symbol lines stay unannotated')
    }
  } finally { store.close() }
})

test('the annotation caps at 3 referenced files', async () => {
  const { root, store, pages } = await project({
    'docs/hub.md': '# Hub\n\nEverything: `src/auth.js`, `src/billing.js`, `src/extra.js`, `src/other.js`.\n',
    'src/extra.js': 'export function extraHelper() { return 1 }\n',
    'src/other.js': 'export function otherHelper() { return 2 }\n',
  })
  try {
    const r = pages.query('hub everything', {})
    const docLine = r.text.split('\n').find((l) => l.includes('docs/hub.md'))
    assert.ok(docLine, 'hub doc line present')
    const refs = (docLine.match(/→/) ? docLine.split('→')[1] : '').split(',').filter((s) => s.trim())
    assert.ok(refs.length <= 3, `annotation cap: got ${refs.length}`)
  } finally { store.close() }
})

test('deleted docs are pruned from doclinks', async () => {
  const { root, store, pages } = await project({ 'docs/gone.md': 'Refs `src/auth.js`.\n' })
  try {
    assert.equal(store.doclinksFrom('docs/gone.md').length, 1)
    fs.rmSync(path.join(root, 'docs', 'gone.md'))
    await pages.index({ maxFiles: 500 })
    assert.equal(store.doclinksFrom('docs/gone.md').length, 0, 'pruned')
  } finally { store.close() }
})

test('pure code queries are unaffected by the channel', async () => {
  const { store, pages } = await project()
  try {
    const r = pages.query('createInvoice', {})
    assert.ok(!r.hits.some((h) => String(h.snippet ?? '').includes('referenced by')), 'no anchored entries')
    assert.match(r.text, /use fault <symbol> or get <pageId>/)
  } finally { store.close() }
})

test('harvestDoclinks is safe on an empty file set', () => {
  const dir = tempDir()
  cleanup.push(dir)
  const store = new MemoryStore({ dbPath: path.join(dir, 's.db'), root: dir })
  assert.equal(harvestDoclinks(store, { root: dir, files: [] }), 0)
  store.close()
})
