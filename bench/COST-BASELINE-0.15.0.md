# 0.15.0 cost baseline re-pin

Pinned on `feat/0.15.0-ranking-round` (after the ranking levers + the #23
CLI-first wording landed). `bench/cost.mjs --check` exit 0 against the
re-written `bench/cost-baseline.json`.

```
fixed: schema 1079 · instructions 220 · initBlock 659 · skillFrontmatter 222 · card 287 · total 2467
```

## What moved, and why

- **initBlock 631 → 659 (+28).** PR #23's CLI-first instruction-block line
  ("MemAi runs through the `memai` CLI (same operations, zero schema cost).
  Where an MCP server is registered…") replaced the short `MCP: server`
  line. Deliberate wording per the instruction-surfaces rule (never shrink
  for tokens); the schema surface it replaces costs 1,079 per request on
  MCP-registered hosts, and no global MCP server exists since 0.14.
- **skillFrontmatter 220 → 222 (+2).** Drift from the 0.14 wording additions
  measured against the 0.14.0 pin for the first time here (the 0.14 baseline
  was pinned before PR #23's orient-step change landed).
- **total 2437 → 2467 (+30).** B1–B6 call rows unchanged — the ranking
  levers moved no measured call.
