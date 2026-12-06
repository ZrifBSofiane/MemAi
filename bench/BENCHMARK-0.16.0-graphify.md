# 0.16.0 benchmark — head-to-head vs graphify, with the round's same-corpus A/B

Identical-corpus two-arm protocol per
[`BENCHMARK-0.14.0-graphify.md`](BENCHMARK-0.14.0-graphify.md): armA =
`6d819e5` (0.15.0 final), armB = the 0.16.0 release commit. Corpus: the
repository at the 0.16 release with the 0.7.0 tree-shape rule — **106
files**, `D:/Projects/MemAi-gf16/{armA,armB}`. graphify
`graphifyy==0.9.34`; estimator `ceil(chars / 3.966)` both sides.

| # | task type | graphify (tok) | MemAi 0.15.0 | **MemAi 0.16.0** | round delta |
| --- | --- | ---: | ---: | ---: | --- |
| B1 | how/body — watch debounce | 1,146 — prose nodes, no code | 1,303 | 1,303 | 0 |
| B2 | callers — indexFiles | 392 — edges only | 225 | 225 | 0 |
| B3 | reverse-deps — resolveDb | 1,925 — truncated + affected | **189** | **189** | 0 |
| B4 | import-chain — shortest | 49 — MISS + retry | **39** | **39** | 0 |
| B5 | body-only — "circuit breaker" | **7 — MISS** | 236 | 236 | 0 |
| B6 | locate+body — estTokens | 448 — ambiguous + id retry | 67 | 67 | 0 |
| B7 | answer after an edit | 1,629 — rebuild + truncated list | **73 — healed, complete** | **73** | 0 |
| B8 | one complete body (`query`) | ~2,455 — explain + required read | 1,623 — complete | **2,065 — complete** | +442 |
| B9 | wrong pick + recovery | 1,770 — node list + required read | 2,326 — correct at 2 calls | **2,326 — identical** | 0 |
| | **totals** | **9,821** | **6,081 (1.62×)** | **6,523 (1.51×)** | **+442 (+7.3%)** |

Calls: graphify 13 · MemAi 11 in both arms.

## The honest reading

- **B1–B7 and B9 are flow-identical** — the round's channel changes none of
  them. The whole +442 sits in B8, and it is **code size, not retrieval**:
  the graph-intent channel ships inside the `query` method, whose complete
  body grew from 1,623 to 2,065 tokens. Auto-complete still holds (2,065 «
  the 2,500 `FAULT_AUTO_MAX` ceiling, `truncated: false`) — the B8 tripwire
  that forced the `_bodyPick` extraction last round did not trip, with
  ~435 tokens of headroom. If a future round pushes `query` past the
  ceiling again, extract the channel into its own method the same way.
- **Ratio 1.61× → 1.51×** — the round traded some of the head-to-head
  advantage for the body-recovery gains measured in
  [`EVAL-0.16.0.md`](EVAL-0.16.0.md) (body top-1 +1, unrecoverable −1, mean
  calls −0.03). Ranking itself is unchanged: index 35/40 MRR 0.68, hybrid
  39/40 MRR 0.64.

## Limits

One repo, one machine; hand-picked questions as in every prior record.
graphify's local rebuild (B7, 0 LLM tokens) is counted as the real strength
it is. Corpus kept at `D:/Projects/MemAi-gf16/{armA,armB}` for
reproduction.
