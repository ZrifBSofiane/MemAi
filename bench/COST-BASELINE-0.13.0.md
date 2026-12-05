# Context-cost baseline — 0.13.0

Static measurement of the surfaces a model pays for before and during a MemAi
session. Estimator: `ceil(chars / 3.966)`. No model calls. The 0.13.0 CLI
prints text by default, so the delivered rows are the text payload (the JSON
envelope measured 1.07–3.39× larger; `--json` opts back in).

```text
# MemAi context cost — D:\Projects\MemAi
fixed: schema 1058 · instructions 220 · init 634 · skill 220 · card 286 · total 2418
delivered (tokens) — json / text:
  B1-query  153 / 153
  B1-fault  557 / 557
  B2  128 / 128
  B3  192 / 192
  B5  227 / 227
  B6  69 / 69
turn model (10 turns): once 494 + 10 × per-request 1870 = 19194
```

Reproduce:

```bash
node bench/cost.mjs
node bench/cost.mjs --check   # exit 1 if a surface or payload grew past the baseline
```

## What changed from 0.11.0 (last pinned baseline)

- **init 590 → 634, instructions 208 → 220 (+66 total, 2,364 → 2,418).** The
  instruction block now states the 0.13.0 workflow: whole-symbol fault
  auto-complete to 2,500 tokens, the automatic Stop-hook checkpoint on
  hook-capable agents, and that the PostToolUse hook / watch daemon keep the
  index fresh. **No compaction** — shrinking these surfaces measured +151 %
  live (0.8.0) and stays banned; the 0.13.0 savings are calls removed, not
  bytes (`BENCHMARK-0.13.0-call-completion.md`).
- **skill frontmatter 222 → 220, card 287 → 286.** Wording drift only.
- **Delivered rows now text-only** (text is the CLI default): B1-query
  132 → 153 and B5 218 → 227 grew from doc comments riding symbol snippets
  (extractor x2); B1-fault is unchanged at 557 — `startWatcher` fits the old
  default, so auto-complete does not change it. The `json / text` pair is
  collapsed because both arms now pay the text payload.

The 0.13.0 win is calls removed: stale flows 3 → 1 call, auto-complete flow
2 → 1 call, checkpoint no longer model-issued — each avoided call is one
full-context request at the session's current size (median ≈ 290k tokens in
the measured sessions).
