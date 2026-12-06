# MemAi — GitHub Copilot adapter

> **Install today:** `memai-cli` is not on npm yet — the `npx -y -p memai-cli …` commands
> below go live at the first publish. Until then, install from the repo
> (`npm i -g github:ZrifBSofiane/MemAi`, or clone and run `node bin/memai.mjs …`)
> and substitute `memai` for the npx prefix.

GitHub Copilot reaches MemAi through three surfaces; use any subset.

## Instructions (the paging rules)

- **Copilot coding agent** reads **`AGENTS.md`** at the repo root (supported
  since August 2025) — `memai init --agent all` maintains the guarded
  `<!-- memai:start -->` block there, so the coding agent gets the paging
  rules with no extra file.
- **Copilot Chat (VS Code)** reads `.github/copilot-instructions.md` (repo)
  and user/organization custom instructions — `memai init --agent copilot`
  writes the same block to `.github/copilot-instructions.md`.

Both files carry the same contract: prefer `memai query`/`memai fault` over
reading whole files, resume with `memai diff`, and end sessions with
`memai checkpoint` + `memai pack handoff`.

## MCP

- **VS Code / Copilot Chat**: `.vscode/mcp.json` with a **`servers`** key:

```json
{
  "servers": {
    "memai": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "-p", "memai-cli", "memai-mcp"]
    }
  }
}
```

- **Copilot CLI**: `mcp-config.json` with an **`mcpServers`** key (note the
  different top-level key vs VS Code):

```json
{
  "mcpServers": {
    "memai": {
      "command": "npx",
      "args": ["-y", "-p", "memai-cli", "memai-mcp"]
    }
  }
}
```

The generated per-checkout forms (absolute `node`/`bin` paths, offline-safe)
are `.memai/configs/copilot-vscode-mcp.json` and
`.memai/configs/copilot-cli-mcp-config.json`.

## Copilot coding agent (repository MCP)

Two paths, both ending at the same stdio command:

- **Documented**: repo **Settings → Copilot → MCP** — add
  `npx -y -p memai-cli memai-mcp` as a stdio server. It runs on GitHub's
  runners, so it resolves once `memai-cli` is published to npm.
- **Committed form (community-documented)**: commit
  **`.github/copilot-mcp.json`** — the agent reads MCP servers from it with
  the same `{"servers": {…}}` shape VS Code uses:

```json
{
  "servers": {
    "memai": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "-p", "memai-cli", "memai-mcp"]
    }
  }
}
```

  Being committed, it is shareable across the repo's contributors and the
  agent's runners; use repository secrets for any credentials instead of
  hardcoding them. Naming varies across Copilot versions — verify the path
  your build expects (the settings-UI path is the documented fallback).
  Until `memai-cli` is published, the coding agent still gets the paging
  rules from `AGENTS.md` and can run the CLI if your workflow provisions it
  on the runner.

## No hooks — session end is a manual step

Copilot has no SessionStart/Stop hook mechanism, so:

- the **card** arrives through the MCP server instructions or the
  instructions file above (no hook injection);
- the **session-end economy** (checkpoint + `.memai/handoff.md`) stays
  manual: the agent runs `memai checkpoint` / `memai pack handoff` when it
  finishes, and the next session resumes with `memai diff --last`. The
  instruction block says exactly this.

## Verify

- VS Code: the MemAi tool appears in Copilot Chat's tool list
  (`#memai` / tool picker shows `memai_*` tools); `MemAi (MCP Server)`
  under the MCP panel.
- Copilot CLI: `memai` appears in its MCP tool list.
- Coding agent: assigned tasks that touch the repo answer from
  `memai query`/`memai fault` per `AGENTS.md` (check the session log for
  the tool calls).
