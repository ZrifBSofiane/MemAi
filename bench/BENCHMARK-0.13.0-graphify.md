# 0.13.0 benchmark — head-to-head vs graphify, with the round's same-tree A/B

Re-run of the graphify comparison (records: [`GRAPHIFY.md`](GRAPHIFY.md) 0.2.1,
[`BENCHMARK-0.3.0.md`](BENCHMARK-0.3.0.md), 0.4/0.5, [`BENCHMARK-0.7.0.md`](BENCHMARK-0.7.0.md))
on **MemAi 0.13.0**, plus the 0.7.0-style **same-tree A/B (0.12.0 code vs
0.13.0 code on the identical corpus)** so this round's delta is isolated from
corpus drift.

## Setup

- Corpus: this repository's working tree (0.13.0 round; **100 files** with the
  0.7.0 tree-shape rule — bench reduced to its 0.5.0-era five files), copied
  to `D:/Projects/MemAi-gf`; neither tool touched the checkout.
- Same-corpus 0.12.0 arm: identical copy with `main`'s `src/mcp/bin`
  (byte-verified against `main @ a678b80`).
- graphify `graphifyy==0.9.34`: **1,063 nodes / 1,938 edges / 83 communities**
  over the code files, 0 LLM tokens (7 config files absent from the graph, as
  every prior run).
- Machine: Windows 11 x64, Node 24.14. Estimator on both sides:
  `ceil(chars / 3.966)`; MemAi from each envelope's own `tokens` field.

## Classic six questions (the 0.2.1–0.7.0 protocol)

| # | task type | graphify (tok) | MemAi 0.12.0 (tok) | MemAi 0.13.0 (tok) |
| --- | --- | --- | --- | --- |
| B1 | how/body — watch debounce | 1,654 — truncated, **no code** | 1,289 | 1,297 |
| B2 | callers — indexFiles | 376 (affected; edges only) | 225 | 225 |
| B3 | reverse-deps — resolveDb | 1,941 — query truncated + affected | **189** | **189** |
| B4 | import-chain — shortest | 49 (path 33 + undirected MISS 16) | **39** | **39** |
| B5 | body-only — "circuit breaker" | **7 — MISS** | 204 | 204 |
| B6 | locate+body — estTokens | 445 — two rounds, no body | 67 | 66 |
| | **totals** | **4,472** | 2,013 | **2,020** |

- Outcome shape unchanged since 0.3.0: graphify misses B5 outright, wastes the
  B4 retry, truncates B1/B3, needs two rounds on B6; every MemAi answer is
  complete.
- **Ratio trend, stated honestly: 2.89× (0.7.0) → 2.21× today.** The decay is
  corpus drift, not regression: `startWatcher` grew from 591 (0.5.0-era) to
  1,151 tokens across 0.8.0–0.13.0 development, and B1 scores that body —
  completeness got more expensive while graphify's truncated node lists did
  not. Within the same corpus, 0.12.0 → 0.13.0 on these six is +7 tokens
  (query snippets now carry doc comments, +8 on B1): **the classic six predate
  this round and exercise none of its levers** — they are all single-shot
  flows on a fresh index.

## Round extension (B7/B8): the flows this round actually changes

Scored on the same corpus, same estimator, after appending a probe function to
`src/watch.mjs` (B7) and faulting a 1.2–2.5k-token symbol (B8).

| # | flow | graphify | MemAi 0.12.0 | **MemAi 0.13.0** | round delta |
| --- | --- | --- | --- | --- | --- |
| B7 | answer after an edit (freshness) | rebuild 0 tok + query **1,647** truncated, no code | **2,425 — 3 calls** (fault `[STALE]` → index → fault) | **1,151 — 1 call** (healed in-call, fresh) | **−52 % tok, −2 calls** |
| B8 | one complete 1.2–2.5k body | explain 267 + required read ≈ 1,765 | 2,957 — 2 calls (1,192 trunc + refault 1,765) | 2,121 — 1 call (complete) | **−28 % tok, −1 call** |

B7 is the self-heal lever verbatim: the 0.12.0 arm pays the `[STALE]` pointer,
an explicit index and a second fault; the 0.13.0 arm serves the fresh body in
the first call — and the appended probe symbol was immediately faultable
without any manual index. graphify's local rebuild is genuinely 0 LLM tokens
(a real strength, counted as such), but its answer is still the truncated,
code-less node list, so it needs a file read on top.

### Nine-question totals

| | graphify | 0.12.0 | **0.13.0** |
| --- | ---: | ---: | ---: |
| totals (tok) | 8,151 | 7,395 | **5,292** |
| graphify/MemAi ratio | — | 1.10× | **1.54×** |

This round moves the head-to-head ratio by **+40 %** (1.10× → 1.54×) while
removing 4 of 12 memai calls (12 → 8 across B7+B8, plus the checkpoint and
typo flows measured in [`BENCHMARK-0.13.0-call-completion.md`](BENCHMARK-0.13.0-call-completion.md):
stale flows 3 → 1 call, auto-complete 2 → 1, typos now land).

## Limits

- One repo, one machine; questions span task types but are hand-picked, as in
  every prior record. The classic six are retained verbatim for trend, and the
  B7/B8 extension exists because a benchmark that only measures fresh-index
  questions cannot see this round's levers.
- graphify was driven through its CLI, pricing outputs not orchestration: for
  corpus-wide communities, god nodes, mixed media and cross-repo merges it
  remains the only tool of the two that can do it at all (see
  [`GRAPHIFY.md`](GRAPHIFY.md) "What graphify does better").
- "Required follow-up reads" for graphify are quoted as the same body slices
  MemAi's fault returns; its B2/B5 misses and B1/B3 truncations need no
  estimation.

## Reproduce

```bash
# corpus copy with the 0.7.0 tree-shape rule (bench -> its 0.5.0-era five files)
# + a second copy with main's src/mcp/bin for the 0.12.0 arm
graphify update <corpus>           # graphify-out/graph.json
memai index                        # each arm, its own copy

# classic six: memai
memai query "watch daemon debounce events" --json && memai fault startWatcher --json
memai fault indexFiles --deep --json
memai graph resolveDb --json
memai graph --shortest bin/memai.mjs src/store.mjs --json
memai query "circuit breaker" --rg --json
memai fault estTokens --json
# classic six: graphify (estimator on stdout)
graphify query "How does the watch daemon debounce events?" --graph graphify-out/graph.json
graphify affected "indexFiles" --graph graphify-out/graph.json
graphify query "what breaks if resolveDb changes?" --graph ... ; graphify affected "resolveDb" --graph ...
graphify path "bin/memai.mjs" "src/store.mjs" --graph ... (+ --undirected retry)
graphify query "circuit breaker" --graph ...
graphify explain "estTokens" --graph ... (+ id retry)
# extension
#  append a probe fn to src/watch.mjs, then: fault startWatcher (0.13 heals; 0.12 faults->index->faults; graphify update + query)
#  fault src/page.mjs#query (0.13 one complete call; 0.12 trunc + refault --budget 2500; graphify explain + required read)
```
