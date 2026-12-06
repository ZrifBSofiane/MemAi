# Sweep — port of Obsidian's read-all amortization (0.17.0)

Date: 2026-12-06 · Branch `feat/0.17.0-sweep` · Predecessor record:
[`bench/OBSIDIAN.md`](../../../../bench/OBSIDIAN.md).

## Problem

The Obsidian head-to-head (PR #27) measured the one metric where MemAi loses:
**amortized per-question cost on a small knowledge base**. A 12-note vault
read-all sweep costs 1,927 tokens once, then every later question is ~free
(~214 tok/flow amortized vs MemAi's ~725). MemAi has no equivalent — `query`
returns descriptors plus one `_bodyPick` body, so each flow pays retrieval
again. The vault arm still loses completeness (6/9→7/9 vs 9/9) and freshness
(562 tok + a human-authored note per edit); this round takes its win without
its weaknesses.

## Design

### 1. `sweep` op — whole-file serving under a budget

New method on the pages layer (`src/page.mjs`):

```
sweep({ scope = 'all', files = [], q = null, budget = DEFAULTS.sweep } = {})
```

- **Scope resolution**
  - `scope:'all'` — every indexed file (`store.allFiles()`).
  - `files:['a','b']` — explicit paths (normPath'd; unknown paths error).
  - `q:'terms'` — the candidate union: distinct file paths among the query's
    top hits (same gather + ranking as `query`, k=5; reuses the existing
    pipeline so the sweep answers the same questions `query` does).
- **Budget gate.** Precheck each file's stored `bytes` (chars ≈ bytes;
  `estTokens` uses the same chars/3.966 estimator as every benchmark).
  Serve files in path order until the next file would exceed `budget`;
  skip-and-continue is not silent — the reply names every file excluded by
  the budget with its size, so the caller can raise the budget or narrow
  the scope. Bodies are **read from disk at call time** (never from the
  index), so a sweep reply is as fresh as the working tree; per-file
  headers carry the same `# file <path> <lang> <L>L <size>` shape the
  rest of the surface uses.
- **Over budget** (nothing fits, e.g. `scope:'all'` on a big repo): fall
  back to a file inventory — path + tokens per file + the total — so the
  agent can pick a `files` subset. No descriptors masquerading as content.
- Reply envelope: `{ ok, files: [...], tokens, budget, truncated, text }`
  (`text` is the served payload, `# tokens:`-style header consistent with
  the rest of the surface).

`DEFAULTS.sweep = 2500` (same ceiling as `FAULT_AUTO_MAX`; the Obsidian
vault was 1,845 tokens — a real small corpus fits with headroom).

### 2. Small-union auto-inline in `query`

After `top` is computed and staleness-labelled (the reply-shaping point,
`src/page.mjs` ~line 911): if the distinct file paths among `top` sum to
`≤ DEFAULTS.sweep` tokens **and** `top.length ≥ 2`, replace the descriptor
lines with the sweep bodies in the same reply (header line, unmatched-terms
line and rg note are kept). `_bodyPick` is skipped — the bodies are already
served. Trigger is **never** taken when it would change a reply on a
large corpus: the token check uses the same bytes precheck, and on the
106-file graphify corpus no k=5 hit set can pass it, so replies are
byte-identical there (protects the eval and graphify gates).

- The branch is a small early call into `this.sweep({ q, budget: … })` —
  the logic lives in the `sweep` method. **`query()` sits at 2,065 of the
  2,500 `FAULT_AUTO_MAX` tokens (B8 tripwire):** the added branch must keep
  the complete body under the ceiling. Tripwire is re-checked in the round
  gate; if it trips, extract the reply-shaping tail like 0.15's
  `_bodyPick()` precedent.

### 3. Surfaces (never shrink — the +151% rule)

- CLI: `memai sweep [--files a,b] [--q terms] [--budget N]` in
  `src/mem-cli.mjs` (`run` switch + HELP), listed in `bin/memai.mjs` HELP.
- MCP: `sweep` op in `OPS`, `memInputSchema` (`files`, `q` reuse existing
  fields), `mem_sweep` granular tool, `MAX_BUDGET.sweep`.
- Project card paging-protocol block (`src/extract.mjs`) gains one
  `sweep` line — on a small corpus this is the agent's cheapest path, and
  the card is the most-read surface.
- Init instruction block (`src/init.mjs`), `skills/memai/SKILL.md`
  (workflow + budget list), adapter `AGENTS.md` blocks (all 7).
- Version 0.17.0 in the four version files + CHANGELOG.

### 4. Tests

`test/sweep.test.mjs` on a small fixture store:

1. `sweep` whole store under budget serves full bodies from disk.
2. Over-budget scope: files are excluded by size, exclusions named, and
   an all-excluded sweep returns the inventory fallback.
3. `sweep --q` union matches the query's hit set.
4. Auto-inline: small store `query` reply contains whole bodies; big store
   `query` reply is byte-identical to pre-0.17 (ranking-neutral guard).
5. `_bodyPick` skip: no duplicated body section on an inlined reply.
6. Freshness: edit a file on disk, sweep serves the edited content.

## Gates (house rules)

- Fresh-index arms in throwaway worktrees (`armA` = `93d0205`, `armB` =
  this branch), watchers stopped, identical corpus, estimator
  `ceil(chars/3.966)` both sides.
- `memai eval`: 0 new misses, MRR no-regress (index + hybrid).
- Graphify nine-flow re-run (every round) — recorded as
  `bench/BENCHMARK-0.17.0-graphify.md`.
- **Obsidian rematch arm**: 12-file vault-equivalent corpus; Obsidian's
  recorded numbers vs MemAi card + sweep; recorded as round 2 in
  `bench/OBSIDIAN.md`.
- `FAULT_AUTO_MAX` tripwire: `query` complete body < 2,500 tokens.

## Out of scope (explicitly deferred)

- Ranking board notes in `query` (approach B) — separate round, eval-gated.
- Doc↔code soft links (approach C) — separate round.
