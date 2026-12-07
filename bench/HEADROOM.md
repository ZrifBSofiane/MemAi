# Headroom vs MemAi — measured on an agentic code session (2026-12-07)

Requested benchmark against **Headroom** (`headroom-ai` 0.45.0,
headroomlabs-ai). Category first, because the tools are not rivals:

- **MemAi** decides *what enters* the model's window: it pages small, fresh,
  answer-complete tool outputs (card → query → fault, sweep, diffs).
- **Headroom** compresses *what is already in* the window: a proxy/in-process
  layer that folds tool outputs, logs and JSON before each LLM call.

Both reduce input tokens, so a measurement is possible — but the fair question
is "what does each save on the same workload", not feature parity.

## Method

- Same corpus, same workload: a **30-turn coding session** over the 0.18.0
  self-host tree (`D:/Projects/MemAi-gf18/armB`): 3 fresh file reads
  (`watch.mjs`, `page.mjs`, `store.mjs`), then 24 question turns with a
  pre-edit **re-read** every third turn (the production shape per
  `docs/evidence.md` — tool outputs ride the window ~39 steps). No window
  truncation; cumulative input tokens over all 30 model calls, identical
  estimator both sides (`ceil(chars/3.966)` + 24-char message envelope).
- Headroom arm: `headroom.compress()` (in-process library API, **default
  config**, `HEADROOM_OFFLINE=1`, Windows pure-Python detector) run before
  every model call — exactly what the proxy would do to the payload.
  Headroom's own `tokens_before/after` accounting reported alongside.
- MemAi arm: the same session shape with page replies (real 0.18 card, query
  and fault envelopes from the indexed store; re-reads become fresh fault
  slices — self-heal serves the current file).
- Probes: single fresh read (B8-style), a 4.2k-token test log, a 500-row JSON
  array (Headroom's documented SmartCrusher lane), and a **composition probe**
  (MemAi pages through Headroom).

## Results

| lane | plain | +Headroom (default) | MemAi 0.18 |
| --- | ---: | ---: | ---: |
| 30-turn code session, cumulative window tokens | 3,431,299 | **3,431,299 (0%)** | **148,080 (23.2× less)** |
| single fresh read of `src/page.mjs` | 22,131 | 22,131 (0%) | 2,075 (`query`+`fault`, 10.7×) |
| test log, 4.2k tok, aged past the protect window | 4,212 | 4,212 (0%)¹ | n/a (MemAi never carries logs) |
| JSON array, 500 rows | 34,187 | **11,208 (−67%)**¹ | n/a |
| composition: MemAi card+fault pages through Headroom | — | **byte-exact, 0% changed** | — |

Headroom's own accounting agrees with zero on every zero lane (session:
3,747,084 → 3,747,084).

## Why the zeros are the *honest* result

Headroom's defaults **deliberately protect exactly the traffic a coding agent
produces** (verified in the installed source, `headroom/config.py`):

- `read_file`/`Read` are in `DEFAULT_BYTE_EXACT_EXCLUDE_TOOLS` — file reads
  are never rewritten because the model copies the shown bytes into
  `Edit(old_string=…)`, and a rewritten read costs a re-read turn. Their own
  comment calls cross-turn dedup "the largest Read-side saving" and gates it
  to the proxy's keep-earliest invariant.
- Source code content is detected (Magika) and routed to
  `protected:recent_code` — CodeCompressor is opt-in and off by default.

So on the code-reading workload that MemAi benchmarks, **default Headroom
saves 0.0% and MemAi saves 95.7%** of cumulative window tokens. The lane
where Headroom genuinely fires — repetitive JSON arrays (SmartCrusher, −67%)
and, behind its proxy features, log/search folding and history dedup — is
payload MemAi never carries, because a DB/search tool's bloated output is the
problem MemAi-style paging avoids producing in the first place.

## Composition, and the fair verdict

The composition probe is the useful finding: **MemAi pages pass through
Headroom byte-exact** (0% changed) — the two layers compose with zero
interference. If a workflow is genuinely JSON/log-heavy, run both: MemAi for
the code, Headroom for the payloads around it. But as a *codebase-memory*
choice, the measured verdict is one-sided: 148,080 vs 3,431,299 cumulative
tokens on the same session, with Headroom's own defaults declining to touch
the traffic.

## Limits

One repo, one machine, offline library API — the **proxy** (`headroom proxy`)
adds history-level features (cross-turn dedup of repeated reads, semantic
cache) that need live traffic and were **not** tested; Headroom's published
savings figures are proxy-based and may exceed what the in-process default
shows here. Window shape is the measured production one (no truncation);
estimator is ours on both arms, with Headroom's own accounting quoted. The
0.18 MemAi arm numbers are page replies from the indexed store, not a
replay of the gf18 record's CLI flows (whose 6,474-token total measures
retrieval cost, not the window economy this experiment models).
Reproduce: `.tmp/headroom-bench.py` + the probes above against
`D:/Projects/MemAi-gf18/armB` with `HEADROOM_OFFLINE=1`.
