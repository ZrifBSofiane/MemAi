# 0.16.0 — graph-intent channel v2 (evidence-ranked) — design

Date: 2026-12-06 · Branch: `feat/0.16.0-graph-intent` (off the PR #24 merge)
Prior art: the 0.15 channel (DISCARDED — `bench/EVAL-0.15.0.md`) and its
miss evidence. Target: the last ext-eval miss class (`reverse importer
chains cycle`, `shortest import path breadth first`; hybrid stands at 39/40).

## Why 0.15's channel failed

It injected neighbours by **edge existence** at **flat score** with an
**insertion-order cap**. Forward edges dragged unrelated utilities into
every graph query (`init.mjs`'s import fan-out flooded the 6-cap), files
with zero query relevance qualified, and equal flat scores let the
tie-break pick `mcp/paths.mjs` over `src/page.mjs` arbitrarily.

## v2: keep the detector, rebuild the channel

- **Detector unchanged**: `graphIntent(terms)` — ≥2 distinct graph-vocabulary
  terms, or ≥1 strong term ({importer, importers, blast, radius}). It
  detected correctly in every 0.15 fixture; the harm was the channel.
- **Both edge directions** (fwd + rev of the top-3 displayed hits): the
  flood fixtures' implementation is *forward* of the test hit that carries
  the vocabulary — importers-only would miss the real fix path.
- **Evidence gate**: a neighbour qualifies only if it carries its own query
  evidence — a hosted symbol whose lowercase name stem-matches (stemWord /
  prefix ≥5) ≥1 query term, or a non-generic path-segment match. Edge
  existence alone qualifies nothing.
- **Evidence score**: neighbour hit score = `pageScore(path, terms) + 0.2 +
  0.5 × distinct matched terms` (matched-terms contribution capped at 2
  terms). Discrimination by construction: for `shortest import path breadth
  first`, `src/page.mjs` (hosts `graphShortest`, `importsForFile` → 2 terms)
  scores 1.8 against `mcp/paths.mjs` (`path` → 1 term, 1.3).
- Cap 6, deduped vs pool and per neighbour, deterministic; neighbours enter
  before the final sort so existing comparator + test-flood cap apply to
  them like any hit.

## Gates (identical to 0.15's)

Fresh-index arms: misses strictly down (target the two flood fixtures), 0
hit→miss (index + hybrid), MRR not lower, body **0 right→wrong**, shipped
12/12-within-2 intact. Boost iterates 0.2 → 0.4 only if recall stays
bounded. Any lost gate reverts the lever and records the evidence in
`bench/EVAL-0.16.0.md`.

## Tests

Deterministic probes (the 0.15 probe upgraded): `test/deps.test.js`
(vocabulary in a test name) importing `../src/depgraph.js`
(`affectedFiles`, `reverseChains`) beside `src/unrelated.js` — query
`transitive importers blast radius` must surface `src/depgraph.js`;
`src/unrelated.js` must stay out (edge-connected, no evidence); and a
discrimination fixture where two edge-connected neighbours exist but only
the evidence-bearing one may rank above the other.
