# 0.15.0 benchmark — head-to-head vs graphify, with the round's same-corpus A/B

Same protocol as [`BENCHMARK-0.14.0-graphify.md`](BENCHMARK-0.14.0-graphify.md)
(identical corpus, two grafted code arms, no corpus drift between MemAi
columns): armA = `da6c1a2` (0.14.0 final), armB = `0d484d5` (0.15.0).
Corpus: the repository at `0d484d5` with the 0.7.0 tree-shape rule
(`bench/` reduced to the v0.5.0 listing) — **105 files**, copied to
`D:/Projects/MemAi-gf15/{armA,armB}`. graphify `graphifyy==0.9.34` over the
same corpus; estimator `ceil(chars / 3.966)` on both sides.

| # | task type | graphify (tok) | MemAi 0.14.0 | **MemAi 0.15.0** | round delta |
| --- | --- | ---: | ---: | ---: | --- |
| B1 | how/body — watch debounce | 1,146 — prose nodes, no code | 1,297 | 1,303 | +6 |
| B2 | callers — indexFiles | 392 — edges only | 225 | 225 | 0 |
| B3 | reverse-deps — resolveDb | 1,924 — truncated + affected | **189** | **189** | 0 |
| B4 | import-chain — shortest | 49 — MISS + retry | **39** | **39** | 0 |
| B5 | body-only — "circuit breaker" | **7 — MISS** | 236 | 236 | 0 |
| B6 | locate+body — estTokens | 447 — ambiguous + id retry | 67 | 67 | 0 |
| B7 | answer after an edit | 1,630 — rebuild + truncated list | **73 — healed, complete** | **73** | 0 |
| B8 | one complete body (`query`) | ~2,013 — explain + required read | 2,453 — complete | **1,623 — complete** | **−34%** |
| B9 | wrong pick + recovery | 1,770 — node list + required read | 2,326 — correct at 2 calls | **2,326 — identical** | 0 |
| | **totals** | **9,778** | **6,905 (1.42×)** | **6,081 (1.61×)** | **−824 (−11.9%)** |

Calls: graphify 13 · MemAi 11 in both arms.

## What moved, and what did not

- **B1–B7 and B9 are flow-identical** (B1's +6 is the stem pass reshuffling
  one hit list). The ranking levers live in recall/MRR
  ([`EVAL-0.15.0.md`](EVAL-0.15.0.md): index 33 → 35/40, hybrid 37 → 39/40 at
  98%), not in these nine flows' token counts.
- **B8 improved −34%, and the benchmark forced the fix that did it:** the
  first 0.15 arm served `fault src/page.mjs#query` as a *truncated* slice —
  the query method had grown past the 2,500-token auto-complete ceiling when
  the flood cap landed (0.14: 2,453 complete; first 0.15 arm: 1,190
  truncated → a second call in real use). The honest repair was structural,
  not a budget tweak: the `query --body` pick moved into its own
  `_bodyPick` method, `query()` shrank back under the ceiling, and the body
  auto-completes again — now 34% cheaper than 0.14's, because the extracted
  method is the smaller unit. A round that grows a hot symbol past
  `FAULT_AUTO_MAX` silently downgrades complete serves to clamped slices;
  the B8 flow is the tripwire for exactly that.

## Ratio trend

1.42× → **1.61×** round-over-round on the identical protocol (graphs'
absolute numbers match the 0.14 record because the corpus recipe and
graphify version are unchanged; MemAi's improvement is the delta). Not
comparable to the 0.13-era 1.54× (different corpus + B9 added in 0.14).

## Limits

One repo, one machine; hand-picked questions as in every prior record.
graphify's local rebuild (B7, 0 LLM tokens) is counted as the real strength
it is; its B5 miss and B4 retry waste are quoted, not estimated. Corpus kept
at `D:/Projects/MemAi-gf15/{armA,armB}` for reproduction.
