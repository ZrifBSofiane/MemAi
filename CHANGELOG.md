# Changelog

All notable changes to this project are documented here. The format is loosely
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.18.2] — 2026-12-08

### Added

- **.NET solutions are now first-class corpus.** `.sln`, `.csproj` (+ `.props`,
  `.targets`, `.config`, `.razor`, `.cshtml`) files enter the store — the
  extension gate previously dropped them all, so project metadata was invisible
  to the index, the card and queries (reported from the field: "doesn't
  reliably index solution/project metadata or the WindowingPrototype name").
  `.sln` `Project(...)` lines extract as `project` symbols; key `.csproj`
  properties (`RootNamespace`, `AssemblyName`, `TargetFramework`, …) extract as
  `config` symbols; `.razor`/`.cshtml` extract with the C# rules.
- **The project card speaks dotnet.** A repo with a solution gets its name in
  the card header and `build: dotnet build <sln>` / `test: dotnet test <sln>`
  command lines, matching what package.json repos already got.
- **Wider C# symbol extraction.** `namespace` declarations, modifier-led
  methods and constructors (`static void Main(...)`, `public Foo(...)`),
  properties (`{ get; set; }`), `const` and `static`/`readonly` fields now
  become symbols — previously only classes and access-modifier methods were
  seen. Extractor version bumped to `x3`; first index after upgrade re-reads
  everything once.

## [0.18.1] — 2026-12-07

### Fixed

- **The skill's `description` frontmatter is now quoted.** The unquoted value
  contained `": "` (`(under ~1.3 KB): a plain read…`), which strict YAML
  parsers reject as a nested mapping — reported from the field: the skill
  silently failed to load in an IntelliJ IDEA + GitHub Copilot setup. Our own
  lenient parser masked it. Quoting is content-neutral; a regression test now
  asserts every frontmatter value is strict-YAML-safe (no unquoted `": "`).
- **Upgrade note for existing users:** after updating the package, re-run
  `memai skill install --force` — installed copies report `differs` until
  replaced.

## [0.18.0] — 2026-12-06

The note-ranking round (round B of the approved Obsidian-techniques
sequence): board notes become retrievable. Notes lived in the messages
table — invisible to the FTS page index — so recorded decisions and
handoffs cost a miss + inbox hunt; now a matching note ranks in the
locate step itself.

### Added

- **Board notes rank in `query`.** Lexical matches from the messages
  table (`store.searchNotes`, LIKE over note/broadcast bodies) enter the
  hit pool boost-limited (0.5 + 0.15 per matched term — above doc pages,
  below strong symbol/path matches) and hard-capped at two in sorted
  position (`_capNotes`, the 0.15 test-flood precedent). Note lines
  render as `note board:<topic>#<seq>  <agent> snippet` and survive a
  swept reply (the sweep replaces file descriptors only). `kind` filters
  exclude notes; the sweep's q-scope never serves board content.
- A matched note suppresses the zero-hit auto-rg pass — the note *is*
  the answer surface for decision questions the code cannot answer.

### Changed

- `query()` shrank again via extraction (`_capTests`, `_capNotes`,
  `_noteHits`): the note gather first pushed the method to 2,284/2,500
  src tokens (tripwire margin 216); the extraction landed it at 1,898 —
  complete serves hold with ~600 headroom. Third round running where the
  graphify protocol caught the hot-symbol growth and the structural
  repair landed the method *smaller* than the round started.
- Instruction surfaces updated (query lines in CLI HELP, MCP schema +
  `mem_query`, card protocol, init block, SKILL.md) — additions only.

### Gates

- 195/195 tests (7 new note-ranking suites), selftest 18/18.
- Fresh-index A/B and the round's benchmark records:
  [`bench/EVAL-0.18.0.md`](bench/EVAL-0.18.0.md),
  [`bench/BENCHMARK-0.18.0-graphify.md`](bench/BENCHMARK-0.18.0-graphify.md)
  (includes the note-decision flow probe: 3 calls → 1).

## [0.17.0] — 2026-12-06

The sweep round — porting the one measured Obsidian win into MemAi
([`bench/OBSIDIAN.md`](bench/OBSIDIAN.md)): read-everything amortization on
small corpora, without the vault's weaknesses (no authorship tax, no
freshness rot, complete code bodies).

### Added

- **`sweep` op** (CLI `memai sweep`, MCP `{"op":"sweep"}` /
  `mem_sweep`): serves whole file bodies in one call when they fit the
  budget (`DEFAULTS.sweep` = 2,500 tokens). Bodies are read from disk at
  call time — fresh by construction. Scopes: whole store (small corpora
  only — a larger store gets a size inventory, never a random prefix),
  `--files a,b`, or plain terms for a query's hit files. Over-budget
  files are excluded **by name**, never silently clamped.
- **Query small-union auto-inline**: when a default-budget query's hit
  files (≥2 distinct) all fit the sweep budget, the reply carries their
  whole bodies instead of descriptors + a later fault. Explicit asks keep
  their exact contract — `body: true` still returns the pick+candidates
  shape, an explicitly small budget is still a cheap peek. Large corpora
  never pass the byte precheck, so their replies are byte-identical.

### Changed

- `query()` reply shaping extracted to `_queryReply()` — the FAULT_AUTO_MAX
  tripwire had tripped (2,270 of 2,500 src tokens after adding the inline
  branch); the extraction restored a 615-token margin (1,885), below the
  pre-round size. Same structural repair as 0.15's `_bodyPick()`.
- Instruction surfaces updated (skill, init block, card protocol line,
  `mem_sweep` granular tool, adapter AGENTS.md blocks) — never shrink.

### Gates

- 188/188 tests (7 new sweep suites), selftest 18/18.
- Fresh-index A/B gates and the graphify/Obsidian benchmark arms are
  recorded in [`bench/BENCHMARK-0.17.0-graphify.md`](bench/BENCHMARK-0.17.0-graphify.md),
  [`bench/EVAL-0.17.0.md`](bench/EVAL-0.17.0.md) and the round-2 section of
  [`bench/OBSIDIAN.md`](bench/OBSIDIAN.md).

## [0.16.0] — 2026-12-06

The graph-intent round — with a finding that reframed it: **the
graph-intent miss class was already closed** by 0.15's stem pass on a fresh
corpus (the 0.14-residuals list was corpus-stale). The v2 channel shipped
anyway on measured body-recovery wins (`bench/EVAL-0.16.0.md`).

### Changed

- **Graph-intent neighbour channel v2.** On queries naming import-graph
  relations (≥2 graph terms, or one unambiguous), the top hits' one-hop
  import neighbours enter the pool — but only files carrying their own
  query evidence (hosted symbol stem match or non-generic path segment),
  ranked by matched-term count. Ranking-neutral on the fixtures; body
  top-1 23 → 24/40, unrecoverable 5 → 4, mean calls 1.43 → 1.40, zero
  regressions. The 0.15 failure modes are structurally excluded: edge
  existence alone qualifies nothing, and evidence count breaks
  equal-score crowding.
- Instruction surfaces updated (skill Locate step, `mem_query` schema).

### Fixed

- Fixture lesson recorded: implementation modules must name their domain
  concepts for any evidence gate to see them (`bench/EVAL-0.16.0.md`).

## [0.15.0] — 2026-12-05

The ranking round: three levers against the extended-eval residuals, each
under pre-registered gates (`bench/EVAL-0.15.0.md`). Two shipped, one
discarded with its evidence.

### Changed

- **Stem-tolerant symbol search** (ranking path): `calibrate` now reaches
  `calibration`-named identifiers when no indexed identifier contains the
  surface form. Stem rows weigh 0.8 under the original term's idf; heading
  rows are excluded (stemming prose headings amplified docs noise past the
  docs cap). Extended eval: index recall 33 → 35/40 (MRR 0.63 → 0.68),
  hybrid 37 → 39/40 (98%, MRR 0.59 → 0.62), shipped top-1 7 → 8/12, zero
  regressions.
- **Test-flood cap**: at most two test-path hits keep their ranked position;
  3rd+ test hits rank behind every non-test hit. Neutral recall, hybrid MRR
  +0.02, pins the `navigation.test.mjs` flood class by deterministic probe.
- Instruction surfaces updated (skill Locate step, `mem_query` schema).

### Discarded (measured, not shipped)

- **Graph-intent import-neighborhood channel**: detection + 1-hop import
  neighbours as boosted page hits. Measured harm — index recall 35 → 33,
  two baseline hits flipped to misses, one body right→wrong. The channel is
  direction-blind and needs name-evidence on the neighbour before any boost;
  deterministic probe preserved in `bench/EVAL-0.15.0.md`.

## [0.14.0] — 2026-12-05

Same discipline as every round: gate first, ship only what passes, record what
does not (`bench/NEGATIVE-body-pick-2.md`,
`bench/EVAL-0.14.0-residuals.md`).

### Added

- **`query --body` candidates.** The body reply now names the next-best symbol
  candidates (≤5, spread across files, each with path) beside the body, so a
  wrong pick costs one bounded fault instead of another query. Measured on
  fresh-index arms (0 pick diffs vs 0.13.0 — identical scorer, pool and sort):
  13/18 extended-set wrong picks bounded at one fault, all 5 shipped-set wrong
  picks bounded → 12/12 shipped fixtures within two calls. Cost: candidates
  ride on every body reply (the model cannot self-certify a pick), median
  371 → 389 tokens (+4.8%), total +8.1% — against a saved re-query on each
  bounded miss.
- **`query --body` no-evidence floor.** A pick with zero name/signature/
  preferred evidence now answers `body: none` with the manual next call
  instead of serving pool-order junk.
- **Stop hook writes the handoff.** `memai hook stop` now records the
  checkpoint *and* auto-assembles the handoff pack to `.memai/handoff.md` —
  zero model calls at session end (120 days of telemetry showed the model
  never once called `pack`).

### Changed

- Project card protocol line states the current fault budget (≤1200 tok with
  the 2500 auto-complete; the `≤600` wording predated 0.9.0).
- Instruction surfaces updated for both behaviour changes (init instruction
  block, zcode adapter AGENTS.md, the portable skill, MCP `mem_query` schema).

### Discarded (measured, not shipped)

- The `query --body` scoring retry (segmented names, stemming, path evidence,
  head-noun fit, rank-as-tie-break): peaked at 31/40 extended top-1 and 12/12
  shipped top-1, but regressed 3 baseline-correct fixtures (2 structural:
  graph-intent, body-vocabulary) → discarded under the 0-right→wrong bound.
  Full trail and the updated future-attempt catalogue in
  `bench/NEGATIVE-body-pick-2.md`.
- FTS gather floor 40 → 64: +1 ranking miss but one hit→miss flip and hybrid
  MRR 0.58 → 0.56 → reverted; documents that the query pool's k-independence
  is partial (`bench/EVAL-0.14.0-residuals.md`).

## [0.13.0] — 2026-12-05

Every lever in this release removes a model-issued call or makes the first
call sufficient — the only categories that ever won a live billed-token A/B
(see `bench/BENCHMARK-0.13.0-call-completion.md` for this round's gates).

### Added

- **Serve-time self-heal.** When a file changed on disk since the index,
  `fault`/`get` re-distil the target file in-process (bounded single-file
  index; card/map/version rebuilt) and serve fresh instead of a `[STALE]`
  pointer. A total symbol/query miss heals the changed files once and retries,
  so a symbol written seconds ago is findable on the first call. `query` keeps
  finder semantics; card/map keep the corpus scan; read-only stores fall back
  to the honest `[STALE]` serve. Off with `--no-self-heal` /
  `MEMAI_NO_SELF_HEAL=1`.
- **Fault auto-complete.** With no explicit budget, a whole symbol up to 2,500
  tokens (the MCP fault clamp) is served `(complete)` in one call instead of
  truncating at 1,200 and forcing a re-fault. Explicit budgets still win;
  batch slices keep their divided share.
- **Informative misses.** A fault of an unknown name suggests the nearest
  indexed symbols (Dice bigrams + segment overlap, 0.4 threshold, max 3) with
  `path:line`; a query names its unmatched terms and, on a total miss, the
  closest symbols. No wild guesses — far-off names stay clean misses.
- **Stop-hook checkpoint.** `memai hook stop` records the resume checkpoint
  silently (agent resolution as the CLI); `memai init` wires it into the
  zcode and Claude hook configs. The model no longer spends a full-context
  request on session-end bookkeeping.
- **CLI text by default.** The JSON envelope measured 1.07–3.39× the text
  payload and real sessions passed `--text` in 1 of 111 calls; text is now the
  default and `--json` opts back into the machine envelope. `--text` stays
  accepted.
- **Comment indexing (extractor x2).** The doc comment directly above a
  symbol rides its signature — file pages, query snippets and FTS inherit it,
  so natural-language queries reach code whose names never mention the
  concept. Full re-index on first run after the bump.

### Measured (local, no model calls; same-corpus old-vs-new)

- Deterministic flow probes (`bench/flow-probes.mjs`, identical corpus, both
  arms): stale flows 3 → 1 call (new symbol −500 reply bytes, moved line
  −928, stale get −934); auto-complete flow 2 → 1 call (−4,733 bytes); typo
  flow ends ok in the same 2 calls; clean-reply control byte-identical.
- Same-corpus eval with the x2 extractor: shipped 100 % recall both, index
  MRR 0.80 both, hybrid MRR 0.74 → 0.80; extended 80 %/85 % → **83 %/93 %**
  recall (33/40, 37/40), MRR 0.60/0.56 → 0.63/0.60. Zero right→wrong.
- 174 unit tests, 18 selftest checks green on the release tree; cost baseline
  re-pinned (instruction surfaces grew ~40 tokens — guidance compaction
  measured +151 % live in 0.8.0 and stays banned).

## [0.12.0] — 2026-11-24

### Fixed

- **`fault <path>:<line>` now returns the enclosing indexed symbol.** The old
  fixed 60-line window printed `(complete)` mid-function (e.g. a 60-line window
  of a 119-line method claimed completeness). `(complete)` now means the same
  thing in every fault mode — the whole symbol: `(rest of …)` / `(truncated:
  …)` label slices inside an oversized symbol, `(window)` marks slices outside
  symbols (with a `(continues to …)` note), and a stale index degrades to a
  window rather than a wrong claim.
- **Cap-limited slices never claim `(complete)`.** A symbol over the 220-line
  slice cap is labelled `(head of <symbol>; slice capped at 220 lines — the
  symbol's end was not verified)` in both fault modes, instead of presenting a
  capped prefix as complete.
- Skill wording matches the new replies ("the symbol containing that line, or a
  window outside symbols"). `memai eval` recall/MRR are unchanged (shipped
  100 %, MRR 0.80/0.74; extended 85/90 %) — re-verified on the release tree.

### Measured

- Live composite A/B (2 tasks, headless sessions, both arms on an identical
  corpus): no task above the +1 % tolerance and none with more calls
  (`bench/cost-ab-2026-11-24-composite.*`). No-regression gate only — no token
  saving is claimed for this release.
- A `query --body` evidence picker was built in this round, measured
  (body-from-expected-file 23 → 28/40 extended, 8 → 11/12 shipped, 0
  right→wrong) and **discarded**: it missed its ≥ 34/40 gate, and the record —
  including the residual miss catalogue — is kept in
  `bench/NEGATIVE-body-pick.md`.

## [0.11.0] — 2026-11-24

### Fixed

- **Docs pages no longer drown code in retrieval.** A docs filename match could
  add +3 `pathBoost` to a page (3.4 total) and outrank every code page for
  token/doc queries. Docs now cap at 0.7 in both the FTS page score and `--rg`
  text hits; tests keep their page demotion.

### Measured

- Same-tree eval A/B: shipped **100 % recall**, MRR **0.68/0.61 → 0.80/0.74**;
  extended recall **83/88 → 85/90 %**, MRR **0.56/0.50 → 0.62/0.58**. No recall
  loss. Two fixtures flipped: `bench handoff` (index) and `retrieval miss`
  (hybrid). A path-matched page injection was tested and rejected (MRR down).
  Details: `bench/BENCHMARK-0.11.0-ranking.md`.

## [0.10.0] — 2026-11-23

### Added

- **`query --body --deep`**: locate, materialise the selected body and append its
  one-hop callees/callers in one call.
- **`diff --faults a,b`**: append slices of named symbols to a resume delta, so
  “what changed and show me the code” is one call.
- **Same-file deep callers**: `fault --deep` resolves call sites in the same file
  to the enclosing function instead of discarding them.

### Measured

- Live same-corpus A/B: **2,278,097 → 1,628,843** billed input (**−28.5 %**) and
  **25 → 18** local CLI calls. The caller task went **−47.6 %** (13 → 7 calls);
  the resume-slice task used one fewer call but **+5.6 %** billed input, an
  accepted trade recorded in `bench/BENCHMARK-0.10.0-composite.md`.

## [0.9.0] — 2026-11-23

### Changed

- **`fault` defaults to a complete body (1,200 tokens) and labels every slice
  `(complete)` or `(truncated: N more lines)`.** Explicit `--budget` still wins.
  When truncation forced a follow-up, the 0.8.0 session needed a grep or a
  whole-file read; the complete slice answered in one call.
- `query --body` uses the same default, so its body is complete for functions
  up to 1,200 tokens.

### Measured

- Live same-corpus A/B: **522,798 → 358,362** billed input (**−31.5 %**). The
  watcher-debounce task went **−58.2 %** because the baseline's grep + Read
  disappeared. `indexFiles` +0.17 %, `query --body` +1.4 % — the accepted cost of
  a complete slice when the truncated one already sufficed. Details:
  `bench/BENCHMARK-0.9.0-fault-complete.md`.

## [0.8.0] — 2026-11-22

### Fixed

- **MCP schema collisions.** `query` keeps `body: boolean`; `note`/`post` use
  `content: string`; `inbox` uses `sinceSeq: integer`. Dispatch accepts the
  legacy names. `query --body` is discoverable through the MCP schema again.
- **`query --body` selection.** Source callables are scored on name/signature
  term overlap plus a top-source-page bonus; docs and tests are fallbacks.
  "How does the watcher debounce work" now selects `startWatcher` (was
  `workspace`, a README heading).
- **Version prefixes.** `store.getVersion` resolves an unambiguous hash prefix;
  `status`/`card` print prefixes that `diff --since` now accepts.

### Added

- **Card version.** The card ends with `version: <hash>`; a resume can go
  straight to `diff --since` without a `status` call.
- **Auto-rg.** A zero-hit `query` runs the ripgrep pass automatically instead of
  asking the agent for a second call.

### Measured

- Live same-corpus A/B: **−66.5 %** billed input across three tasks, with the
  resume task using **8 fewer local CLI calls (−80 %)**. The body-selection and
  auto-rg tasks answered correctly at one call where 0.7.0 answered wrong.
  See `bench/BENCHMARK-0.8.0-turns.md`.
- The payload lever (`--text` + renderer trims) was measured and discarded; the
  negative result is in `bench/NEGATIVE-payload.md`.

## [0.7.0] — 2026-11-22

Round-trip reduction: fewer model turns per question — the cost that dominates
billed input (a turn re-sends the whole context; page tokens are noise beside it).

### Added

- **`query --body`** (`"body": true`) — returns the top symbol's body together
  with the ranked hits: locate and read in one call, one model turn instead of two.
- **Batched slices** — `fault a,b,c` and `get file:a.js,file:b.js` return several
  slices in one call, sharing the budget (min 200 tokens per slice).

### Changed (retrieval ranking)

- Page hits score 0.6 + filename boost (was a flat 1), so precise symbol evidence
  outranks coarse page matches; docs pages −0.2, test pages −0.3 and never get the
  filename boost.
- Generic role words (test, file, path, index, tool, …) no longer boost a filename;
  test-name prose is demoted ×0.4; private `_methods` match prefixes.
- `query` fetches a k-independent candidate pool — the set of hits no longer
  changes with `k`; locator previews are 80 chars (was 120), trimming every
  query response.

### Eval

- Shipped 12 fixtures: **100% recall@5** both modes, MRR **0.80** index / **0.73**
  hybrid (was 0.69 / 0.70).
- New development matrix `bench/eval-fixtures-ext.json` (40 fixtures across every
  subsystem): **85% index / 93% hybrid** — it surfaced the ranking gaps fixed above.
  The shipped 12 remain the public baseline, unchanged.
- Head-to-head re-run (`bench/BENCHMARK-0.7.0.md`): **1,438 vs 4,159** (~2.9×),
  plus a same-tree A/B of 0.5.0 vs 0.7.0 code: **1,461 → 1,438 (−23, −1.6%)**,
  with no task more expensive.

## [0.6.0] — 2026-11-22

### Removed

- **The read guard (`memai hook guard`, `memai guard status`) and its PreToolUse
  wiring in the adapter samples.** Three live A/B runs measured it on real
  headless sessions: where the agent follows MemAi's instructions it never fires;
  where a prompt orders a whole-file read it makes the session more expensive
  (models take an advertised override, then chunk into partial reads when the
  override is removed) — **+2% to +149% billed input**. It does not save tokens
  in any measured regime, so it is removed rather than shipped. The measurement
  record stays in `bench/GUARD-LIVE-ANALYSIS.md` (archival); the simulation and
  the A/B tooling went with it.

### Changed

- No behavioural change on any default path: init, query/fault/get/diff/graph,
  the MCP surface, the retrieval eval and the head-to-head numbers are untouched.

## [0.5.1] — 2026-11-22

The first live behavioural measurement changed the guard's design.

### Fixed

- **Repeat reads no longer override the guard.** The 0.5.0 deny page said "Read
  this path again to override for this session" and granted a 1 h session pass.
  Headless A/B on real sessions (`bench/GUARD-LIVE-ANALYSIS.md`) showed the model
  takes that offer immediately: deny page + full 50 KB read, **+62–65% billed
  input** versus no guard. The override and its advertisement are removed;
  escapes are config-level only (`guard.json` `allow`, or `MEMAI_GUARD=off`).
  `guard-state.json` now stores deny stats only.

### Eval

- Live A/B, ZCode 0.17.1 headless, deepseek-flash: where the agent already has
  MemAi's instructions/MCP it pages and the guard never fires (whole-file reads 0
  in both arms); where a prompt orders a whole-file read, 0.5.0's override made
  the guard cost more. 0.5.1 is the re-measured variant.

## [0.5.0] — 2026-11-22

Interception: the guardrail changes what the model does, not just what it can do.

### Added

- **`memai hook guard`** — a PreToolUse hook that denies whole-file reads above a
  measured threshold (default 8 KB, `.memai/guard.json`) and returns the index's
  signature page plus concrete `fault` next moves. Denies only where a full read
  costs at least 2× the paged alternative; one repeat read overrides for the session
  (1 h TTL); `MEMAI_GUARD=off` disables it. Silent allow by default, exit 0 always.
- **`memai guard status`** — effective config, deny count, last denial.
- **Adapter wiring** — `PreToolUse` for Claude Code (`settings-hooks.json`) and ZCode
  (`config.json`), both verified against the harness contract.
- **`bench/guard-sim.mjs`** — threshold simulation over the benchmark corpora.

### Eval

- Head-to-head re-run against graphify 0.9.34 (`bench/BENCHMARK-0.5.0.md`):
  **1,472 vs 4,213 tokens** across the six questions (~2.9×), every MemAi answer
  complete where graphify misses B2/B4/B5; the guard's real deny page is 492 tok
  for a 12,926-token read (26×).
- `node bench/guard-sim.mjs`, 14 tasks / 4 corpora: at the **8 KB default**, 7 files
  are intercepted (80% of their read tokens) and the paged alternative costs 13% of
  the read (≈7.7× fewer tokens); worst file 3.4×; max override penalty 446 tok. At
  4 KB the share is 90% — users who want it aggressive set `minBytes: 4096`.

## [0.4.0] — 2026-11-17

The retrieval sprint: 50% → 100% recall@5 on the shipped fixtures — because
the hybrid sweep was broken, and the index ranked by substring luck.

### Added

- **`memai graph --shortest <a> <b>`** — BFS shortest import path between two
  files or symbols (~40 tokens). Tries the imports direction first, then
  imported-by (flagged `direction: "imported-by"`); cycle-safe; endpoints
  resolve as paths or symbols. Closes the one benchmark leg graphify won:
  the B4 scenario ("trace bin/memai.mjs → src/store.mjs") now costs 39
  tokens instead of 256, on par with graphify's 30 — with edge specs
  included. MCP: `mem` op `graph` with `target2` set.
- **`memai affected <path|symbol>`** — blast radius: every file that
  transitively imports the target, BFS levels outward with hop counts,
  cycle-safe, output clamped (files list capped at 64 + `filesTruncated`).
  Per-symbol callers remain `fault <sym> --deep`'s job. MCP: new `affected`
  op + `mem_affected` granular tool. Schema cost of both: the always-on
  `mem` tool grows ~49 tokens (891 → ~940).
- **CI covers Windows and retrieval quality** — the existing CI matrix gains
  `windows-latest` (the watcher/pidfile tests exercise `fs.watch` and rg
  spawning, which behave differently across platforms) and an eval smoke:
  `index` → shipped fixtures → recall floor 0.75 per PR. Runners don't ship
  ripgrep (ubuntu images dropped it — the rg tests caught that on the first
  CI run), so both OSes install it explicitly.

### Fixed

- **`query --rg` searched only the first term of every multi-word query.**
  The ripgrep invocation spread the terms after a single `-e`
  (`rg -e a b c root`), so terms 2+ became *path* arguments — rg exited 2
  ("pidfile: The system cannot find the file specified", silenced by
  `--no-messages`) having searched only the first term. This is why hybrid
  never beat index in the 0.3.0 self-eval. One `-e` per term now, and partial
  scans (exit ≥ 2) retry once before being reported via `rgNote`.

### Changed

- **Per-term symbol search** — a multi-word query unions each term's
  exact/prefix/substring matches instead of requiring the whole query as one
  identifier substring ("index corpus distil" used to match no symbol at
  all). Match bonuses are idf-weighted with df taken over identifier-like
  symbols only (md headings and test-name prose are English, not identifiers,
  and no longer dilute every weight); headings are demoted ×0.4 in
  identifier-first ranking but stay reachable as page hits.
- **Rarity-first rg cap** — the hybrid sweep pools matches first, then lets
  lines matching more distinct (and rarer) terms win the slots
  (Σ 1/log(1+lineDf) per term), so a generic term like `index` cannot flood
  the five slots before the rare term's file surfaces.
- **Merged ranking pool** — symbols, FTS pages, and rg body lines now compete
  in one score-sorted list with deterministic tie-breaks, and a query term
  that names the file boosts it (exact basename token +3, prefix +2, e.g.
  "watcher" surfaces watch.mjs). Page hits and rg lines can no longer be
  crowded out of rank k by insertion order.

### Eval

- recall@5 **50% → 100%** (12/12, both modes), MRR 0.32 → 0.68/0.69 on the
  shipped `bench/eval-fixtures.json`. Re-run against the pre-change corpus
  the new code still scores 100% — the move is the code, not corpus drift.
- Test suite 86 (was 81), including regression tests for each fix.

## [0.3.0] — 2026-11-17

Navigation, evaluation, handoffs — and the index stops being the only map.

### Added

- **`memai graph <path|symbol> [--depth N]`** — module dependency navigation
  from the `imports` table the index always collected but never exposed: what
  a file imports (internal + external markers), what imports it (reverse
  edges), transitive importer chains, and cycles. Extensionless specifiers
  (`./b`) resolve against the indexed file set. ~100 tokens.
- **`memai checkpoint [--agent A]` / `memai diff --last [--agent A]`** — record
  the version you have read up to; resume with a delta instead of hunting for
  the hash. Per-agent, stored in `index_meta` (no schema change).
- **`memai pack [topic] [--fault "a,b"] [--no-card]`** — budgeted handoff
  bundle: project card + board notes + optional fault slices + the exact
  `diff --since` version for the next session. One clamped page.
- **`memai eval [--fixtures FILE] [--k N] [--modes index,hybrid]`** — retrieval
  quality harness: recall@k and MRR per mode over `{"q","expect"}` fixtures
  (default `.memai/eval.json`), listing misses. Recall stops being a feeling.
- **`status` freshness line** — "freshness: fresh (75 files)" or "3 changed,
  1 missing of 75 — re-run index": automation health at a glance (stat-only
  sweep, honors `--no-stale`).
- **Hook↔watcher dedup** — when the resident watcher is alive, `hook index`
  defers to it (it distils within its debounce window anyway); without a
  watcher the hook indexes directly. Self-healing either way.
- **Watcher circuit breaker** — above 30 flushes/minute, event flushes hold
  until the window clears while events keep coalescing; nothing is lost, the
  watcher just stops thrashing under pathological writers.
- **`fault --deep` callers now include body-level call sites** — remaining
  slots are filled by a ripgrep sweep, capturing dynamic imports and
  method-body calls that declaration signatures never contain.
- **MCP surface** — `graph` and `pack` ops (`mem_graph`, `mem_pack` granular
  tools); `diff` accepts `checkpoint`/`last`/`agent`.

### Fixed

- Nothing new; 0.2.1 (budget-collapse) carried this in.

### Docs

- `bench/GRAPHIFY.md`: measured head-to-head against graphify 0.9.34 on this
  repository (per-session overhead, build coverage, query economy), summarized
  in the README.

## [0.2.1] — 2026-11-17

### Fixed

- **Fault pages could collapse to a header-only stub.** For symbols whose clamped body
  could not shrink by less than one line (~5-15 tokens of granularity), the budget
  loop stalled at ~602 tokens for four iterations and fell through to the
  header-only fallback — serving 28 of 600 tokens for dense 80+ line functions.
  The loop now overshoots proportionally (1.2x the excess, bounded by line
  granularity) and, on exhaustion, serves the closest attempt: a few percent
  over budget beats losing the entire body.

## [0.2.0] — 2026-11-16

Staleness made visible, then made impossible; hybrid retrieval; deeper faults.

### Added

- **Serve-time staleness flags** — `query`, `get`, `card`, `map` and `fault`
  now compare the store against disk on every serve and say so when they lie:
  `stale` fields on hits/replies, `[STALE]` markers in text, a
  `[STALE: N changed, M missing of K files — re-run index]` header on card/map.
  File pages are hash-checked; the corpus-wide sweep is stat-only
  (mtime+size). `--no-stale` / `MEMAI_NO_STALE=1` disables.
- **`memai watch`** — a resident daemon that keeps the store fresh by watching
  the working tree (`fs.watch` recursive). Single-file incremental distils
  after an 800 ms debounce; bursts >50 paths (branch switches, builds) fall
  back to one full index pass, which reuses unchanged files anyway. `.memai/**`
  is always ignored (no feedback loop), per-file errors go to
  `.memai/watch.log`, the pidfile lifecycle supports `--ensure` (lazily spawn
  detached; safe in a SessionStart hook), `--stop` and `--status` (one JSON
  line). The watcher never creates a store and exits when the project vanishes.
- **`memai hook index`** — a PostToolUse hook (`Edit|Write|MultiEdit`): reads
  the Claude-style `{tool_name, tool_input:{file_path}}` payload from stdin,
  discovers the owning project by walking up from the file, and distils exactly
  that file. Silent, exit 0 always — re-indexing can no longer be forgotten.
  `memai init`'s generated ZCode config (`adapters/zcode/config.json`,
  `.memai/configs/zcode-config.json`) wires both hooks.
- **`query --rg`** — unions a ripgrep sweep over file bodies with the ranked
  index hits (rg honors .gitignore, 5 s timeout, smart-case). Catches exactly
  what the signature-only index cannot page; `kind: "text"` hits, and
  degradation (rg missing / timeout) is a note, never an error. Exit code 2
  with partial stdout still parses its matches (unreadable-file noise).
- **`fault --deep`** — one-hop context appended to the slice within the same
  budget: callees (identifiers of the slice that are known code symbols) and
  best-effort callers (declaration lines mentioning the name). Structured
  `deep: {callees, callers}` on the reply.
- **`memai miss "<query>"` / `miss --stats`** — a recall log: record that a
  lookup failed here and what found it instead (`--found-by rg|grep|manual
  --path p`); stats give totals, top missed queries and the per-tool breakdown.
  Retrieval misses stop being invisible.
- **`--read-only` / `MEMAI_READONLY=1`** — the core CLI opens the store
  read-only: no store creation on read paths (the old write-on-read hazard),
  clean `no MemAi store at <path>; run memai init` error.
- **`lineEnd` on fault replies** — symbol and line faults now report the exact
  structured range (`path`, `line`, `lineEnd`; header `path:start-end`), so an
  agent can read exactly the reported slice with a bounded file read.

### Changed

- **Incremental indexing internals** — the per-file loop of `indexCorpus` was
  extracted into `distilFile`, the shared card/map/manifest tail into
  `finalizeIndex` (fed by `buildRecordsFromStore`, no disk reads), and new
  `indexFiles(store, {root, paths})` distils exactly the given paths without
  listing the tree. Full-index output is byte-identical to 0.1.x (verified by
  a version-hash oracle); `indexFiles` after mutations converges to the same
  project version as a full re-index.
- **MCP surface** — `op` gains `miss`; `query` accepts `rg`, `fault` accepts
  `deep`; staleness flags flow through `page.mjs` to every surface for free.
  The granular surface gains `mem_miss`.

### Fixed

- **The ESM/CJS card conventions never fired.** `readConfigInfo` read
  `looksEsm`/`looksCjs` off store rows — fields that only ever existed on
  in-memory records — so the line was dead since 0.1.0. Both flags are now
  persisted on the `files` table at distil time (additive migration for
  existing stores), reconstructed by `buildRecordsFromStore`, and
  `readConfigInfo` consumes the records. Pure-ESM repos now get
  `ES module imports (import/export)`, pure-CJS repos get
  `CommonJS (require/module.exports)`; mixed and non-JS repos intentionally
  stay silent. Card hashes change only for repos where the line appears.

## [0.1.1] — 2026-11-06

Portable Agent Skills package + `memai skill` installer.

### Added

- **One portable skill** — [`skills/memai/SKILL.md`](skills/memai/SKILL.md) in
  standard Agent Skills format (`name`, `description`, `license`,
  `compatibility`, `metadata` string map only; no provider-specific fields, so
  strict clients accept it unchanged). The body covers when MemAi wins vs a plain
  file read (measured ~346-token / ~1.3 KB break-even), the card → query → fault
  → get → diff workflow, the `mem` MCP tool **and** the `memai` CLI fallback,
  token-budget discipline and the common pitfalls.
- **`memai skill install|list|status`** — installs the canonical skill into the
  two roots agents actually scan: `.agents/skills/memai/SKILL.md` (Codex,
  OpenCode, ZCode, DSH, Cursor, Gemini CLI, generic SKILL.md hosts) and
  `.claude/skills/memai/SKILL.md` (Claude Code — its only project skill root —
  also read by OpenCode and Cursor). Flags: `--agent
  all|claude|codex|opencode|zcode|dsh|generic`, `--global` (`~/.agents/skills`,
  `~/.claude/skills`), `--link` (symlink/junction, copy fallback), `--force`.
  Content-hash idempotent (re-runs report `unchanged`); a differing `memai`
  skill directory is never overwritten without `--force`.
- **`memai init` installs the skill by default** and reports it in the summary;
  `--no-skill` skips it. Init re-runs stay idempotent.
- **`test/skill.test.mjs`** — frontmatter portability, both install roots,
  per-agent aliases, idempotency, `--force` conflict handling, `--link`,
  `--global` with a HOME override, `list`/`status` output, and the init
  integration (`node --test "test/*.test.mjs"` now covers 42 tests).

### Changed

- Adapters no longer duplicate the skill: `adapters/claude-code/SKILL.md` is
  removed and every adapter README points at `skills/memai/` as the single
  source of truth; the config snippets are unchanged.
- Docs: README gains a "Skills — one file, every agent" section;
  [`docs/install.md`](docs/install.md) documents per-agent skill roots, global
  scope, optional fallback roots and verification (Claude Code `/skills`,
  OpenCode `<available_skills>`, DSH catalog);
  [`docs/compatibility.md`](docs/compatibility.md) gains an Agent Skills matrix
  with vendor doc links and the live Claude Code discovery evidence.
- `package.json`: version `0.1.1`, `files` now ships `skills/`.

## [0.1.0] — 2026-11-05

First public preview.

### Added

- **Paged memory store** — SQLite (WAL) page store with content-addressed,
  Merkle-versioned pages, an FTS5 symbol index, and idempotent writes.
  `src/store.mjs`, `src/page.mjs`, `src/extract.mjs`, `src/tokens.mjs`.
- **Deterministic extraction** — `git`-aware file discovery plus regex symbol,
  import and command extraction for JS/TS, Python, Go, Rust, Java, C#, JSON,
  YAML and Markdown. Emits `project.card`, `project.map` and `file:<path>` pages.
  Zero model tokens, no dependencies.
- **Demand paging** — `card`, `map`, `get`, `query`, `fault`, `diff`, plus a
  shared append-only board (`note`, `post`, `inbox`, `edit`, `merge`). Every
  response is token-counted and clamped to a hard budget.
- **CLI** — `memai <command>` and the repo-local `node src/cli.mjs <command>`;
  JSON on stdout, `--text` for humans, `--root`/`--db`/`--budget` overrides.
- **MCP stdio server** — `memai-mcp` (also `node mcp/server.mjs`) exposes the
  pager as MCP tools and resources for any MCP-capable agent. JSON-RPC over
  newline-delimited stdio; logs go to stderr only.
- **`memai init`** — one command creates `.memai/`, writes idempotent instruction
  blocks (`<!-- memai:start -->` … `<!-- memai:end -->`) into `CLAUDE.md` /
  `AGENTS.md`, and drops ready-to-paste MCP config snippets per agent.
- **Adapters** — Claude Code (`.mcp.json`, `SessionStart` hook, skill), Codex
  (`config.toml`, `AGENTS.md`), OpenCode (`opencode.json`), ZCode, a generic MCP
  fallback, and an experimental DeepSeek Harness host plugin (`adapters/dsh/`).
- **Docs and examples** — [`docs/install.md`](docs/install.md) per-agent setup,
  [`docs/compatibility.md`](docs/compatibility.md) (verified vs documented),
  copy-ready [`examples/`](examples/), plus the design/evidence/FAQ/protocol
  pages.
- **Benchmark and evidence** — 14 tasks over four corpora with a reproducible
  harness (`bench/`), a measured write-up (`bench/RESULTS.md`), a session-log
  counterfactual (`docs/evidence.md`), and the design rationale
  (`docs/design.md`).
- **Protocol** — `PROTOCOL.md` (root, normative) and `docs/protocol.md`
  (narrative) describe page kinds, versioning, delta format and the tool
  contract for other implementations.
- **CI** — zero-install workflow on Node 22 and 24: self-test, unit tests, MCP
  syntax check and a live MCP handshake probe.

### Fixed

- **MCP tool surface** — the opt-in granular tools were emitted without a `name`;
  all 11 are now named, and the dispatcher rejects `mem_*` names when the single
  `mem` surface is active.
- **MCP server startup** — no stderr banner unless `MEMAI_DEBUG=1`, so clients
  that log server stderr (Claude Code) see no spurious error lines.
- **`memai hook card`** — prints nothing (empty stdout, exit 0) when no card
  exists yet, exactly the no-op a session-start hook needs.
- **Generated hooks** — hook command paths use forward slashes so the generated
  Claude Code hook works under Git Bash and PowerShell on Windows.
- **`memai init --write-configs`** — merges the OpenCode v2 `mcp.servers.memai`
  shape (and a ZCode `mcp.servers` + process-hook snippet), preserving every
  other key in the target file.

### Notes

- Requires Node.js ≥ 22.13 (the store uses the built-in `node:sqlite` module).
  No native modules, no install step, no network.
- `node:sqlite` is still marked experimental by Node; the warning is filtered so
  CLI JSON stays clean.
- npm package name: `memai-cli`; CLI binary: `memai`; MCP binary: `memai-mcp`.
  The package also installs a `memai-cli` alias so `npx -y memai-cli <command>`
  works without `-p`. The store is `.memai/mem.db`; the root override env is
  `MEMAI_ROOT`.
