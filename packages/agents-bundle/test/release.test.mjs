import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  stageLocalBundles,
  validateReleaseBundle,
  validateStagedRuntimeDependencies,
} from '../../../scripts/stage-local-bundle.mjs'
import {
  digestPath,
  verifyPackageBuildManifest,
  writePackageBuildManifest,
} from '../../../scripts/build-manifest.mjs'
import { loadProjectMetadata } from '../../../scripts/project-metadata.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const distRoot = join(root, 'dist')
const project = loadProjectMetadata(root)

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
    assert.equal(index.subBundles[0].version, project.version)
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
      'dsh-agent-delegation',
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
    const installedAcp = JSON.parse(readFileSync(join(bundleDir, 'node_modules', 'dsh-runtime-acp', 'package.json'), 'utf8'))
    assert.equal(installedAcp.dependencies.zod, undefined)
    assert.ok(existsSync(join(bundleDir, 'node_modules', '@agentclientprotocol', 'sdk', 'node_modules', 'zod', 'package.json')))
    const runtimePackages = [
      'dsh-agent-runtime', 'dsh-agent-tool-bridge', 'dsh-runtime-acp', 'dsh-runtime-llm',
      'dsh-agent-delegation', 'dsh-agent-catalog', 'dsh-agent-mode', 'dsh-agent-deveco',
    ]
    assert.ok(validateStagedRuntimeDependencies(bundleDir, runtimePackages).packagesChecked > runtimePackages.length)

    const locale = JSON.parse(readFileSync(join(bundleDir, 'locale', 'en.json'), 'utf8'))
    assert.match(locale.meta.description, /DevEco Code/)
    const bundledReadme = readFileSync(join(bundleDir, 'README.md'), 'utf8')
    assert.match(bundledReadme, /subbundles\.json/)
    assert.match(bundledReadme, new RegExp(project.version.replaceAll('.', '\\.')))
    assert.match(bundledReadme, /实验性 alpha|experimental alpha/i)
    assert.match(bundledReadme, /dsh-agent-delegation/)
    assert.doesNotMatch(bundledReadme, /密钥环境变量、图标和自定义 shell 类型尚未提供/)
    assert.deepEqual(validateReleaseBundle(bundleDir).subBundles, ['core', 'agent-deveco'])

    const installedCatalog = JSON.parse(readFileSync(join(bundleDir, 'node_modules', 'dsh-agent-catalog', 'package.json'), 'utf8'))
    assert.equal(installedCatalog.dependencies['dsh-agent-runtime'], 'file:../dsh-agent-runtime')
    assert.ok(existsSync(join(bundleDir, 'node_modules', 'dsh-agent-runtime', 'package.json')))
    const vendoredCatalog = JSON.parse(readFileSync(join(bundleDir, 'vendor', 'agent-catalog', 'package.json'), 'utf8'))
    assert.equal(vendoredCatalog.dependencies['dsh-agent-runtime'], '../runtime')
  })
})

test('staging rejects an outRoot outside the workspace dist boundary and leaves no temp directories', () => {
  assert.throws(
    () => stageLocalBundles({ mode: 'release', outRoot: join(root, 'outside-stage-test') }),
    /outRoot must stay inside the workspace dist directory/,
  )
  assert.equal(existsSync(join(root, 'outside-stage-test')), false)
  withOutputDirectory('.stage-clean-test-', (outRoot) => {
    const result = stageLocalBundles({ mode: 'release', outRoot })
    assert.equal(result.outputs.length, 1)
    const leftovers = readdirSync(outRoot).filter((name) => name.startsWith('.stage-') || name.includes('.previous-'))
    assert.deepEqual(leftovers, [])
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

test('build manifests detect content changes even when mtime is preserved', () => {
  withOutputDirectory('.manifest-test-', (outRoot) => {
    const packageDir = join(outRoot, 'package')
    mkdirSync(join(packageDir, 'src'), { recursive: true })
    mkdirSync(join(packageDir, 'dist'), { recursive: true })
    const input = join(packageDir, 'src', 'input.js')
    writeFileSync(input, 'export const value = 1\n')
    writeFileSync(join(packageDir, 'dist', 'index.js'), 'export const built = 1\n')
    const before = digestPath(packageDir, 'src')
    const mtime = statSync(input).mtime
    writePackageBuildManifest(packageDir, { inputs: ['src'], outputs: ['dist'] })
    verifyPackageBuildManifest(packageDir, { inputs: ['src'], outputs: ['dist'] })
    writeFileSync(input, 'export const value = 2\n')
    utimesSync(input, mtime, mtime)
    assert.equal(statSync(input).mtimeMs, mtime.getTime())
    assert.notEqual(digestPath(packageDir, 'src'), before)
    assert.throws(
      () => verifyPackageBuildManifest(packageDir, { inputs: ['src'], outputs: ['dist'] }),
      /inputs changed since last build/,
    )
  })
})

test('staged dependency closure rejects missing declared dependencies and required external peers', () => {
  const runtimePackages = [
    'dsh-agent-runtime', 'dsh-agent-tool-bridge', 'dsh-runtime-acp', 'dsh-runtime-llm',
    'dsh-agent-delegation', 'dsh-agent-catalog', 'dsh-agent-mode', 'dsh-agent-deveco',
  ]
  withOutputDirectory('.stage-closure-test-', (outRoot) => {
    const result = stageLocalBundles({ mode: 'release', outRoot })
    const bundleDir = result.outputs[0]
    const catalogPath = join(bundleDir, 'node_modules', 'dsh-agent-catalog', 'package.json')
    const original = readFileSync(catalogPath, 'utf8')
    const tampered = JSON.parse(original)
    tampered.dependencies['not-staged-dependency'] = '^1.0.0'
    writeFileSync(catalogPath, JSON.stringify(tampered))
    assert.throws(
      () => validateStagedRuntimeDependencies(bundleDir, runtimePackages),
      /dsh-agent-catalog requires not-staged-dependency/,
    )
    writeFileSync(catalogPath, original)

    const zodDir = join(bundleDir, 'node_modules', '@agentclientprotocol', 'sdk', 'node_modules', 'zod')
    rmSync(zodDir, { recursive: true, force: true })
    assert.throws(
      () => validateStagedRuntimeDependencies(bundleDir, runtimePackages),
      /@agentclientprotocol\/sdk requires zod/,
    )
  })
})
