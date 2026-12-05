// Stop-hook checkpoint: the session-end checkpoint is recorded by a Stop hook
// where the host supports one (zcode, claude), so the model never spends a
// full-context request on `memai checkpoint`. The hook stays silent, never
// fails, and works on the same agent resolution as the CLI (`--agent` >
// MEMAI_AGENT > anon).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { SELF, tempDir, makeCorpus, indexPath, runNode } from '../scripts/test-helpers.mjs'
import { configSnippets } from '../src/init.mjs'
import { instructionBlock } from '../src/init.mjs'

const cleanup = []
test.after(() => {
  for (const dir of cleanup) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* Windows may hold the db briefly */ }
  }
})

test('hook stop records the checkpoint silently; diff --last resumes from it', async () => {
  const dir = tempDir()
  cleanup.push(dir)
  const root = path.join(dir, 'project')
  fs.mkdirSync(root, { recursive: true })
  makeCorpus(root)
  await indexPath(root)
  const stop = await runNode([SELF.bin, 'hook', 'stop', '--root', root], { cwd: root })
  assert.equal(stop.code, 0, stop.stderr)
  assert.equal(stop.stdout.trim(), '', 'the hook must stay silent on stdout')
  const diff = await runNode([SELF.bin, 'diff', '--last', '--agent', 'anon', '--json', '--root', root], { cwd: root })
  assert.equal(diff.code, 0, diff.stderr)
  const parsed = JSON.parse(diff.stdout.trim())
  assert.equal(parsed.ok, true, `diff --last must find the checkpoint: ${parsed.error}`)
})

test('hook stop auto-assembles the handoff pack with zero model calls', async () => {
  const dir = tempDir()
  cleanup.push(dir)
  const root = path.join(dir, 'project')
  fs.mkdirSync(root, { recursive: true })
  makeCorpus(root)
  await indexPath(root)
  const stop = await runNode([SELF.bin, 'hook', 'stop', '--root', root], { cwd: root })
  assert.equal(stop.code, 0, stop.stderr)
  const handoffPath = path.join(root, '.memai', 'handoff.md')
  assert.ok(fs.existsSync(handoffPath), 'the handoff pack must be written at session end')
  const text = fs.readFileSync(handoffPath, 'utf8')
  assert.match(text, /handoff pack/, 'the file is the handoff pack, not a log')
  assert.match(text, /resume with: diff --since/, 'the pack carries the resume footer')
  const diff = await runNode([SELF.bin, 'diff', '--last', '--agent', 'anon', '--json', '--root', root], { cwd: root })
  const parsed = JSON.parse(diff.stdout.trim())
  assert.ok(parsed.ok && text.includes(String(parsed.to).slice(0, 12)), `pack footer must match the checkpoint version: ${parsed.to}`)
})

test('MEMAI_AGENT names the checkpoint the hook records', async () => {
  const dir = tempDir()
  cleanup.push(dir)
  const root = path.join(dir, 'project')
  fs.mkdirSync(root, { recursive: true })
  makeCorpus(root)
  await indexPath(root)
  const stop = await runNode([SELF.bin, 'hook', 'stop', '--root', root], { cwd: root, env: { MEMAI_AGENT: 'reviewer' } })
  assert.equal(stop.code, 0, stop.stderr)
  const diff = await runNode([SELF.bin, 'diff', '--last', '--agent', 'reviewer', '--json', '--root', root], { cwd: root })
  const parsed = JSON.parse(diff.stdout.trim())
  assert.equal(parsed.ok, true, `checkpoint must be under the env agent: ${parsed.error}`)
})

test('hook stop is a silent no-op where there is no store', async () => {
  const dir = tempDir()
  cleanup.push(dir)
  const root = path.join(dir, 'project')
  fs.mkdirSync(root, { recursive: true })
  const stop = await runNode([SELF.bin, 'hook', 'stop', '--root', root], { cwd: root })
  assert.equal(stop.code, 0, 'a store-less project must never fail a session end')
  assert.equal(stop.stdout.trim(), '')
  assert.ok(!fs.existsSync(path.join(root, '.memai')), 'no store, no handoff file either')
})

test('zcode and claude config snippets wire the Stop event to hook stop', () => {
  const root = path.join(tempDir(), 'snip')
  cleanup.push(path.dirname(root))
  const snippets = configSnippets({ root })
  const zcode = JSON.parse(snippets['zcode-config.json'])
  const stopEntry = zcode.hooks.events.Stop
  assert.ok(Array.isArray(stopEntry) && stopEntry.length >= 1, 'zcode snippet must carry a Stop event')
  const flat = JSON.stringify(stopEntry)
  assert.match(flat, /hook/, 'stop event must invoke the memai CLI')
  assert.match(flat, /'stop'|"stop"|stop/, 'the hook subcommand must be stop')

  const claude = JSON.parse(snippets['claude-settings-hooks.json'])
  assert.ok(Array.isArray(claude.hooks.Stop) && claude.hooks.Stop.length >= 1, 'claude snippet must carry Stop')
  assert.match(JSON.stringify(claude.hooks.Stop), /hook stop/)
})

test('instructionBlock: hook-capable agents get the automatic checkpoint wording', () => {
  const hooked = instructionBlock({ agents: ['zcode'] })
  assert.match(hooked, /Stop hook/, 'hook-capable agents must be told the checkpoint is automatic')
  assert.match(hooked, /checkpoint/, 'the fallback must still be named')
  assert.ok(!hooked.includes('(local, 0 model tokens)'), 'the free-call label must be gone from agent instructions')
  assert.ok(!hooked.includes('0 model tokens'), 'no zero-cost label on a call the model could issue')
  assert.ok(!hooked.includes('MCP: server'), 'the block must not announce an MCP server (none is global since 0.14)')
  assert.match(hooked, /the `memai` CLI/, 'the block leads with the CLI')
  assert.match(hooked, /tool is `mem`/, 'the MCP tool name survives, conditioned on per-host registration')
  const claudeBlock = instructionBlock({ agents: ['claude'] })
  assert.match(claudeBlock, /mcp__memai__mem/, 'the Claude block carries the full tool name')
  const manual = instructionBlock({ agents: ['codex'] })
  assert.match(manual, /memai checkpoint/, 'agents without hooks keep the manual checkpoint instruction')
  assert.ok(!manual.includes('0 model tokens'), 'the label is gone for non-hook agents too')
})
