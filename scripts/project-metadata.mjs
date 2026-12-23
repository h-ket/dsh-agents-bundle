import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const DSH_RANGE = /^>=(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s+<(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** Derive the tested DSH version from the root engine range (single source). */
export function parseDshBaseline(range) {
  const match = typeof range === 'string' ? DSH_RANGE.exec(range) : null
  if (match === null) {
    throw new Error(`root engines.dsh must have the form ">=X <Y"; got ${JSON.stringify(range)}`)
  }
  return match[1]
}

/** Read root package.json and all workspace package manifests under packages/. */
export function loadProjectMetadata(root = defaultRoot) {
  const rootManifest = readJson(join(root, 'package.json'))
  if (typeof rootManifest.version !== 'string' || !SEMVER.test(rootManifest.version)) {
    throw new Error(`root package.json version is not SemVer: ${JSON.stringify(rootManifest.version)}`)
  }
  if (typeof rootManifest.engines?.dsh !== 'string') {
    throw new Error('root package.json must declare engines.dsh')
  }
  if (typeof rootManifest.engines?.node !== 'string') {
    throw new Error('root package.json must declare engines.node')
  }
  const manifests = [{ relativePath: 'package.json', manifest: rootManifest }]
  const packagesDir = join(root, 'packages')
  if (existsSync(packagesDir)) {
    for (const entry of readdirSync(packagesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue
      const manifestPath = join(packagesDir, entry.name, 'package.json')
      if (existsSync(manifestPath)) {
        manifests.push({
          relativePath: `packages/${entry.name}/package.json`,
          manifest: readJson(manifestPath),
        })
      }
    }
  }
  return {
    root,
    version: rootManifest.version,
    engines: { node: rootManifest.engines.node, dsh: rootManifest.engines.dsh },
    dshBaseline: parseDshBaseline(rootManifest.engines.dsh),
    manifests,
    rootManifest,
  }
}

/**
 * Gate root/workspace version, engines, DSH dev dependency pins and pnpm
 * release-age exceptions against root package.json. Pure read-only check.
 */
export function checkProjectMetadata(root = defaultRoot) {
  const errors = []
  let metadata
  try {
    metadata = loadProjectMetadata(root)
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : String(error)], metadata: undefined }
  }
  const { version, engines, dshBaseline, manifests } = metadata
  if (manifests.length < 2) errors.push('workspace has no packages/* manifests')
  for (const { relativePath, manifest } of manifests) {
    if (manifest.version !== version) {
      errors.push(`${relativePath}: version ${JSON.stringify(manifest.version)} != root ${version}`)
    }
    if (manifest.engines?.dsh !== engines.dsh) {
      errors.push(`${relativePath}: engines.dsh ${JSON.stringify(manifest.engines?.dsh)} != root ${JSON.stringify(engines.dsh)}`)
    }
    if (manifest.engines?.node !== engines.node) {
      errors.push(`${relativePath}: engines.node ${JSON.stringify(manifest.engines?.node)} != root ${JSON.stringify(engines.node)}`)
    }
    for (const [name, spec] of Object.entries(manifest.devDependencies ?? {})) {
      if (name.startsWith('@deepseek-ai/dsh-') && spec !== dshBaseline) {
        errors.push(`${relativePath}: devDependency ${name} ${JSON.stringify(spec)} != tested ${dshBaseline}`)
      }
    }
  }
  const pnpmWorkspacePath = join(root, 'pnpm-workspace.yaml')
  if (!existsSync(pnpmWorkspacePath)) {
    errors.push('pnpm-workspace.yaml is missing')
  } else {
    const entries = []
    for (const line of readFileSync(pnpmWorkspacePath, 'utf8').split(/\r?\n/)) {
      const match = /^\s*-\s+['"]?(@deepseek-ai\/[^@'"]+)@([^'"]+)['"]?\s*$/.exec(line)
      if (match !== null) entries.push({ name: match[1], version: match[2].trim() })
    }
    if (entries.length === 0) errors.push('pnpm-workspace.yaml has no pinned @deepseek-ai release-age exclusions')
    for (const entry of entries) {
      if (entry.version !== dshBaseline) {
        errors.push(`pnpm-workspace.yaml: ${entry.name} pinned to ${entry.version}, expected ${dshBaseline}`)
      }
    }
    metadata.releaseAgeEntries = entries.length
  }
  return {
    ok: errors.length === 0,
    errors,
    metadata,
    summary: {
      version,
      dshBaseline,
      engines: { ...engines },
      manifests: manifests.length,
      releaseAgeEntries: metadata.releaseAgeEntries ?? 0,
    },
  }
}

const invokedPath = process.argv[1] === undefined
  ? undefined
  : pathToFileURL(resolve(process.argv[1])).href
if (invokedPath === import.meta.url) {
  const result = checkProjectMetadata(defaultRoot)
  if (!result.ok) {
    for (const error of result.errors) console.error(`metadata error: ${error}`)
    process.exitCode = 1
  } else {
    console.log(JSON.stringify(result.summary, null, 2))
  }
}
