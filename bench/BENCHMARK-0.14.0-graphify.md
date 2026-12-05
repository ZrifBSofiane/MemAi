# 0.14.0 benchmark — head-to-head vs graphify, with the round's same-corpus A/B

Same protocol as [`BENCHMARK-0.13.0-graphify.md`](BENCHMARK-0.13.0-graphify.md),
re-run for **0.14.0** with one addition: **B9**, the flow this round actually
changes (a wrong `query --body` pick and its recovery). Everything ran on
**one identical corpus, two code arms** — no corpus drift between the MemAi
columns this time.

## Setup

- Corpus: this repository at `526236e` (`feat/0.14.0-picker-retry`), with the
  0.7.0 tree-shape rule — `bench/` reduced to its 0.5.0-era eleven files
  (`guard-sim.mjs` absent from the 0.14 tree). **103 files, ~264k full-read
  tokens**, copied to `D:/Projects/MemAi-gf14/{armA,armB}`; neither tool
  touched the checkout.
- Arm A grafts `src/ mcp/ bin/ skills/ adapters/ CHANGELOG.md` from
  **`b56ab74` (0.13.0)**; arm B is **`526236e` (0.14.0)** as archived. Each
  arm indexes itself with its own `bin/memai.mjs`.
- graphify `graphifyy==0.9.34` over the same corpus (7 config files absent
  from the graph, as every prior run), 0 LLM tokens for the rebuild.
- Machine: Windows 11 x64, Node 24.14. Estimator both sides:
  `ceil(chars / 3.966)`; MemAi from each envelope's own `tokens` field.
  B1–B7/B9 run via the record's CLI flows; graphify stdout estimated the same
  way, its "required follow-up reads" quoted as the same slices MemAi's fault
  returns (record rule).

## Classic six + B7 (flows this round does not touch)

| # | task type | graphify (tok) | MemAi 0.13.0 | MemAi 0.14.0 |
| --- | --- | ---: | ---: | ---: |
| B1 | how/body — watch debounce | 1,146 — prose nodes, no code | 1,297 | 1,297 |
| B2 | callers — indexFiles | 392 — edges only | 225 | 225 |
| B3 | reverse-deps — resolveDb | 1,924 — query truncated + affected | **189** | **189** |
| B4 | import-chain — shortest | 49 (33 + undirected MISS 16) | **39** | **39** |
| B5 | body-only — "circuit breaker" | **7 — MISS** | 236 | 236 |
| B6 | locate+body — estTokens | 447 — ambiguous error + id retry, no body | 67 | 67 |
| B7 | answer after an edit | 1,630 — rebuild 0 + truncated node list | **73 — healed in-call, complete** | **73 — identical** |
| | **subtotal** | **5,595** | **2,126** | **2,126** |

**B1–B7 are byte-identical between the arms** — the round touches none of
these flows, and the measurement confirms it rather than assuming it.
Outcome shapes vs graphify unchanged from every prior record: B5 miss
outright, B4 wastes the retry, B1/B3 land on prose or truncated node lists,
B6 needs the id retry; every MemAi answer is complete. B7 remains the 0.13.0
self-heal lever verbatim (0.13 and 0.14 both serve the fresh probe body in
one call; graphify needs rebuild + a still-truncated node list).

## B8 — one complete 1.2–2.5k body

| flow | graphify | MemAi 0.13.0 | **MemAi 0.14.0** |
| --- | ---: | ---: | ---: |
| fault `src/page.mjs#query`, complete | explain ~390* + required read 2,453 | 2,121 — 1 call | **2,453 — 1 call** |

*no `explain` id discoverable for `query` (B6-style ambiguity); estimated from
the measured B6 retry shape.

**+332 tokens, and the reason is not retrieval:** the `query` method's own
body grew by the shipped candidates code, and auto-complete serves the true
size. This is the corpus's largest symbol getting larger — a real, honest
cost of the round's code, visible only because the record faults it
complete.

## B9 (new) — wrong pick and recovery

`query "sqlite store schema" --body`: **both arms pick `mcp/tools.mjs`** —
wrong (the answer lives in `src/store.mjs`).

| | graphify | MemAi 0.13.0 | **MemAi 0.14.0** |
| --- | ---: | ---: | ---: |
| first call | 589 — keyword node list | 1,081 — wrong body, **no candidates** | 1,145 — same wrong body **+ candidates naming `src/store.mjs#MemoryStore`** |
| recovery | +1,181 required read (same slice MemAi faults) | +1,081 re-query — **lands on the same wrong answer** (deterministic) | **+1,181 fault → the correct body** |
| totals | **1,770 — ends correct** | **2,162 — still wrong at 2 calls** | **2,326 — correct at 2 calls** |

(Recovery floors are modelled per the record's rules: the re-query is the
cheapest possible 0.13 continuation and it provably repeats the wrong pick;
any real 0.13 continuation costs more. Recovery fault measured, not
estimated.)

## Totals and the honest reading

| | graphify | MemAi 0.13.0 | **MemAi 0.14.0** |
| --- | ---: | ---: | ---: |
| nine-question totals (tok) | **10,208** | 6,409 | 6,905 |
| graphify/MemAi ratio | — | 1.59× | **1.48×** |
| calls | 13 | 11 | 11 |

- **The round gives back 496 tokens of the head-to-head advantage** — all of
  it in B8 (code size, +332) and B9 (candidate tokens, +164). B1–B7, seven of
  nine questions and every flow the round does not touch, are byte-identical.
- **On the like-for-like "ends correct" comparison**, B9 flips: 0.13's
  two-call budget ends on a wrong body and its correct-termination floor is
  ≥ 3,343 tok on this flow — against 0.14's 2,307. Charging 0.13's floor
  instead of its lucky re-query, the totals are 7,590 vs 6,905 and the ratio
  moves the other way.
- **Ratio trend vs prior records is not directly comparable**: the corpus
  changed (tree-shape rule re-applied to today's tree, B9 added). Within this
  record, same corpus, both arms measured — that is the claim.

## Limits

- One repo, one machine; hand-picked questions as in every prior record. B9
  is a single worked instance; the class-level evidence for the candidates
  mechanism is the probe record (13/18 ext wrong picks bounded at one fault,
  0 per-fixture pick diffs — `bench/NEGATIVE-body-pick-2.md`, fresh-index
  arms).
- graphify remains the only tool of the two that can do corpus-wide
  communities, god nodes and cross-repo merges at all
  ([`GRAPHIFY.md`](GRAPHIFY.md) "What graphify does better"); its local
  rebuild (B7, 0 LLM tokens) is counted as the real strength it is.
- Corpus kept at `D:/Projects/MemAi-gf14/{armA,armB}` for reproduction; the
  flows are the record's CLI commands with `--json`, tokens summed from the
  envelopes.

## Reproduce

```bash
# corpus: git archive 526236e, prune bench/ to the v0.5.0 listing, duplicate,
# graft b56ab74's src/mcp/bin/skills/adapters/CHANGELOG.md into armA
node <arm>/bin/memai.mjs index
# classic six + B7 probe append + B8 + B9: see BENCHMARK-0.13.0-graphify.md,
# plus query "sqlite store schema" --body (+ fault on the named candidate)
graphify update <armB>       # graphify-out/graph.json
# graphify six + B7 rebuild/query + B9 query, estimator ceil(chars/3.966)
```
