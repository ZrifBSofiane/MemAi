# MemAi 0.13.0 — call-completion round

Date: 2026-12-05. Baseline `main @ a678b80` (0.12.0) vs `feat/0.13.0-call-completion`.
Node v24, Windows. **All measurements are local and deterministic (no model
calls)** — the round's method change: instead of single-sample live billed A/Bs
(run variance measured 100k–450k per task, swamping sub-30 % effects), each
lever is gated on (a) deterministic same-tree flow probes (calls + reply bytes,
per-flow project isolation) and (b) same-corpus `memai eval` for anything that
touches the index or ranking.

Basis for the lever selection: session-DB telemetry over 120 days of real
usage (`model_usage` × `part` join, 9.4B billed tokens) — a MemAi call's cost
is the full-context request that carries it (median context ≈ 290k, p90 > 1M),
~1 call in 6 returned nothing usable, and the model already trusted pages (a
Read of a file a page named followed 4/135 page replies).

## What shipped (all six levers passed their gates)

| lever | gate | result |
| --- | --- | --- |
| serve-time self-heal | flow probe: stale flows fewer-or-equal calls, control byte-identical | **3 → 1 call** on all three stale flows; heal never fires on clean serves |
| fault auto-complete (≤ 2,500 tok) | flow probe + explicit-budget contract | **2 → 1 call** (−4,733 reply bytes); explicit budgets still truncate |
| did-you-mean + unmatched terms | flow probe + threshold honesty | typo flow ends **ok in the same 2 calls** (old ended lost); far-off names stay clean misses |
| Stop-hook checkpoint | hook fires + records checkpoint; instructions updated | `memai hook stop` writes the checkpoint `diff --last` resumes from; init wires zcode + claude |
| CLI text default | byte probe, 7 representative commands | JSON envelope was **1.07–3.39×** text (query 3.2–3.4×); text now the default, `--json` opt-in |
| comment indexing (extractor x2) | same-corpus eval must improve, 0 right→wrong | shipped 100 % both, hybrid MRR 0.74 → **0.80**; extended 80 %/85 % → **83 %/93 %**, MRR 0.60/0.56 → 0.63/0.61 |

### Flow probes (identical corpus, old tree vs this branch, per-flow projects)

```
flow        | baseline calls/bytes | treatment calls/bytes | delta
newSymbol   | 3 / 656              | 1 / 156               | -2 calls, -500 bytes
movedLine   | 3 / 1160             | 1 / 232               | -2 calls, -928 bytes
getFile     | 3 / 1431             | 1 / 523               | -2 calls, -908 bytes
autoComplete| 2 / 12567            | 1 / 7834              | -1 calls, -4733 bytes
missSuggest | 2 / 193              | 2 / 377               | +0 calls, +184 bytes
control     | 3 / 788              | 3 / 788               | byte-identical, non-stale
```

Gates: every flow fewer-or-equal calls in the treatment and ends ok/fresh;
control replies byte-identical across trees (self-heal must not alter a clean
serve). 12/12 PASS on the release tree. Harness:
`bench/flow-probes.mjs --baseline <worktree-of-main>`.

The honest trade on `autoComplete` and `getFile`: the single new reply is
larger than the old *first* reply — the saving is the **second full-context
request** the old flow needed (a request re-sends the whole session context;
median ≈ 290k tokens in the measured sessions), plus not carrying the body
twice.

### Same-corpus eval (extractor x2)

Corpus drift trap: this round adds files to the repo itself, so the recorded
0.11/0.12 numbers (ext 85/90 %) belonged to a smaller corpus — the honest gate
runs old and new code over **identical file sets** (git `ls-files` diffed empty;
scratch clone at `D:/Projects/memai-eval-base` with main's `src/mcp/bin`).

| eval | old (x1, no comments) | new (x2, comments) |
| --- | --- | --- |
| shipped (12) index / hybrid | 100 %, MRR 0.80 / 0.74 | 100 %, MRR 0.80 / **0.80** |
| extended (40) index / hybrid | 80 % / 85 % (32/40, 34/40), MRR 0.60 / 0.56 | **83 % / 93 %** (33/40, 37/40), MRR 0.63 / 0.61 |

Zero fixtures right→wrong. Ranking code untouched — the gain is doc comments
riding symbol signatures into page text and snippets.

### Fixed cost

Re-pinned `bench/cost-baseline.json`: fixed 2,364 → **2,418** (+66: the
instruction block documents auto-complete + the automatic checkpoint; see
`COST-BASELINE-0.13.0.md`). Guidance surfaces are never shrunk for tokens —
that lever measured +151 % live in 0.8.0.

## What was NOT done

- **`query --body` picker retry**: parked by decision in the 0.12.0 round
  (`NEGATIVE-body-pick.md`); if retried, gate on expected *calls*, not top-1.
- **Per-project MCP registration** (telemetry: 60 % of requests paid the
  1,058-token schema in sessions that never used the tool): config-level,
  conflicts with the user's global-AGENTS.md mandate — left to the user.
- No live billed A/B was run this round: none of the levers is sub-30 % on its
  dominant path (all are call-count changes, deterministic), and single-sample
  live A/Bs are underpowered by two orders of magnitude for anything smaller.

## Reproduce

```bash
npm test                                   # 174 tests
npm run selftest                           # 18 checks
node bench/cost.mjs --check                # exit 0
git worktree add ../MemAi-flowbase main
node bench/flow-probes.mjs --baseline ../MemAi-flowbase
node bin/memai.mjs eval --fixtures bench/eval-fixtures.json --k 5 --text
node bin/memai.mjs eval --fixtures bench/eval-fixtures-ext.json --k 5 --text
```
