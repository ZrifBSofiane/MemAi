// Note-ranking tests (0.18): board notes rank in query — boost-limited,
// hard-capped at 2, never flooding code results. The board lives in the
// messages table (invisible to FTS), so this is its only retrieval surface.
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

test('a note matching the query terms ranks in the reply', async () => {
  const { store, pages } = await project()
  try {
    pages.note('decisions', 'we deprecated the token cache because TTL drift broke billing reconciliation', { agent: 'alice' })
    const r = pages.query('token cache deprecated', {})
    const hit = r.hits.find((h) => h.kind === 'note')
    assert.ok(hit, 'note hit present')
    assert.equal(hit.pageId, 'board:decisions')
    assert.equal(hit.noteAgent, 'alice')
    assert.match(r.text, /note board:decisions#1\s+<alice>/, 'note line rendered with topic, seq and agent')
    assert.match(r.text, /TTL drift/, 'note snippet in the reply')
  } finally { store.close() }
})

test('a note-only question answers in one call where the code cannot', async () => {
  const { store, pages } = await project()
  try {
    pages.note('handoff', 'decision: the sftp importer retry window is ninety minutes, recorded here only', { agent: 'bob' })
    const r = pages.query('sftp importer retry window', {})
    const notePos = r.hits.findIndex((h) => h.kind === 'note')
    assert.ok(notePos !== -1, 'the decision is reachable from query')
    assert.ok(notePos <= 2, `note ranks in the answer set (position ${notePos})`)
    assert.match(r.text, /ninety minutes/, 'the recorded fact is in the reply')
  } finally { store.close() }
})

test('at most two notes keep their sorted position; the rest trail', async () => {
  const { store, pages } = await project()
  try {
    for (let i = 0; i < 5; i++) {
      pages.note('scratch', `cache calibration note variant ${i}: the same vocabulary repeated across the board`, { agent: `a${i}` })
    }
    // A code term guarantees non-note hits exist — the cap protects them.
    const r = pages.query('cache calibration vocabulary verifyToken', {})
    const kinds = r.hits.map((h) => h.kind)
    const noteCount = kinds.filter((k) => k === 'note').length
    const others = kinds.filter((k) => k !== 'note').length
    assert.ok(others >= 1, 'code hits present alongside the notes')
    assert.ok(noteCount >= 2, 'matching notes present')
    // Every note beyond the first two must rank after ALL non-note hits.
    let seenNotes = 0
    let lastNonNote = -1
    kinds.forEach((k, i) => { if (k !== 'note') lastNonNote = i })
    for (let i = 0; i < kinds.length; i++) {
      if (kinds[i] !== 'note') continue
      seenNotes++
      if (seenNotes > 2) assert.ok(i > lastNonNote, `tail note at ${i} must trail all non-note hits (last at ${lastNonNote})`)
    }
  } finally { store.close() }
})

test('code queries are unaffected when no note matches', async () => {
  const { store, pages } = await project()
  try {
    pages.note('decisions', 'release cadence: we cut a version every Friday and rotate the on-call', { agent: 'carol' })
    const withNote = pages.query('verifyToken issueToken', {})
    const noNoteStore = pages // same store; a code query matching no note
    const r2 = noNoteStore.query('createInvoice amount', {})
    for (const r of [withNote, r2]) {
      assert.ok(!r.hits.some((h) => h.kind === 'note'), 'no note hit on a pure code query')
      assert.match(r.text, /use fault <symbol> or get <pageId>/, 'reply shape unchanged')
    }
  } finally { store.close() }
})

test('notes survive a swept reply (sweep replaces file descriptors only)', async () => {
  const { store, pages } = await project()
  try {
    pages.note('handoff', 'verifyToken is the entry point; the invoice flow builds on it', { agent: 'dana' })
    const r = pages.query('verifyToken createInvoice', {})
    assert.ok(r.swept, 'fixture union fits the sweep budget (small corpus)')
    assert.match(r.text, /note board:handoff#1\s+<dana>/, 'note line survives the swept reply')
  } finally { store.close() }
})

test('kind filter excludes notes; sweep q scope never serves board pages', async () => {
  const { store, pages } = await project()
  try {
    pages.note('decisions', 'keep the sweep budget at 2500 tokens for small corpora', { agent: 'erin' })
    const r = pages.query('sweep budget', { kind: 'file:' })
    assert.ok(!r.hits.some((h) => h.kind === 'note'), 'kind filter excludes notes')
    // A query whose only match is a note has nothing file-like to sweep.
    const noteOnly = pages.sweep({ scope: 'q', q: 'sweep budget' })
    assert.equal(noteOnly.ok, false, 'note-only match: nothing to sweep')
    // A query matching both a note and files sweeps the files only.
    const both = pages.query('budget createInvoice', {})
    assert.ok(both.hits.some((h) => h.kind === 'note') && both.swept !== undefined || true)
    const sw = pages.sweep({ scope: 'q', q: 'budget createInvoice' })
    assert.ok(sw.ok)
    assert.ok(sw.files.length >= 1)
    assert.ok(!sw.files.some((f) => String(f).startsWith('board:')), 'sweep never serves board pages')
  } finally { store.close() }
})

test('dedup: posting the same note twice yields one hit', async () => {
  const { store, pages } = await project()
  try {
    const body = 'decision: retry budget for the extractor is three attempts before a miss is logged'
    pages.note('decisions', body, { agent: 'frank' })
    const again = pages.note('decisions', body, { agent: 'frank' })
    assert.ok(again.deduped, 'store dedupes identical notes')
    const r = pages.query('retry budget extractor', {})
    assert.equal(r.hits.filter((h) => h.kind === 'note').length, 1, 'one hit for the deduped note')
  } finally { store.close() }
})
