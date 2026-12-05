# 0.14.0 cost baseline re-pin

Pinned at `d02a91e` (`feat/0.14.0-picker-retry`, after the graphify record
landed). `bench/cost.mjs --check` exit 0 against the re-written
`bench/cost-baseline.json`.

```
fixed: schema 1079 · instructions 220 · init 634 · skill 220 · card 287 · total 2437
B1-query  132 / 132
B1-fault  572 / 572
B2  128 / 128
B3  192 / 192
B5  227 / 227
B6  69 / 69
```

## What moved, and why

- **schema 1058 → 1079 (+21).** `mem_query`'s `body` flag and op description
  now name the candidates beside the body (deliberate instruction-surface
  addition; the schema only applies to hosts that register MemAi as an MCP
  server — none do globally since 0.14's CLI-first config model).
- **card 286 → 287 (+1).** Protocol line states the real fault budget
  (`<=1200`, was the pre-0.9.0 `<=600`).
- **B1-fault 557 → 572 (+15).** Not this round's code: the 0.13.0 graphify
  record's reproduce block contains the literal text `fault startWatcher`,
  comment indexing (0.13 R6) picked it up as a second match, and the fault
  header now carries `(+1 other match: bench/BENCHMARK-0.13.0-graphify.md:112)`.
  The benchmark record perturbed the benchmark — worth remembering when
  writing flow examples into docs.
- **B5 207 → 227 (+20).** The rg sweep over file bodies now matches the new
  bench records (they discuss `estTokens`/the estimator), so the reply carries
  more doc hits within the same 5-hit cap.
- **Net fixed surfaces 2418 → 2437 (+19).** Fixed surfaces remain ~5% of a
  real request (see [[the session-DB analysis]]; the dominant cost stays
  long sessions × huge context, untouched by any MemAi lever).

B1-query/B2/B3/B6 unchanged. B1-fault's slice itself is unchanged
(`startWatcher` at `src/watch.mjs:189-284`, 519/600 in-slice tokens); the
delta is entirely the disambiguation line.
