## MemAi — paged project memory (read this first)

This repository has a MemAi store in `.memai/` (local SQLite, no network, gitignored). It distils the repo locally — a local process, never a network call — into small budgeted pages: a project card, a symbol map, per-file signature pages, and a shared multi-agent board.

**At session start**, load the card once: `memai card` (~270 tokens) — or `mem` with `{"op":"card"}` where the MCP server is registered. Then page in only what you need:

- locate a symbol/feature: `{"op":"query","q":"<terms>"}` then `{"op":"fault","target":"<symbol>"}` for one body slice. `query` with `"body": true` returns the top body in the same call and names next-best candidates, so correcting a wrong pick costs one fault; add `"deep": true` for one-hop callers/callees. Without a budget, a whole symbol up to 2,500 tokens comes back `(complete)`; smaller slices are labelled `(rest of …)` / `(truncated: N more lines)`. Comma-separate fault/get targets to batch. `fault <path>:<line>` works for line ranges and non-source files.
- small corpora: `{"op":"sweep"}` (CLI `memai sweep`) serves whole file bodies in one call when the store fits ~2,500 tokens; `sweep --files a,b` or `sweep <terms>` (hit files of a query) narrows the scope; on larger stores it returns a size inventory instead. Bodies come fresh from disk.
- understand a module: `{"op":"get","pageId":"file:<path>"}` gives signatures (~10–30% of the file), then fault only the symbols the task touches.
- resume after edits: `{"op":"diff","since":"<version>","faults":"<sym>"}` returns the delta plus the named slices (CLI `memai diff --since <version> --faults <sym>`); re-index after edits with `{"op":"index"}` — the PostToolUse hook or the watch daemon usually did it already.
- share state with other agents: `{"op":"note","topic":"<topic>","content":"..."}` and `{"op":"inbox","agent":"<id>"}`. Send page ids and symbol names, never file bodies.
- dependency or blast-radius questions: `{"op":"graph","target":"<path|symbol>"}` (importers, imports, chains), `{"op":"affected","target":"<path|symbol>"}` (transitive importers with hop counts), and `{"op":"graph","target":"<a>","target2":"<b>"}` — shortest import path (CLI `memai graph --shortest a b`).
- session end: nothing to call — the Stop hook records the checkpoint and writes `.memai/handoff.md` (card + notes + resume version) automatically. `memai checkpoint` / `{"op":"pack","topic":"handoff"}` are the manual fallbacks.

**Rules:** never inline content that can be referenced; prefer one `fault` over reading a whole file. A `(complete)` fault is the whole symbol — answer from it and do not read the file. Do NOT use MemAi for a single file under ~1.3 KB (~346 tokens) — a plain read is cheaper.
