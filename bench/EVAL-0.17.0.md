# 0.17.0 — sweep round — gate results

Date: 2026-12-06 · Branch `feat/0.17.0-sweep` (spec:
`docs/superpowers/specs/2026-12-06-sweep-design.md`). Fresh-index arms:
armA = `93d0205` (0.16.0 final), armB = the 0.17.0 release commit, each
indexing its own tree at `D:/Projects/MemAi-gf17/{armA,armB}` (armA 107
files, armB 109 — the spec doc and `test/sweep.test.mjs` are new).

## Ranking gates (armB vs armA, 40 fixtures, k=5)

| gate | armA (0.16.0) | armB (0.17.0 sweep) |
| --- | ---: | ---: |
| index recall@5 / MRR | 35/40 (88%), 0.68 | 35/40 (88%), 0.69 |
| hybrid recall@5 / MRR | 39/40 (98%), 0.73 | 39/40 (98%), 0.73 |
| new misses | — | **0** (identical 5-miss set) |
| body top-1 (tools/body-eval) | 24/40 | **24/40** — identical |
| body recovered at +1 fault | 12 | **12** — identical |
| body unrecoverable | 4 | **4** — identical |
| body mean calls | 1.40 | **1.40** |

Per-fixture pick sets are identical between the arms (same `got` file for
all 40 fixtures). The only reply-token movement is code size inside the
picked bodies: `mcp/tools.mjs` grew by the `mem_sweep` definition
(`sqlite store schema` 1,145 → 1,218) and `src/init.mjs` by the sweep
instruction bullet (`instruction block markers init` 1,169 → 1,249).
MRR 0.68 → 0.69 is corpus-shape drift (the two new files), not a ranking
change.

Verdict: **kept** — ranking-neutral everywhere the gates look, exactly as
designed: on a 106-file corpus no k=5 hit union can pass the 2,500-token
sweep precheck, so paged replies are unchanged; eval queries measure hit
ranking, which the round does not touch.

## Tripwire check

`fault src/page.mjs#query` in armB: **1,948 tokens, `truncated: false`,
complete** — under the 2,500 FAULT_AUTO_MAX ceiling with ~552 tokens of
headroom. During development the inline branch first pushed the method to
2,270 (tripwire margin 230); the reply-shaping tail was extracted to
`_queryReply()` (the 0.15 `_bodyPick` precedent), landing at 1,885 source
tokens — *below* the 0.16 size. The round shrank the hot symbol it grew.

## Unit gates

188/188 tests pass (7 new sweep suites: whole-store serve, by-name
exclusions, inventory fallback, query-union scope, auto-inline positive,
small-budget negative contract, fresh-disk content) plus selftest 18/18.
Explicit-contract guards pinned in tests: `body: true` keeps the 0.14
pick+candidates shape (the inline yields to it), and an explicitly small
query budget keeps the paged cheap-peek reply.
