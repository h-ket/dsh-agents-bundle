import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { verifyPackageBuildManifest } from './build-manifest.mjs'

/**
 * Build local-install variants of the DSH Agents bundles. The source
 * workspace uses workspace:* links, which pnpm cannot resolve when a DSH
 * profile adds a bundle directory as a file dependency. This copies the
 * selected built packages into each bundle's vendor/ and node_modules/ and
 * rewrites internal dependencies to relative file: paths.
 *
 * The default release mode composes the development bundles into one DSH
 * bundle with explicit sub-bundles. Development can use --split to keep the
 * source bundles independently installable.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const defaultOutRoot = join(root, 'dist', 'local')
const packages = {
  'dsh-agent-runtime': 'runtime',
  'dsh-agent-tool-bridge': 'agent-tool-bridge',
  'dsh-runtime-acp': 'runtime-acp',
  'dsh-runtime-llm': 'runtime-llm',
  'dsh-agent-delegation': 'agent-delegation',
  'dsh-agent-catalog': 'agent-catalog',
  'dsh-agent-deveco': 'agent-deveco',
  'dsh-agent-mode': 'agent-mode',
}

const buildless = new Set(['dsh-agent-mode'])

/**
 * Packages supplied by the DSH installation rather than the bundle. Any new
 * non-workspace dependency must either be added to the staging copy logic or
 * explicitly added here; validateStagedRuntimeDependencies enforces that.
 */
const HOST_PROVIDED_DEPENDENCIES = new Set(['@deepseek-ai/schemastery'])

/**
 * Core sub-bundle packages: shared runtime registry, ACP backend, LLM bridge,
 * Agent catalog, and Agent UI. The release bundle contains no second copy.
 */
const coreVendorPackages = [
  'dsh-agent-runtime',
  'dsh-agent-tool-bridge',
  'dsh-runtime-acp',
  'dsh-runtime-llm',
  'dsh-agent-delegation',
  'dsh-agent-catalog',
  'dsh-agent-mode',
]

/**
 * Split development bundle vendor set. Its copy of the shared packages makes
 * the optional local package self-contained for resolution; the running
 * catalog service comes from the core bundle.
 */
const devecoVendorPackages = [
  ...coreVendorPackages,
  'dsh-agent-deveco',
]

const devBundles = [
  {
    metaDir: 'agents-bundle',
    output: 'dsh-agents-bundle',
    vendorPackages: coreVendorPackages,
  },
  {
    metaDir: 'agent-deveco-bundle',
    output: 'dsh-agent-deveco-bundle',
    vendorPackages: devecoVendorPackages,
  },
]

/**
 * Release composition. Each entry keeps its own patch file under
 * subbundles/<id>/ and its own manifest with version, source bundle, and
 * owned packages. The top-level package applies the patches in this order.
 */
const releaseSubBundles = [
  {
    id: 'core',
    name: 'DSH Agents core',
    description: 'Shared runtime registry, Agent catalog, ACP backend, and Agent UI.',
    sourceDir: 'agents-bundle',
    packages: coreVendorPackages,
  },
  {
    id: 'agent-deveco',
    name: 'DevEco Code agent',
    description: 'DevEco Code ACP Agent definition.',
    sourceDir: 'agent-deveco-bundle',
    packages: ['dsh-agent-deveco'],
  },
]

function buildOutput(name) {
  const directory = packages[name]
  return join(root, 'packages', directory, 'dist', 'index.js')
}

function validateBuildOutputs() {
  const missing = Object.keys(packages).filter((name) =>
    !buildless.has(name) && !existsSync(buildOutput(name)))
  if (missing.length > 0) {
    throw new Error(
      `Missing build outputs for ${missing.join(', ')}; run "node scripts/workspace.mjs build" first.`,
    )
  }
  for (const name of Object.keys(packages)) {
    const source = join(root, 'packages', packages[name])
    try {
      if (buildless.has(name)) {
        verifyPackageBuildManifest(source, {
          inputs: ['package.json', 'index.js', 'client.js'],
          outputs: ['index.js', 'client.js'],
        })
      } else {
        verifyPackageBuildManifest(source, { inputs: ['src'], outputs: ['dist'] })
      }
    } catch (error) {
      throw new Error(`Build output validation failed for ${name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function readSourceManifest(metaDir) {
  return readJson(join(root, 'packages', metaDir, 'package.json'))
}

function rewriteVendorDependency(specifier, packageName, vendorPackages, base) {
  if (specifier.startsWith('workspace:')) {
    if (!vendorPackages.includes(packageName) || packages[packageName] === undefined) {
      throw new Error(`${packageName} is required but is not in the bundle vendor set`)
    }
    return `${base}${packages[packageName]}`
  }
  return specifier
}

function vendorOne(name, vendorDir, vendorPackages) {
  const directory = packages[name]
  const source = join(root, 'packages', directory)
  const destination = join(vendorDir, directory)
  mkdirSync(destination, { recursive: true })
  cpSync(join(source, 'package.json'), join(destination, 'package.json'))
  if (buildless.has(name)) {
    for (const file of ['index.js', 'client.js']) {
      cpSync(join(source, file), join(destination, file))
    }
  } else {
    cpSync(join(source, 'dist'), join(destination, 'dist'), { recursive: true })
  }
  if (existsSync(join(source, 'README.md'))) {
    cpSync(join(source, 'README.md'), join(destination, 'README.md'))
  }

  const manifest = readJson(join(destination, 'package.json'))
  for (const [dependency, specifier] of Object.entries(manifest.dependencies ?? {})) {
    if (typeof specifier === 'string' && specifier.startsWith('workspace:')) {
      manifest.dependencies[dependency] = rewriteVendorDependency(
        specifier, dependency, vendorPackages, '../',
      )
    }
  }
  delete manifest.devDependencies
  delete manifest.scripts
  writeJson(join(destination, 'package.json'), manifest)
}

function stageRuntimePackages(bundleDir, vendorPackages) {
  const vendorDir = join(bundleDir, 'vendor')
  mkdirSync(vendorDir, { recursive: true })
  for (const name of vendorPackages) {
    vendorOne(name, vendorDir, vendorPackages)
    console.log(`vendored ${name} -> ${bundleDir.split(/[\\/]/).pop()}/vendor/${packages[name]}`)
  }

  // DSH binds a bundle patch row to the bundle directory and resolves that row
  // again as an import of the bundle's own package.json. Local package links
  // do not install the linked package's dependencies, so make each bundle
  // self-contained: plugin packages must be physically reachable under this
  // directory's own node_modules. DSH supplies installation @deepseek-ai
  // packages; the ACP SDK is not part of that installation.
  const modulesDir = join(bundleDir, 'node_modules')
  for (const name of vendorPackages) {
    const target = join(modulesDir, name)
    cpSync(join(vendorDir, packages[name]), target, { recursive: true })
    // The vendor/ copy keeps relative links for its flattened directory layout
    // (../runtime). Under node_modules every bundled package is addressed by
    // its package name, so rewrite those links to file:../<package-name>.
    const manifest = readJson(join(target, 'package.json'))
    for (const [dependency, specifier] of Object.entries(manifest.dependencies ?? {})) {
      if (vendorPackages.includes(dependency)
        && (typeof specifier !== 'string' || !specifier.startsWith('workspace:'))) {
        manifest.dependencies[dependency] = `file:../${dependency}`
      }
    }
    writeJson(join(target, 'package.json'), manifest)
  }
  if (vendorPackages.includes('dsh-runtime-acp')) {
    const acpSdk = join(root, 'node_modules', '@agentclientprotocol', 'sdk')
    if (!existsSync(acpSdk)) {
      throw new Error(`Missing ${acpSdk}; run "pnpm install" first.`)
    }
    cpSync(acpSdk, join(modulesDir, '@agentclientprotocol', 'sdk'), { recursive: true })
  }
  validateStagedRuntimeDependencies(bundleDir, vendorPackages)
  console.log(`staged self-contained runtime packages under ${bundleDir.split(/[\\/]/).pop()}/node_modules/`)
}

function findStagedDependency(packageDir, dependency, bundleDir) {
  const parts = dependency.split('/')
  let current = packageDir
  for (;;) {
    const candidate = join(current, 'node_modules', ...parts)
    if (existsSync(join(candidate, 'package.json'))) return candidate
    if (current === bundleDir) return undefined
    const parent = dirname(current)
    const rel = relative(bundleDir, parent)
    if (parent === current || rel.startsWith('..') || isAbsolute(rel)) return undefined
    current = parent
  }
}

/**
 * Verify that every staged workspace package's declared runtime dependencies
 * are physically present in the staged node_modules tree (or explicitly
 * host-provided), including external packages' non-optional peers.
 */
export function validateStagedRuntimeDependencies(bundleDir, vendorPackages) {
  const modulesDir = join(bundleDir, 'node_modules')
  const visited = new Set()
  const visit = (packageDir, requiredBy) => {
    const manifestPath = join(packageDir, 'package.json')
    if (!existsSync(manifestPath)) {
      throw new Error(`staged dependency closure: missing package manifest at ${manifestPath} (required by ${requiredBy})`)
    }
    if (visited.has(packageDir)) return
    visited.add(packageDir)
    const manifest = readJson(manifestPath)
    const packageName = typeof manifest.name === 'string' ? manifest.name : '<unnamed>'
    const isBundledWorkspacePackage = Object.prototype.hasOwnProperty.call(packages, packageName)
    const dependencies = manifest.dependencies ?? {}
    const edges = Object.entries(dependencies)
    if (!isBundledWorkspacePackage) {
      for (const [dependency, range] of Object.entries(manifest.peerDependencies ?? {})) {
        if (manifest.peerDependenciesMeta?.[dependency]?.optional === true) continue
        if (dependencies[dependency] !== undefined) continue
        edges.push([dependency, range])
      }
    }
    for (const [dependency] of edges) {
      if (Object.prototype.hasOwnProperty.call(packages, dependency)) {
        if (!vendorPackages.includes(dependency)) {
          throw new Error(`staged dependency closure: ${packageName} requires ${dependency}, which is not in the bundle vendor set`)
        }
        const target = join(modulesDir, ...dependency.split('/'))
        if (!existsSync(join(target, 'package.json'))) {
          throw new Error(`staged dependency closure: ${packageName} requires workspace package ${dependency}, which is missing from node_modules`)
        }
        visit(target, packageName)
        continue
      }
      if (HOST_PROVIDED_DEPENDENCIES.has(dependency)) continue
      const target = findStagedDependency(packageDir, dependency, bundleDir)
      if (target === undefined) {
        throw new Error(`staged dependency closure: ${packageName} requires ${dependency}, but it is neither staged nor host-provided`)
      }
      visit(target, packageName)
    }
  }
  for (const name of vendorPackages) {
    const target = join(modulesDir, ...name.split('/'))
    if (!existsSync(join(target, 'package.json'))) {
      throw new Error(`staged dependency closure: vendored workspace package ${name} is missing from node_modules`)
    }
    visit(target, 'bundle vendor set')
  }
  return { packagesChecked: visited.size }
}

function stageDevBundle(spec, outRoot) {
  const bundleDir = join(outRoot, spec.output)
  stageRuntimePackages(bundleDir, spec.vendorPackages)

  const metaSource = join(root, 'packages', spec.metaDir)
  const metaManifest = readSourceManifest(spec.metaDir)
  for (const [dependency, specifier] of Object.entries(metaManifest.dependencies ?? {})) {
    if (typeof specifier === 'string' && specifier.startsWith('workspace:')) {
      metaManifest.dependencies[dependency] = rewriteVendorDependency(
        specifier, dependency, spec.vendorPackages, 'file:./vendor/',
      )
    }
  }
  delete metaManifest.devDependencies
  delete metaManifest.scripts
  metaManifest.files = [...new Set([...(metaManifest.files ?? []), 'vendor'])]
  writeJson(join(bundleDir, 'package.json'), metaManifest)
  cpSync(join(metaSource, 'cordis.patch.yml'), join(bundleDir, 'cordis.patch.yml'))
  cpSync(join(metaSource, 'locale'), join(bundleDir, 'locale'), { recursive: true })
  if (existsSync(join(metaSource, 'README.md'))) {
    cpSync(join(metaSource, 'README.md'), join(bundleDir, 'README.md'))
  }
  return bundleDir
}

function patchRowIds(text) {
  return [...text.matchAll(/^\s*-\s*id:\s*([A-Za-z0-9._-]+)\s*$/gm)].map((match) => match[1])
}

function stageReleaseBundle(outRoot) {
  const bundleDir = join(outRoot, 'dsh-agents-bundle')
  const vendorPackages = [...coreVendorPackages, 'dsh-agent-deveco']
  stageRuntimePackages(bundleDir, vendorPackages)

  const observedSubBundles = []
  const seenIds = new Set()
  const seenRows = new Map()
  for (const spec of releaseSubBundles) {
    if (seenIds.has(spec.id)) throw new Error(`duplicate release sub-bundle id ${spec.id}`)
    seenIds.add(spec.id)
    const source = join(root, 'packages', spec.sourceDir)
    const sourceManifest = readSourceManifest(spec.sourceDir)
    const subDir = join(bundleDir, 'subbundles', spec.id)
    mkdirSync(subDir, { recursive: true })

    const patchSource = join(source, 'cordis.patch.yml')
    const patchDestination = join(subDir, 'cordis.patch.yml')
    cpSync(patchSource, patchDestination)
    for (const rowId of patchRowIds(readFileSync(patchDestination, 'utf8'))) {
      if (seenRows.has(rowId)) {
        throw new Error(`patch row ${rowId} appears in both ${seenRows.get(rowId)} and ${spec.id}`)
      }
      seenRows.set(rowId, spec.id)
    }
    for (const packageName of spec.packages) {
      if (!vendorPackages.includes(packageName) || !existsSync(join(bundleDir, 'node_modules', packageName))) {
        throw new Error(`sub-bundle ${spec.id} names package ${packageName} that is not staged in node_modules`)
      }
    }

    writeJson(join(subDir, 'bundle.json'), {
      schema: 1,
      id: spec.id,
      name: spec.name,
      description: spec.description,
      version: sourceManifest.version,
      sourceBundle: sourceManifest.name,
      patch: 'cordis.patch.yml',
      packages: spec.packages,
    })
    observedSubBundles.push({
      id: spec.id,
      name: spec.name,
      version: sourceManifest.version,
      manifest: `subbundles/${spec.id}/bundle.json`,
      patch: `subbundles/${spec.id}/cordis.patch.yml`,
      packages: spec.packages,
    })
  }

  writeJson(join(bundleDir, 'subbundles.json'), {
    schema: 1,
    subBundles: observedSubBundles,
  })

  const coreManifest = readSourceManifest('agents-bundle')
  const devBundleManifest = readSourceManifest('agent-deveco-bundle')
  const mergedManifest = { ...coreManifest }
  mergedManifest.dsh = {
    ...(coreManifest.dsh ?? {}),
    bundle: {
      ...(coreManifest.dsh?.bundle ?? {}),
      patch: observedSubBundles.map((entry) => `./${entry.patch}`),
    },
  }
  mergedManifest.files = [
    'subbundles',
    'subbundles.json',
    'locale/*.json',
    'README.md',
    'vendor',
  ]
  mergedManifest.exports = {
    './package.json': './package.json',
    './locale/*.json': './locale/*.json',
    './subbundles.json': './subbundles.json',
    './subbundles/*': './subbundles/*',
  }
  const mergedDependencies = {
    ...(coreManifest.dependencies ?? {}),
    ...(devBundleManifest.dependencies ?? {}),
  }
  for (const [dependency, specifier] of Object.entries(mergedDependencies)) {
    if (typeof specifier === 'string' && specifier.startsWith('workspace:')) {
      mergedDependencies[dependency] = rewriteVendorDependency(
        specifier, dependency, vendorPackages, 'file:./vendor/',
      )
    }
  }
  mergedManifest.dependencies = mergedDependencies
  delete mergedManifest.devDependencies
  delete mergedManifest.scripts

  const releaseSource = join(root, 'packages', 'agents-bundle', 'release')
  const releaseLocale = join(releaseSource, 'locale')
  if (!existsSync(join(releaseLocale, 'en.json'))) {
    throw new Error(`Missing release locale metadata at ${join(releaseLocale, 'en.json')}`)
  }
  mergedManifest.description = readJson(join(releaseLocale, 'en.json')).meta.description
  writeJson(join(bundleDir, 'package.json'), mergedManifest)
  cpSync(releaseLocale, join(bundleDir, 'locale'), { recursive: true })
  const releaseReadme = join(releaseSource, 'README.md')
  if (existsSync(releaseReadme)) cpSync(releaseReadme, join(bundleDir, 'README.md'))
  else if (existsSync(join(root, 'packages', 'agents-bundle', 'README.md'))) {
    cpSync(join(root, 'packages', 'agents-bundle', 'README.md'), join(bundleDir, 'README.md'))
  }
  return bundleDir
}

/** Validate the composed release bundle's explicit sub-bundle index and patches. */
export function validateReleaseBundle(bundleDir) {
  const manifest = readJson(join(bundleDir, 'package.json'))
  const patches = manifest.dsh?.bundle?.patch
  if (!Array.isArray(patches) || patches.length === 0) {
    throw new Error('release bundle dsh.bundle.patch must be a non-empty file list')
  }
  const index = readJson(join(bundleDir, 'subbundles.json'))
  if (index.schema !== 1 || !Array.isArray(index.subBundles)) {
    throw new Error('subbundles.json must contain schema 1 and a subBundles list')
  }
  if (patches.length !== index.subBundles.length) {
    throw new Error('release dsh.bundle.patch and subbundles.json disagree on sub-bundle count')
  }
  const seenIds = new Set()
  const seenRows = new Set()
  for (const entry of index.subBundles) {
    if (seenIds.has(entry.id)) throw new Error(`duplicate sub-bundle id ${entry.id}`)
    seenIds.add(entry.id)
    const expectedPatch = `./${entry.patch}`
    if (!patches.includes(expectedPatch)) {
      throw new Error(`dsh.bundle.patch does not reference ${expectedPatch}`)
    }
    const patchFile = join(bundleDir, entry.patch)
    const manifestFile = join(bundleDir, entry.manifest)
    const subPatch = join(bundleDir, 'subbundles', entry.id, 'cordis.patch.yml')
    if (!existsSync(patchFile) || !existsSync(manifestFile) || patchFile !== subPatch) {
      throw new Error(`sub-bundle ${entry.id} is missing its patch or manifest`)
    }
    const subManifest = readJson(manifestFile)
    if (subManifest.id !== entry.id || subManifest.version !== entry.version) {
      throw new Error(`sub-bundle ${entry.id} manifest disagrees with subbundles.json`)
    }
    for (const rowId of patchRowIds(readFileSync(patchFile, 'utf8'))) {
      if (seenRows.has(rowId)) throw new Error(`duplicate patch row ${rowId}`)
      seenRows.add(rowId)
    }
    for (const packageName of entry.packages ?? []) {
      if (!existsSync(join(bundleDir, 'node_modules', packageName, 'package.json'))) {
        throw new Error(`sub-bundle ${entry.id} package ${packageName} is missing from node_modules`)
      }
    }
  }
  return { subBundles: index.subBundles.map((entry) => entry.id), patches }
}

/**
 * Stage local install artifacts.
 * @param {{ mode?: 'release' | 'split', outRoot?: string }} options
 */
export function stageLocalBundles({ mode = 'release', outRoot = defaultOutRoot } = {}) {
  if (mode !== 'release' && mode !== 'split') {
    throw new Error(`unknown staging mode ${JSON.stringify(mode)}`)
  }
  const distRoot = join(root, 'dist')
  const resolvedOutRoot = resolve(outRoot)
  const relativeOut = relative(distRoot, resolvedOutRoot)
  if (relativeOut.startsWith(`..${sep}`) || relativeOut === '..' || isAbsolute(relativeOut)) {
    throw new Error(`outRoot must stay inside the workspace dist directory (${distRoot})`)
  }
  if (resolvedOutRoot === root) {
    throw new Error('outRoot must not replace the workspace itself')
  }
  validateBuildOutputs()
  mkdirSync(resolvedOutRoot, { recursive: true })
  const tempRoot = mkdtempSync(join(resolvedOutRoot, '.stage-'))
  const outputs = []
  try {
    if (mode === 'release') {
      const stagedBundle = stageReleaseBundle(tempRoot)
      validateReleaseBundle(stagedBundle)
      const finalBundle = join(resolvedOutRoot, 'dsh-agents-bundle')
      replaceStagedDirectory(stagedBundle, finalBundle)
      rmSync(join(resolvedOutRoot, 'dsh-agent-deveco-bundle'), { recursive: true, force: true })
      outputs.push(finalBundle)
    } else {
      const staged = devBundles.map((spec) => ({
        spec,
        dir: stageDevBundle(spec, tempRoot),
      }))
      for (const { spec, dir } of staged) {
        const finalDir = join(resolvedOutRoot, spec.output)
        replaceStagedDirectory(dir, finalDir)
        outputs.push(finalDir)
      }
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
  return { mode, outputs }
}

function replaceStagedDirectory(stagedDir, finalDir) {
  const backupDir = `${finalDir}.previous-${process.pid}-${Date.now()}`
  let movedPrevious = false
  if (existsSync(finalDir)) {
    renameSync(finalDir, backupDir)
    movedPrevious = true
  }
  try {
    renameSync(stagedDir, finalDir)
  } catch (error) {
    if (movedPrevious) {
      try {
        renameSync(backupDir, finalDir)
      } catch {
        // Preserve the original staging error; the backup path remains visible.
      }
    }
    throw error
  }
  if (movedPrevious) rmSync(backupDir, { recursive: true, force: true })
}

function parseArgs(argv) {
  let mode = 'release'
  for (const arg of argv) {
    if (arg === '--split' || arg === '--mode=split' || arg === '--dev') {
      mode = 'split'
    } else if (arg === '--release' || arg === '--mode=release') {
      mode = 'release'
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/stage-local-bundle.mjs [--release | --split]')
      console.log('  --release  compose one dsh-agents-bundle with sub-bundles (default)')
      console.log('  --split    build independent development bundles')
      process.exit(0)
    } else {
      throw new Error(`unknown argument ${JSON.stringify(arg)}; use --release or --split`)
    }
  }
  return mode
}

function main() {
  try {
    const mode = parseArgs(process.argv.slice(2))
    const result = stageLocalBundles({ mode })
    for (const output of result.outputs) {
      console.log(`\nLocal install bundle: ${output}`)
      console.log('Install it from DSH Plugins → Add plugin with this absolute directory.')
    }
    if (mode === 'release') {
      console.log('Sub-bundles: core, agent-deveco (in subbundles.json)')
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}

const invokedPath = process.argv[1] === undefined
  ? undefined
  : pathToFileURL(resolve(process.argv[1])).href
if (invokedPath === import.meta.url) main()
