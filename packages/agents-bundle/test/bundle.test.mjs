import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const patch = readFileSync(new URL('cordis.patch.yml', root), 'utf8')

test('declares a bundle patch and lists its plugin packages as dependencies', () => {
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(manifest.dependencies['dsh-agent-catalog'], 'workspace:*')
  assert.equal(manifest.dependencies['dsh-agent-runtime'], 'workspace:*')
  assert.equal(manifest.dependencies['dsh-agent-mode'], 'workspace:*')
  assert.match(patch, /name:\s*dsh-agent-runtime/)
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
