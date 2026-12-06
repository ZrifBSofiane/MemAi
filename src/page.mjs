// Page model + Merkle versioning + demand paging.
//
// A "page" is immutable content addressed by a hash:
//   file:<path>       version = sha1(extractorVersion | path | sha1(file bytes))
//   project.card/map  version = sha1(children + extractorVersion)
//   board:<topic>     version = sha1(prevVersion | merged edit hashes)
// The project version is the Merkle root over the per-page versions, stored as
// a manifest {pageId: versionHash} so a new session can ask "what changed since
// <hash>" and receive a tiny delta instead of re-reading anything.
//
// COW: `addEdit` publishes an agent delta against a page without touching it;
// `merge(pageId)` assembles pending edits into a new version (history keeps the
// old text). Readers always resolve the current version.
//
// Every response carries a token count and is clamped to a caller budget, so an
// agent can decide exactly how much context to buy.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { sha1, stemWord } from './store.mjs'
import { estTokens, clampText, charsPerToken } from './tokens.mjs'
import { EXTRACTOR_VERSION, KEYWORDS, langOf, isTestPath, isDocPath, indexFiles } from './extract.mjs'

export const DEFAULTS = {
  card: 700, map: 3500, get: 1200, fault: 1200, query: 400, diff: 600, graph: 500, pack: 1500, sweep: 2500,
}
// With no explicit budget, a symbol whose whole body fits this cap is served
// complete in one call instead of truncating at the default and forcing a
// re-fault (one saved full-context request). Matches the MCP fault clamp.
export const FAULT_AUTO_MAX = 2500
export const PAGE_KINDS = ['project.card', 'project.map', 'file:<path>', 'board:<topic>']

// Words that name a *role*, not a specific file: a query containing "test",
// "file" or "index" must not boost every test/file/index path in the repo.
const GENERIC_PATH_TOKENS = new Set([
  'test', 'tests', 'spec', 'specs', 'index', 'main', 'src', 'lib', 'libs', 'app', 'core',
  'util', 'utils', 'helper', 'helpers', 'data', 'file', 'files', 'path', 'paths', 'docs',
  'doc', 'page', 'pages', 'code', 'type', 'types', 'base', 'common', 'new', 'read', 'write',
  'tool', 'tools',
])

/** File-name boost: a query term that names the file is strong file-level
 *  evidence (exact basename token > prefix, e.g. `watcher` ~ `watch.mjs`).
 *  Generic role words are ignored so "test"/"path" cannot boost half the repo;
 *  test files never earn it — a test's name is not implementation evidence. */
function pathBoost(p, terms) {
  if (!p || !terms?.length) return 0
  if (/(^|\/)(test|tests)\/|\.test\.|\.spec\./i.test(p)) return 0
  const stem = String(p).replace(/.*\//, '').toLowerCase().replace(/\.[a-z0-9]+$/, '')
  const tokens = stem.split(/[^a-z0-9_$]+/).filter(Boolean)
  for (const t of terms) {
    if (GENERIC_PATH_TOKENS.has(t)) continue
    if (tokens.includes(t)) return 3
    if (t.length >= 4 && tokens.some((k) => k.startsWith(t) || t.startsWith(k))) return 2
  }
  return 0
}

const GRAPH_TERMS = new Set(['import', 'imports', 'importer', 'importers', 'depend', 'depends', 'dependent', 'dependents', 'dependency', 'dependencies', 'dep', 'cycle', 'cycles', 'chain', 'chains', 'shortest'])
const GRAPH_STRONG = new Set(['importer', 'importers', 'blast', 'radius'])
/** Graph-intent detection: the query names import-graph relations (needs two
 *  distinct vocabulary terms, or one of the unambiguous ones). Kept from the
 *  0.15 round — detection was never the failure; the edge-blind channel was. */
function graphIntent(terms) {
  const matched = terms.filter((x) => GRAPH_TERMS.has(x))
  if (matched.length >= 2) return true
  return terms.some((x) => GRAPH_STRONG.has(x))
}

/** Query evidence a candidate import-neighbour file carries on its own:
 *  the count of distinct query terms its path segments (non-generic) or
 *  hosted symbol names match lexically or by stem. Zero = edge-connected
 *  but vocabulary-free — the 0.15 failure mode; such files are not
 *  injected. */
function neighbourEvidence(p, terms, store) {
  const s = String(p)
  const slash = s.lastIndexOf('/')
  const base = (slash >= 0 ? s.slice(slash + 1) : s).replace(/\.[a-z0-9]+$/i, '')
  const dirs = slash >= 0 ? s.slice(0, slash) : ''
  const pathTokens = `${base} ${dirs}`.toLowerCase().split(/[^a-z0-9_$]+/).filter((tok) => tok && !GENERIC_PATH_TOKENS.has(tok))
  const matched = new Set()
  for (const t of terms) {
    for (const tok of pathTokens) {
      if (tok === t || stemWord(tok) === stemWord(t) || ((tok.startsWith(t) || t.startsWith(tok)) && Math.min(tok.length, t.length) >= 5)) { matched.add(t); break }
    }
    if (matched.has(t)) continue
    for (const r of store.symbolsForPage(`file:${p}`)) {
      const lname = String(r.lname ?? r.name ?? '').toLowerCase()
      if (lname.includes(t) || (t.length >= 5 && lname.includes(stemWord(t)))) { matched.add(t); break }
    }
  }
  return matched.size
}

/** Page-hit score. Pages are coarse evidence (any term in a big page), so their
 *  base sits below precise symbol hits; docs and tests are context, not the
 *  implementation, and rank below code. */
function pageScore(p, terms) {
  const isTest = /(^|\/)(test|tests)\/|\.test\.|\.spec\./i.test(p)
  const isDoc = /\.(md|markdown)$/i.test(p) || /(^|\/)(docs?|README|PROTOCOL|CHANGELOG)/i.test(p)
  let s = 0.6 + pathBoost(p, terms)
  if (isTest) s -= 0.3
  // Docs are context, not the implementation. A filename match can give them a
  // +3 pathBoost, which drowned every code page for token/doc queries; cap it.
  else if (isDoc) s = 0.4 + pathBoost(p, terms) * 0.1
  return Math.round(Math.max(0, s) * 1000) / 1000
}

/** Effective fault budget: an unset budget (the default 1,200) auto-raises to
 *  serve the whole body when it fits the 2,500 cap — one complete reply instead
 *  of a truncated slice that forces a re-fault. Explicit budgets always win. */
const effectiveFaultBudget = (budget, bodyText) => {
  const base = budget ?? DEFAULTS.fault
  if (budget !== undefined) return base
  const bodyTok = estTokens(bodyText)
  if (bodyTok > base && bodyTok <= FAULT_AUTO_MAX) return Math.min(FAULT_AUTO_MAX, bodyTok + 48)
  return base
}

/** Nearest indexed symbols for a name that matched nothing: shared character
 *  bigrams (Dice) plus camel/underscore segment overlap and a prefix bonus.
 *  A low threshold keeps wild guesses out — a miss with no close name stays a
 *  clean miss instead of inventing a target. */
const nameBigrams = (s) => {
  const out = new Set()
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2))
  return out
}
const nameDice = (a, b) => {
  if (!a.size || !b.size) return 0
  let inter = 0
  for (const g of a) if (b.has(g)) inter++
  return (2 * inter) / (a.size + b.size)
}
const nameSegments = (s) => String(s).split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).filter((x) => x.length >= 3).map((x) => x.toLowerCase())
function suggestSymbols(name, rows, limit = 3) {
  const q = String(name).toLowerCase()
  if (q.length < 4) return []
  const qBig = nameBigrams(q)
  const qSegs = nameSegments(q)
  const scored = []
  const seen = new Set()
  for (const r of rows) {
    const n = String(r.name).toLowerCase()
    if (n === q || seen.has(n)) continue
    seen.add(n)
    let s = nameDice(qBig, nameBigrams(n))
    const segs = nameSegments(n)
    for (const seg of qSegs) if (segs.includes(seg)) s += 0.15
    if (n.startsWith(q) || q.startsWith(n)) s += 0.2
    if (s >= 0.4) scored.push({ s: Math.round(s * 1000) / 1000, r })
  }
  return scored.sort((a, b) => b.s - a.s || a.r.path.localeCompare(b.r.path) || a.r.line - b.r.line).slice(0, limit).map((x) => x.r)
}

/** Symbols whose slice can stand in for a body: code declarations, not
 *  prose headings or test names. */
const isCodeSym = (r) => ['function', 'method', 'class', 'type', 'route', 'export'].includes(r.kind)

const fitWithHeader = (bodyText, budget, makeHeader) => {
  // Reserve header tokens by iterating: clamp body, build header, check total.
  // clampText cuts on line boundaries (~5-15 tokens of granularity), so the
  // decrement must overshoot proportionally — a `total - budget` step smaller
  // than one line stalls the loop and would fall through to a header-only page.
  let b = Math.max(0, budget)
  let last = null
  for (let i = 0; i < 6; i++) {
    const body = clampText(bodyText, b)
    const header = makeHeader(body)
    const text = header + '\n' + body.text
    const total = estTokens(text)
    last = { text, tokens: total, truncated: body.truncated, omittedLines: body.omittedLines, header }
    if (total <= budget) return last
    b -= Math.max(1, Math.ceil((total - budget) * 1.2))
    if (b < 0) b = 0
  }
  // Loop exhausted (line granularity): serve the closest attempt — a few
  // percent over budget beats dropping the entire body for a header-only page.
  if (last) return last
  const body = clampText(bodyText, 0)
  const header = makeHeader(body)
  return { text: header, tokens: estTokens(header), truncated: true, omittedLines: body.omittedLines, header }
}

/** Last `NNN| ` line number appearing in a numbered fault slice. */
const lastShownLine = (text) => {
  let last = null
  for (const m of String(text).matchAll(/^(\d+)\| /gm)) last = Number(m[1])
  return last
}

async function noop() {}

/** Normalise a user-supplied path: forward slashes, no leading ./ or drive root. */
export function normPath(p) {
  let s = String(p).replace(/\\/g, '/').trim()
  s = s.replace(/^\.\//, '')
  return s
}

export class MemoryPages {
  constructor({ store, root, selfHeal = true }) {
    this.store = store
    this.root = path.resolve(root)
    // Serve-time staleness detection (compare store vs disk). Set to false to
    // disable (`--no-stale` / MEMAI_NO_STALE=1 on the CLI).
    this.staleCheck = true
    // Serve-time self-heal: re-distil a stale file when it is the direct serve
    // target (`--no-self-heal` / MEMAI_NO_SELF_HEAL=1 on the CLI, read-only
    // stores fall back on their own).
    this.selfHeal = selfHeal
  }

  // ------------------------------------------------------------- indexing ---

  index(opts = {}) {
    return import('./extract.mjs').then(({ indexCorpus }) => indexCorpus(this.store, { root: this.root, ...opts }))
  }

  /** Incremental: index exactly these paths, then rebuild card/map/manifest. */
  indexFiles(paths, opts = {}) {
    return import('./extract.mjs').then(({ indexFiles }) => indexFiles(this.store, { root: this.root, paths, ...opts }))
  }

  // ------------------------------------------------------------ staleness ---

  /**
   * Compare a stored `files` row against the file on disk.
   * Returns 'same' | 'changed' | 'missing'. `quick` uses mtime+size only (no
   * content read) for wide scans; full mode sha1-hashes the bytes.
   */
  _diskDiff(row, { quick = false } = {}) {
    const abs = path.join(this.root, row.path)
    let st
    try { st = fs.statSync(abs) } catch { return 'missing' }
    if (quick) return st.size !== row.bytes || Math.floor(st.mtimeMs) !== row.mtime ? 'changed' : 'same'
    let buf
    try { buf = fs.readFileSync(abs) } catch { return 'missing' }
    return sha1(buf) === row.content_hash ? 'same' : 'changed'
  }

  /**
   * Stat-only sweep over the corpus for card/map staleness.
   * Returns { checked, changed, missing }, or null when disabled.
   */
  _staleScan() {
    if (this.staleCheck === false) return null
    let changed = 0
    let missing = 0
    const files = this.store.allFiles()
    for (const row of files) {
      const d = this._diskDiff(row, { quick: true })
      if (d === 'changed') changed++
      else if (d === 'missing') missing++
    }
    return { checked: files.length, changed, missing }
  }

  /** Staleness of one indexed file row ({stale, staleNote}); null when disabled. */
  _fileStale(row) {
    if (this.staleCheck === false || !row) return null
    const d = this._diskDiff(row)
    if (d === 'changed') return { stale: true, staleNote: '  [STALE: file changed on disk since index — re-run index]' }
    if (d === 'missing') return { stale: true, staleNote: '  [STALE: file missing on disk — re-run index]' }
    return { stale: false, staleNote: '' }
  }

  // ------------------------------------------------------------ self-heal ---

  /**
   * Serve-time self-heal: when `row`'s file changed on disk since the index,
   * re-distil it in-process (indexFiles also rebuilds card/map and records the
   * version) so the reply is fresh instead of a [STALE] pointer that costs the
   * agent another full-context request. Returns the fresh row, or null when
   * nothing changed / healing is impossible (read-only store, missing file) —
   * the caller then serves the stored page with its honest [STALE] label.
   */
  _healFile(row) {
    if (!row || this.staleCheck === false || this.selfHeal === false) return null
    try {
      if (this._diskDiff(row) !== 'changed') return null
      indexFiles(this.store, { root: this.root, paths: [row.path] })
      return this.store.getFile(row.path) ?? null
    } catch { return null } // unwritable store etc. -> stale serve as before
  }

  /**
   * Bounded stale sweep for total misses: a lookup that finds nothing may have
   * been caused by an unindexed edit, so heal up to `cap` changed files and let
   * the caller retry once. Returns the number healed (0 = the index was clean,
   * the miss is a real miss rather than staleness).
   */
  _healChangedFiles(cap = 10) {
    if (this.staleCheck === false || this.selfHeal === false) return 0
    const scan = this._staleScan()
    if (!scan || !scan.changed) return 0
    let healed = 0
    for (const row of this.store.allFiles()) {
      if (healed >= cap) break
      try { if (this._diskDiff(row, { quick: true }) !== 'changed') continue } catch { continue }
      if (this._healFile(row)) healed++
    }
    return healed
  }

  // --------------------------------------------------------------- paging ---

  resolve(pageId, { budget = DEFAULTS.get } = {}) {
    // `let`: a self-heal may re-read a fresher version of a file page.
    let page = this.store.getPage(pageId)
    if (!page) return { ok: false, error: `no such page: ${pageId}`, pageId, tokens: 0 }
    const version = page.version_hash.slice(0, 8)
    let stale = null
    let staleNote = ''
    if (this.staleCheck !== false) {
      if (page.id.startsWith('file:')) {
        const row = this.store.getFile(page.id.slice(5))
        // Direct serve target: heal first, then re-read the page it produced.
        if (row && this._healFile(row)) page = this.store.getPage(page.id) ?? page
        const s = this._fileStale(this.store.getFile(page.id.slice(5)))
        if (s) { stale = s.stale; staleNote = s.staleNote }
      } else if (page.id === 'project.card' || page.id === 'project.map') {
        const s = this._staleScan()
        if (s && (s.changed || s.missing)) {
          stale = true
          staleNote = `  [STALE: ${s.changed} changed, ${s.missing} missing of ${s.checked} files — re-run index]`
        } else if (s) stale = false
      }
    }
    const r = fitWithHeader(page.text, budget, (body) =>
      `# page ${page.id}@${version}  body=${body.tokens}/${budget}${body.truncated ? ' (truncated)' : ''}${staleNote}`)
    return {
      ok: true, pageId: page.id, kind: page.kind, version: page.version_hash, stale,
      tokens: r.tokens, budget, truncated: r.truncated, text: r.text,
    }
  }

  card(opts = {}) {
    const budget = opts.budget ?? DEFAULTS.card
    const r = this.resolve('project.card', { budget, ...opts })
    if (!r.ok) return r
    if (/^version: [0-9a-f]{8}$/m.test(r.text)) return r
    const latest = this.store.latestVersion()
    const v = latest?.version_hash?.slice(0, 8)
    if (!v) return r
    // The version line is a convenience, not part of the page: never let it
    // push a deliberately tiny card over its budget.
    const text = `${r.text}\nversion: ${v}`
    const tokens = estTokens(text)
    if (tokens > budget) return r
    return { ...r, text, tokens }
  }
  map(opts = {}) { return this.resolve('project.map', { budget: opts.budget ?? DEFAULTS.map, ...opts }) }
  get(pageId, opts = {}) {
    // Batch: `get file:a,file:b` returns several pages in one model turn.
    if (typeof pageId === 'string' && pageId.includes(',')) {
      const ids = pageId.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 5)
      if (ids.length > 1) {
        const total = opts.budget ?? DEFAULTS.get
        const each = Math.max(200, Math.floor(total / ids.length))
        const results = ids.map((id) => this.resolve(id, { budget: each }))
        return {
          ok: results.every((r) => r.ok), batch: true, results, budget: total,
          tokens: results.reduce((a, r) => a + (r.tokens || 0), 0),
          text: results.map((r) => r.text ?? `# ${r.error}`).join('\n\n'),
        }
      }
    }
    return this.resolve(pageId, { budget: opts.budget ?? DEFAULTS.get })
  }

  // ---------------------------------------------------------------- delta ---

  /**
   * Tiny textual delta between the current project version and `since`.
   * Returns changed/added/removed pages with per-file symbol churn, never bodies.
   */
  diff({ since = null, budget = DEFAULTS.diff, last = false, agent = 'anon', faults = [] } = {}) {
    if (!since && last) {
      since = this.store.getMeta(`checkpoint:${agent}`) ?? null
      if (!since) return { ok: false, error: `no checkpoint for agent "${agent}" — run \`memai checkpoint [--agent ${agent}]\` at the end of a session`, tokens: 0 }
    }
    const latest = this.store.latestVersion()
    if (!latest) return { ok: false, error: 'no versions recorded; run index first', tokens: 0 }
    const cur = this.store.getVersion(latest.version_hash)
    if (!since) {
      const text = `# no --since given; current version ${cur.version_hash.slice(0, 12)} (${cur.page_count} pages)\n# usage: diff --since <version>` 
      const t = estTokens(text)
      return { ok: true, from: null, to: cur.version_hash, tokens: t, text, added: [], changed: [], removed: [], aggregate: [] }
    }
    const old = this.store.getVersion(since)
    if (!old) {
      const candidates = this.store.versionList(5).map((v) => v.version_hash.slice(0, 12)).join(', ')
      return { ok: false, error: `unknown version ${since}; recent: ${candidates}`, tokens: 0 }
    }
    const curM = cur.manifest
    const oldM = old.manifest
    const isAggregate = (id) => id === 'project.card' || id === 'project.map'
    const added = []
    const removed = []
    const changed = []
    const aggregate = []
    for (const [id, hash] of Object.entries(curM)) {
      if (isAggregate(id)) { if (oldM[id] !== hash) aggregate.push(id); continue }
      if (!(id in oldM)) { added.push({ pageId: id, version: hash }); continue }
      if (oldM[id] !== hash) {
        const entry = { pageId: id, version: hash, tokens: this.store.getPage(id)?.tokens ?? 0 }
        if (id.startsWith('file:')) {
          const oldSym = this.store.getPageHistorySymbols(id, oldM[id]) || []
          const newSym = this.store.symbolsForPage(id).map((s) => ({ name: s.name, kind: s.kind }))
          const oldNames = new Set(oldSym.map((s) => s.name))
          const newNames = new Set(newSym.map((s) => s.name))
          entry.symbolsAdded = [...newNames].filter((n) => !oldNames.has(n)).slice(0, 6)
          entry.symbolsRemoved = [...oldNames].filter((n) => !newNames.has(n)).slice(0, 6)
        }
        changed.push(entry)
      }
    }
    for (const id of Object.keys(oldM)) {
      if (isAggregate(id)) continue
      if (!(id in curM)) removed.push({ pageId: id })
    }
    const byPath = (e) => e.pageId.replace(/^file:/, '')
    changed.sort((a, b) => byPath(a).localeCompare(byPath(b)))
    added.sort((a, b) => byPath(a).localeCompare(byPath(b)))
    removed.sort((a, b) => byPath(a).localeCompare(byPath(b)))
    const lines = []
    lines.push(`# delta ${cur.version_hash.slice(0, 8)} since ${old.version_hash.slice(0, 8)}  (+${added.length} added, ~${changed.length} changed, -${removed.length} removed)`)
    if (aggregate.length) lines.push(`aggregate: ${aggregate.join(', ')} rebuilt (do not re-read; the map is the delta)`) 
    for (const e of added) lines.push(`+ ${byPath(e)}`)
    for (const e of removed) lines.push(`- ${byPath(e)}`)
    for (const e of changed) {
      const bits = [`~ ${byPath(e)}`, `${e.tokens}tok`]
      if (e.symbolsAdded?.length) bits.push(`+sym:${e.symbolsAdded.join(',')}`)
      if (e.symbolsRemoved?.length) bits.push(`-sym:${e.symbolsRemoved.join(',')}`)
      lines.push(bits.join('  '))
    }
    if (!added.length && !changed.length && !removed.length) lines.push('(no changes)')
    lines.push('# next: get file:<path> for signatures | fault <symbol> for a body slice')
    const r = clampText(lines.join('\n'), budget)
    const targets = (Array.isArray(faults) ? faults : String(faults ?? '').split(','))
      .map((s) => String(s).trim()).filter(Boolean)
    let text = r.text
    let tokens = r.tokens
    if (targets.length) {
      const slices = targets.map((t) => {
        const f = this.fault(t, { budget: DEFAULTS.fault })
        return f.ok ? f.text : `# fault ${t} error: ${f.error}`
      })
      text += `\n\n# slices\n${slices.join('\n\n')}`
      tokens = estTokens(text)
    }
    return {
      ok: true, from: old.version_hash, to: cur.version_hash,
      added: added.map(byPath), changed: changed.map((e) => ({ path: byPath(e), tokens: e.tokens, symbolsAdded: e.symbolsAdded || [], symbolsRemoved: e.symbolsRemoved || [] })),
      removed: removed.map(byPath), aggregate, tokens, truncated: r.truncated, text, budget,
    }
  }

  /** Record the current project version for an agent so a later `diff --last` can resume. */
  checkpoint(agent = 'anon') {
    const latest = this.store.latestVersion()
    if (!latest) return { ok: false, error: 'no versions recorded; run index first', tokens: 0 }
    this.store.setMeta(`checkpoint:${agent}`, latest.version_hash)
    return { ok: true, agent, version: latest.version_hash, tokens: 8, text: `checkpoint ${agent} → ${latest.version_hash.slice(0, 12)}` }
  }

  // ---------------------------------------------------------------- fault ---

  /** Demand-page one slice: symbol name, path#symbol, path:line, or path page. `--deep` adds one-hop context. */
  fault(target, { budget, deep = false } = {}) {
    // Batch: `fault a,b,c` answers several symbols in one model turn. Each
    // slice gets an equal share of the budget (never below 200 tokens).
    // Batch slices keep an explicit share — no per-slice auto-complete.
    if (typeof target === 'string' && target.includes(',')) {
      const parts = target.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 5)
      if (parts.length > 1) {
        const total = budget ?? DEFAULTS.fault
        const each = Math.max(200, Math.floor(total / parts.length))
        const results = parts.map((p) => this.fault(p, { budget: each, deep }))
        return {
          ok: results.every((r) => r.ok), batch: true, results, budget: total,
          tokens: results.reduce((a, r) => a + (r.tokens || 0), 0),
          text: results.map((r) => r.text ?? `# ${r.error}`).join('\n\n'),
        }
      }
    }
    target = normPath(target)
    if (!target) return { ok: false, error: 'empty fault target', tokens: 0 }
    if (target.startsWith('file:')) target = target.slice(5)
    let m
    if ((m = /^(.*)#([\w$.-]+)$/.exec(target))) return this._faultSymbol(m[2], m[1], { budget, deep })
    if ((m = /^(.*):(\d+)$/.exec(target))) return this._faultLine(m[1], Number(m[2]), { budget })
    const asFile = this._findFile(target)
    if (asFile) {
      const r = this.resolve(`file:${asFile.path}`, { budget })
      return { ...r, target, mode: 'file-page' }
    }
    return this._faultSymbol(target, null, { budget, deep })
  }

  _findFile(p) {
    const exact = this.store.getFile(p)
    if (exact) return this._healFile(exact) ?? exact
    const rows = this.store.all('SELECT * FROM files WHERE path LIKE ? ESCAPE \'\\\' ORDER BY length(path) LIMIT 5', `%${p.replace(/[%_\\]/g, (c) => `\\${c}`)}`)
    if (rows.length !== 1) return null
    return this._healFile(rows[0]) ?? rows[0]
  }

  /**
   * One-hop context for a symbol slice: callees (identifiers in the slice that
   * are known code symbols) and best-effort callers (declaration lines that
   * mention the name — single-line bodies only). Budget-bounded, no guarantees.
   */
  _deepContext(best, code) {
    const idents = new Set()
    for (const m of code.matchAll(/[A-Za-z_$][\w$]{2,}/g)) {
      if (KEYWORDS.has(m[0])) continue
      idents.add(m[0].toLowerCase())
    }
    idents.delete(best.name.toLowerCase())
    const own = (r) => r.path === best.path && r.line === best.line
    const callees = []
    const names = [...idents]
    if (names.length) {
      const q = names.map(() => '?').join(',')
      for (const r of this.store.all(`SELECT name, kind, path, line, signature FROM symbols WHERE lname IN (${q}) ORDER BY path, line LIMIT 200`, ...names)) {
        if (own(r) || !isCodeSym(r) || callees.some((c) => c.path === r.path && c.line === r.line)) continue
        callees.push(r)
        if (callees.length >= 8) break
      }
    }
    const esc = String(best.name).replace(/[%_\\]/g, (c) => `\\${c}`)
    const callers = []
    for (const r of this.store.all(`SELECT name, kind, path, line, signature FROM symbols WHERE signature LIKE ? ESCAPE '\\' ORDER BY path, line LIMIT 60`, `%${esc}%`)) {
      if (own(r) || !isCodeSym(r) || callers.some((c) => c.path === r.path && c.line === r.line)) continue
      callers.push(r)
      if (callers.length >= 5) break
    }
    // Body-level call sites (dynamic imports, method-body calls) never appear
    // in declaration signatures — a ripgrep sweep fills the remaining slots.
    if (callers.length < 5 && this.staleCheck !== false) {
      const ownStart = best.line
      const ownEnd = best.line + code.split('\n').length - 1
      const extra = this._rgSearch(best.name, { cap: 5 - callers.length })
      for (const h of extra.hits) {
        // Skip only call sites inside this very slice; same-file callers
        // elsewhere in the file are real callers.
        if (h.path === best.path && h.line >= ownStart && h.line <= ownEnd) continue
        const syms = this.store.symbolsForPage(`file:${h.path}`)
          .filter(isCodeSym).sort((a, b) => a.line - b.line)
        const enclosing = [...syms].reverse().find((s) => s.line <= h.line)
        const line = enclosing?.line ?? h.line
        if (callers.some((c) => c.path === h.path && c.line === line)) continue
        callers.push(enclosing
          ? { name: enclosing.name, kind: enclosing.kind, path: h.path, line: enclosing.line, signature: enclosing.signature }
          : { name: null, kind: 'call-site', path: h.path, line: h.line, signature: h.snippet.slice(0, 120) })
        if (callers.length >= 5) break
      }
    }
    return { callees, callers }
  }

  /** A miss with information: the nearest indexed names (did-you-mean) so the
   *  next call lands instead of the agent guessing again. Still ok:false. */
  _missReply(name, wantedPath) {
    const suggestions = suggestSymbols(name, this.store.allSymbolNames())
      .map((s) => ({ name: s.name, path: s.path, line: s.line, kind: s.kind }))
    const lines = [`# fault ${name}${wantedPath ? ` in ${wantedPath}` : ''} — no match`]
    if (suggestions.length) lines.push(`# did you mean: ${suggestions.map((s) => `${s.name} (${s.path}:${s.line})`).join(', ')}`)
    return {
      ok: false,
      error: wantedPath ? `symbol ${name} not found in ${wantedPath}` : `symbol not found: ${name}`,
      ...(suggestions.length ? { suggestions } : {}),
      tokens: estTokens(lines.join('\n')),
      text: lines.join('\n'),
    }
  }

  _faultSymbol(name, wantedPath, { budget, deep = false }) {
    let candidates
    if (wantedPath) {
      const f = this._findFile(wantedPath)
      if (!f) return { ok: false, error: `no such file: ${wantedPath}`, tokens: 0 }
      candidates = this.store.symbolsForPage(f.page_id).filter((s) => s.lname === name.toLowerCase() || s.name === name)
      if (!candidates.length) return this._missReply(name, wantedPath)
    } else {
      candidates = this.store.symbolSearch(name, { limit: 8 })
      // A total miss may be staleness (the symbol was just written): heal the
      // changed files once, then retry before giving up.
      if (!candidates.length && this._healChangedFiles()) {
        candidates = this.store.symbolSearch(name, { limit: 8 })
      }
      if (!candidates.length) return this._missReply(name, null)
    }
    let best = candidates[0]
    // Direct serve target: heal the file before slicing so stale line numbers
    // cannot cut the wrong span, then re-resolve the symbol on the fresh page.
    if (this._healFile(this.store.getFile(best.path))) {
      const fresh = this.store.symbolsForPage(`file:${best.path}`)
        .filter((s) => s.name === best.name || s.lname === best.name.toLowerCase())
      if (fresh.length) { candidates = fresh; best = fresh[0] }
    }
    const pageId = `file:${best.path}`
    let buf
    try { buf = fs.readFileSync(path.join(this.root, best.path)) } catch { return { ok: false, error: `file vanished from disk: ${best.path} — re-index`, tokens: 0 } }
    const text = buf.toString('utf8')
    const lines = text.split('\n')
    const startLine = best.line
    const sl = sliceSymbol(lines, startLine, langOf(best.path) || 'js')
    // sliceSymbol silently caps at 220 lines; a slice at the cap that does not
    // reach end-of-file is a head, so `(complete)` would be a lie.
    const capped = sl.end - sl.start >= 220 && sl.end < lines.length
    const code = lines.slice(sl.start, sl.end).join('\n')
    const s = this._fileStale(this.store.getFile(best.path))
    const stale = s ? s.stale : null
    let deepInfo = null
    let bodyText = code
    if (deep) {
      deepInfo = this._deepContext(best, code)
      const deepLines = []
      if (deepInfo.callees.length) {
        deepLines.push('# deep callees:')
        for (const c of deepInfo.callees) deepLines.push(`  ${c.path}:${c.line}  ${c.signature.slice(0, 90)}`)
      }
      if (deepInfo.callers.length) {
        deepLines.push('# deep callers (best-effort):')
        for (const c of deepInfo.callers) deepLines.push(`  ${c.path}:${c.line}  ${c.signature.slice(0, 90)}`)
      }
      if (deepLines.length) bodyText = `${code}\n${deepLines.join('\n')}`
    }
    const eff = effectiveFaultBudget(budget, bodyText)
    const header = (body) =>
      `# fault ${best.name} (${best.kind}) ${best.path}:${startLine}-${sl.end}  ${sl.end - sl.start}L  tokens=${body.tokens}/${eff}` +
      (body.truncated ? `  (truncated: ${body.omittedLines ?? '?'} more lines)` : capped ? `  (head of ${best.name}; slice capped at 220 lines — the symbol's end was not verified)` : '  (complete)') +
      (stale ? '  [STALE: file changed since index — lines approximate]' : '') +
      (candidates.length > 1 ? `  (+${candidates.length - 1} other match${candidates.length > 2 ? 'es' : ''}: ${candidates.slice(1, 3).map((c) => `${c.path}:${c.line}`).join(', ')})` : '') +
      `\n# file page: get file:${best.path}`
    const r = fitWithHeader(bodyText, eff, header)
    return {
      ok: true, target: name, mode: 'symbol', symbol: best.name, kind: best.kind, path: best.path, line: startLine, lineEnd: sl.end,
      lines: sl.end - sl.start, stale,
      deep: deepInfo ? { callees: deepInfo.callees.map((c) => ({ path: c.path, line: c.line, name: c.name, kind: c.kind })), callers: deepInfo.callers.map((c) => ({ path: c.path, line: c.line, name: c.name, kind: c.kind })) } : undefined,
      tokens: r.tokens, budget: eff, truncated: r.truncated || capped, text: r.text,
      also: candidates.slice(1, 4).map((c) => `${c.path}:${c.line}`),
    }
  }

  _faultLine(p, line, { budget }) {
    const f = this._findFile(p)
    if (!f) return { ok: false, error: `no such file: ${p}`, tokens: 0 }
    let buf
    try { buf = fs.readFileSync(path.join(this.root, f.path)) } catch { return { ok: false, error: `file vanished: ${f.path}`, tokens: 0 } }
    const lines = buf.toString('utf8').split('\n')
    const s = this._fileStale(f)
    const stale = s ? s.stale : null
    const staleNote = stale ? '  [STALE: file changed since index — lines approximate]' : ''
    const lang = langOf(f.path) || 'js'
    // Enclosing indexed symbol: innermost start <= line whose name still sits
    // on its recorded line and whose slice covers the line. `(complete)` means
    // the same thing in every fault mode: the slice is the whole symbol.
    const syms = this.store.symbolsForPage(f.page_id).filter(isCodeSym).sort((a, b) => b.line - a.line)
    let enc = null
    let encSlice = null
    for (const sym of syms) {
      if (sym.line > line) continue
      if (!String(lines[sym.line - 1] ?? '').includes(sym.name)) continue
      const sl = sliceSymbol(lines, sym.line, lang)
      if (line < sl.end) { enc = sym; encSlice = sl; break }
    }
    if (enc) {
      // Same cap check as _faultSymbol: a slice sliceSymbol capped at 220 lines
      // is a head, not the whole symbol — it must never be labelled `(complete)`.
      const capped = encSlice.end - encSlice.start >= 220 && encSlice.end < lines.length
      const whole = lines.slice(encSlice.start, encSlice.end).join('\n')
      const reqNote = line > enc.line ? `  (requested line ${line})` : ''
      const wholeMark = capped ? `(head of ${enc.name}; slice capped at 220 lines — the symbol's end was not verified)` : '(complete)'
      const eff = effectiveFaultBudget(budget, whole)
      const rWhole = fitWithHeader(whole, eff, (b) =>
        `# fault ${enc.name} (${enc.kind}) ${f.path}:${enc.line}-${encSlice.end}  ${encSlice.end - encSlice.start}L  tokens=${b.tokens}/${eff}  ${wholeMark}${staleNote}${reqNote}`)
      if (!rWhole.truncated) {
        return { ok: true, target: `${p}:${line}`, mode: 'line', path: f.path, line: enc.line, lineEnd: encSlice.end, symbol: enc.name, symbolKind: enc.kind, requestedLine: line, stale, tokens: rWhole.tokens, budget: eff, truncated: capped, text: rWhole.text }
      }
      const restText = lines.slice(line - 1, encSlice.end).map((l, i) => `${line + i}| ${l}`).join('\n')
      const effRest = effectiveFaultBudget(budget, restText)
      const rRest = fitWithHeader(restText, effRest, (b) => {
        const shownEnd = b.truncated ? lastShownLine(b.text) ?? line : encSlice.end
        const label = capped
          ? b.truncated
            ? `(truncated: slice capped at 220 lines of ${enc.name} — the symbol's end was not verified)`
            : `(rest of ${enc.name}; slice capped at 220 lines — the symbol's end was not verified)`
          : b.truncated
            ? `(truncated: ${encSlice.end - shownEnd} more lines of ${enc.name}, which ends at ${encSlice.end})`
            : `(rest of ${enc.name}; starts at ${enc.line})`
        return `# fault ${f.path}:${line}  showing ${line}-${shownEnd} of ${lines.length}  tokens=${b.tokens}/${effRest}  ${label}${staleNote}`
      })
      const shownEnd = rRest.truncated ? lastShownLine(rRest.text) ?? line : encSlice.end
      return { ok: true, target: `${p}:${line}`, mode: 'line', path: f.path, line, lineEnd: shownEnd, symbol: enc.name, symbolKind: enc.kind, requestedLine: line, stale, tokens: rRest.tokens, budget: effRest, truncated: rRest.truncated || capped, text: rRest.text }
    }
    // Not inside a symbol: the historical 60-line window.
    const effWin = budget ?? DEFAULTS.fault
    const from = Math.max(0, line - 1)
    const to = Math.min(lines.length, from + 60)
    let contName = null
    let contEnd = null
    let contLine = 0
    for (const sym of syms) {
      if (sym.line <= from || sym.line > to) continue
      if (!String(lines[sym.line - 1] ?? '').includes(sym.name)) continue
      const sl = sliceSymbol(lines, sym.line, lang)
      if (sl.end > to && sym.line > contLine) { contName = sym.name; contEnd = sl.end; contLine = sym.line }
    }
    const code = lines.slice(from, to).map((l, i) => `${from + i + 1}| ${l}`).join('\n')
    const r = fitWithHeader(code, effWin, (b) => {
      const shownEnd = b.truncated ? lastShownLine(b.text) ?? (from + 1) : to
      let label = b.truncated ? `(truncated: ${to - shownEnd} more lines of this window)` : '(window)'
      if (!b.truncated && contName) label += `  (${contName} continues to ${contEnd})`
      return `# fault ${f.path}:${line}  showing ${from + 1}-${shownEnd} of ${lines.length}  tokens=${b.tokens}/${effWin}  ${label}${staleNote}`
    })
    const shownEnd = r.truncated ? lastShownLine(r.text) ?? (from + 1) : to
    return { ok: true, target: `${p}:${line}`, mode: 'line', path: f.path, line: from + 1, lineEnd: shownEnd, requestedLine: line, stale, tokens: r.tokens, budget: effWin, truncated: r.truncated, text: r.text }
  }

  // ---------------------------------------------------------------- query ---

  /**
   * Ripgrep ground-truth pass: finds content in file bodies the index never
   * pages (signatures only). Best-effort — unavailable/timeout degrades to a
   * note, never an error.
   */
  _rgSearch(q, { cap = 5, timeoutMs = 5000 } = {}) {
    const terms = String(q).toLowerCase().split(/[^a-z0-9_$]+/i).filter((t) => t.length >= 2).slice(0, 6)
    if (!terms.length) return { hits: [], note: null }
    const rootPosix = String(this.root).replace(/\\/g, '/').replace(/\/+$/, '') + '/'
    // One -e per term: a bare spread (`-e a b c`) leaves terms[1..] as PATH
    // arguments — rg exits 2 having searched only terms[0], and --no-messages
    // silences the "cannot find the file" complaint.
    const args = ['--json', '--max-count', '8', '--smart-case', '--no-messages',
      ...terms.flatMap((t) => ['-e', t]), this.root]
    let raw = ''
    let partial = false
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        raw = execFileSync('rg', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: timeoutMs })
        partial = false
        break
      } catch (err) {
        if (err?.code === 'ENOENT') return { hits: [], note: 'rg: unavailable' }
        if (err?.killed || err?.signal) return { hits: [], note: 'rg: timed out' }
        // exit 1 = no matches anywhere (clean); exit 2+ = some file was
        // unreadable (AV lock, perms) — stdout still carries every match found
        // before that. Windows AV locks are transient, so retry once before
        // settling for a partial scan (rarity counts want the whole pool).
        if (err?.status === 1) return { hits: [], note: null }
        raw = err?.stdout ?? ''
        partial = true
        if (!raw) return { hits: [], note: `rg: failed (${err?.status ?? 'unknown'})` }
      }
    }
    const hits = []
    const seen = new Set()
    const perFile = new Map() // rel -> pooled lines (keep file diversity in the pool)
    const lineDf = new Map() // term -> matched lines carrying it (the rarity prior)
    const pool = []
    for (const line of raw.split('\n')) {
      if (!line.startsWith('{')) continue
      let m
      try { m = JSON.parse(line) } catch { continue }
      if (m.type !== 'match' || !m.data?.path?.text) continue
      let rel = String(m.data.path.text).replace(/\\/g, '/')
      if (rel.toLowerCase().startsWith(rootPosix.toLowerCase())) rel = rel.slice(rootPosix.length)
      else if (/^([A-Za-z]:\/|\/)/.test(rel)) continue // outside the project root
      rel = rel.replace(/^(\.\/)+/, '')
      const key = `${rel}:${m.data.line_number}`
      if (seen.has(key)) continue
      seen.add(key)
      if ((perFile.get(rel) ?? 0) >= 4) continue
      const text = String(m.data.lines?.text ?? '')
      const low = text.toLowerCase()
      const matched = terms.filter((t) => low.includes(t))
      if (!matched.length) continue
      for (const t of matched) lineDf.set(t, (lineDf.get(t) ?? 0) + 1)
      pool.push({ rel, line: m.data.line_number, text, matched })
      perFile.set(rel, (perFile.get(rel) ?? 0) + 1)
      if (pool.length >= 400) break
    }
    // Rarity-first cap: pool every match, then let lines matching more distinct
    // (and rarer) terms win the slots, so a generic term like `index` cannot
    // flood the cap before the rare term's file surfaces.
    const weight = (t) => 1 / Math.log(1 + (lineDf.get(t) ?? 1))
    const ranked = pool
      .map((p) => ({
        pageId: `file:${p.rel}`, kind: 'text', path: p.rel, symbol: null, line: p.line,
        snippet: p.text.trim().slice(0, 140), source: 'rg',
        score: Math.round(p.matched.reduce((s, t) => s + weight(t), 0) * 1000) / 1000,
      }))
      .sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path) || a.line - b.line)
    hits.push(...ranked.slice(0, cap))
    return { hits, note: partial ? 'rg: partial scan (some files unreadable)' : null }
  }

  /** Ranked, compact hits: IDF-weighted symbols, FTS pages and (with `--rg`)
   *  body lines all compete in one score-sorted pool, so rare-term evidence can
   *  surface a file the index alone buried. */
  query(q, { k = 5, budget = DEFAULTS.query, kind = null, rg = false, body = false, deep = false } = {}) {
    const terms = String(q).toLowerCase().split(/[^a-z0-9_$]+/i).filter((t) => t.length >= 2).slice(0, 6)
    let hits = []
    const seen = new Set()
    const push = (h) => {
      // Notes dedupe per message (two notes can share a board topic).
      const key = h.kind === 'note' ? `${h.pageId}#${h.noteSeq}` : h.pageId + '|' + (h.symbol || '')
      if (seen.has(key)) return
      seen.add(key)
      hits.push(h)
    }
    // Fetch a k-independent pool: page hits are re-scored below, so truncating
    // at k*2 beforehand would make the *set* of hits depend on k (a page could
    // appear at k=8 but vanish at k=5). Symbols are already fully ranked.
    const gatherIndex = () => {
      for (const s of this.store.symbolSearch(q, { limit: Math.max(k, 8), stems: true })) {
        push({ pageId: `file:${s.path}`, kind: 'symbol', path: s.path, symbol: s.name, symbolKind: s.kind, line: s.line, snippet: s.signature, score: s.score })
      }
      for (const p of this.store.searchPages(q, { limit: Math.max(40, k * 8) })) {
        if (kind && !p.pageId.startsWith(kind)) continue
        if (p.pageId.startsWith('file:')) {
          push({ pageId: p.pageId, kind: 'page', path: p.path, symbol: null, line: null, snippet: p.snippet, score: pageScore(p.path, terms) })
        }
      }
      // Board notes (0.18): agent-curated knowledge lives in the messages
      // table, invisible to FTS. A matched note answers "what did we decide"
      // in one call instead of a miss + inbox hunt — but enters the pool
      // boost-limited and hard-capped (_capNotes) so notes can never flood
      // code results.
      if (!kind) for (const h of this._noteHits(q)) push(h)
    }
    gatherIndex()
    // Zero hits may be staleness (the code was just written): heal the changed
    // files once and retry before falling through to the ripgrep pass.
    if (!hits.length && this._healChangedFiles()) gatherIndex()
    // Doc-anchored channel (0.19): docs a query surfaces point at the code
    // they describe — pull those implementations into the pool (0.19).
    this._docAnchored(hits, terms)
    let rgNote = null
    // A body-only string (error text, literal) is invisible to the signature
    // index. When the index finds nothing, run the existing ripgrep pass
    // automatically instead of spending a second model call on `query --rg`.
    const autoRg = !rg && hits.length === 0
    if (rg || autoRg) {
      const extra = this._rgSearch(q, { cap: 5 })
      rgNote = autoRg ? `auto-rg: ${extra.note ?? 'no index hits'}` : extra.note
      const seenLines = new Set(hits.filter((h) => h.line).map((h) => `${h.path}:${h.line}`))
      for (const h of extra.hits) {
        const key = `${h.path}:${h.line}`
        if (seenLines.has(key)) continue
        seenLines.add(key)
        // Append directly — `push` dedupes on pageId|symbol, which would
        // collapse multiple matched lines from the same file into one.
        const boost = pathBoost(h.path, terms)
        const docLike = /\.(md|markdown)$/i.test(h.path) || /(^|\/)(docs?|README|PROTOCOL|CHANGELOG)/i.test(h.path)
        const testLike = /(^|\/)(test|tests)\/|\.test\.|\.spec\./i.test(h.path)
        const base = h.score + boost
        const score = testLike ? base * 0.5 : docLike ? 0.4 + boost * 0.1 : base
        hits.push({ ...h, score: Math.round(score * 1000) / 1000 })
      }
    }
    // One ranked pool with deterministic tie-breaks (score, shorter path, path,
    // line): generic floods can no longer crowd out the right file before rank k.
    hits.sort((a, b) => b.score - a.score || (a.path?.length ?? 0) - (b.path?.length ?? 0) || (a.path ?? '').localeCompare(b.path ?? '') || (a.line ?? 0) - (b.line ?? 0))
    hits = this._capTests(hits)
    hits = this._capNotes(hits)
    // Graph-intent channel v2 (0.16): a query naming import-graph relations
    // pulls the top hits' one-hop import neighbours — but only files that
    // carry their own query evidence (hosted symbols stem-matching a term, or
    // a non-generic path segment), scored by matched-term count so the
    // evidence-bearing implementation outranks an equally-connected utility.
    // This fixes both 0.15 failure modes: edge-connected-but-irrelevant files
    // never enter, and equal-score crowding is broken by evidence.
    if (graphIntent(terms)) {
      const { fwd, rev } = this._importEdges()
      const poolFiles = new Set(hits.map((h) => h.path).filter(Boolean))
      const neighbours = []
      for (const h of hits.slice(0, 3)) {
        if (!h.path || neighbours.length >= 6) continue
        const rel = normPath(h.path)
        for (const nb of [...(fwd.get(rel)?.keys() ?? []), ...(rev.get(rel)?.keys() ?? [])]) {
          if (poolFiles.has(nb) || neighbours.some((n) => n.path === nb)) continue
          if (isTestPath(nb) || isDocPath(nb)) continue
          const ev = neighbourEvidence(nb, terms, this.store)
          if (!ev) continue
          neighbours.push({ pageId: `file:${nb}`, kind: 'page', path: nb, symbol: null, line: null, snippet: `(import-graph neighbour of ${h.path})`, score: Math.round((pageScore(nb, terms) + 0.2 + 0.5 * Math.min(2, ev)) * 1000) / 1000 })
          if (neighbours.length >= 6) break
        }
      }
      if (neighbours.length) {
        hits = [...hits, ...neighbours]
        hits.sort((a, b) => b.score - a.score || (a.path?.length ?? 0) - (b.path?.length ?? 0) || (a.path ?? '').localeCompare(b.path ?? '') || (a.line ?? 0) - (b.line ?? 0))
      }
    }
    const top = hits.slice(0, k + (rg ? 5 : 0))
    if (this.staleCheck !== false) {
      for (const h of top) {
        if (!h.path) continue
        const s = this._fileStale(this.store.getFile(h.path))
        if (s) h.stale = s.stale
      }
    }
    // Small-union auto-inline (0.17 sweep — the Obsidian read-all port): when
    // every hit file fits the sweep budget, serving them whole in this reply
    // amortizes better than descriptors + a later fault. Explicit asks keep
    // their exact contract — a small budget is a cheap peek, and `--body`
    // wants the pick+candidates shape — so the inline only replaces the
    // default reply. Large corpora never pass the byte precheck, so their
    // replies stay byte-identical to paged serving.
    const swept = !body && budget >= DEFAULTS.query ? this._sweepInline(top) : null
    // Reply shaping lives in _queryReply (extracted 0.17) so query() keeps a
    // comfortable FAULT_AUTO_MAX margin — the 0.15 _bodyPick precedent.
    const r = this._queryReply(q, top, hits, terms, { budget, rgNote, swept })
    // `--body`: locate *and* materialise the top symbol body in one call,
    // saving a whole model turn (the dominant cost, not the page tokens).
    // The pick itself lives in _bodyPick — query() stays small enough that a
    // default fault serves it complete (FAULT_AUTO_MAX), which the B8 flow
    // depends on. Skipped when the sweep already served the bodies.
    let bodySection = null
    let text = r.text
    let tokens = r.tokens
    if (body && !swept) {
      const picked = this._bodyPick(q, top, { deep })
      bodySection = picked.bodySection
      text += picked.appendText
      tokens += picked.appendTokens
    }
    return { ok: true, query: q, hits: top, count: top.length, rgNote, unmatchedTerms: r.unmatchedTerms, swept: swept ? swept.files : undefined, body: body && !swept ? bodySection : undefined, tokens, budget, truncated: r.truncated, text }
  }

  /**
   * Build and clamp the query reply text: header, swept bodies or descriptor
   * lines, miss facts (unmatched terms, closest symbols on a total miss) and
   * the rg note. Returns { text, tokens, truncated, unmatchedTerms }.
   */
  _queryReply(q, top, hits, terms, { budget, rgNote = null, swept = null } = {}) {
    const noteLine = (h) => `note ${h.pageId}#${h.noteSeq}  <${h.noteAgent}> ${(h.snippet || '').slice(0, 80)}`
    const lines = [`# query "${q}" — ${top.length} hit${top.length === 1 ? '' : 's'} (${swept ? `swept whole: ${swept.files.length} file(s), ~${swept.tokens} tok` : 'use fault <symbol> or get <pageId>'})`]
    if (swept) {
      lines.push(swept.text)
      // Notes are store knowledge, not file bodies — they survive a swept
      // reply (the sweep only replaces the file descriptors).
      for (const h of top) if (h.kind === 'note') lines.push(noteLine(h))
    } else {
      for (const h of top) {
        if (h.kind === 'note') { lines.push(noteLine(h)); continue }
        lines.push(`${h.symbol ? 'sym' : h.kind === 'text' ? 'text' : 'page'} ${h.pageId}${h.line ? `:${h.line}` : ''}  ${h.symbol ? `${h.symbolKind} ${h.symbol}: ` : ''}${(h.snippet || '').slice(0, 80)}${h.stale ? '  [STALE]' : ''}`)
      }
    }
    // Miss facts: which query terms matched nothing (so the agent can rephrase
    // the right half), and — on a total miss — the nearest indexed names.
    const matched = new Set()
    for (const h of hits) {
      const hay = `${h.path ?? ''} ${h.symbol ?? ''} ${h.snippet ?? ''}`.toLowerCase()
      for (const t of terms) if (!matched.has(t) && hay.includes(t)) matched.add(t)
    }
    const unmatchedTerms = terms.filter((t) => !matched.has(t))
    if (top.length && unmatchedTerms.length) lines.push(`# terms with no match: ${unmatchedTerms.join(', ')}`)
    if (!top.length) {
      lines.push(`# no hits — terms with no match: ${terms.join(', ') || q}`)
      const sugg = suggestSymbols(q, this.store.allSymbolNames())
      if (sugg.length) lines.push(`# closest symbols: ${sugg.map((s) => `${s.name} (${s.path})`).join(', ')}`)
      lines.push('(no hits — try a broader term or `map`)')
    }
    if (rgNote) lines.push(`(${rgNote})`)
    // A swept reply is pre-gated by its own sweep cap; clamping it to the
    // (default 400) query budget would truncate the bodies it just served.
    const r = clampText(lines.join('\n'), swept ? Math.max(budget, swept.tokens) : budget)
    return { text: r.text, tokens: r.tokens, truncated: r.truncated, unmatchedTerms }
  }

  /**
   * Test-flood cap (0.15): a query whose vocabulary lives in test names can
   * fill every slot with ×0.4-demoted test hits and hide the implementation
   * entirely ("reverse importer chains cycle" class). At most two test-path
   * hits keep their sorted position; the rest move behind all non-test hits
   * (stable order, still reachable).
   */
  _capTests(hits) {
    const kept = []
    const tail = []
    let keptCount = 0
    for (const h of hits) {
      if (h.path && isTestPath(h.path)) {
        if (keptCount++ < 2) kept.push(h)
        else tail.push(h)
      } else kept.push(h)
    }
    return tail.length ? [...kept, ...tail] : hits
  }

  /**
   * Note-flood cap (0.18): at most two note hits keep their sorted position;
   * the rest move behind all non-note hits (same shape as _capTests, different
   * content class). A board full of same-vocabulary notes must not crowd out
   * the implementation.
   */
  _capNotes(hits) {
    const kept = []
    const tail = []
    let keptCount = 0
    for (const h of hits) {
      if (h.kind === 'note') {
        if (keptCount++ < 2) kept.push(h)
        else tail.push(h)
      } else kept.push(h)
    }
    return tail.length ? [...kept, ...tail] : hits
  }

  /**
   * Board-note gather (0.18): lexical matches from the messages table,
   * boost-limited (0.5 + 0.15 per matched term) — above doc pages, below
   * strong symbol and path matches.
   */
  _noteHits(q) {
    const out = []
    for (const n of this.store.searchNotes(q, { limit: 4 })) {
      out.push({ pageId: `board:${n.topic}`, kind: 'note', path: null, symbol: null, line: null, noteSeq: n.seq, noteAgent: n.agent, snippet: n.snippet, score: Math.round((0.5 + 0.15 * n.matched) * 1000) / 1000 })
    }
    return out
  }

  /**
   * Doc-anchored channel (0.19): when a query surfaces doc pages, the code
   * files those docs reference (doclinks, harvested at index time) become
   * candidate pages — the implementation a doc describes enters the pool
   * instead of hiding behind the docs' 0.4 page cap. Evidence-gated with the
   * 0.16 neighbour gate (hosted symbols or path segments must stem-match a
   * query term — a link alone qualifies nothing), capped at 2 entries, scored
   * pageScore + 0.3.
   */
  _docAnchored(hits, terms) {
    const present = new Set(hits.map((h) => h.path).filter(Boolean))
    const docs = []
    for (const h of hits) {
      if (h.path && isDocPath(h.path) && !docs.includes(h.path)) docs.push(h.path)
      if (docs.length >= 3) break
    }
    if (!docs.length) return
    let added = 0
    for (const d of docs) {
      for (const target of this.store.doclinksFrom(d)) {
        if (added >= 2 || present.has(target) || isTestPath(target) || isDocPath(target)) continue
        if (!neighbourEvidence(target, terms, this.store)) continue
        hits.push({ pageId: `file:${target}`, kind: 'page', path: target, symbol: null, line: null, snippet: `(referenced by ${d})`, score: Math.round((pageScore(target, terms) + 0.3) * 1000) / 1000 })
        present.add(target)
        added++
      }
    }
  }

  /**
   * Pick and materialise the body for `query --body` (0.14 candidates design,
   * unchanged pick semantics): same scorer, same pool, same sort. Returns the
   * body section plus the text/token deltas to append to the query reply.
   */
  _bodyPick(q, top, { deep = false } = {}) {
    let bodySection = null
    let appendText = ''
    let appendTokens = 0
    // Prefer a callable body, searched over the symbol pool (not just the
    // displayed hits): the top hit is often a const, and the function that
    // answers "how does X work" can rank below the visible page. Docs and
    // tests are fallbacks: a README heading must not win over source code.
    const terms = String(q).toLowerCase().split(/[^a-z0-9_$]+/i).filter((t) => t.length >= 2)
    const all = this.store.symbolSearch(q, { limit: 40 })
    const callables = all.filter((s) => ['function', 'method', 'class'].includes(s.kind))
    // A natural-language question can rank 40 docs symbols ahead of the
    // source function that answers it. Add the callables of the top source
    // pages so the right file's functions are in the pool even when their
    // names do not match the query terms.
    for (const p of this.store.searchPages(q, { limit: 40 })) {
      if (!p.pageId.startsWith('file:') || !p.path || isTestPath(p.path) || isDocPath(p.path)) continue
      for (const s of this.store.symbolsForPage(p.pageId)) {
        if (!['function', 'method', 'class'].includes(s.kind)) continue
        if (callables.some((c) => c.path === p.path && c.name === s.name)) continue
        callables.push({ ...s, path: p.path })
      }
      if (callables.length > 120) break
    }
    const source = callables.filter((s) => !isTestPath(s.path) && !isDocPath(s.path))
    const preferred = new Set(top.filter((h) => h.kind === 'page' && h.path).map((h) => h.path))
    const score = (s) => {
      const name = String(s.name).toLowerCase()
      const sig = String(s.signature ?? '').toLowerCase()
      let n = preferred.has(s.path) ? 5 : 0
      for (const t of terms) {
        if (name.includes(t)) n += 3
        else if (sig.includes(t)) n += 1
      }
      return n
    }
    const pool = (source.length ? source : callables.length ? callables : all).slice()
      .sort((a, b) => score(b) - score(a) || a.path.localeCompare(b.path) || a.line - b.line)
    // Candidates beside the body (0.14): the pick is unchanged — same scorer,
    // same pool, same sort — so no baseline-correct pick can regress. The
    // window spreads across files because recovery is per-file: a wrong pick
    // now costs one fault instead of another query.
    const poolScores = new Map(pool.map((s) => [s, score(s)]))
    if (!pool.length) {
      bodySection = { ok: false, error: 'no symbol hit; use get file:<path> for signatures' }
    } else if (poolScores.get(pool[0]) <= 0) {
      // No-evidence floor: a pick with zero name/sig/preferred evidence is
      // pool-order junk; name the manual next call instead of serving it.
      bodySection = { ok: false, error: 'no name or path evidence for a body pick; use fault <path#symbol> or get file:<path>' }
    } else {
      const chosen = pool[0]
      const candidates = []
      const seenC = new Set([`${chosen.path}#${chosen.name}`])
      const perFile = new Map()
      for (const s of pool.slice(1)) {
        if (candidates.length >= 5) break
        if (poolScores.get(s) <= 0) break
        const key = `${s.path}#${s.name}`
        if (seenC.has(key)) continue
        seenC.add(key)
        const n = perFile.get(s.path) ?? 0
        if (n >= 2) continue
        perFile.set(s.path, n + 1)
        candidates.push({ name: s.name, path: s.path, line: s.line ?? null })
      }
      const f = this.fault(`${chosen.path}#${chosen.name}`, { budget: DEFAULTS.fault, deep })
      bodySection = f.ok
        ? { ok: true, target: chosen.name, symbol: chosen.name, path: f.path ?? chosen.path, tokens: f.tokens, text: f.text, candidates }
        : { ok: false, target: chosen.name, error: f.error, candidates }
      if (bodySection.ok) {
        appendText += `\n\nbody: ${bodySection.symbol} (${bodySection.tokens} tok)\n${bodySection.text}`
        appendTokens += bodySection.tokens
      }
      if (candidates.length) {
        const list = candidates.map((c) => `${c.name} (${c.path})`).join(' · ')
        const cl = `candidates: ${list}`
        appendText += `\n\n${cl}`
        appendTokens += estTokens(cl)
      }
    }
    return { bodySection, appendText, appendTokens }
  }

  // ---------------------------------------------------------------- graph ---

  /**
   * Resolve a relative import specifier from an importer file to an indexed
   * project path. Returns null for bare/external specifiers (node:fs, react…).
   */
  _resolveSpec(importerRel, spec, fileSet) {
    if (!/^\.{1,2}\//.test(spec)) return null
    const base = path.posix.normalize(path.posix.dirname(importerRel.split('\\').join('/')) + '/' + spec.split('\\').join('/'))
    const exts = ['', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.mts', '.cts', '/index.js', '/index.mjs', '/index.ts', '/index.tsx']
    for (const e of exts) if (fileSet.has(base + e)) return base + e
    return null
  }

  /**
   * Module dependency navigation from the stored `imports` table — data the
   * index already collects but 0.2.x never exposed.
   * `graph <path|symbol>` reports what a file imports, what imports it
   * (reverse edges), transitive importer chains to `--depth`, and cycles.
   */
  /** Resolve a graph endpoint (path or symbol) to its file. Shared by
   *  graph(), graphShortest() and affected(). */
  _resolveGraphNode(target) {
    target = normPath(target)
    if (!target) return { error: 'empty graph target' }
    if (target.startsWith('file:')) target = target.slice(5)
    let sym = null
    let file = this._findFile(target)
    if (!file) {
      const cands = this.store.symbolSearch(target, { limit: 1 })
      if (!cands.length) return { error: `no file or symbol: ${target}` }
      const best = cands[0]
      file = this.store.getFile(best.path)
      sym = { name: best.name, line: best.line }
    }
    if (!file) return { error: `no file: ${target}` }
    return { rel: file.path, sym, target }
  }

  /** Resolved internal import edges: fwd[from] = {to: spec}, rev[to] = {from: spec}. */
  _importEdges() {
    const fileSet = new Set(this.store.allFiles().map((r) => r.path))
    const fwd = new Map()
    const rev = new Map()
    for (const r of this.store.all('SELECT path, module FROM imports')) {
      const to = this._resolveSpec(r.path, r.module, fileSet)
      if (!to) continue
      if (!fwd.has(r.path)) fwd.set(r.path, new Map())
      fwd.get(r.path).set(to, r.module)
      if (!rev.has(to)) rev.set(to, new Map())
      rev.get(to).set(r.path, r.module)
    }
    return { fwd, rev }
  }

  /** BFS shortest path over an edge map; null when unreachable. */
  _bfsPath(edges, from, to) {
    if (from === to) return [from]
    const prev = new Map([[from, null]])
    const queue = [from]
    for (let qi = 0; qi < queue.length; qi++) {
      const node = queue[qi]
      for (const next of edges.get(node)?.keys() ?? []) {
        if (prev.has(next)) continue
        prev.set(next, node)
        if (next === to) {
          const p = []
          for (let n = to; n !== null; n = prev.get(n)) p.unshift(n)
          return p
        }
        queue.push(next)
      }
    }
    return null
  }

  graph(target, { depth = 1, budget = DEFAULTS.graph } = {}) {
    const g = this._resolveGraphNode(target)
    if (g.error) return { ok: false, error: g.error, tokens: 0 }
    const { rel, sym, target: t } = g

    const fileSet = new Set(this.store.allFiles().map((r) => r.path))
    const rows = this.store.all('SELECT path, module FROM imports')
    const forward = []
    const reverse = [] // [importer, spec]
    for (const r of rows) {
      const resolved = this._resolveSpec(r.path, r.module, fileSet)
      if (resolved === rel) reverse.push({ path: r.path, spec: r.module })
      if (r.path === rel) forward.push({ path: resolved, spec: r.module, external: resolved === null })
    }

    // Transitive reverse chains (DFS with cycle detection).
    const byImporter = new Map()
    for (const r of rows) {
      const resolved = this._resolveSpec(r.path, r.module, fileSet)
      if (resolved) { if (!byImporter.has(resolved)) byImporter.set(resolved, []); byImporter.get(resolved).push(r.path) }
    }
    const chain = []
    const cycles = []
    const walk = (node, trail) => {
      if (trail.length >= depth + 1 || chain.length >= 12) return
      for (const next of byImporter.get(node) ?? []) {
        if (trail.includes(next)) { cycles.push([...trail, next]); continue }
        chain.push([...trail, next])
        walk(next, [...trail, next])
      }
    }
    walk(rel, [rel])

    const lines = [`# graph ${rel}${sym ? ` (${sym.name} @${sym.line})` : ''}`]
    lines.push(`importers (${reverse.length}):`)
    for (const r of reverse.slice(0, 10)) lines.push(`  <-- ${r.path}  [${r.spec}]`)
    if (reverse.length > 10) lines.push(`  … (+${reverse.length - 10} more)`)
    const internal = forward.filter((f) => !f.external)
    const external = forward.filter((f) => f.external)
    lines.push(`imports (${internal.length} internal, ${external.length} external):`)
    for (const r of internal.slice(0, 10)) lines.push(`  --> ${r.path}  [${r.spec}]`)
    for (const r of external.slice(0, 4)) lines.push(`  --> (external) ${r.spec}`)
    if (chain.length) {
      lines.push(`reverse chains (depth ${depth}):`)
      for (const c of chain.slice(0, 8)) lines.push(`  ${c.join(' <-- ')}`)
    }
    for (const c of cycles.slice(0, 2)) lines.push(`cycle: ${c.join(' <-- ')}`)
    if (!reverse.length && !internal.length && !external.length) lines.push('(no import edges recorded — file has no imports and no importers)')
    const r = clampText(lines.join('\n'), budget)
    return {
      ok: true, target: t, resolved: rel, symbol: sym?.name ?? null,
      importers: reverse, imported: forward, chain, cycles, tokens: r.tokens, budget, truncated: r.truncated, text: r.text,
    }
  }

  /**
   * BFS shortest import path between two files/symbols (0.4.0 — closes the
   * graphify B4 loss, 30 vs 256 tokens). Tries the imports direction first,
   * then imported-by; cycles are visited-set safe.
   */
  graphShortest(a, b, { budget = DEFAULTS.graph } = {}) {
    const ra = this._resolveGraphNode(a)
    const rb = this._resolveGraphNode(b)
    if (ra.error) return { ok: false, error: ra.error, tokens: 0 }
    if (rb.error) return { ok: false, error: rb.error, tokens: 0 }
    const { fwd, rev } = this._importEdges()
    let path = this._bfsPath(fwd, ra.rel, rb.rel)
    let direction = 'imports'
    if (!path) {
      path = this._bfsPath(rev, ra.rel, rb.rel)
      direction = 'imported-by'
    }
    if (!path) return { ok: false, a: ra.rel, b: rb.rel, error: `no import path between ${ra.rel} and ${rb.rel} (either direction)`, tokens: 0 }
    const edges = direction === 'imports' ? fwd : rev
    const hops = path.length - 1
    const lines = [`# shortest ${ra.rel} -> ${rb.rel}  (${hops} hop${hops === 1 ? '' : 's'}, ${direction})`]
    lines.push(path[0])
    for (let i = 1; i < path.length; i++) lines.push(`  -> ${path[i]}  [${edges.get(path[i - 1])?.get(path[i]) ?? ''}]`)
    const r = clampText(lines.join('\n'), budget)
    return {
      ok: true, a, b, resolvedA: ra.rel, resolvedB: rb.rel,
      symbolA: ra.sym?.name ?? null, symbolB: rb.sym?.name ?? null,
      direction, hops, path, tokens: r.tokens, budget, truncated: r.truncated, text: r.text,
    }
  }

  /**
   * Blast radius (0.4.0): files that transitively import the target, BFS
   * levels outward, cycle-safe. File-level — per-symbol callers are
   * `fault <sym> --deep`'s job.
   */
  affected(target, { budget = DEFAULTS.graph, limit = 64 } = {}) {
    const g = this._resolveGraphNode(target)
    if (g.error) return { ok: false, error: g.error, tokens: 0 }
    const { rev } = this._importEdges()
    const files = []
    const seen = new Set([g.rel])
    let level = [g.rel]
    let hops = 0
    while (level.length) {
      hops++
      const next = []
      for (const node of level) {
        for (const [importer, spec] of rev.get(node) ?? []) {
          if (seen.has(importer)) continue
          seen.add(importer)
          files.push({ path: importer, hops, spec })
          next.push(importer)
        }
      }
      level = next
    }
    files.sort((x, y) => x.hops - y.hops || x.path.length - y.path.length || x.path.localeCompare(y.path))
    const capped = files.slice(0, limit)
    const lines = [`# affected ${g.rel}${g.sym ? ` (${g.sym.name} @${g.sym.line})` : ''} — ${files.length} file${files.length === 1 ? '' : 's'} transitively import it`]
    for (const f of capped) lines.push(`${f.hops}  ${f.path}  [${f.spec}]`)
    if (!files.length) lines.push('(no importers — nothing in the index imports it)')
    const r = clampText(lines.join('\n'), budget)
    return {
      ok: true, resolved: g.rel, symbol: g.sym?.name ?? null, count: files.length,
      files: capped.map(({ path: p, hops: h }) => ({ path: p, hops: h })),
      filesTruncated: files.length > capped.length,
      tokens: r.tokens, budget, truncated: r.truncated, text: r.text,
    }
  }

  // ----------------------------------------------------------------- eval ---

  /**
   * Fixture-based retrieval evaluation. Fixtures are `[{q, expect}]` where
   * `expect` is a project path (suffix match passes). Measures recall@k and
   * MRR per mode (`index` = FTS/symbols only, `hybrid` = unioned ripgrep).
   */
  evaluate(fixtures, { k = 5, modes = ['index', 'hybrid'] } = {}) {
    if (!Array.isArray(fixtures) || !fixtures.length) return { ok: false, error: 'no fixtures', tokens: 0 }
    const norm = (p) => String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '')
    const results = {}
    for (const mode of modes) {
      let hits = 0
      let mrrSum = 0
      const rows = []
      for (const fx of fixtures) {
        const r = this.query(String(fx.q), { k, rg: mode === 'hybrid' })
        const expect = norm(fx.expect)
        const rank = r.hits.findIndex((h) => {
          const hp = norm(h.path)
          return hp === expect || hp.endsWith('/' + expect)
        })
        if (rank >= 0) { hits++; mrrSum += 1 / (rank + 1) }
        rows.push({ q: String(fx.q), expect, hit: rank >= 0, rank: rank >= 0 ? rank + 1 : null })
      }
      results[mode] = { recallAtK: hits / fixtures.length, mrr: mrrSum / fixtures.length, hits, total: fixtures.length, rows }
    }
    const lines = [`# eval — ${fixtures.length} fixtures, k=${k}`]
    for (const [mode, r] of Object.entries(results)) lines.push(`${mode}: recall@${k}=${Math.round(r.recallAtK * 100)}%  mrr=${r.mrr.toFixed(2)}  (${r.hits}/${r.total})`)
    const first = results[Object.keys(results)[0]]
    for (const row of first?.rows ?? []) if (!row.hit) lines.push(`miss: "${row.q}" → expected ${row.expect}`)
    const text = lines.join('\n')
    return { ok: true, k, results, tokens: estTokens(text), text }
  }

  // ---------------------------------------------------------------- merge ---

  /**
   * Copy-on-write merge for shared board pages.
   * Corpus pages (project.card/map, file:*) are immutable: re-index owns them.
   * Agents publish to `board:<topic>` pages; merge rebuilds the board page from
   * the append-only message log + any pending edits, producing a new version.
   */
  merge(pageId, { agent = 'anon', budget = 900 } = {}) {
    if (!pageId.startsWith('board:')) {
      return {
        ok: false, pageId, tokens: 0,
        error: 'only board:<topic> pages are mergeable; corpus pages are immutable (note/post -> merge board:<topic>)',
      }
    }
    const topic = pageId.slice('board:'.length)
    const messages = this.store.all('SELECT seq, hash, agent, kind, body FROM messages WHERE topic = ? ORDER BY seq DESC LIMIT 200', topic).reverse()
    const edits = this.store.pendingEdits(pageId)
    if (!messages.length && !edits.length) {
      return { ok: false, pageId, tokens: 0, error: `nothing on topic ${topic}; post <topic> <body> first` }
    }
    const lines = [`# board:${topic}  ${messages.length} messages${edits.length ? ` + ${edits.length} pending edits` : ''}`]
    for (const m of messages) lines.push(`[${m.seq}] <${m.agent}> ${m.kind}: ${m.body.replace(/\s+/g, ' ').slice(0, 300)}`)
    for (const e of edits) lines.push(`+ <${e.agent}> edit: ${e.body.replace(/\s+/g, ' ').slice(0, 300)}`)
    lines.push(`# publish: note ${topic} <body> [--agent A] then merge ${pageId}`)
    const bodyText = lines.join('\n')
    const versionHash = sha1(`${EXTRACTOR_VERSION}|board|${topic}|${messages.map((m) => m.hash).join(',')}|${edits.map((e) => e.hash).join(',')}`)
    const prev = this.store.getPage(pageId)
    this.store.upsertPage({ id: pageId, kind: `board:${topic}`, versionHash, text: bodyText, producer: `merge:${agent}` })
    this.store.markEditsMerged(pageId, versionHash, edits.map((e) => e.id))
    this._recordVersion('merge')
    const r = this.resolve(pageId, { budget })
    return {
      ok: true, pageId, topic, messages: messages.length, editsMerged: edits.length,
      version: versionHash, changed: prev?.version_hash !== versionHash,
      tokens: r.tokens, text: r.text,
    }
  }

  addEdit(pageId, body, { agent = 'anon' } = {}) {
    if (!this.store.hasPage(pageId)) return { ok: false, error: `no such page: ${pageId}`, tokens: 0 }
    if (!body?.trim()) return { ok: false, error: 'empty edit', tokens: 0 }
    const r = this.store.addEdit({ pageId, agent, body })
    return { ok: true, id: r.id, deduped: r.deduped, tokens: estTokens(body), text: `edit queued for ${pageId}; merge <pageId> to publish` }
  }

  /** Record a project version for the current page set (used by merge). */
  _recordVersion(producer) {
    const manifest = {}
    for (const p of this.store.all('SELECT id, version_hash FROM pages ORDER BY id')) manifest[p.id] = p.version_hash
    const rootHash = sha1(Object.entries(manifest).map(([k, v]) => `${k}:${v}`).join('\n') + `|${EXTRACTOR_VERSION}`)
    const prev = this.store.latestVersion()
    const versionHash = sha1(`project|${producer}|${rootHash}|${prev?.version_hash ?? ''}`)
    this.store.recordVersion({ versionHash, rootHash, parentHash: prev?.version_hash ?? null, manifest, producer })
    this.store.setMeta('last_version', versionHash)
    return versionHash
  }

  // ----------------------------------------------------------------- miss ---

  /** Log a retrieval miss so recall gaps become visible per-repo instead of invisible. */
  recordMiss(query, { foundBy = null, hitPath = null, agent = 'anon' } = {}) {
    const r = this.store.recordMiss({ query, foundBy, hitPath, agent })
    return { ok: true, id: r.id, tokens: estTokens(String(query)), text: `miss #${r.id} recorded` }
  }

  missStats({ budget = 400 } = {}) {
    const s = this.store.missStats({ limit: 10 })
    const lines = [`# miss stats — ${s.total} recorded`]
    for (const t of s.byTool) lines.push(`found_by=${t.tool}: ${t.n}`)
    for (const t of s.top) lines.push(`${t.n}x  ${String(t.query).slice(0, 80)}`)
    if (!s.total) lines.push('(no misses recorded — after a retrieval miss: `miss "<query>" --found-by rg --path <where it was>`)')
    const r = clampText(lines.join('\n'), budget)
    return { ok: true, total: s.total, top: s.top, byTool: s.byTool, tokens: r.tokens, budget, truncated: r.truncated, text: r.text }
  }

  // ----------------------------------------------------------------- pack ---

  /**
   * Assemble a budgeted handoff bundle: project card + a board topic's recent
   * notes + optional fault slices, ending with the version to `diff --since`
  * on resume. Read-only assembly — nothing is written to the board.
   */
  pack(topic = 'handoff', { budget = DEFAULTS.pack, faults = [], card = true, cardBudget = 500, agent = 'anon' } = {}) {
    const latest = this.store.latestVersion()
    const lines = [`# handoff pack — ${topic}`]
    if (card !== false) {
      const c = this.card({ budget: cardBudget })
      if (c.ok) lines.push(c.text)
    }
    const messages = this.store.all('SELECT seq, agent, kind, body FROM messages WHERE topic = ? ORDER BY seq DESC LIMIT 8', topic).reverse()
    if (messages.length) {
      lines.push(`# notes (${messages.length})`)
      for (const m of messages) lines.push(`[${m.seq}] <${m.agent}> ${m.kind}: ${m.body.replace(/\s+/g, ' ').slice(0, 180)}`)
    }
    for (const raw of Array.isArray(faults) ? faults : []) {
      for (const name of String(raw).split(',')) {
        const f = this.fault(name.trim(), { budget: 250 })
        if (f.ok) lines.push(`# fault ${f.symbol} → ${f.path}:${f.line}-${f.lineEnd}\n${f.text}`)
      }
    }
    if (latest) lines.push(`# resume with: diff --since ${latest.version_hash.slice(0, 12)} (or \`diff --last --agent ${agent}\` after \`checkpoint --agent ${agent}\`)`)
    else lines.push('# (no versions recorded yet)')
    const r = clampText(lines.join('\n'), budget)
    return { ok: true, topic, version: latest?.version_hash ?? null, notes: messages.length, tokens: r.tokens, budget, truncated: r.truncated, text: r.text }
  }

  // ----------------------------------------------------------------- sweep ---

  /**
   * Whole-file serving under a budget (0.17 — the Obsidian read-all port,
   * bench/OBSIDIAN.md): when the whole candidate set fits the budget, one
   * reply amortizes better than paging per question. Files are served whole,
   * read from disk at call time — fresh by construction, like fault's
   * self-heal but without the index in the path. A file that does not fit the
   * remaining budget is excluded by name, never silently clamped.
   * scope: 'all' (every indexed file) | 'files' (the listed paths) |
   * 'q' (distinct file paths among the query's top hits).
   */
  sweep({ scope = 'all', files = [], q = null, budget = DEFAULTS.sweep } = {}) {
    budget = Math.max(200, Math.floor(Number(budget) || DEFAULTS.sweep))
    let paths
    if (scope === 'files') {
      paths = (Array.isArray(files) ? files : String(files).split(',')).map((p) => normPath(String(p))).filter(Boolean)
      if (!paths.length) return { ok: false, error: 'usage: sweep --files a,b  |  sweep --q terms  |  sweep (whole store)', tokens: 0 }
    } else if (scope === 'q') {
      if (!q) return { ok: false, error: 'sweep scope q needs q <terms>', tokens: 0 }
      paths = [...new Set(this.query(q, {}).hits.map((h) => h.path).filter(Boolean))]
      if (!paths.length) return { ok: false, error: `no hits to sweep for: ${q}`, tokens: 0 }
    } else {
      paths = this.store.allFiles().map((r) => r.path)
      if (!paths.length) return { ok: false, error: 'no files indexed — run index first', tokens: 0 }
      // Scope 'all' is the small-corpus read-all op: when the whole store
      // does not fit, fall back to the inventory instead of serving an
      // arbitrary path-order prefix (the O(vault)→O(query) guard).
      const total = this._corpusTokens()
      if (total > budget) {
        const inv = [
          `# sweep all — store total ~${total} tok exceeds budget ${budget}; a path-order prefix would be noise`,
          ...paths.map((p) => `  ${p} ~${this._pathTokens(p)} tok`),
          '(sweep --files a,b for a subset, sweep <terms> for a query union, or raise --budget)',
        ]
        const r = clampText(inv.join('\n'), budget)
        return { ok: true, scope: 'all', files: [], excluded: paths.length, fit: false, tokens: r.tokens, budget, truncated: r.truncated, text: r.text }
      }
    }
    const served = this._sweepServe(paths, budget)
    if (!served.files.length) {
      // Inventory fallback: nothing fits — name every piece with its size (and
      // the reason, when there is one) so the caller can raise the budget or
      // narrow the scope. No descriptors masquerading as content.
      const inv = [
        `# sweep ${scope}${q ? ` "${q}"` : ''} — nothing fits budget ${budget} (store total ~${this._corpusTokens()} tok)`,
        ...served.excluded.map((e) => `  ${e.path} ~${e.tokens ?? served.sizes.get(e.path) ?? this._pathTokens(e.path)} tok${e.reason ? ` (${e.reason})` : ''}`),
        '(raise --budget, or sweep --files a,b for a subset)',
      ]
      const r = clampText(inv.join('\n'), budget)
      return { ok: true, scope, files: [], excluded: paths.length, fit: false, tokens: r.tokens, budget, truncated: r.truncated, text: r.text }
    }
    const header = `# sweep ${scope}${q ? ` "${q}"` : ''} — ${served.files.length}/${paths.length} file(s) served whole (~${served.tokens} tok of ${budget})`
    const text = header + '\n' + served.text
    return { ok: true, scope, q: q ?? undefined, files: served.files, excluded: served.excluded, fit: served.files.length === paths.length, tokens: estTokens(text), budget, truncated: false, text }
  }

  /**
   * Query-side sweep trigger (0.17): null unless at least two distinct hit
   * files all fit the sweep budget — the reply then serves them whole
   * instead of descriptors + a later fault. A single-file answer is what
   * fault already serves well, and large corpora never pass the byte
   * precheck, so their replies stay byte-identical to paged serving.
   */
  _sweepInline(top) {
    const paths = [...new Set(top.map((h) => h.path).filter(Boolean))]
    if (top.length < 2 || paths.length < 2) return null
    let total = 0
    for (const p of paths) {
      let st
      try { st = fs.statSync(path.join(this.root, p)) } catch { return null }
      total += Math.ceil(st.size / charsPerToken())
    }
    if (total > DEFAULTS.sweep) return null
    const served = this._sweepServe(paths, DEFAULTS.sweep)
    return served.files.length === paths.length ? served : null
  }

  /**
   * Serve whole file bodies from disk in the given order while the budget
   * holds: a file that does not fit the remaining budget is excluded by name,
   * and smaller later files can still fit. Returns { text, tokens, files,
   * excluded, sizes } — `files` empty when nothing was served.
   */
  _sweepServe(paths, budget) {
    const chunks = []
    const files = []
    const excluded = []
    const sizes = new Map()
    let used = 0
    for (const p of paths) {
      let st
      try { st = fs.statSync(path.join(this.root, p)) } catch { excluded.push({ path: p, reason: 'missing on disk' }); continue }
      const t = Math.ceil(st.size / charsPerToken())
      sizes.set(p, t)
      // ~14 tokens of per-file header; refuse to serve a clamped body.
      if (used + t + 14 > budget) { excluded.push({ path: p, reason: 'exceeds remaining budget', tokens: t }); continue }
      let body
      try { body = fs.readFileSync(path.join(this.root, p), 'utf8') } catch { excluded.push({ path: p, reason: 'unreadable' }); continue }
      chunks.push(`# file ${p} ${langOf(p)} ${body.split('\n').length}L ~${t} tok (swept whole)\n${body}`)
      files.push(p)
      used += t + 14
    }
    const text = chunks.join('\n') + (excluded.length
      ? `\n# not served (budget ${budget}): ${excluded.slice(0, 8).map((e) => `${e.path} ~${e.tokens ?? '?'} tok ${e.reason}`).join(', ')}${excluded.length > 8 ? ` … (+${excluded.length - 8} more)` : ''}`
      : '')
    return { text, tokens: estTokens(text), files, excluded, sizes }
  }

  /** Stat-based token estimate for one path ('?' when the file is gone). */
  _pathTokens(p) {
    try { return Math.ceil(fs.statSync(path.join(this.root, p)).size / charsPerToken()) } catch { return '?' }
  }

  _corpusTokens() {
    return Math.ceil(this.store.allFiles().reduce((a, r) => a + (r.bytes ?? 0), 0) / charsPerToken())
  }

  // ----------------------------------------------------------------- board ---

  post(topic, body, { agent = 'anon', kind = 'note', refs = null } = {}) {
    const r = this.store.postMessage({ topic: topic || 'board', agent, kind, body, refs })
    this.store.upsertAgent(agent, { role: null, status: null, lastSeen: Date.now() })
    return { ok: true, seq: r.seq, deduped: r.deduped, tokens: estTokens(body) }
  }

  note(topic, body, opts = {}) { return this.post(topic, body, { ...opts, kind: 'note' }) }

  inbox(agent, { since = null, topic = null, budget = 900, advance = true } = {}) {
    const a = this.store.getAgent(agent)
    const from = since ?? a?.read_seq ?? 0
    const rows = this.store.messagesSince(from, { topic, limit: 40 })
    const lines = [`# inbox ${agent}  since seq ${from}  ${rows.length} msg`]
    for (const m of rows) lines.push(`[${m.seq}] ${m.topic} <${m.agent}> ${m.kind}: ${m.body.replace(/\s+/g, ' ').slice(0, 220)}`)
    if (!rows.length) lines.push('(empty — post <topic> <body> to broadcast)')
    const r = clampText(lines.join('\n'), budget)
    const last = rows.length ? rows[rows.length - 1].seq : from
    if (advance && rows.length) this.store.setReadCursor(agent, last)
    return {
      ok: true, agent, from, to: last, messages: rows.map((m) => ({ seq: m.seq, topic: m.topic, agent: m.agent, kind: m.kind, body: m.body })),
      tokens: r.tokens, text: r.text, budget, truncated: r.truncated,
    }
  }

  agents() {
    const rows = this.store.allAgents()
    const lines = [`# agents (${rows.length})`]
    for (const a of rows) {
      const seen = a.page_versions ? (() => { try { return Object.keys(JSON.parse(a.page_versions)).length } catch { return 0 } })() : 0
      lines.push(`${a.id}  ${a.status ?? '-'}  role=${a.role ?? '-'}  read_seq=${a.read_seq}  seen_pages=${seen}  last=${a.last_seen ? new Date(a.last_seen).toISOString().slice(0, 19) : '-'}`)
    }
    if (!rows.length) lines.push('(none — register with `mem note <topic> <body> --agent <id>`)')
    const text = lines.join('\n')
    return { ok: true, agents: rows, tokens: estTokens(text), text }
  }

  // ---------------------------------------------------------------- status ---

  status() {
    const s = this.store.corpusStats()
    const meta = this.store.allMeta()
    const pages = this.store.pageCount()
    const kinds = {}
    for (const p of this.store.listPages()) kinds[p.kind.split(':')[0]] = (kinds[p.kind.split(':')[0]] || 0) + 1
    const latest = this.store.latestVersion()
    const scan = this._staleScan()
    const freshness = scan
      ? (scan.changed || scan.missing ? `${scan.changed} changed, ${scan.missing} missing of ${scan.checked} files — re-run index` : `fresh (${scan.checked} files)`)
      : 'unknown (--no-stale)'
    const text = [
      '# MemAi status',
      `root: ${this.root}`,
      `db: ${this.store.dbPath ?? ':memory:'} (${(this.store.dbBytes() / 1024).toFixed(1)}KB)`,
      `corpus: ${s.files} files, ${(s.bytes / 1024).toFixed(1)}KB, ${s.loc} LOC, ~${s.tokens} tokens if read fully`,
      `pages: ${pages} (${Object.entries(kinds).map(([k, n]) => `${k}:${n}`).join(' ')})`,
      `versions: ${this.store.one('SELECT COUNT(*) AS n FROM versions').n}  latest=${latest?.version_hash?.slice(0, 12) ?? '-'}`,
      `freshness: ${freshness}`,
      `card=${meta.card_tokens ?? '?'}tok  map=${meta.map_tokens ?? '?'}tok  index=${meta.last_index_ms ?? '?'}ms`,
      `board: ${this.store.messageCount()} messages, ${this.store.editCount()} unmerged edits, ${this.store.allAgents().length} agents`,
      `extractor: ${meta.extractor_version ?? '-'}  indexed_files: ${meta.last_index_files ?? '-'}  last_index: ${meta.last_index_ms ?? '-'}ms`,
    ].join('\n')
    return {
      ok: true, root: this.root, db: this.store.dbPath, dbBytes: this.store.dbBytes(),
      corpus: { files: s.files, bytes: s.bytes, loc: s.loc, tokens: s.tokens },
      stale: scan ? { changed: scan.changed, missing: scan.missing, checked: scan.checked } : null,
      pages, kinds, version: latest?.version_hash ?? null, versions: this.store.one('SELECT COUNT(*) AS n FROM versions').n,
      messages: this.store.messageCount(), edits: this.store.editCount(), agents: this.store.allAgents().length,
      tokens: estTokens(text), text,
    }
  }
}

// ---------------------------------------------------------------------------
// Code slicing
// ---------------------------------------------------------------------------

/** Find the end line (exclusive) of the block starting at `startLine` (1-based). */
export function sliceSymbol(lines, startLine, lang, { maxLines = 220 } = {}) {
  const start = Math.max(0, Math.min(lines.length - 1, startLine - 1))
  const first = lines[start] ?? ''
  const indent = first.match(/^\s*/)[0].length
  const closedLangs = new Set(['py', 'yaml', 'toml', 'md', 'sh'])
  if (closedLangs.has(lang)) {
    let end = start + 1
    for (let i = start + 1; i < lines.length && i - start < maxLines; i++) {
      const l = lines[i]
      if (!l.trim()) { end = i + 1; continue }
      const ind = l.match(/^\s*/)[0].length
      if (ind <= indent) break
      end = i + 1
    }
    return { start, end }
  }
  // Brace language: track { } outside strings/comments.
  let depth = 0
  let started = false
  const st = { blockComment: false }
  for (let i = start; i < lines.length && i - start < maxLines; i++) {
    const r = scanBraces(lines[i], st)
    if (!started) {
      if (!r.hasBrace) {
        // No brace: declaration/assignment, optionally continued across lines.
        if (i === start && /[=(,]\s*$/.test(lines[i])) { started = true; depth = 0; continue }
        return { start, end: i + 1 }
      }
      depth += r.opens - r.closes
      started = true
      if (depth <= 0) return { start, end: i + 1 }
    } else {
      depth += r.opens - r.closes
      if (depth <= 0) return { start, end: i + 1 }
    }
  }
  return { start, end: Math.min(lines.length, start + maxLines) }
}

function scanBraces(line, st) {
  let opens = 0, closes = 0, hasBrace = false
  let quote = null
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    const n = line[i + 1]
    if (st.blockComment) { if (c === '*' && n === '/') { st.blockComment = false; i++ } continue }
    if (quote) {
      if (c === '\\') { i++; continue }
      if (c === quote) quote = null
      continue
    }
    if (c === '/' && n === '/') break
    if (c === '/' && n === '*') { st.blockComment = true; i++; continue }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue }
    if (c === '{') { opens++; hasBrace = true }
    else if (c === '}') { closes++; hasBrace = true }
  }
  return { opens, closes, hasBrace }
}
