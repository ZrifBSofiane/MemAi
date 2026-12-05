#!/usr/bin/env node
// Deterministic flow probes: how many MemAi calls does a stale-serve workflow
// need, and how many reply bytes does it cost the model? Runs the *same*
// corpus and the *same* call sequences against two code trees (e.g. a main
// worktree vs this branch) with no model calls, so call/byte deltas are exact
// rather than sampled through run variance. Every flow runs in its own project
// copy so one flow's recovery cannot freshen another flow's stale state.
//
// Usage: node bench/flow-probes.mjs --baseline <dir> [--treatment <dir>]
//   treatment defaults to this repo. Both trees must export the same library
//   surface (src/store.mjs, src/page.mjs).
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'
import { tempDir, makeCorpus } from '../scripts/test-helpers.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const TRE = path.join(HERE, '..')

const flag = (name) => {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const baselineDir = path.resolve(flag('baseline') ?? '')
const treatmentDir = path.resolve(flag('treatment') ?? TRE)

async function freshProject(tree) {
  const mod = async (rel) => import(pathToFileURL(path.join(tree, rel)))
  const { MemoryStore } = await mod('src/store.mjs')
  const { MemoryPages } = await mod('src/page.mjs')
  const root = path.join(tempDir('memai-flow-'), 'project')
  fs.mkdirSync(root, { recursive: true })
  makeCorpus(root)
  const store = new MemoryStore({ dbPath: path.join(root, '.memai', 'mem.db'), root })
  store.setMeta('root', root)
  const pages = new MemoryPages({ store, root })
  const steps = []
  // Every recovery call is awaited: an unawaited index would race its retry.
  const call = async (name, fn) => {
    const t0 = performance.now()
    const r = await fn()
    steps.push({
      name, ok: r.ok !== false, staleish: /\[STALE/.test(r.text ?? ''),
      bytes: (r.text ?? JSON.stringify(r ?? {})).length, ms: Math.round(performance.now() - t0),
    })
    return r
  }
  return { store, pages, root, steps, call }
}

const closeProject = async (p) => {
  p.store.close()
  try { fs.rmSync(path.dirname(p.root), { recursive: true, force: true }) } catch {}
}

/** Flow A: a brand-new symbol the stale index cannot know. */
async function flowNewSymbol(tree) {
  const p = await freshProject(tree)
  await p.call('index', () => p.pages.index({ maxFiles: 500 }))
  fs.appendFileSync(path.join(p.root, 'src', 'auth.js'), '\nexport function auditTrail(x) { return x }\n')
  const t0 = p.steps.length
  let r = await p.call('fault auditTrail', () => p.pages.fault('auditTrail'))
  if (!r.ok) {
    await p.call('index', () => p.pages.index({ maxFiles: 500 }))
    r = await p.call('fault auditTrail (retry)', () => p.pages.fault('auditTrail'))
  }
  const out = { calls: p.steps.length - t0, bytes: p.steps.slice(t0).reduce((a, s) => a + s.bytes, 0), ok: r.ok, found: !!r.ok, ms: p.steps.slice(t0).reduce((a, s) => a + s.ms, 0) }
  await closeProject(p)
  return out
}

/** Flow B: a line fault at a position that moved (2-line shift above the symbol). */
async function flowMovedLine(tree) {
  const p = await freshProject(tree)
  await p.call('index', () => p.pages.index({ maxFiles: 500 }))
  const file = path.join(p.root, 'src', 'auth.js')
  fs.writeFileSync(file, '// shifted\n// shifted\n' + fs.readFileSync(file, 'utf8'))
  const t0 = p.steps.length
  let r = await p.call('fault src/auth.js:8', () => p.pages.fault('src/auth.js:8'))
  const staleFirst = p.steps[t0].staleish
  if (staleFirst) {
    await p.call('index', () => p.pages.index({ maxFiles: 500 }))
    r = await p.call('fault src/auth.js:8 (retry)', () => p.pages.fault('src/auth.js:8'))
  }
  const out = { calls: p.steps.length - t0, bytes: p.steps.slice(t0).reduce((a, s) => a + s.bytes, 0), ok: r.ok, stale: staleFirst, symbol: r.symbol ?? null, ms: p.steps.slice(t0).reduce((a, s) => a + s.ms, 0) }
  await closeProject(p)
  return out
}

/** Flow C: get a file page after an edit that adds a symbol. */
async function flowGetFile(tree) {
  const p = await freshProject(tree)
  await p.call('index', () => p.pages.index({ maxFiles: 500 }))
  fs.appendFileSync(path.join(p.root, 'src', 'auth.js'), '\nexport function auditTrail(x) { return x }\n')
  const t0 = p.steps.length
  let r = await p.call('get file:src/auth.js', () => p.pages.get('file:src/auth.js'))
  const staleFirst = p.steps[t0].staleish
  if (staleFirst) {
    await p.call('index', () => p.pages.index({ maxFiles: 500 }))
    r = await p.call('get file:src/auth.js (retry)', () => p.pages.get('file:src/auth.js'))
  }
  const out = { calls: p.steps.length - t0, bytes: p.steps.slice(t0).reduce((a, s) => a + s.bytes, 0), ok: r.ok, stale: staleFirst, fresh: /auditTrail/.test(r.text ?? ''), ms: p.steps.slice(t0).reduce((a, s) => a + s.ms, 0) }
  await closeProject(p)
  return out
}

/** Flow D: a symbol between the default budget and the auto cap. Old: fault
 *  truncates at 1,200 -> the agent re-faults with a raised budget (2 calls);
 *  new: one complete reply. */
async function flowAutoComplete(tree) {
  const mod = async (rel) => import(pathToFileURL(path.join(tree, rel)))
  const { MemoryStore } = await mod('src/store.mjs')
  const { MemoryPages } = await mod('src/page.mjs')
  const root = path.join(tempDir('memai-flow-'), 'project')
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"flow-auto","version":"1.0.0","type":"module"}')
  const lines = ['export function mediumSized(input) {']
  for (let i = 0; i < 80; i++) lines.push(`  const step${i} = input + ${i} /* padding line so the body lands between 1,200 and 2,500 tokens */`)
  lines.push('  return step0', '}', '')
  fs.writeFileSync(path.join(root, 'src', 'medium.js'), lines.join('\n'))
  const store = new MemoryStore({ dbPath: path.join(root, '.memai', 'mem.db'), root })
  store.setMeta('root', root)
  const pages = new MemoryPages({ store, root })
  const steps = []
  const call = async (name, fn) => {
    const r = await fn()
    steps.push({ name, ok: r.ok !== false, complete: /\(complete\)/.test(r.text ?? ''), bytes: (r.text ?? JSON.stringify(r ?? {})).length })
    return r
  }
  await call('index', () => pages.index({ maxFiles: 500 }))
  const t0 = steps.length
  let r = await call('fault mediumSized', () => pages.fault('mediumSized'))
  if (r.ok && r.truncated) {
    // Old behaviour: the slice says how much was omitted; the agent re-faults bigger.
    r = await call('fault mediumSized (budget 3000)', () => pages.fault('mediumSized', { budget: 3000 }))
  }
  const out = { calls: steps.length - t0, bytes: steps.slice(t0).reduce((a, s) => a + s.bytes, 0), ok: r.ok, complete: /\(complete\)/.test(r.text ?? '') }
  store.close()
  try { fs.rmSync(path.dirname(root), { recursive: true, force: true }) } catch {}
  return out
}

/** Flow E: a typo'd fault. Old: a bare error, then a query that also misses —
 *  the agent is on grep. New: the miss names the nearest symbol, so the very
 *  next fault lands. */
async function flowMissSuggest(tree) {
  const p = await freshProject(tree)
  await p.call('index', () => p.pages.index({ maxFiles: 500 }))
  const t0 = p.steps.length
  let r = await p.call('fault verfyToken', () => p.pages.fault('verfyToken'))
  if (!r.ok) {
    const sugg = r.suggestions?.[0]?.name
    if (sugg) r = await p.call(`fault ${sugg} (suggested)`, () => p.pages.fault(sugg))
    else {
      r = await p.call('query verfyToken', () => p.pages.query('verfyToken', { k: 5 }))
      const top = r.hits?.[0]?.symbol
      if (top) r = await p.call(`fault ${top} (top hit)`, () => p.pages.fault(top))
    }
  }
  const out = { calls: p.steps.length - t0, bytes: p.steps.slice(t0).reduce((a, s) => a + s.bytes, 0), ok: r.ok, found: !!r.ok, ms: p.steps.slice(t0).reduce((a, s) => a + s.ms, 0) }
  await closeProject(p)
  return out
}

/** Control: clean serves on a fresh index — identical work in both trees. */
async function flowControl(tree) {
  const p = await freshProject(tree)
  await p.call('index', () => p.pages.index({ maxFiles: 500 }))
  const t0 = p.steps.length
  await p.call('fault verifyToken (clean)', () => p.pages.fault('verifyToken'))
  await p.call('get file:src/billing.js (clean)', () => p.pages.get('file:src/billing.js'))
  await p.call('query verifyToken (clean)', () => p.pages.query('verifyToken', { k: 5 }))
  const out = { calls: p.steps.length - t0, bytes: p.steps.slice(t0).reduce((a, s) => a + s.bytes, 0), ok: p.steps.slice(t0).every((s) => s.ok), stale: p.steps.slice(t0).some((s) => s.staleish), ms: p.steps.slice(t0).reduce((a, s) => a + s.ms, 0) }
  await closeProject(p)
  return out
}

const probeAll = async (tree) => ({
  newSymbol: await flowNewSymbol(tree),
  movedLine: await flowMovedLine(tree),
  getFile: await flowGetFile(tree),
  autoComplete: await flowAutoComplete(tree),
  missSuggest: await flowMissSuggest(tree),
  control: await flowControl(tree),
})

const base = await probeAll(baselineDir)
const tre = await probeAll(treatmentDir)
console.log('# flow probes — stale-serve workflows (deterministic, no model calls)')
console.log(`baseline: ${baselineDir}\ntreatment: ${treatmentDir}\n`)
console.log('flow | baseline calls/bytes | treatment calls/bytes | delta')
for (const k of Object.keys(base)) {
  const b = base[k]
  const t = tre[k]
  const dCalls = t.calls - b.calls
  const dBytes = t.bytes - b.bytes
  console.log(`${k} | ${b.calls} / ${b.bytes} | ${t.calls} / ${t.bytes} | ${dCalls >= 0 ? '+' : ''}${dCalls} calls, ${dBytes >= 0 ? '+' : ''}${dBytes} bytes`)
}
console.log('\nJSON:')
console.log(JSON.stringify({ baseline: { dir: baselineDir, ...base }, treatment: { dir: treatmentDir, ...tre } }, null, 2))

// Gates: stale flows must not cost more calls in the treatment and must end
// ok and non-stale; the control must stay clean and byte-identical.
const gates = []
for (const k of ['newSymbol', 'movedLine', 'getFile', 'autoComplete', 'missSuggest']) {
  gates.push([`flow ${k}: fewer or equal calls`, tre[k].calls <= base[k].calls])
  gates.push([`flow ${k}: treatment answers ok and fresh`, tre[k].ok && !tre[k].stale])
}
gates.push(['control: clean and non-stale in treatment', tre.control.ok && !tre.control.stale])
gates.push(['control: byte-identical replies across trees', base.control.bytes === tre.control.bytes])
let bad = 0
for (const [name, pass] of gates) { if (!pass) bad++; console.error(`${pass ? 'PASS' : 'FAIL'}  ${name}`) }
process.exit(bad ? 1 : 0)
