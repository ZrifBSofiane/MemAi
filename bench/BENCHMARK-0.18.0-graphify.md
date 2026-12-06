# 0.18.0 benchmark — head-to-head vs graphify, with the round's same-corpus A/B and the note-decision probe

Identical-corpus two-arm protocol per
[`BENCHMARK-0.14.0-graphify.md`](BENCHMARK-0.14.0-graphify.md): armA =
`7c4f762` (0.17.0 final), armB = the 0.18.0 release commit. Corpus: each
arm's own tree with the 0.7.0 rule — `bench/` pruned to its 0.5.0-era
eleven files — at `D:/Projects/MemAi-gf18/{armA,armB}` (109 / 110 files).
graphify `0.9.34`, estimator `ceil(chars / 3.966)` both sides. armA
reproduces the 0.17 record's armB total exactly (6,479) — third round of
protocol reproducibility.

| # | task type | graphify (tok) | MemAi 0.17.0 | **MemAi 0.18.0** | round delta |
| --- | --- | ---: | ---: | ---: | --- |
| B1 | how/body — watch debounce | 1,146 — prose nodes, no code | 1,303 | 1,303 | 0 |
| B2 | callers — indexFiles | 425 — edges only | 225 | 225 | 0 |
| B3 | reverse-deps — resolveDb | 1,946 — truncated + affected | **189** | **189** | 0 |
| B4 | import-chain — shortest | 49 — MISS + undirected retry | **39** | **39** | 0 |
| B5 | body-only — "circuit breaker" | **7 — MISS** | 236 | 236 | 0 |
| B6 | locate+body — estTokens | 446 — ambiguous + id retry | 67 | 67 | 0 |
| B7 | answer after an edit | 1,625 — rebuild + truncated list | **73 — healed, complete** | **73 — identical** | 0 |
| B8 | one complete body (`query`) | 2,279 — explain + required read | 1,948 — complete | **1,927 — complete** | **−21** |
| B9 | wrong pick + recovery | 1,770 — node list + required read | 2,399 | 2,415 — same pick behavior | +16 |
| | **totals** | **9,693** | **6,479 (1.50×)** | **6,474 (1.50×)** | **−5** |

Calls: graphify 13 · MemAi 11 in both arms. B7 and B8 both serve
`(complete)` in armB — `query` holds 1,898 src / 1,927 served tokens
after the round's `_capTests`/`_capNotes`/`_noteHits` extraction, ~600
under the FAULT_AUTO_MAX ceiling.

## The note-decision flow probe (the round's lever, measured)

The nine flows cannot exercise note ranking — the gf18 corpora hold no
notes. The probe measures the class the round targets: a decision
recorded **only** on the board (the messages table is invisible to FTS,
so before this round notes had no retrieval surface at all).

| arm | flow | tokens | calls | answered |
| --- | --- | ---: | ---: | --- |
| 0.17.0 | query (miss — notes invisible) → inbox | 94 | 2 | yes |
| **0.18.0** | query → note hit in the reply | **49** | **1** | yes |

Half the tokens, one call instead of two — a turn-reducing, answer-
completing change, the class the live A/B rounds measured as the real
cost winner. Guarded by the note-flood cap: matching notes can never
crowd code results (unit-pinned), and a code query on a note-bearing
store returns hit-identical replies (eval + body-eval identical below).

## The honest reading

- **B1–B7 byte-identical between the arms** — the round touches the hit
  pool only when a note lexically matches, and the corpora hold no notes.
  Ranking neutrality is confirmed, not assumed.
- **B8 −21**: the extraction that made room for the note gather
  (`_capTests` out of `query`) shrank the served body again — the third
  consecutive round where the graphify protocol caught hot-symbol growth
  and the structural repair landed `query` smaller than the round started
  (2,065 → 1,948 → 1,927).
- **B9 +16**: code size inside the picked body (the note clauses in
  `mcp/tools.mjs` and the card/init surfaces). Pick behavior identical.
- **Ratio unchanged at 1.50×.** The round's value is not in this table —
  it is the probe above, plus the property that recorded knowledge stops
  rotting: a note no one can find is a note no one writes.

## Limits

One repo, one machine; hand-picked questions as in every prior record.
graphify's local rebuild (B7, 0 LLM tokens) counted as the real strength
it is; its B8 explain needed the class-qualified node id
(`src_page_memorypages_query`, found after a `--force` rebuild — first
extraction silently skipped `src/page.mjs` again). Corpus kept at
`D:/Projects/MemAi-gf18/{armA,armB}` for reproduction.
