// Fault auto-complete: with no explicit budget, a symbol whose whole body fits
// the 2,500-token cap is returned complete in one call instead of truncating
// at the 1,200 default and forcing a re-fault with a raised budget. Explicit
// budgets always win; batch slices keep their divided share.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/test-helpers.mjs'
import { MemoryStore } from '../src/store.mjs'
import { MemoryPages, DEFAULTS, FAULT_AUTO_MAX } from '../src/page.mjs'

const cleanup = []
test.after(() => {
  for (const dir of cleanup) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* Windows may hold the db briefly */ }
  }
})

/** Index a project with one medium (~1.8k tok) and one oversized (>2.5k tok) symbol. */
async function bigProject() {
  const dir = tempDir()
  cleanup.push(dir)
  const root = path.join(dir, 'project')
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"auto-fixture","version":"1.0.0","type":"module"}')
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  const medium = ['// medium fixture', 'export function mediumThing(input) {']
  for (let i = 0; i < 80; i++) medium.push(`  const step${i} = input + ${i} /* padding line to size the body for the auto-complete range */`)
  medium.push('  return step0', '}', '')
  fs.writeFileSync(path.join(root, 'src', 'medium.js'), medium.join('\n'))
  const huge = ['// huge fixture', 'export function hugeThing(input) {']
  for (let i = 0; i < 240; i++) huge.push(`  const v${i} = input + ${i} /* padding line to push this body far beyond the auto-complete cap */`)
  huge.push('  return v0', '}', '')
  fs.writeFileSync(path.join(root, 'src', 'huge.js'), huge.join('\n'))
  const store = new MemoryStore({ dbPath: path.join(root, '.memai', 'mem.db'), root })
  store.setMeta('root', root)
  const pages = new MemoryPages({ store, root })
  await pages.index({ maxFiles: 100 })
  return { root, store, pages }
}

test('FAULT_AUTO_MAX matches the MCP fault clamp', () => {
  assert.equal(FAULT_AUTO_MAX, 2500)
})

test('no explicit budget: a symbol that fits the cap comes back complete', async () => {
  const { store, pages } = await bigProject()
  try {
    const f = pages.fault('mediumThing')
    assert.ok(f.ok, f.error)
    assert.equal(f.truncated, false)
    assert.match(f.text, /\(complete\)/)
    assert.ok(f.tokens > DEFAULTS.fault, `expected the auto-boosted reply above the default, got ${f.tokens}`)
    assert.ok(f.tokens <= FAULT_AUTO_MAX, `reply must respect the auto cap, got ${f.tokens}`)
    assert.match(f.text, new RegExp(`tokens=\\d+/${f.budget}`))
    assert.ok(f.text.includes('return step0'), 'the tail of the symbol must be present')
  } finally { store.close() }
})

test('an explicit budget still truncates (the caller asked for small)', async () => {
  const { store, pages } = await bigProject()
  try {
    const f = pages.fault('mediumThing', { budget: 300 })
    assert.ok(f.ok, f.error)
    assert.equal(f.truncated, true)
    assert.ok(!f.text.includes('(complete)'))
    assert.match(f.text, /\(truncated: \d+ more lines\)/)
  } finally { store.close() }
})

test('a symbol beyond the cap keeps the default budget and honest truncation', async () => {
  const { store, pages } = await bigProject()
  try {
    const f = pages.fault('hugeThing')
    assert.ok(f.ok, f.error)
    assert.equal(f.truncated, true)
    assert.ok(!f.text.includes('(complete)'))
    assert.ok(f.tokens <= FAULT_AUTO_MAX + 60, `auto must never exceed the cap by much, got ${f.tokens}`)
    assert.ok(!f.text.includes('return v0'), 'the tail must not be served for an over-cap symbol')
  } finally { store.close() }
})

test('line fault mid-symbol with no budget serves the whole symbol', async () => {
  const { store, pages } = await bigProject()
  try {
    // mediumThing spans 2-124; line 60 is mid-symbol.
    const f = pages.fault('src/medium.js:60')
    assert.ok(f.ok, f.error)
    assert.equal(f.symbol, 'mediumThing')
    assert.match(f.text, /\(complete\)/)
    assert.ok(!f.text.includes('(rest of'))
    assert.ok(f.tokens > DEFAULTS.fault)
    assert.ok(f.tokens <= FAULT_AUTO_MAX)
  } finally { store.close() }
})

test('batch faults keep the divided budget (no per-slice auto-boost)', async () => {
  const { store, pages } = await bigProject()
  try {
    const f = pages.fault('mediumThing,hugeThing')
    assert.ok(f.ok)
    assert.equal(f.batch, true)
    const med = f.results.find((r) => r.symbol === 'mediumThing')
    assert.ok(med.ok)
    assert.equal(med.truncated, true, 'a batch slice must not auto-boost beyond its share')
    assert.ok(med.budget <= DEFAULTS.fault)
  } finally { store.close() }
})

test('deep fault with no budget accounts for the deep lines in the auto budget', async () => {
  const { store, pages } = await bigProject()
  try {
    const f = pages.fault('mediumThing', { deep: true })
    assert.ok(f.ok, f.error)
    assert.match(f.text, /# deep (callees|callers)|\(complete\)/)
    assert.ok(f.tokens <= FAULT_AUTO_MAX, `deep reply must stay inside the cap, got ${f.tokens}`)
  } finally { store.close() }
})
