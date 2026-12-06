# 0.18.0 — note-ranking round — gate results

Date: 2026-12-06 · Branch `feat/0.18.0-note-ranking`. Fresh-index arms:
armA = `7c4f762` (0.17.0 final), armB = the 0.18.0 release commit, each
indexing its own tree at `D:/Projects/MemAi-gf18/{armA,armB}` (109 / 110
files).

## Ranking gates (armB vs armA, 40 fixtures, k=5)

| gate | armA (0.17.0) | armB (0.18.0 note ranking) |
| --- | ---: | ---: |
| index recall@5 / MRR | 35/40 (88%), 0.69 | 35/40 (88%), 0.69 |
| hybrid recall@5 / MRR | 39/40 (98%), 0.73 | 39/40 (98%), 0.73 |
| new misses | — | **0** |
| body top-1 (tools/body-eval) | 24/40 | **24/40** |
| body recovered at +1 fault | 12 | **12** |
| body unrecoverable | 4 | **4** |
| body mean calls | 1.40 | **1.40** |
| per-fixture pick differences | — | **NONE** (same `got` file for all 40) |

The fixture corpora hold no notes, so the note gather contributes nothing
— neutrality on code questions is structural (a note enters the pool only
on a lexical match) and pinned by unit tests: the flood cap keeps note
hits at ≤2 in sorted position with tails behind all non-note hits, a
pure code query on a note-bearing store returns hit-identical replies,
and `kind` filters / the sweep's q-scope exclude board content.

## Tripwire check

`fault src/page.mjs#query` in armB: **1,927 tokens, `truncated: false`,
complete** (~570 under FAULT_AUTO_MAX). During development the note
gather pushed the method to 2,284 (margin 216 — the tripwire pattern the
0.15/0.17 rounds established); the caps and gather were extracted
(`_capTests`, `_capNotes`, `_noteHits`) landing `query` at **1,898**
source tokens — below 0.17's 1,885+13 margin state and far below 0.16's
2,065. Third consecutive round where the benchmark gate caught the growth
and the structural repair left the hot symbol smaller.

## Unit gates

195/195 tests (7 new note-ranking suites: hit presence and rendering,
note-only decision questions, positional flood-cap invariant, code-query
neutrality, swept-reply survival, kind-filter and sweep-scope exclusion,
store-level dedupe), selftest 18/18.
