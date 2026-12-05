# Negative result — `query --body` scoring retry, second attempt (0.14.0 round)

Date: 2026-12-05
Branch: `feat/0.14.0-picker-retry`
Baseline: `main` at `b56ab74` (0.13.0), measured in a throwaway worktree with a
fresh index so both arms see the same corpus state (the resident watcher
re-indexes edited files and had drifted the checkout store between runs —
always gate in fresh indexes, never in the live one).
Method: `tools/body-eval.mjs` extended to the expected-calls metric
(`calls = 1` if the body is from the expected file, `2` if the reply's
candidates list names it, `99` otherwise; per-fixture rows + reply tokens).
Pre-registered bound carried over from the 0.12 record: **0 right→wrong**.

## What was built (discarded)

The 0.12 miss-catalogue levers, implemented and measured one at a time:

1. **Segmented name scoring with stemming** — `nameSegments` ladder
   (exact/stem 3, prefix≥4 2, substring≥4 1), `stemWord`/`stemEq`
   (suffix strip, min stem 5; `ate` needed for `calibrate`~`calibration`),
   head-noun bonus (+1 when the *final* segment matches a term —
   `nearestProjectRoot` heads with `root`, `projectRootHint` heads with `hint`).
2. **File-path evidence** — basename/dir segment matches, +3/+2 per term, cap 6.
3. **Stemmed second pool pass** — `symbolSearch` is lexical `LIKE`; a stemmed
   query reaches `setCalibration` from "calibrate" when no identifier contains
   the surface form.
4. **Import-graph pool expansion** — `_importEdges()` neighbours of the top
   displayed hits, callables only.
5. **Rank as tie-break only** — the 0.12 lesson (flat +5 file-rank multiplying
   weak substring matches) inverted: display rank demoted to a tie-break.

## Measured peak — far above baseline, below the 0-right→wrong bound

Fresh-index arms, 40-fixture extended set / 12-fixture shipped set:

| metric | main b56ab74 | scorer peak | shipped build |
| --- | ---: | ---: | ---: |
| ext top-1 | 22/40 | **31/40** | 22/40 |
| ext recovered-at-2 | 0 | 4 | **13** |
| ext unrecoverable | 18 | 5 | 5 |
| shipped top-1 | 7/12 | **12/12** | 7/12 |
| shipped recoverable ≤2 | 7/12 | 12/12 | **12/12** |
| right→wrong | — | **3** | **0 (0 pick diffs)** |
| ext median reply tok | 371 | 388 | 389 (+4.8%) |
| ext total reply tok | 18,580 | — | 20,087 (+8.1%) |

The scorer peak fixed the shipped set for the first time (12/12; every 0.12
configuration sat at 11/12 on the `resolve project root` class) and gained +9
ext top-1 — but regressed 3 baseline-correct fixtures, so the pre-registered
bound fails and the scorer is **discarded** under the round rule (same
decision as 0.12, which discarded a 0-regression 28/40 picker on its missed
gate; here the binding gate is the 0-right→wrong bound, and 3 > 0).

The two hard regressions are structural, matching the 0.12 catalogue:

- **"shortest import path breadth first"** → graph-intent class. The query's
  `path` term floods the candidate window with `*Path` filesystem helpers
  (`mergeJsonPath`, `slashPath`); `graphShortest` ties on name evidence and
  `src/page.mjs` is not even among the displayed hits. Needs intent
  classification, not weight tuning.
- **"mcp handshake probe tools list"** → body-vocabulary class.
  `scripts/mcp-probe.mjs` hosts `parseArgs`/`resolveStorePath`/`fail`/`main`;
  the probe/handshake vocabulary lives in bodies and strings, invisible to the
  signature index. Baseline only won it through the flat preferred-page bonus.
  Needs an rg-pool channel (record's "auto-rg callables"), not weights.

Pooling levers (stem pass, import expansion) on the *old* scorer flip picks
both ways (+2 gains, −1 ext loss) — they are only principled under a scorer
that can score their additions, so they are discarded with it.

## What ships instead (this round)

**Candidates beside the body + the no-evidence floor**, on the unchanged
0.13.0 pick: same scorer, same pool, same sort — per-fixture pick diff vs main
is **0** on the fresh-index arms, so nothing that was right can regress.

- A wrong pick now costs one fault when the expected file is in the pool's
  next-best five (spread ≤2 per file, because recovery is per-file): 13/18
  ext wrongs bounded, 5 structural; shipped 5/5 wrongs bounded → 12/12 within
  two calls.
- Zero-evidence picks (no name/sig/preferred match) answer `body: none` with
  the manual next call instead of serving pool-order junk.
- Token cost of the net: candidates ride on every body reply (the model cannot
  self-certify a pick, so the list must be there when the pick is silently
  wrong): median 371 → 389 (+4.8%), total +8.1% — against a saved re-query
  (~400–1,000 tok + a full-context turn) on each of the 13 bounded misses.

## What a future attempt must solve (updated catalogue)

1. Graph-intent lexical queries ("shortest import path", "reverse importer
   chains", "transitive importers blast radius"): intent classification or a
   graph-intent query feature, not weight tuning. The deterministic probe:
   re-add the scorer tests from this branch's history
   (`test/body-pick.test.mjs` at the discarded commits) plus these fixtures.
2. Body-vocabulary files (`scripts/mcp-probe.mjs` class): widen the pool with
   an rg channel (the 0.12 "auto-rg callables" idea) gated on the same
   0-right→wrong bound.
3. Stemming must enter the **search** (`symbolSearch` is lexical), not just
   scoring — `calibrate` never reaches `setCalibration` otherwise. The
   `stemWord`/`stemEq` pair with the `ate` suffix is proven on the fixture
   class and can be lifted from this branch's history.
4. The candidates mechanism now exists; a future scorer inherits the
   expected-calls metric for free and must beat **22/40 top-1 with 0
   right→wrong**, then argue the calls trade on top.
