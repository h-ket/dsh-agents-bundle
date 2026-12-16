import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const patch = readFileSync(new URL('cordis.patch.yml', root), 'utf8')

test('declares an optional Deveco agent package without bundling the core catalog', () => {
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.deepEqual(manifest.dependencies, { 'dsh-agent-deveco': 'workspace:*' })
  assert.match(patch, /name:\s*dsh-agent-deveco/)
  assert.doesNotMatch(patch, /name:\s*dsh-agent-catalog/)
})

test('ships display metadata for English and Chinese', () => {
  for (const locale of ['en', 'zh']) {
    const data = JSON.parse(readFileSync(new URL(`locale/${locale}.json`, root), 'utf8'))
    assert.ok(data.meta?.title)
    assert.ok(data.meta?.description)
  }
})
