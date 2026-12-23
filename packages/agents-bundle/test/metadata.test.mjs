import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  checkProjectMetadata,
  loadProjectMetadata,
  parseDshBaseline,
} from '../../../scripts/project-metadata.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))

test('repository metadata is consistent across root and all 12 manifests', () => {
  const metadata = loadProjectMetadata(root)
  const result = checkProjectMetadata(root)
  assert.equal(result.ok, true, result.errors.join('\n'))
  assert.equal(result.summary.manifests, 12)
  assert.equal(result.summary.version, metadata.version)
  assert.equal(result.summary.dshBaseline, parseDshBaseline(metadata.engines.dsh))
  assert.ok(result.summary.releaseAgeEntries > 0)
  for (const { manifest } of metadata.manifests) {
    assert.equal(manifest.version, metadata.version)
    assert.equal(manifest.engines?.dsh, metadata.engines.dsh)
    assert.equal(manifest.engines?.node, metadata.engines.node)
  }
})

test('metadata gate reports version, engines, DSH pins and workspace exclusion drift', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'dsh-metadata-gate-'))
  try {
    mkdirSync(join(fixture, 'packages', 'good'), { recursive: true })
    writeFileSync(join(fixture, 'package.json'), JSON.stringify({
      name: 'fixture', version: '1.2.3-alpha.1',
      engines: { node: '>=24.0.0', dsh: '>=0.3.0-rc.4 <0.4.0-0' },
    }))
    writeFileSync(join(fixture, 'pnpm-workspace.yaml'), [
      'minimumReleaseAgeExclude:',
      "  - '@deepseek-ai/dsh-tools@0.3.0-rc.4'",
      '',
    ].join('\n'))
    writeFileSync(join(fixture, 'packages', 'good', 'package.json'), JSON.stringify({
      name: 'good', version: '1.2.3-alpha.1',
      engines: { node: '>=24.0.0', dsh: '>=0.3.0-rc.4 <0.4.0-0' },
      devDependencies: { '@deepseek-ai/dsh-tools': '0.3.0-rc.4' },
    }))
    const baseline = checkProjectMetadata(fixture)
    assert.equal(baseline.ok, true, baseline.errors.join('\n'))

    mkdirSync(join(fixture, 'packages', 'drifted'), { recursive: true })
    writeFileSync(join(fixture, 'packages', 'drifted', 'package.json'), JSON.stringify({
      name: 'drifted', version: '1.2.2',
      engines: { node: '>=22.0.0', dsh: '>=0.3.0-rc.1 <0.4.0-0' },
      devDependencies: { '@deepseek-ai/dsh-agent': '0.3.0-rc.3' },
    }))
    writeFileSync(join(fixture, 'pnpm-workspace.yaml'), "minimumReleaseAgeExclude:\n  - '@deepseek-ai/dsh-tools@0.3.0-rc.3'\n")
    const result = checkProjectMetadata(fixture)
    assert.equal(result.ok, false)
    const errors = result.errors.join('\n')
    assert.match(errors, /packages\/drifted\/package\.json: version/)
    assert.match(errors, /packages\/drifted\/package\.json: engines\.dsh/)
    assert.match(errors, /packages\/drifted\/package\.json: engines\.node/)
    assert.match(errors, /devDependency @deepseek-ai\/dsh-agent/)
    assert.match(errors, /pnpm-workspace\.yaml: @deepseek-ai\/dsh-tools pinned to 0\.3\.0-rc\.3/)
  } finally {
    rmSync(fixture, { recursive: true, force: true })
  }
  assert.throws(() => parseDshBaseline('^0.3.0'), /engines\.dsh must have the form/)
})
