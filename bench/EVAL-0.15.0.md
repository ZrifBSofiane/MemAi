# 0.15.0 ranking round — per-lever gate results

Date: 2026-12-05 · Branch `feat/0.15.0-ranking-round` (spec:
`docs/superpowers/specs/2026-12-05-ranking-round-design.md`). All numbers from
fresh-index arms: armA = worktree at `da6c1a2` (0.14.0 final), armB = the
round branch after each lever. Gates pre-registered in the spec; a failed
gate reverts the lever.

| gate | armA (0.14.0) | after L1 stem | after L3 cap | L2 channel |
| --- | ---: | ---: | ---: | ---: |
| index recall@5 | 33/40 (0.83) | **35/40 (0.88)** | 35/40 (0.88) | 33/40 (0.83) |
| index MRR | 0.63 | **0.68** | 0.68 | 0.66 |
| hybrid recall@5 | 37/40 (0.93) | **39/40 (0.98)** | 39/40 (0.98) | — |
| hybrid MRR | 0.59 | **0.62** | **0.64** | — |
| new misses | — | **0** | **0** | **2** |
| body right→wrong | — | **0** (+1 wrong→right) | **0** | **1** |
| shipped top-1 | 7/12 | **8/12** | 8/12 | — |

## Lever 1 — stem-in-search: SHIPPED

`symbolSearch` opt-in stem pass (bonus ×0.8 under the original term's idf),
enabled from `query()`'s gather path. Fixed `token calibration chars per
token` (the `calibrate`~`calibration` gap) **and** `transitive importers
blast radius` (stem-widened pool surfaced `src/page.mjs`); shipped top-1
7 → 8/12; body gained one wrong→right, zero regressions.

Round-internal fix found by the render suite: the stem pass initially
amplified prose **headings** past the docs page cap — headings are now
excluded from the stem pass entirely (stemming prose headings matches half a
docs tree).

## Lever 3 — test-flood cap: SHIPPED (neutral on the corpus, protective by class)

At most two test-path hits keep their sorted position; 3rd+ test hits rank
behind every non-test hit (stable, still reachable). Recall neutral on the
40 fixtures, hybrid MRR +0.02, zero regressions; the flood class itself is
pinned by a deterministic unit probe (4 test files + 1 source file, the
source file must outrank every 3rd+ test hit). Honest label: kept for
class protection, not fixture movement — first candidate to revisit if a
future round shows harm.

## Lever 2 — graph-intent import-neighborhood channel: DISCARDED

Detection (≥2 graph terms or ≥1 strong term) + 1-hop import neighbours of
the top-3 hits as page hits at `pageScore + 0.2`. Measured harm: index
recall 35 → **33** with **two baseline hits flipped to misses** (`reverse
importer chains cycle`, `shortest import path breadth first` — both expected
`src/page.mjs`) and a body right→wrong (`shortest import path breadth
first` body pick moved to `mcp/paths.mjs`, candidate-recovered). Root
causes, from the miss evidence: the channel is **direction-blind**
(forward edges pull unrelated utilities — every graph query dragged
`mcp/paths.mjs`-class files into the pool) and the neighbour boost outranks
the right file's own weak evidence. The spec's iteration condition
("iterate only if recall stays bounded") was not met — reverted without an
iteration budget.

Deterministic probe for any future attempt (from this branch's history,
`test/retrieval.test.mjs`): fixture `test/deps.test.js` (imports
`../src/depgraph.js`, test named `testBlastRadiusTransitive`) +
`src/depgraph.js` (`affectedFiles`, `reverseChains`) + `src/unrelated.js`;
query `transitive importers blast radius` must surface `src/depgraph.js` in
the top-5, and a non-graph query must gain no neighbour pages. A future
attempt needs **direction discipline** (importers-of, not imports-of) and
**name-evidence on the neighbour** (the neighbour file must match query
terms itself) before the boost matters.

## Standing measurement notes

- All gates ran on fresh-index arms; the live store drifts while the round
  edits indexed files (`bench/EVAL-0.14.0-residuals.md` method).
- `bench/cost.mjs --check` re-pinned this round (see
  `bench/COST-BASELINE-0.15.0.md`).
