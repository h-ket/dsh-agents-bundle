import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stageLocalBundles, validateReleaseBundle } from '../../../scripts/stage-local-bundle.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const distRoot = join(root, 'dist')

function withOutputDirectory(prefix, run) {
  mkdirSync(distRoot, { recursive: true })
  const outRoot = mkdtempSync(join(distRoot, prefix))
  try {
    return run(outRoot)
  } finally {
    rmSync(outRoot, { recursive: true, force: true })
  }
}

test('release staging composes one bundle with explicit sub-bundle boundaries', () => {
  withOutputDirectory('.stage-release-test-', (outRoot) => {
    const result = stageLocalBundles({ mode: 'release', outRoot })
    assert.equal(result.mode, 'release')
    assert.equal(result.outputs.length, 1)
    const bundleDir = result.outputs[0]
    assert.equal(bundleDir, join(outRoot, 'dsh-agents-bundle'))
    assert.equal(existsSync(join(outRoot, 'dsh-agent-deveco-bundle')), false)

    const manifest = JSON.parse(readFileSync(join(bundleDir, 'package.json'), 'utf8'))
    assert.deepEqual(manifest.dsh.bundle.patch, [
      './subbundles/core/cordis.patch.yml',
      './subbundles/agent-deveco/cordis.patch.yml',
    ])
    assert.equal(manifest.dependencies['dsh-agent-deveco'], 'file:./vendor/agent-deveco')
    assert.ok(manifest.files.includes('subbundles'))
    assert.equal(manifest.exports['./subbundles/*'], './subbundles/*')

    const index = JSON.parse(readFileSync(join(bundleDir, 'subbundles.json'), 'utf8'))
    assert.deepEqual(index.subBundles.map((entry) => entry.id), ['core', 'agent-deveco'])
    assert.equal(index.subBundles[0].version, '0.1.5')
    assert.deepEqual(index.subBundles[1].packages, ['dsh-agent-deveco'])
    const coreSubBundle = JSON.parse(readFileSync(join(bundleDir, 'subbundles', 'core', 'bundle.json'), 'utf8'))
    assert.equal(coreSubBundle.id, 'core')
    assert.equal(coreSubBundle.sourceBundle, 'dsh-agents-bundle')
    assert.equal(coreSubBundle.patch, 'cordis.patch.yml')
    assert.deepEqual(coreSubBundle.packages, [
      'dsh-agent-runtime',
      'dsh-agent-tool-bridge',
      'dsh-runtime-acp',
      'dsh-runtime-llm',
      'dsh-agent-catalog',
      'dsh-agent-mode',
    ])

    const corePatch = readFileSync(join(bundleDir, 'subbundles', 'core', 'cordis.patch.yml'), 'utf8')
    assert.match(corePatch, /name:\s*dsh-agent-catalog/)
    assert.doesNotMatch(corePatch, /name:\s*dsh-agent-deveco/)
    const devecoPatch = readFileSync(join(bundleDir, 'subbundles', 'agent-deveco', 'cordis.patch.yml'), 'utf8')
    assert.match(devecoPatch, /name:\s*dsh-agent-deveco/)

    assert.ok(existsSync(join(bundleDir, 'node_modules', 'dsh-agent-deveco', 'package.json')))
    assert.ok(existsSync(join(bundleDir, 'node_modules', 'dsh-agent-catalog', 'package.json')))
    assert.equal(existsSync(join(bundleDir, 'node_modules', 'dsh-agent-deveco-bundle')), false)
    assert.ok(existsSync(join(bundleDir, 'node_modules', '@agentclientprotocol', 'sdk')))

    const locale = JSON.parse(readFileSync(join(bundleDir, 'locale', 'en.json'), 'utf8'))
    assert.match(locale.meta.description, /DevEco Code/)
    assert.match(readFileSync(join(bundleDir, 'README.md'), 'utf8'), /subbundles\.json/)
    assert.deepEqual(validateReleaseBundle(bundleDir).subBundles, ['core', 'agent-deveco'])
  })
})

test('split staging keeps independent development bundles', () => {
  withOutputDirectory('.stage-split-test-', (outRoot) => {
    const result = stageLocalBundles({ mode: 'split', outRoot })
    assert.equal(result.mode, 'split')
    assert.deepEqual(result.outputs.map((path) => basename(path)), [
      'dsh-agents-bundle',
      'dsh-agent-deveco-bundle',
    ])

    const coreDir = join(outRoot, 'dsh-agents-bundle')
    const devecoDir = join(outRoot, 'dsh-agent-deveco-bundle')
    const core = JSON.parse(readFileSync(join(coreDir, 'package.json'), 'utf8'))
    assert.equal(core.dsh.bundle.patch, './cordis.patch.yml')
    assert.equal(core.dependencies['dsh-agent-deveco'], undefined)
    assert.equal(existsSync(join(coreDir, 'subbundles.json')), false)
    assert.equal(existsSync(join(coreDir, 'node_modules', 'dsh-agent-catalog')), true)
    assert.equal(existsSync(join(coreDir, 'node_modules', 'dsh-agent-deveco')), false)

    const deveco = JSON.parse(readFileSync(join(devecoDir, 'package.json'), 'utf8'))
    assert.equal(deveco.dsh.bundle.patch, './cordis.patch.yml')
    assert.equal(deveco.dependencies['dsh-agent-deveco'], 'file:./vendor/agent-deveco')
    assert.equal(existsSync(join(devecoDir, 'node_modules', 'dsh-agent-deveco')), true)
  })
})
