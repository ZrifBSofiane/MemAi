# Head-to-head: MemAi vs an Obsidian vault as agent memory (2026-12-06)

Requested benchmark. Obsidian is a human PKM app, not an agent-memory tool —
the fair comparison is the one scenario where they overlap: **using an
Obsidian vault (hand-curated markdown about a codebase) as the store an
agent answers project questions from**, against MemAi's paged index of the
code itself. Same nine flows as the graphify records, same estimator
(`ceil(chars / 3.966)`), same completeness standard (the reply must contain
the answer's key facts).

## Setup

- **Obsidian 1.15.1** (winget install) with the **Local REST API** community
  plugin v5.6.0, installed headlessly (plugin release files + `data.json`
  API key + `community-plugins.json` into a vault at
  `D:/Projects/MemAi-obsidian-vault/`), app launched against the vault
  registered in `%APPDATA%/obsidian/obsidian.json`. Vault trust enabled via
  the app's dialog.
- **The vault**: 12 hand-authored notes (MOC + module/concept notes with
  wiki-links and tags) covering the benchmark flows' knowledge — authored by
  the benchmark author standing in for "a diligent human documentarian".
  7,066 chars ≈ **1,845 tokens** of notes. This is the vault arm's best
  case: notes written specifically so the flows are answerable.
- **MemAi 0.16.0** arm: the recorded graphify-protocol numbers on the same
  flows (`BENCHMARK-0.16.0-graphify.md` armB — same flows, fresh index).
- Plugin REST quirks on this version combo (Obsidian 1.15.1 + plugin 5.6.0,
  all found live during the run):
  - the REST server serves **TLS on port 27123** by default (plain-HTTP
    curls return empty replies);
  - `/search/simple/` worked on the first plugin session and returned
    **40400 "Not Found" for every query — including terms verbatim in
    notes — after the first vault write and across app restarts**;
  - the JsonLogic `/search/` endpoint evaluates metadata only (no content
    variable).
  → the only reliable agent strategy on this version is **list the vault +
  read every note**, which for 12 notes is also the honest optimal (1 list
  call + 12 reads).

## Results

| | Obsidian vault (live REST) | **MemAi 0.16.0** |
| --- | ---: | ---: |
| knowledge-load (once) | 82 (tree) + 1,845 (12 reads) = **1,927 tok** | card 271 + map ≈ 2,046 (0.15 arm card+map) |
| per-flow retrieval | **0 tok amortized** (answers from loaded context) | 73–2,326 tok/flow (paged) |
| freshness (B7: new symbol after an edit) | **562 tok, 2 calls** — and the knowledge had to be **written into a note by an agent first** | **73 tok, 1 call** — served fresh by self-heal, nothing written |
| answerable flows | **6/9** (+B7 after the agent authored the missing note = 7/9) | **9/9** |
| unanswerable | B2 (callers of `indexFiles` — never authored), B3 (`resolveDb` — never authored), B8 partial (notes describe behavior, **cannot serve the actual 2,065-token code body**) | — |
| total (all nine flows) | **2,489 tok** (incl. the B7 update) | **6,523 tok** |
| calls | 18 | 11 |

## The honest reading

- **On a 12-note vault, the Obsidian arm is cheaper per question** (amortized
  ≈214 tok vs MemAi's ~725) — read-everything is a legitimate strategy when
  the whole knowledge base fits in context, and hand-curation makes notes
  dense. That is Obsidian's real win, and it is a small-vault win.
- **Completeness is bounded by what a human thought to write down.** B2 and
  B3 are unanswerable from the vault not because the notes are bad but
  because nobody authored "who calls indexFiles" or "what imports
  resolveDb" — exactly the questions agents ask unexpectedly. MemAi answers
  both from the code (225 and 189 tok). B8's complete 2,065-token method
  body is not *in* a vault at all — notes describe behavior; MemAi serves
  code.
- **Freshness inverts the cost**: the vault's B7 answer required an
  agent-authored note update (562 tok, 2 calls) *before* it could answer —
  and every future code edit re-incurs that authorship, or the note silently
  rots. MemAi's self-heal serves the fresh body in one call, forever, with
  no human in the loop.
- **Scale is decisive and favors MemAi structurally**: the vault arm's
  read-everything strategy is O(vault size) per session. At a realistic
  1,000-note vault (~150K tokens) the sweep alone exceeds MemAi's entire
  nine-flow budget by ~20×; the REST search alternative is broken on this
  plugin version (above), and Obsidian's GUI search is not model-addressable
  at all. MemAi stays O(query): 73–2,326 tok per flow regardless of corpus
  size, with per-project stores keeping the working set small.
- **Authorship asymmetry, disclosed**: the vault's curation cost (authoring
  12 accurate notes) is not in the numbers — the same standing assumption
  every PKM workflow makes. MemAi's index cost is mechanical (0 model
  tokens, ~seconds) and content-complete by construction.

## Verdict

Different tools, different jobs. Obsidian is an excellent **human** knowledge
base; as an **agent's** project memory it is cheaper only while the vault is
small enough to read whole, only as complete as a human's foresight, only as
fresh as the last manual edit, and its REST search cannot be used by an
agent on current plugin versions. MemAi trades those small-vault savings for
completeness (9/9, including code bodies), automatic freshness, and O(query)
scale — the properties the live A/B rounds measured as the real cost
winners.

## Reproduce

`winget install Obsidian.Obsidian`; vault + plugin setup as above (Local
REST API v5.6.0, API-key auth, TLS on 27123); runner:
`.tmp/obsidian-flows.mjs` (list → read-all → fact checks → B7 PATCH);
MemAi arm: `BENCHMARK-0.16.0-graphify.md` armB numbers. Vault kept at
`D:/Projects/MemAi-obsidian-vault/`.
