# 0.16.0 — graph-intent channel v2 — gate results and a finding

Date: 2026-12-06 · Branch `feat/0.16.0-graph-intent` (spec:
`docs/superpowers/specs/2026-12-06-graph-intent-v2-design.md`). Fresh-index
arms: armA = `6d819e5` (0.15.0 final), armB = the round branch.

## The finding that reframed the round

**The graph-intent miss class the round targeted no longer exists.** The
0.14-residuals miss list was corpus-stale: on a fresh 0.15 index, the stem
pass (0.15 L1) has all three graph-intent fixtures (`reverse importer
chains cycle`, `shortest import path breadth first`, `transitive importers
blast radius`) as hits. The current five index misses are lexical/rank
classes (conventions-detection, file-hash, granular-tools, miss-stats,
selftest) — none graph-intent. The 0.15 round closed more than its gate
measured.

## Gate results (armB vs armA, fresh indexes)

| gate | armA (0.15.0) | armB (v2 channel) |
| --- | ---: | ---: |
| index recall@5 / MRR | 35/40 (0.88), 0.68 | 35/40 (0.88), 0.68 — unchanged |
| hybrid recall@5 / MRR | 39/40 (0.98), 0.64 | 39/40 (0.98), 0.64 — unchanged |
| new misses | — | **0** |
| body top-1 | 23/40 | **24/40** (+1 wrong→right) |
| body unrecoverable | 5 | **4** |
| body mean calls | 1.43 | **1.40** |
| body right→wrong | — | **0** |

Verdict: **kept** — ranking-neutral, measurably better on body recovery
(the injected neighbours also populate the `query --body` candidate
windows), unit probes pin both the evidence gate (an edge-connected file
without query vocabulary stays out) and evidence ranking (the
evidence-rich neighbour outranks the weak one). Same precedent as 0.15's
test-flood cap: measured not-worse anywhere, better on a pinned class.

## Design notes for the record

- Detector unchanged from 0.15 (`graphIntent` — detection was never the
  failure).
- Both edge directions kept: the flood fixtures' implementation is
  *forward* of the vocabulary hit (the test imports it) — importers-only
  would miss the real path.
- Evidence gate: neighbour must stem/lexically match ≥1 query term via its
  hosted symbol names or non-generic path segments. Edge existence alone
  qualifies nothing — this was the 0.15 failure.
- Evidence score: `pageScore + 0.2 + 0.5 × min(2, matched terms)` —
  breaks the equal-score crowding that made 0.15's tie-break arbitrary.
- Fixture lesson (cost one debugging cycle): the synthetic `depgraph.js`
  initially hosted `affectedFiles`/`reverseChains` — zero term overlap with
  `transitive importers blast radius`, so the gate correctly excluded it
  and the test "failed". Implementation modules must *name their domain
  concepts* (as the real `page.mjs` does: `importsForFile`, `affected`) for
  any evidence gate to see them.
