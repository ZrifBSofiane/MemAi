# MemAi

**Paged memory for coding agents.** MemAi distils your repository locally into a
~200-token project card plus a symbol manifest, then lets each session and
subagent *demand-page* only the detail it needs, and resume after edits from a
Merkle delta instead of re-reading files or consuming a model-written handoff.
One stdio MCP server and one dependency-free CLI serve Claude Code, Codex,
OpenCode, ZCode and DeepSeek Harness.

[![CI](https://github.com/ZrifBSofiane/MemAi/actions/workflows/ci.yml/badge.svg)](https://github.com/ZrifBSofiane/MemAi/actions/workflows/ci.yml)

npm package: `memai-cli` · CLI binary: `memai` · MCP binary: `memai-mcp` ·
store: `.memai/` · root env: `MEMAI_ROOT`.

## In plain words

MemAi is a tool that lets an AI assistant answer questions about your codebase
from a small local index, so it reads tiny relevant pieces of code instead of
whole files — saving tokens, staying up to date automatically, and remembering
notes between sessions.

**Why MemAi instead of graphify or Obsidian?** Choose MemAi over graphify
because it doesn't just map your code — it answers the questions with real code
bodies, and over Obsidian because it's built for an AI: always up to date with
zero human note-writing, and complete where a hand-written vault simply isn't
(9/9 vs 6/9).

## Head-to-head, measured

Same nine benchmark flows, estimator `ceil(chars/3.966)`; sources:
[`bench/BENCHMARK-0.18.0-graphify.md`](bench/BENCHMARK-0.18.0-graphify.md) and
[`bench/OBSIDIAN.md`](bench/OBSIDIAN.md).

| # | scenario | graphify | Obsidian¹ | MemAi 0.18 | Δ MemAi vs graphify |
|---|---|---:|---:|---:|---:|
| B1 | how/body — watch debounce | 1,146 | 0² | 1,303 | +157 |
| B2 | callers — indexFiles | 425 | n/a³ | 225 | −200 |
| B3 | reverse-deps — resolveDb | 1,946 | n/a³ | 189 | −1,757 |
| B4 | import-chain — shortest | 49 | 0² | 39 | −10 |
| B5 | body-only — "circuit breaker" | 7 (miss) | 0² | 236 | +229 |
| B6 | locate+body — estTokens | 446 | 0² | 67 | −379 |
| B7 | answer after an edit | 1,625 | 562² | 73 | −1,552 |
| B8 | one complete body (`query`) | 2,279 | n/a³ | 1,927 | −352 |
| B9 | wrong pick + recovery | 1,770 | 0² | 2,415 | +645 |
| | **knowledge load (once)** | — | 1,927 | card+sweep ≈ 2,688⁴ | — |
| | **totals** | **9,693** | **2,489** | **6,474** | **−3,219 (1.50×)** |

¹ Obsidian = recorded 12-note-vault arm: 1,927 tok read-all once, then answers
free from context. ² 0 tok after the initial read-all; B7 additionally required
an agent-authored note (562 tok). ³ n/a = the vault never authored these
answers (B2, B3, B8 unanswerable; 6/9 complete vs 9/9). ⁴ small-corpus sweep
arm; on the 106-file bench corpus MemAi pages per-flow (numbers in the rows).

## The problem, in one measurement

On one completed two-agent coding task (170 model steps, 32.8M tokens billed):

- **98.3%** of billed tokens were re-sent context, not new input;
- **91.4%** of prompt tokens were tool results — file reads, shell output,
  inspection dumps — each riding in the window for **~39 further steps**;
- **14.9%** of tool-output bytes were byte-identical repeats.

Re-reading files is not the expensive part. *Re-sending* everything that was ever
read is. See [`docs/evidence.md`](docs/evidence.md) for the method and the
counterfactual replay: keeping only the last 8 tool results inline would have cut
prompt tokens **7.8×** and cost **−56%** on that task.

## What MemAi does

| Idea | In practice |
| --- | --- |
| **One small card** | `memai card` → stack, entrypoints, build/test commands, layout, conventions, paging rules. ~200–310 tokens, byte-stable, content-addressed, with the current version for resume. |
| **One manifest** | `memai map` → one line per file with LOC + top symbols, budget-capped. The agent knows what exists without reading it. |
| **Demand paging** | `memai query` returns ranked `path:line` snippets; `memai fault` materialises one symbol body — a whole symbol up to 2,500 tokens comes back `(complete)` without a budget (smaller slices labelled `(rest of …)`/`(truncated)`); `query --body --deep` returns the located body plus callers/callees in one call. Every response is token-counted and clamped to a hard budget. |
| **Whole-corpus sweep** | `memai sweep` serves whole file bodies in one call when they fit the 2,500-token budget (small corpora) — the read-everything amortization, fresh from disk; a query whose hit files all fit inlines them automatically; on a large store it returns a size inventory instead of guessing. |
| **Retrieval hardening** | stem-tolerant matching (`calibrate` reaches `calibration`-named identifiers); test-file hits capped so implementations surface; board notes matching the query rank in the reply (capped at 2); import-graph questions pull the implementation from one import edge away; `query --body` names next-best candidates so a wrong pick costs one fault, not another query. |
| **Merkle deltas** | `memai diff --since <hash>` returns added/changed/removed files plus symbol churn in ~100 tokens; `diff --faults <sym>` appends the named slices. A new session or a fresh subagent resumes from a version stamp. |
| **A shared board** | `note`/`post`/`inbox`/`merge` — append-only typed messages carrying page ids, never file bodies. Agents share state without model-written summaries or steering messages. |
| **One integration surface** | A stdio [MCP](https://modelcontextprotocol.io) server (`memai-mcp`) plus a CLI (`memai`). `memai init` writes the per-agent instruction blocks and config snippets. |

Local-first: extraction runs on CPU/disk with **zero model tokens** and **zero
dependencies** — no `npm install`, no embeddings, no server, no network.

## Measured

14 tasks across four corpora, all self-contained in this repo: a generated
200-file API fixture, a real 288-file npm CLI (shipped with Node), MemAi itself
(self-host), and the bundled DSH adapter. All numbers are reproducible from a
fresh clone (`node bench/bench.mjs`); full method, per-task table and honest
limits are in [`bench/RESULTS.md`](bench/RESULTS.md).

| scenario (14 tasks) | input tokens | cost (off-peak) |
| --- | --- | --- |
| A — grep + read the needed files | 91,465 | $0.014392 |
| B — read + model-written summary handoff + re-read | 103,849 | $0.022924 |
| C — card + curated paging plan | 16,724 | $0.003181 |
| **C\* — card + paging + completion to 100% recall** | **24,216** | **$0.004304** |

- **3.78× fewer input tokens** than naive file reads (67,249 tokens saved across
  the 14 tasks), and **4.29×** fewer than the summary-handoff workflow.
- **5.3× cheaper in dollars** than model-written handoffs (C\* $0.004304 vs B
  $0.022924): one output token costs 200× a cache-hit input token, so writing
  prose is the expensive way to move facts.
- **5.47–9.30× fewer tokens to resume** after three files change: a ~102-token
  diff + two faults (477 / 444 tokens) versus re-reading the changed files
  (2,607 / 4,127 tokens).
- Counterfactual on real logs: **7.8×** fewer prompt tokens, **−56%** cost for
  a last-8-tool-results retention policy ([`docs/evidence.md`](docs/evidence.md)).

Every one of the 14 paged runs has **100% coverage** of the curated ground-truth
file set; C\* includes the cost of paging every file the cheap plan missed. The
per-task ratio ranges from 1.10× (a tiny single-file fixture task, where plain
reads are already cheap) to 10.02× (a review task on the real self-host corpus).

> **Method note.** Token counts come from the shipped code over the real corpora,
> with `tokens = ceil(chars / 3.966)` calibrated against provider-reported usage
> (`tools/calibrate-session.mjs`). Prices are deepseek-flash off-peak list
> ($0.15 / $0.003 / $0.60 per 1M miss / hit / output tokens); at peak (2×) every
> dollar figure doubles, while all token ratios are price-independent. This is a
> controlled benchmark, not a production A/B.

## Head-to-head vs graphify (measured)

graphify (v0.9.34) builds a knowledge graph over a corpus (AST for code, LLM
extraction for docs) with community detection and budgeted graph queries. It is
the closest tool in spirit, so we compared them on the **same copy of this
repository** (81 files), same machine, same day. Full method,
per-question numbers and honest losses in
[`bench/BENCHMARK-0.7.0.md`](bench/BENCHMARK-0.7.0.md) — which also contains a
same-tree A/B of 0.5.0 vs 0.7.0 code (1,461 → **1,438** tokens, no task worse).
**Current standing (0.18.0)** is the measured table at the top of this README:
**1.50× fewer tokens** than graphify across the nine-flow protocol, with arm
reproductions four rounds running — records:
[`bench/BENCHMARK-0.18.0-graphify.md`](bench/BENCHMARK-0.18.0-graphify.md) and
its 0.13–0.17 predecessors. Earlier navigation-era records:
[`bench/BENCHMARK-0.5.0.md`](bench/BENCHMARK-0.5.0.md),
[`bench/BENCHMARK-0.4.0.md`](bench/BENCHMARK-0.4.0.md),
[`bench/BENCHMARK-0.3.0.md`](bench/BENCHMARK-0.3.0.md),
[`bench/GRAPHIFY.md`](bench/GRAPHIFY.md).

Across **six questions** spanning task types:

| | MemAi | graphify 0.9.34 |
| --- | --- | --- |
| Per-session instruction overhead | **986 tok** (0.7.0 MCP tool schema; 1,058 in 0.11.0) | 10,351 tok (`skill.md`, loaded per invocation) |
| Zero-token build coverage | **all 81 files** (code + docs + config) | code files only — docs/papers/images need its LLM extraction (real tokens) |
| Totals across 6 questions | **1,438 tok — every answer complete (0.7.0)** | 4,159 tok — 3 outright misses, 2 truncated, bodies still need file reads |

- **~2.9× fewer tokens across the six questions** (~10.5× less per-session
  instruction overhead) in the 0.7.0 measurement, with the answer being the code
  itself rather than an address that still needs a read.
- Shortest path: `graph --shortest a b` answers the trace question
  ("bin/memai.mjs → src/store.mjs") in **39 tok** (2 hops, edge specs
  included); graphify's rebuild no longer connects that pair even in
  undirected mode. `affected <target>` adds transitive blast radius in one
  page.
- Self-measured retrieval (`memai eval`): the 12 shipped fixtures score
  recall@5 **100%**, MRR **0.80** (index) / **0.81** (hybrid); the 40-fixture
  development matrix (`bench/eval-fixtures-ext.json`, the harder set every
  release is gated on) scores **88%** index / **98%** hybrid (MRR 0.69 / 0.73)
  — the five index misses are lexical classes recorded in
  [`bench/EVAL-0.18.0.md`](bench/EVAL-0.18.0.md).
- Honest fault labels (0.12.0): `fault <path>:<line>` returns the enclosing
  indexed symbol — `(complete)` only when the whole symbol is shown,
  `(rest of …)` / `(truncated: …)` when it is larger than the budget, `(window)`
  outside symbols, and slices over the 220-line cap say their end was not
  verified instead of claiming completeness.
- Where graphify genuinely wins: architecture-wide discovery (community
  detection, god nodes), mixed corpora (papers, images, video), cross-repo
  merged graphs, and human-facing HTML/GraphRAG exports. MemAi does none of
  that; graphify does not demand-page bodies. They are complements.

> **Method note.** Token counts measured with the same `chars / 3.966`
> estimator on both sides; graphify queried through its CLI at its default
> 2,000-token budget. Six questions, one repo, one machine — a navigation
> benchmark, **not** a feature-parity claim. This table is a **0.7.0**
> measurement; the 0.9–0.11 levers are gated separately below.

## 0.9–0.11 feature benchmarks

Every turn/ranking change since 0.7.0 was gated by its own same-corpus A/B; the
shipped and discarded records are in `bench/`.

| lever | gate | result |
| --- | --- | --- |
| 0.9.0 fault completeness | live billed A/B, 3 tasks | **−31.5%** total; target task **−58.2%** (removed grep + Read) |
| 0.10.0 composite ops | live billed A/B, 2 tasks | **−28.5%**, **25 → 18** local CLI calls |
| 0.11.0 ranking | same-tree eval A/B | shipped MRR **0.68/0.61 → 0.80/0.74**; extended recall **83/88 → 85/90%**; no loss |
| payload `--text` docs | live billed A/B | **+19%** — discarded |
| compact block/skill/card | live billed A/B | **+151%** — discarded |
| compact schema/instructions | live billed A/B | **+9%** — unproven, not shipped |
| stop-rule line | live billed A/B | **+26%** — discarded |

Full records:
[0.9.0 fault](bench/BENCHMARK-0.9.0-fault-complete.md) ·
[0.10.0 composite](bench/BENCHMARK-0.10.0-composite.md) ·
[0.11.0 ranking](bench/BENCHMARK-0.11.0-ranking.md) ·
[negative payload](bench/NEGATIVE-payload.md) ·
[negative block/skill](bench/NEGATIVE-overhead-B.md) ·
[negative overhead](bench/NEGATIVE-overhead.md) ·
[negative stop rule](bench/NEGATIVE-stop-rule.md)

## Freshness automation

An index is only useful while it is fresh, so freshness is mechanical
instead of memorized:

```bash
npx -y memai-cli watch --ensure   # resident daemon, lazily started (SessionStart)
npx -y memai-cli status           # now reports "freshness: fresh (75 files)"
```

- Every serving command self-checks against disk: replies carry `stale` and
  text carries `[STALE]` markers, so a stale page is a *known* stale page.
- A PostToolUse hook (`memai hook index`) distils each file an agent edits;
  `init` writes the hooks into ZCode/Claude Code configs. When the daemon is
  alive the hook defers to it; when it is not, the hook indexes directly.
- `memai watch` debounces events (800 ms), distils exactly the changed files,
  falls back to one full pass on >50-path bursts, holds a circuit breaker
  against pathological writers, and never watches `.memai/` itself.

## Session end without a model call

A `Stop` hook (written by `init` into ZCode/Claude Code configs) records the
resume checkpoint **and** assembles the handoff pack to
`.memai/handoff.md` — card, board notes, resume version — with zero model
calls at session end. The next session resumes with `memai diff --last`;
manual fallbacks: `memai checkpoint`, `memai pack handoff`.

## Navigate, resume, evaluate

```bash
memai sweep                          # whole files in one call when they fit the budget (small corpora)
memai graph src/page.mjs --depth 2  # importers, imports, reverse chains, cycles
memai graph resolveDb               # symbol targets resolve to their file
memai graph --shortest a b          # BFS shortest import path between two files/symbols
memai affected src/store.mjs        # blast radius: transitive importers with hop counts
memai checkpoint                    # mark "I have read up to here"
memai diff --last                   # resume delta without hunting for a hash
memai pack handoff                  # budgeted bundle: card + notes + resume version
memai eval                          # recall@k / MRR per mode from .memai/eval.json
memai miss --stats                  # per-repo retrieval-miss counts
```

`pack` is the session-end move: one clamped page with the card, the board
notes, optional `--fault` slices, and the exact `diff --since` version for the
next agent. `eval` fixtures are `[{"q":"...","expect":"src/x.js"}]` pairs —
run it after index upgrades to see whether recall actually moved.

## How it works

```
                    ┌──────────────────────────────────────────────┐
  Claude Code       │  MCP server (memai-mcp)   CLI (memai)         │
  Codex             │  one `mem` tool, 16 ops    same surface       │
  OpenCode     ───► │  JSON-RPC over stdio       JSON on stdout     │
  ZCode             └──────────────────┬───────────────────────────┘
  DSH plugin                           │ page ids · symbol anchors · version hashes
                    ┌──────────────────▼───────────────────────────┐
                    │  pages: project.card · project.map · file:*  │
                    │         board:* · Merkle versions · deltas   │
                    └──────────────────┬───────────────────────────┘
                                       │ deterministic extraction (0 model tokens)
                    ┌──────────────────▼───────────────────────────┐
                    │  git ls-files · symbol/import regexes ·      │
                    │  build files · tests · FTS5 symbol index     │
                    └──────────────────┬───────────────────────────┘
                                       ▼
                    .memai/mem.db  (SQLite, WAL, one writer, many readers)
```

**Session loop:** `card` once → `query` → `fault` the one symbol the task needs →
edit → `index` (local, cheap) → next session `diff --since <hash>` → fault only
what the delta names. Subagents get the same card plus the parent's version hash
instead of a prose summary. Other agents read the board, not a steering queue.

**The rule that makes it pay:** never inline what can be referenced; keep the
shared prefix byte-identical so the provider's prefix cache can hit; page in
hundreds of tokens, not thousands.

## Quick start

> **Live on npm:** `memai-cli@0.18.0` is published — the `npx` commands below work
> as written. Prefer a global install? `npm i -g memai-cli`, then plain `memai …`.

```bash
# 1. Create the store, index the repo, install the Agent Skills package,
#    write per-agent instructions and MCP snippets
npx -y memai-cli init --agent all

# 2. Distil the repo locally (0 model tokens, no network)
npx -y memai-cli index

# 3. Use it
npx -y memai-cli card                  # ~270-token orientation, once per session
npx -y memai-cli query "where is auth checked"
npx -y memai-cli query "verify token" --body --deep   # locate + body + callers/callees, one call
npx -y memai-cli fault verifyToken     # one complete body slice (up to 2,500 tok), labelled
npx -y memai-cli fault verifyToken,issueToken  # batch: several slices, one call
npx -y memai-cli sweep                 # small repo? whole files in one call (~2,500 tok budget)
npx -y memai-cli diff --since <version>  # on the next session / in a subagent
npx -y memai-cli diff --since <version> --faults verifyToken  # delta + the changed slice
```

Or install once — there is nothing to compile and no runtime dependency:

```bash
npm i -g memai-cli   # published — nothing to compile, no runtime dependency
memai init --agent all
```

`init` writes an idempotent instruction block between
`<!-- memai:start -->` / `<!-- memai:end -->` markers into `CLAUDE.md` and/or
`AGENTS.md`, drops ready-to-paste MCP config snippets under `.memai/configs/`,
and (with `--write-configs`) safely merges project-scope MCP entries. It never
touches source files, and a second run changes nothing. `--md` previews the
instruction block without writing.

MCP clients start the server directly:

```bash
npx -y -p memai-cli memai-mcp --root .   # stdio JSON-RPC; logs on stderr only
node bin/memai-mcp.mjs --root .          # from a checkout
```

The store lives in `.memai/mem.db` under the project root. Override the root or
the store file with `--root` / `--db`, or with `MEMAI_ROOT` / `MEMAI_DB`.

## Connect your agent

`memai init --agent all` generates config snippets for all of these. Exact keys,
verification steps and the **no-MCP CLI fallback** are in
[`docs/install.md`](docs/install.md); the per-agent evidence (what was verified on
an install vs copied from vendor docs) is in
[`docs/compatibility.md`](docs/compatibility.md) and in each adapter README.

| Agent | Instructions | MCP | Auto-inject | Adapter |
| --- | --- | --- | --- | --- |
| **Claude Code** | `CLAUDE.md` block | project `.mcp.json` → `mcpServers.memai`, or `claude mcp add` | `SessionStart`/`SubagentStart`/`Stop` hooks (`memai hook card`/`stop`) + skill | [`adapters/claude-code/`](adapters/claude-code/) |
| **Codex** | `AGENTS.md` block | `~/.codex/config.toml` → `[mcp_servers.memai]` | instruction block only | [`adapters/codex/`](adapters/codex/) |
| **OpenCode** | `AGENTS.md` block | `opencode.json` → `mcp.servers.memai` (v2 shape) | `initialize.instructions` appended by OpenCode | [`adapters/opencode/`](adapters/opencode/) |
| **ZCode** | `AGENTS.md` block | `~/.zcode/cli/config.json` → `mcp.servers.memai` | process hooks on `SessionStart`/`Stop` (opt-in) | [`adapters/zcode/`](adapters/zcode/) |
| **GitHub Copilot** | `AGENTS.md` block (coding agent) + `.github/copilot-instructions.md` | VS Code `.vscode/mcp.json` → `servers.memai`; Copilot CLI `mcp-config.json` → `mcpServers.memai` | instruction files only (no hooks — session end is a manual `memai checkpoint`) | [`adapters/copilot/`](adapters/copilot/) |
| **DeepSeek Harness (DSH)** | in-process plugin guidance + `AGENTS.md` | MCP server (supported path) | experimental in-process bundle | [`adapters/dsh/`](adapters/dsh/) |
| **Generic MCP** (Cursor, Zed, Cline, Gemini CLI, …) | the agent's rules file | `mcpServers` JSON (Zed: `context_servers`) | — | [`adapters/generic/`](adapters/generic/) |

MemAi never invents vendor config keys: each adapter states what it verified on a
real install (and the version), what comes from vendor documentation, and what is
unknown. The evidence matrix is [`docs/compatibility.md`](docs/compatibility.md).

## Skills — one file, every agent

[`skills/memai/SKILL.md`](skills/memai/SKILL.md) is a portable
[Agent Skills](https://agentskills.io/specification) package. It teaches an agent *when* MemAi is
worth using versus a plain file read — card → query → fault → diff, the `mem` MCP tool **and** the
`memai` CLI fallback, the measured ~346-token / ~1.3 KB break-even, and the common pitfalls — and
uses standard frontmatter only (`name`, `description`, `license`, `compatibility`, `metadata`), so
strict clients accept it unchanged.

`memai init` installs it by default into the two roots agents actually scan:

| Install path | Agents that scan it |
| --- | --- |
| `.agents/skills/memai/SKILL.md` | Codex, OpenCode, ZCode, DSH, Cursor, Gemini CLI, generic SKILL.md hosts |
| `.claude/skills/memai/SKILL.md` | Claude Code (its only project skill root — verified); OpenCode and Cursor also read it |

```bash
memai skill install                         # project scope, all agents (default)
memai skill install --agent claude          # one agent alias
memai skill install --global                # ~/.agents/skills + ~/.claude/skills
memai skill install --link --force          # symlink/junction; replace a differing target
memai skill list                            # installed / missing / differs
memai skill status                          # same, with a summary
```

The installer is content-hash idempotent (re-runs report `unchanged`, no timestamp churn), keeps
both copies byte-identical to the repo source, and never overwrites a different `memai` skill
directory without `--force`. Verify with `memai skill list` and the agent's own skill catalog
(Claude Code: `/skills`, then `/memai`). Per-agent roots and optional fallbacks:
[`docs/install.md#agent-skills-one-skill-every-agent`](docs/install.md#agent-skills-one-skill-every-agent).

## Verified here vs documented only

**Verified on this machine** (Windows 11, Node 24.14, SQLite 3.53):

- the store, extractor, pager, budget clamping, delta and board: **18/18**
  `node bench/selftest.mjs` checks pass;
- the benchmark numbers above (`node bench/bench.mjs`, rerun);
- the MCP stdio handshake, tool list (one `mem` tool by default, 16 granular
  tools under `MEMAI_GRANULAR_TOOLS=1`), `tools/call`, resources and the
  clean-stdout invariant (`node --test "test/*.test.mjs"`,
  `node scripts/mcp-probe.mjs`);
- `memai init` idempotency, instruction markers, hook payload shape and safe
  `.mcp.json` merging (`node --test "test/*.test.mjs"`);
- the DSH plugin against a fake host (`node adapters/dsh/test/apply.test.mjs`);
- Claude Code 2.1.140: project `.mcp.json` registration + health check,
  `claude mcp add -s project|user`, `${CLAUDE_PROJECT_DIR:-.}` expansion, and
  project settings hooks being loaded/fired by the CLI (no model calls made);
- OpenCode v2.2.5: the `mcp.servers` config shape, `opencode mcp add`, and the
  `opencode mcp list` health check showing `✓ memai connected` (a v1-era
  `mcp.memai` entry is ignored by v2);
- the `memai skill` installer: byte-identical copies in `.agents/skills` and
  `.claude/skills`, content-hash idempotency, `--force`/`--link`/`--global`
  behavior and the init integration (`node --test "test/*.test.mjs"`, 12 skill
  tests), plus Claude Code 2.1.140 skill discovery
  (`Loaded N unique skills (… project: 1 …)` after `memai skill install`).

**Documented only** (not installed on the build machine, so not executed): the
Codex config shape, the ZCode `mcp.servers`/process-hook shapes (taken from the
ZCode CLI source and README), the rendering of the injected card inside a live
model session, and the generic-MCP client entries (Cursor/Zed/Cline/Gemini,
with per-client links in `adapters/generic/`). Each adapter README says which is
which; if a vendor changes its schema, the adapter is the place to fix it — no
core code.

**Not claimed:** a production A/B. The benchmark and the replay are controlled
measurements; the next experiment is a real with/without trial (success bar:
≥5× fewer total tokens, ≥90% cache-hit share on the shared prefix, no accuracy
regression).

## Limitations

MemAi is honest about where it loses. All of these are measured, not guessed:

- **One small file: a plain `read` still wins.** If the task needs exactly one
  file under ~1.2 KB (~300 tokens) or one symbol, plain `read` is cheaper.
  Measured break-even: **≤ ~346 tokens (~1.3 KB)** of file bodies.
- **Small multi-file work now wins too** (changed in 0.17): `sweep` serves a
  whole small corpus in one call — card + sweep loaded a 12-file corpus in
  **3 calls total** for an entire nine-question session, versus 16 paged calls
  ([`bench/OBSIDIAN.md`](bench/OBSIDIAN.md), round 2). The sweep budget is
  ~2,500 tokens by default; on a larger store it returns a size inventory
  instead of serving a prefix, and per-flow paging takes over.
- **Query overhead is real.** A tool call costs ~45 tokens before content; many
  tiny queries lose to one full read. Use fewer, larger faults; stop when the
  question is answered.
- **The index can be stale.** Re-index after checkouts/edits (local, tens to
  hundreds of ms). `fault` reads the file from disk but line numbers come from
  the index — use `fault <path>:<line>` if exactness matters.
- **Extraction is regex-based.** One-line or dynamic constructs can be missed;
  `fault <path>:<line>` and raw `read` are the fallbacks.
- **Single store, single writer.** The board coordinates agents on one machine
  sharing one `.memai/mem.db`. Cross-machine sharing needs a shared path or a
  sync layer (not built).
- **Out-of-process agents don't inherit host context.** A DSH in-process plugin
  can inject the card into every in-process child; Claude Code / Codex /
  OpenCode / ZCode reach MemAi through MCP or the CLI, and inject the card via
  their own instruction/hook mechanism.
- **The DSH plugin is experimental.** `adapters/dsh/` is an in-process bundle
  that keeps its own board store (under `$DSH_HOME`) and reads pages produced by
  the indexer; it is tested against a fake host, not installed in a live profile.
  The supported way to use MemAi from DSH is the MCP server or the CLI.
- **Node.js ≥ 22.13.** The store uses the built-in `node:sqlite` (still marked
  experimental by Node; its warning is filtered so stdout stays clean JSON).
  There are no native modules.
- **No embeddings.** Structure first; semantic reranking is a possible future
  option for prose notes, not the core.

## Repository layout

```
src/          store (SQLite/WAL/FTS5), extractor, pager, token estimator, core CLI, skill installer
mcp/          stdio MCP server, tool definitions, resources, SessionStart hook
bin/          memai, memai-mcp executables (root resolution, init, skill, hook, mcp)
skills/       portable Agent Skills package (skills/memai/SKILL.md), installed by init / memai skill
adapters/     claude-code · codex · opencode · zcode · generic · dsh
bench/        fixture generator, corpora/tasks, benchmark, selftest, RESULTS.md
test/         unit + MCP protocol + init/hook/skill tests (node --test)
scripts/      mcp-probe.mjs (live handshake probe for CI/humans)
examples/     minimal copy-ready configs
tools/        token-estimator calibration against real session logs
docs/         install · compatibility · protocol · design · evidence · faq
PROTOCOL.md   normative page/version/delta/tool contract for implementers
```

## Docs

- [Install & per-agent setup](docs/install.md)
- [Compatibility matrix](docs/compatibility.md)
- [Protocol v1](docs/protocol.md) · normative [PROTOCOL.md](PROTOCOL.md)
- [Design & cost model](docs/design.md)
- [Evidence: where the tokens go](docs/evidence.md)
- [Benchmark results](bench/RESULTS.md)
- [Latest gate: 0.18.0 graphify + note ranking](bench/BENCHMARK-0.18.0-graphify.md) ·
  [eval gates](bench/EVAL-0.18.0.md) ·
  [Obsidian head-to-head](bench/OBSIDIAN.md) ·
  [negative results](bench/NEGATIVE-doclinks.md)
- [0.17.0 sweep](bench/BENCHMARK-0.17.0-graphify.md) ·
  [0.11.0 ranking](bench/BENCHMARK-0.11.0-ranking.md) ·
  [0.9.0 fault](bench/BENCHMARK-0.9.0-fault-complete.md) ·
  [0.10.0 composite](bench/BENCHMARK-0.10.0-composite.md)
- [Head-to-head vs graphify (navigation era)](bench/BENCHMARK-0.5.0.md) ·
  [archive: 0.4.0](bench/BENCHMARK-0.4.0.md) ·
  [archive: 0.3.0](bench/BENCHMARK-0.3.0.md) ·
  [archive: 0.2.1](bench/GRAPHIFY.md)
- [FAQ](docs/faq.md)

## Development

```bash
node bench/selftest.mjs           # 18/18 end-to-end checks
node --test "test/*.test.mjs"     # unit + MCP protocol + init/hook/skill tests
node --check mcp/server.mjs       # syntax
node scripts/mcp-probe.mjs        # live JSON-RPC handshake + tool list
node bench/bench.mjs              # regenerate bench/RESULTS.md
```

There is nothing to install: zero dependencies, plain ESM `.mjs`. CI runs the
suite on Node 22 and 24 with no install step. See [CONTRIBUTING.md](CONTRIBUTING.md)
for the adapter-adding guide and the documentation rules.

## License & security

MIT — see [LICENSE](LICENSE). MemAi is local-only and has no dependencies; it
never sends your code anywhere. Read [SECURITY.md](SECURITY.md) before indexing
repositories that contain secrets.
