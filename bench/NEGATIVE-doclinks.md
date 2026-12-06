# NEGATIVE result: doclinks — built, gated, discarded (round C, 2026-12-06)

Round C of the approved Obsidian-techniques sequence: port Obsidian's
wiki-link idea — markdown cross-references as soft edges — so a doc that
names a concept anchors the file that implements it. Three forms were
built and measured on fresh-index arms (armA = `5b7cf96` 0.18.0, armB =
the round tree, gf19 corpora at `D:/Projects/MemAi-gf19/{armA,armB}`);
all three were discarded. **No release ships from this round** — the
branch's final state is byte-identical to 0.18.0 plus this record, and
the gate story is the deliverable.

## Form 1 — doc-anchored hits channel (discarded by the gate)

Every md file was scanned for references to indexed code paths at index
time (`harvestDoclinks`, incremental by mtime — the harvest machinery
worked: 231 links on the self-host corpus, correct pruning, correct
reuse). The query pool gained evidence-gated anchored candidates
(`pageScore + 0.3`, capped at 2, the 0.16 neighbour evidence gate with
terms unchanged).

Gate (40 fixtures): index recall 35/40 → 35/40 but **MRR 0.69 → 0.67**;
body top-1 24 → 23 with **one right→wrong pick** (`fault symbol slice`:
`src/page.mjs` → `mcp/paths.mjs`), 4 pick differences, mean calls 1.40 →
1.43. The harm vector: anchored entries entering `top` bias
`_bodyPick`'s preferred-page set and displace direct hits. The 0.16
precedent (body right→wrong = 0) discarded this form.

One measured positive existed and is disclosed: the long-standing
"self test store paging budgets" miss ranked `bench/selftest.mjs` first
under this form — but not at a price the gates accept.

## Form 2 — doc-first-only channel (window proved empty)

Anchoring restricted to queries whose **top hit is a doc** (excludes the
pick-bias class by construction). Unit-level construction failed to
produce a single real firing: every target the evidence gate accepts is
already reached faster by existing machinery —

- long-stem terms over filename tokens (`selftesting` → `selftest`)
  also stem-match the file's own symbols (the 0.15 stem pass), which
  rank the file directly;
- exact filename terms (`auth`, `billing`) lift the file itself via
  `pageScore`'s pathBoost (+3), above the doc's 0.4 cap;
- short filename tokens (`auth`, 4 chars) can never pass the evidence
  prefix rule (min length 5).

No gate-positive case could be constructed. Discarded without a bench
run — there was nothing left for it to improve.

## Form 3 — reply annotation (measured, not better)

The ranking-neutral remainder: a doc hit's reply line names the code it
references (`→ src/a.mjs, src/b.mjs`, capped 3). Hits, order and scores
untouched — gates byte-identical (eval 35/40 + 39/40, MRR 0.69/0.73,
same five misses; body-eval 24/40 with zero pick differences). But the
cost is real and the value could not be demonstrated:

- **Cost**: graphify B5 (body-only "circuit breaker") 236 → 292 tok
  (+56) — its reply contains doc lines. armA reproduced the 0.18 record
  exactly (6,474); armB totaled 6,530 with the entire delta in B5.
- **Value**: two recovery probes found no call saving. On small unions
  the 0.17 sweep serves the whole union (doc *and* code) in one call —
  the pointer is redundant. On paged shapes, the doc's own body already
  names the file, and `get file:<doc>` is ~30-50 tokens — cheaper than
  the annotation's standing cost across all doc-containing replies.

Per the standing rule (benchmark-gate every change; if not better,
discard), form 3 was discarded too. Second gate-discarded lever in house
history (after 0.15's graph-intent v0; see `NEGATIVE-body-pick.md` for
the discarded scorer retry precedent).

## What survives

- The measurement: sweep + stems + pathBoost already cover the doc-bridge
  class on this corpus. Any future doclink consumer needs a corpus where
  that coverage demonstrably fails (logged as a deferred idea, not built).
- The harvest implementation (correct, incremental, 231 links verified)
  is preserved in this branch's history and the record — not in main.
- armA reproduced the 0.18 record exactly (6,474), extending the
  protocol-reproducibility streak to four rounds.

## Reproduce

`D:/Projects/MemAi-gf19/{armA,armB}` (armB holds the form-1 tree; forms
2-3 were measured on the live checkout and probe fixtures under
`.tmp/g19-*`). Runners: `.tmp/gf18-run-arm.mjs`,
`.tmp/g19-docref-probe.mjs`.
