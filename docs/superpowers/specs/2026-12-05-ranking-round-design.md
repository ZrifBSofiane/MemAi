# 0.15.0 ranking round — design (three levers, each gated)

Date: 2026-12-05 · Branch: `feat/0.15.0-ranking-round` (off `da6c1a2`)
Authorized: user's "Do 1, 2 and 3" against the ranked list in
`bench/EVAL-0.14.0-residuals.md`, under the standing rule ("for each I want a
benchmark measurement, if not better, discard").

## Gates (pre-registered, per lever)

Run `memai eval --fixtures bench/eval-fixtures-ext.json` on a fresh index:
1. index + hybrid misses strictly down;
2. **0 hit→miss** on any fixture (index and hybrid);
3. MRR not lower in either mode;
4. `tools/body-eval.mjs`: **0 right→wrong** vs main on the same tree;
   shipped set 12/12-within-2-calls intact.
A lever that fails its gate is reverted and recorded
(`bench/EVAL-0.15.0-<lever>.md` section), never softened.

## Lever 1 — stem-in-search (fixture: "token calibration chars per token")

`store.symbolSearch` gains an opt-in `{ stems = false }` pass: for each query
term ≥5 chars whose `stemWord(term)` differs, re-run the same per-term SQL
with the stem and merge rows, bonus × 0.8 (below any exact-form match of the
same row). `query()`'s `gatherIndex` enables it. The body picker's own
`symbolSearch` call sites stay lexical (no behavior change there by
construction; the body gate still runs because displayed hits move).

## Lever 3 — test-flood cap (fixtures: the two graph-intent test floods)

In `query()`, after the deterministic sort: at most **2 test-path hits** keep
their pool position; further test-path hits move to the tail (stable order,
still reachable). Applies to index hits (symbol + page kinds); rg text hits
keep their existing ×0.5 demotion.

## Lever 2 — graph-intent import-neighborhood channel (design)

Detection: query terms ∩ graph vocabulary — requires ≥2 distinct matches from
{import, importer(s), depend(s), dependency, dependencies, dep, cycle(s),
chain(s), shortest} **or** ≥1 from the strong set {importer, importers, blast,
radius}. Named helper `graphIntent(terms)` (unit-testable, deterministic).

Effect: when detected, for the top-3 displayed hits with a path, collect
1-hop import neighbours (`_importEdges()`), drop files already in the pool,
and push the rest as page-kind hits with `pageScore(path, terms) + 0.2`
(moderate: above generic page noise, below symbol hits). Cap 6 neighbours.
Rationale: the flood fixtures' queries describe graph relations whose
implementation lives one import edge away from the hits the vocabulary does
reach. Boost starts at 0.2 and iterates (0.4, 0.6) only if recall stays
bounded — same one-value-at-a-time discipline as the 0.12 record.

Alternatives considered: full rank boost of graph pages on detection (too
blunt — pre-0.12's preferred-bonus failure mode); scoring symbol names of
neighbour files without a page hit (pool-only fix, tested and discarded in
0.14); intent classifier (out of scope).

## Round end-to-end

Version 0.15.0 (4 lockstep files) → CHANGELOG → instruction surfaces if any
behaviour is user-visible → `npm test` + `npm run selftest` +
`bench/cost.mjs --check` (re-pin + record if rows move) → **graphify
head-to-head** (user-mandated every round): identical-corpus two-arm A/B per
`BENCHMARK-0.14.0-graphify.md`'s recipe, 0.14 arms vs 0.15 arms, recorded in
`bench/BENCHMARK-0.15.0-graphify.md` → PR.
