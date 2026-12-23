import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const patch = readFileSync(new URL('cordis.patch.yml', root), 'utf8')

test('declares a bundle patch and lists its plugin packages as dependencies', () => {
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(manifest.dependencies['dsh-agent-catalog'], 'workspace:*')
  assert.equal(manifest.dependencies['dsh-agent-delegation'], 'workspace:*')
  assert.equal(manifest.dependencies['dsh-agent-runtime'], 'workspace:*')
  assert.equal(manifest.dependencies['dsh-agent-mode'], 'workspace:*')
  assert.match(patch, /name:\s*dsh-agent-runtime/)
  assert.match(patch, /name:\s*dsh-agent-delegation/)
  assert.match(patch, /name:\s*dsh-agent-catalog/)
  assert.match(patch, /name:\s*dsh-agent-mode/)
  assert.doesNotMatch(patch, /name:\s*dsh-agent-deveco/)
})

test('ships display metadata for English and Chinese', () => {
  for (const locale of ['en', 'zh']) {
    const data = JSON.parse(
      readFileSync(new URL(`locale/${locale}.json`, root), 'utf8'),
    )
    assert.ok(data.meta?.title)
    assert.ok(data.meta?.description)
  }
})

test('declares minimal experimental read-only worker presets without write or shell capabilities', () => {
  const readonlyStart = patch.indexOf('    - id: preset-agents-readonly-review')
  const specStart = patch.indexOf('    - id: preset-agents-spec-consistency')
  assert.ok(readonlyStart >= 0, 'read-only preset row must exist')
  assert.ok(specStart > readonlyStart, 'spec preset row must follow the read-only preset row')
  const readonly = patch.slice(readonlyStart, specStart)
  const spec = patch.slice(specStart)

  for (const block of [readonly, spec]) {
    assert.match(block, /name:\s*'@deepseek-ai\/dsh-agent-preset'/)
    assert.match(block, /complete:\s*true/)
    assert.match(block, /includeRuntimeContext:\s*false/)
    assert.doesNotMatch(block, /toolFilter/)
    assert.match(block, /name:\s*dsh-agent-delegation/)
  }

  assert.match(readonly, /id:\s*agents-readonly-review/)
  assert.match(readonly, /@deepseek-ai\/dsh-tool-fs\b/)
  assert.match(readonly, /read:\s*true/)
  assert.match(readonly, /readImage:\s*false/)
  assert.match(readonly, /write:\s*false/)
  assert.match(readonly, /edit:\s*false/)
  assert.match(readonly, /applyPatch:\s*false/)
  assert.match(readonly, /@deepseek-ai\/dsh-tool-fs-search/)
  assert.match(readonly, /sampleOverCapGlobResults:\s*false/)
  assert.match(readonly, /presetToolFilter:\s*\n\s*allow:\s*\n\s*- read\n\s*- glob\n\s*- grep/)
  assert.doesNotMatch(readonly, /write:\s*true|edit:\s*true|applyPatch:\s*true/)
  for (const forbidden of ['tool-bash', 'tool-pwsh', 'tool-subagent', 'tool-workflow', 'tool-skill']) {
    assert.doesNotMatch(readonly, new RegExp(forbidden))
    assert.doesNotMatch(spec, new RegExp(forbidden))
  }

  assert.match(spec, /id:\s*agents-spec-consistency/)
  assert.doesNotMatch(spec, /@deepseek-ai\/dsh-tool-/)
  assert.match(spec, /@deepseek-ai\/dsh-persona/)
  assert.match(spec, /presetToolFilter:\s*\n\s*allow:\s*\[\]/)
})
