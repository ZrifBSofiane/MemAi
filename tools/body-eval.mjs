#!/usr/bin/env node
// Body-pick gate probe: run `query --body` over an eval fixture file and report,
// per fixture, whether the picked body comes from the expected file — and when
// it does not, whether the reply's candidates list still recovers the expected
// file at the cost of one fault (the 0.14 expected-calls gate).
//   node tools/body-eval.mjs bench/eval-fixtures-ext.json [--out FILE] [--json]
import fs from 'node:fs'
import path from 'node:path'
import { MemoryStore } from '../src/store.mjs'
import { MemoryPages } from '../src/page.mjs'

const arg = (name, fallback = null) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const has = (name) => process.argv.includes(`--${name}`)
const fixturesFile = process.argv[2]
if (!fixturesFile) {
  process.stderr.write('usage: node tools/body-eval.mjs <fixtures.json> [--out FILE] [--json]\n')
  process.exit(1)
}
const root = process.cwd()
const store = new MemoryStore({ dbPath: path.join(root, '.memai', 'mem.db'), root, create: false })
const pages = new MemoryPages({ store, root })
const fixtures = JSON.parse(fs.readFileSync(fixturesFile, 'utf8'))
const norm = (p) => String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '')
const rows = fixtures.map((f) => {
  const r = pages.query(String(f.q), { k: 5, body: true })
  const expect = norm(f.expect)
  const got = r.body?.ok ? norm(r.body.path) : 'none'
  const hit = got !== 'none' && (got === expect || got.endsWith('/' + expect))
  const cands = Array.isArray(r.body?.candidates) ? r.body.candidates.map((c) => norm(c.path)) : []
  const recovered = !hit && cands.some((p) => p === expect || p.endsWith('/' + expect))
  const calls = hit ? 1 : recovered ? 2 : 99
  return { q: String(f.q), expect, got, hit, recovered, calls, replyTokens: r.tokens ?? 0 }
})
const hits = rows.filter((r) => r.hit).length
const recov = rows.filter((r) => r.recovered).length
const unrec = rows.filter((r) => r.calls >= 99).length
const calls = rows.reduce((a, r) => a + Math.min(r.calls, 2), 0)
const toks = rows.map((r) => r.replyTokens).sort((a, b) => a - b)
const medTok = toks.length ? toks[Math.floor(toks.length / 2)] : 0
const sumTok = rows.reduce((a, r) => a + r.replyTokens, 0)
const text = [
  `# body-eval — ${fixtures.length} fixtures`,
  `body: file=${Math.round((100 * hits) / fixtures.length)}%  (${hits}/${fixtures.length})`,
  `expected-calls: total=${calls}  mean=${(calls / fixtures.length).toFixed(2)}  recovered-at-2=${recov}  unrecoverable=${unrec}`,
  `reply tokens: median=${medTok}  total=${sumTok}`,
  ...rows.filter((r) => !r.hit).map((r) => `body-miss: "${r.q}" → expected ${r.expect}, got ${r.got}${r.recovered ? ' [candidate]' : ''}`),
].join('\n')
const out = arg('out')
if (out) {
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify(rows, null, 2))
}
process.stdout.write((has('json') ? JSON.stringify({ hits, total: fixtures.length, calls, recov, unrec, medTok, sumTok, rows }) : text) + '\n')
store.close()
