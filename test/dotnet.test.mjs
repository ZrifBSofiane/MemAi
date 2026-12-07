// .NET coverage tests: solution/project metadata files (.sln/.csproj) index,
// C# symbol extraction covers namespaces, modifier-less methods, constructors,
// properties, consts and fields, and the card speaks dotnet.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/test-helpers.mjs'
import { langOf, extractSymbols, SOURCE_LANGS } from '../src/extract.mjs'
import { MemoryStore } from '../src/store.mjs'
import { MemoryPages } from '../src/page.mjs'

const cleanup = []
test.after(() => { for (const d of cleanup) { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* windows */ } } })

test('langOf maps .NET solution/project extensions', () => {
  assert.equal(langOf('MyApp.sln'), 'sln')
  assert.equal(langOf('src/App/App.csproj'), 'xml')
  assert.equal(langOf('src/App/App.props'), 'xml')
  assert.equal(langOf('src/App/Build.targets'), 'xml')
  assert.equal(langOf('src/App/web.config'), 'xml')
  assert.equal(langOf('src/App/Pages/Index.razor'), 'cs')
  assert.equal(langOf('src/App/Pages/Index.cshtml'), 'cs')
})

test('sln Project lines become project symbols', () => {
  const sln = [
    'Microsoft Visual Studio Solution File, Format Version 12.00',
    'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "WindowingPrototype", "src\\WindowingPrototype\\WindowingPrototype.csproj", "{A1B2C3D4-0000-0000-0000-000000000000}"',
    'EndProject',
    'Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "Solution Items", "Solution Items", "{B4C5D6E7-0000-0000-0000-000000000001}"',
    'EndProject',
  ].join('\n')
  const syms = extractSymbols(sln, 'sln').symbols
  const names = syms.map((s) => s.name)
  assert.ok(names.includes('WindowingPrototype'), `expected project symbol WindowingPrototype, got: ${names}`)
  assert.equal(syms.find((s) => s.name === 'WindowingPrototype').kind, 'project')
})

test('csproj key properties become config symbols', () => {
  const csproj = [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '  <PropertyGroup>',
    '    <TargetFramework>net8.0</TargetFramework>',
    '    <RootNamespace>MyApp.WindowingPrototype</RootNamespace>',
    '  </PropertyGroup>',
    '</Project>',
  ].join('\n')
  const syms = extractSymbols(csproj, 'xml').symbols
  const names = syms.map((s) => s.name)
  assert.ok(names.includes('RootNamespace'), `expected config symbol RootNamespace, got: ${names}`)
  assert.ok(names.includes('TargetFramework'), `expected config symbol TargetFramework, got: ${names}`)
  assert.ok(!names.includes('Project'), 'Project element itself must not be a symbol')
})

test('C# extraction covers namespaces, modifier-less methods, constructors, properties, consts, fields', () => {
  const cs = [
    'namespace MyApp.WindowingPrototype;',
    '',
    'public class WindowingPrototype',
    '{',
    '    public const int MaxWindows = 16;',
    '    private readonly IntPtr _handle;',
    '    public string Title { get; set; }',
    '    static void Main(string[] args) { }',
    '    public WindowingPrototype() { }',
    '    public void Attach(IntPtr handle) { }',
    '}',
  ].join('\n')
  const syms = extractSymbols(cs, 'cs').symbols
  for (const [name, kind] of [
    ['MyApp.WindowingPrototype', 'namespace'],
    ['WindowingPrototype', 'class'],
    ['MaxWindows', 'const'],
    ['_handle', 'field'],
    ['Title', 'prop'],
    ['Main', 'method'],
    ['Attach', 'method'],
  ]) {
    assert.ok(syms.some((s) => s.name === name && s.kind === kind), `expected symbol ${name} (${kind}), got: ${syms.map((s) => `${s.name}:${s.kind}`)}`)
  }
})

async function dotnetFixture() {
  const root = tempDir()
  cleanup.push(root)
  fs.mkdirSync(path.join(root, 'src', 'WindowingPrototype'), { recursive: true })
  fs.writeFileSync(path.join(root, 'WindowingPrototype.sln'), [
    'Microsoft Visual Studio Solution File, Format Version 12.00',
    'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "WindowingPrototype", "src\\WindowingPrototype\\WindowingPrototype.csproj", "{A1B2C3D4-0000-0000-0000-000000000000}"',
    'EndProject',
  ].join('\n'))
  fs.writeFileSync(path.join(root, 'src', 'WindowingPrototype', 'WindowingPrototype.csproj'), [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '  <PropertyGroup>',
    '    <TargetFramework>net8.0</TargetFramework>',
    '    <RootNamespace>MyApp.WindowingPrototype</RootNamespace>',
    '  </PropertyGroup>',
    '</Project>',
  ].join('\n'))
  fs.writeFileSync(path.join(root, 'src', 'WindowingPrototype', 'WindowManager.cs'), [
    'namespace MyApp.WindowingPrototype;',
    '',
    'public class WindowingPrototype',
    '{',
    '    public string Title { get; set; }',
    '    static void Main(string[] args) { }',
    '    public void Attach(IntPtr handle) { }',
    '}',
  ].join('\n'))
  const store = new MemoryStore({ dbPath: path.join(root, '.memai', 'mem.db'), root })
  store.setMeta('root', root)
  const pages = new MemoryPages({ store, root })
  await pages.index({ maxFiles: 100 })
  return { root, store, pages }
}

test('solution and project files enter the store', async () => {
  const { store } = await dotnetFixture()
  try {
    const paths = store.allFiles().map((r) => r.path)
    assert.ok(paths.includes('WindowingPrototype.sln'), `sln missing from store: ${paths}`)
    assert.ok(paths.includes('src/WindowingPrototype/WindowingPrototype.csproj'), `csproj missing from store: ${paths}`)
    assert.equal(paths.length, 3, `expected all 3 files indexed, got: ${paths}`)
  } finally { store.close() }
})

test('query for the project name reaches the .sln without auto-rg', async () => {
  const { store, pages } = await dotnetFixture()
  try {
    const r = pages.query('WindowingPrototype', { k: 5 })
    assert.ok(r.hits.some((h) => h.path === 'WindowingPrototype.sln'), `expected an index (not rg) hit for the sln:\n${r.text}`)
    assert.ok(!String(r.rgNote ?? '').includes('auto-rg'), `index hits should suppress auto-rg:\n${r.text}`)
  } finally { store.close() }
})

test('card names the solution and speaks dotnet', async () => {
  const { store, pages } = await dotnetFixture()
  try {
    const card = pages.card().text
    assert.match(card, /WindowingPrototype/, `card must name the solution:\n${card}`)
    assert.match(card, /dotnet build/, `card must carry the dotnet build command:\n${card}`)
    assert.match(card, /dotnet test/, `card must carry the dotnet test command:\n${card}`)
  } finally { store.close() }
})

test('razor files extract C# symbols', () => {
  const razor = [
    '@page "/counter"',
    '<h1>Counter</h1>',
    '@code {',
    '    private int currentCount = 0;',
    '    private void IncrementCount() {',
    '        currentCount++;',
    '    }',
    '}',
  ].join('\n')
  const syms = extractSymbols(razor, 'cs').symbols
  assert.ok(syms.some((s) => s.name === 'IncrementCount' && s.kind === 'method'), `expected IncrementCount method, got: ${syms.map((s) => s.name)}`)
})

test('new .NET languages keep map-page priority below source langs', () => {
  assert.equal(SOURCE_LANGS.has('sln'), false)
  assert.equal(SOURCE_LANGS.has('xml'), false)
  assert.equal(SOURCE_LANGS.has('cs'), true)
})
