# Extended-eval residual pass — 0.14.0 round

Date: 2026-12-05
Branch: `feat/0.14.0-picker-retry` (fresh store; the live store drifts while the
round edits indexed files — measure in fresh indexes).
Same-corpus ranking gate, `bench/eval-fixtures-ext.json` (40), k=5:

```
index:  recall@5=80%  mrr=0.62  (32/40)
hybrid: recall@5=85%  mrr=0.58  (34/40)
```

(The 0.13 round's comments lever moved the shipped-set numbers 80/85 → 83/93;
this note characterizes what still misses on ext and tests the one lever with a
known path. Ranking changes gate on: misses strictly down, 0 hit→miss, MRR not
lower, and the `query --body` 0-right→wrong proof intact.)

## The 8 index misses, classified

**Rank problems (expected file is in the pool, just below the cut):**

1. `retrieval miss statistics per tool` → `src/store.mjs#missStats` ranks 8th,
   behind `page.mjs#_missReply` and `page.mjs#missStats` (the delegating
   wrappers) plus a ci/config/bench page flood. Two files host the identical
   symbol name; the fixture wants the definition site.
2. `granular mcp tool definitions` → `mcp/tools.mjs#granularTools` ranks 6th,
   behind `bin/memai-mcp.mjs`, the probe, and two adapter mcp.json examples.
3. `shortest import path breadth first` → `src/page.mjs` sits exactly at the
   FTS gather boundary: with `searchPages` floor 40 it is cut from the pool;
   with floor 64 it rescores to rank 3. Its fate is decided by the gather cut,
   not by scoring.

**Recall problems (expected file not in the pool at all):**

4. `reverse importer chains cycle` / 5. `transitive importers blast radius` →
   the whole top-5 is `test/navigation.test.mjs` (the vocabulary lives in test
   names). The graph-intent class from NEGATIVE-body-pick-2.md.
6. `symbol ranking idf weight` → docs/bench pages flood; `idf` lives in
   `store.mjs` bodies.
7. `token calibration chars per token` → `calibrate` never reaches
   `calibration`-named identifiers: lexical `symbolSearch` does not stem.
8. `self test store paging budgets` → `bench/selftest.mjs` vocabulary lives in
   bodies (body-vocabulary class).

## Lever tested and discarded: FTS gather floor 40 → 64

`searchPages({ limit: max(64, k*8) })` in `gatherIndex`:

- index 32 → 33 (fixes #3), hybrid 34 unchanged — but `test file path
  heuristics` flips hit → miss (net +1 with a regression attached),
- hybrid MRR 0.58 → 0.56,
- `query --body` gains +3 top-1 (deeper pool) but flips one baseline-correct
  pick (`shortest import path breadth first` body pick) → 1 right→wrong.

Discarded under the 0-right→wrong bound; the record is the point: **the
k-independence of the query pool is partial** — `symbolSearch` is k-stable
(`max(k, 8)`) but the page gather still scales with k past 40, so hit sets at
k=5 and k=8 are not the same set. Any future recall lever must either fix that
properly (rescore all FTS rows, costed) or gate per-k.

## Next ranking round, ranked by expected value

1. Graph-intent queries (3 fixtures: #3, #4, #5) — largest class, needs a
   design (graph-intent feature or test-flood demotion beyond the 0.4 factor).
2. Stem-in-search for #7 — lift `stemWord`/`stemEq` from the discarded scorer
   (bench/NEGATIVE-body-pick-2.md), gate on this note's four conditions.
3. Definition-site preference for #1 (wrapper `missStats` in `page.mjs` vs the
   `store.mjs` definition) — needs a body-level signal, smallest class.
