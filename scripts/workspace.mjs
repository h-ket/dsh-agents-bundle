import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writePackageBuildManifest } from './build-manifest.mjs'
import { checkProjectMetadata } from './project-metadata.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc')
const buildOrder = ['runtime', 'agent-tool-bridge', 'runtime-acp', 'runtime-llm', 'agent-delegation', 'agent-catalog', 'agent-deveco', 'pack-harmonyos']
const testOnly = ['agents-bundle', 'agent-deveco-bundle', 'agent-mode']
const command = process.argv[2] ?? 'verify'

function run(args, cwd) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    stdio: 'inherit',
    windowsHide: true,
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

function build() {
  for (const packageName of buildOrder) {
    const cwd = join(root, 'packages', packageName)
    console.log(`\n[build] ${packageName}`)
    run([tsc, '-p', 'tsconfig.json'], cwd)
    writePackageBuildManifest(cwd, { inputs: ['src'], outputs: ['dist'] })
  }
  // The client package is intentionally buildless; record its content hashes
  // so staging can detect stale or edited-by-hand outputs without mtime checks.
  const buildless = join(root, 'packages', 'agent-mode')
  writePackageBuildManifest(buildless, {
    inputs: ['package.json', 'index.js', 'client.js'],
    outputs: ['index.js', 'client.js'],
  })
}

function typecheck() {
  for (const packageName of buildOrder) {
    const cwd = join(root, 'packages', packageName)
    console.log(`\n[typecheck] ${packageName}`)
    run([tsc, '-p', 'tsconfig.json', '--noEmit'], cwd)
  }
}

function test() {
  for (const packageName of [...buildOrder, ...testOnly]) {
    const cwd = join(root, 'packages', packageName)
    const testDir = join(cwd, 'test')
    if (!existsSync(testDir)) continue
    const files = readdirSync(testDir)
      .filter((file) => file.endsWith('.test.mjs'))
      .map((file) => join('test', file))
    if (files.length === 0) continue
    console.log(`\n[test] ${packageName}`)
    run(['--test', '--test-isolation=none', ...files], cwd)
  }
}

function compatProbe() {
  console.log('\n[compat] DSH packages, SDK contracts and runtime surface')
  run([join(root, 'scripts', 'compat-probe.mjs')], root)
}

function checkMetadata() {
  console.log('\n[metadata] version, engines, dependency pins and workspace exceptions')
  const result = checkProjectMetadata(root)
  if (!result.ok) {
    for (const error of result.errors) console.error(`metadata error: ${error}`)
    process.exit(1)
  }
  const { version, dshBaseline, manifests, releaseAgeEntries } = result.summary
  console.log(`metadata OK: ${manifests} manifests, version ${version}, DSH ${dshBaseline}, ${releaseAgeEntries} release-age exclusions`)
}

switch (command) {
  case 'build':
    build()
    break
  case 'typecheck':
    typecheck()
    break
  case 'test':
    test()
    break
  case 'verify':
    checkMetadata()
    compatProbe()
    build()
    test()
    break
  case 'compat':
    compatProbe()
    break
  case 'metadata':
    checkMetadata()
    break
  default:
    console.error(`unknown command: ${command}`)
    process.exit(2)
}
