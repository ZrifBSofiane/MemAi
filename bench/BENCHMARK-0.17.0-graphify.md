# 0.17.0 benchmark — head-to-head vs graphify, with the round's same-corpus A/B

Identical-corpus two-arm protocol per
[`BENCHMARK-0.14.0-graphify.md`](BENCHMARK-0.14.0-graphify.md): armA =
`93d0205` (0.16.0 final), armB = the 0.17.0 release commit. Corpus: each
arm's own tree with the 0.7.0 rule — `bench/` pruned to its 0.5.0-era
eleven files — at `D:/Projects/MemAi-gf17/{armA,armB}` (armA 107 files,
armB 109: the round adds the spec doc and `test/sweep.test.mjs`). graphify
`0.9.34`, estimator `ceil(chars / 3.966)` both sides, MemAi tokens from
each envelope's own `tokens` field. armA reproduces the 0.16 record's armB
total exactly (6,523) — protocol reproducibility confirmed.

| # | task type | graphify (tok) | MemAi 0.16.0 | **MemAi 0.17.0** | round delta |
| --- | --- | ---: | ---: | ---: | --- |
| B1 | how/body — watch debounce | 1,146 — prose nodes, no code | 1,303 | 1,303 | 0 |
| B2 | callers — indexFiles | 407 — edges only | 225 | 225 | 0 |
| B3 | reverse-deps — resolveDb | 1,922 — truncated + affected | **189** | **189** | 0 |
| B4 | import-chain — shortest | 49 — MISS + undirected retry | **39** | **39** | 0 |
| B5 | body-only — "circuit breaker" | **7 — MISS** | 236 | 236 | 0 |
| B6 | locate+body — estTokens | 447 — ambiguous + id retry | 67 | 67 | 0 |
| B7 | answer after an edit | 1,630 — rebuild + truncated list | **73 — healed, complete** | **73 — identical** | 0 |
| B8 | one complete body (`query`) | 2,301 — explain + required read | 2,065 — complete | **1,948 — complete** | **−117** |
| B9 | wrong pick + recovery | 1,770 — node list + required read | 2,326 — correct at 2 calls | 2,399 — same pick behavior | +73 |
| | **totals** | **9,679** | **6,523 (1.48×)** | **6,479 (1.49×)** | **−44 (−0.7%)** |

Calls: graphify 13 · MemAi 11 in both arms. B7 and B8 both serve
`(complete)` in armB — the FAULT_AUTO_MAX tripwire holds with ~552 tokens
of headroom after the round's `_queryReply()` extraction (the `query`
method went 2,065 → 1,948 served tokens; the round *shrank* the hot
symbol it grew).

## The honest reading

- **B1–B7 are byte-identical between the arms** — the round's sweep never
  triggers on a 106-file corpus (no k=5 hit union fits 2,500 tokens), and
  the measurement confirms the ranking-neutrality claim rather than
  assuming it.
- **B8 is the round's code-size dividend, in reverse.** The 0.16 round
  grew `query` to 2,065 served tokens and tripped the tripwire margin;
  0.17's reply-shaping extraction (`_queryReply`) shrank the served body
  to 1,948 — armB *beats* armA on the very flow that measures hot-symbol
  size.
- **B9 +73 is code size, not behavior.** The wrong-pick flow picks
  `mcp/tools.mjs` in both arms; armB's pick carries the new `mem_sweep`
  tool definition, so the same reply costs 73 more tokens. The pick set,
  recovery target and call count are identical (verified per-fixture by
  the body-eval gate, see [`EVAL-0.17.0.md`](EVAL-0.17.0.md)).
- **Ratio 1.51× → 1.49×** — the sweep costs nothing on large corpora and
  its code (+~450 src tokens in `tools.mjs`/`page.mjs`) shows up only
  inside B9's picked body.
- **What this round changes is not this table** — it is the small-corpus
  column, measured in the round-2 Obsidian rematch
  ([`OBSIDIAN.md`](OBSIDIAN.md)): 3 calls to load everything vs 16 paged
  turns on the same 12-file corpus.

## Limits

One repo, one machine; hand-picked questions as in every prior record.
graphify's local rebuild (B7, 0 LLM tokens) is counted as the real
strength it is. This round's graphify graph needed a `--force` rebuild and
a class-qualified node id for B8 (`src_page_memorypages_query`) — the
extraction silently skipped `src/page.mjs` on the first pass, and the
explain miss cost (12 tok) was not counted in graphify's favor. Corpus
kept at `D:/Projects/MemAi-gf17/{armA,armB}` for reproduction.
