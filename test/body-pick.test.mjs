// `query --body` candidates (0.14): symbol candidates beside the body so a
// wrong pick costs one fault, plus the no-evidence floor. The pick itself is
// unchanged (same scorer, pool, sort) — a scoring retry was measured and
// discarded; see bench/NEGATIVE-body-pick-2.md for its probes and numbers.
// Bench gate: tools/body-eval.mjs (expected-calls metric).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/test-helpers.mjs'
import { MemoryStore } from '../src/store.mjs'
import { MemoryPages } from '../src/page.mjs'

const cleanup = []
test.after(() => {
  for (const dir of cleanup) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* Windows may hold the db briefly */ }
  }
})

/** Fresh indexed project with a custom corpus; store left open. */
async function project(files) {
  const dir = tempDir()
  cleanup.push(dir)
  const root = path.join(dir, 'project')
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'pick-fixture', version: '1.0.0' }, null, 2))
  for (const [rel, body] of Object.entries(files ?? {})) fs.writeFileSync(path.join(root, rel), body)
  const store = new MemoryStore({ dbPath: path.join(root, '.memai', 'mem.db'), root })
  store.setMeta('root', root)
  const pages = new MemoryPages({ store, root })
  await pages.index({ maxFiles: 500 })
  return { root, store, pages }
}

test('body pick lists symbol candidates beside the body so a wrong pick costs one fault', async () => {
  const { store, pages } = await project({
    'src/render.js': 'export function renderToken(kind) { return `t:${kind}` }\n',
    'src/tokens.js': 'export function renderToken(kind) { return { kind, ts: Date.now() } }\nexport function formatTokens(n) { return `${n} tok` }\n',
  })
  try {
    const r = pages.query('render token', { k: 5, body: true })
    assert.ok(r.body?.ok, 'a body is picked')
    assert.ok(Array.isArray(r.body.candidates), 'body carries a candidates array')
    assert.ok(r.body.candidates.length >= 1, 'the twin definition is listed')
    assert.ok(r.body.candidates.length <= 5, 'candidates capped at 5')
    for (const c of r.body.candidates) {
      assert.ok(c.name && c.path, 'candidate has name and path')
      assert.notEqual(`${c.path}#${c.name}`, `${r.body.path}#${r.body.symbol}`, 'candidates exclude the chosen body')
    }
    // The twin symbol in the other file must be reachable with one more call
    // (a fault), not another query: it must appear as a candidate.
    const other = r.body.path === 'src/render.js' ? 'src/tokens.js' : 'src/render.js'
    assert.ok(r.body.candidates.some((c) => c.path === other), `twin file ${other} listed as a candidate`)
    assert.match(r.text, /candidates:/, 'text reply shows the candidates line')
    assert.ok(r.text.includes(other), 'candidates line carries the twin path')
  } finally { store.close() }
})

test('no-evidence queries answer body:none instead of an arbitrary symbol', async () => {
  const { store, pages } = await project({
    'src/thing.js': 'export function alphaBetaGamma() { return 1 }\n',
  })
  try {
    const r = pages.query('quantum flux capacitor', { k: 5, body: true })
    assert.ok(r.body === undefined || r.body?.ok === false, 'zero-evidence query refuses to guess a body')
    if (r.body?.ok === false) assert.match(r.body.error ?? '', /fault|get/, 'error points at the manual next call')
    assert.ok(!/candidates:/.test(r.text), 'no candidates line without a body')
  } finally { store.close() }
})
