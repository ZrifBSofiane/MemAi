// CLI output format: text is the default (it is what the model ingests; the
// JSON envelope measured 1.1-3.1x larger in the byte probe), `--json` opts
// back into the machine envelope, and `--text` stays accepted for
// compatibility with existing scripts and task prompts.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { SELF, tempDir, makeCorpus, indexPath, runNode } from '../scripts/test-helpers.mjs'
import { render } from '../src/mem-cli.mjs'

test('render: text is the default when the command has a text payload', () => {
  const out = render({ ok: true, tokens: 9, text: '# hello\nworld' }, {})
  assert.match(out, /^# tokens: 9\n/)
  assert.ok(!out.trimStart().startsWith('{'), 'default must not be the JSON envelope')
})

test('render: --json returns the machine envelope even when text exists', () => {
  const r = { ok: true, tokens: 9, text: '# hello' }
  const out = render(r, { json: true })
  const parsed = JSON.parse(out)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.text, '# hello')
  assert.equal(parsed.tokens, 9)
})

test('render: no text payload falls back to JSON in both modes', () => {
  const r = { ok: true, cmd: 'index', readFiles: 3 }
  assert.match(render(r, {}), /^\{/)
  assert.match(render(r, { json: true }), /^\{/)
})

async function indexedRoot() {
  const dir = tempDir()
  const root = path.join(dir, 'project')
  fs.mkdirSync(root, { recursive: true })
  makeCorpus(root)
  await indexPath(root)
  return root
}

test('CLI: fault defaults to text output', async () => {
  const root = await indexedRoot()
  const res = await runNode([SELF.bin, 'fault', 'verifyToken', '--root', root], { cwd: root })
  assert.equal(res.code, 0, res.stderr)
  assert.match(res.stdout, /^# tokens: /)
  assert.match(res.stdout, /\(complete\)/)
  assert.ok(!res.stdout.trimStart().startsWith('{'))
  fs.rmSync(path.dirname(root), { recursive: true, force: true })
})

test('CLI: --json still emits the envelope, --text stays accepted', async () => {
  const root = await indexedRoot()
  const j = await runNode([SELF.bin, 'fault', 'verifyToken', '--json', '--root', root], { cwd: root })
  assert.equal(j.code, 0, j.stderr)
  const parsed = JSON.parse(j.stdout.trim())
  assert.equal(parsed.ok, true)
  assert.equal(parsed.symbol, 'verifyToken')
  const t = await runNode([SELF.bin, 'fault', 'verifyToken', '--text', '--root', root], { cwd: root })
  assert.equal(t.code, 0, t.stderr)
  assert.match(t.stdout, /^# tokens: /)
  fs.rmSync(path.dirname(root), { recursive: true, force: true })
})
