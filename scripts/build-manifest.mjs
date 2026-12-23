import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

const MANIFEST_NAME = '.build-manifest.json'

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Content digest for a file or directory tree. Relative POSIX paths, file
 * bytes, and symlink targets contribute; directory mtimes never do. This makes
 * staging freshness checks independent of filesystem clock resolution and
 * locale-dependent sorting.
 */
export function digestPath(baseDir, relativePath, excludeName = MANIFEST_NAME) {
  const hash = createHash('sha256')
  const start = join(baseDir, relativePath)
  if (!existsSync(start)) return 'missing'
  const visit = (absolutePath, displayPath) => {
    const stat = lstatSync(absolutePath)
    if (stat.isSymbolicLink()) {
      hash.update('L\0')
      hash.update(displayPath, 'utf8')
      hash.update('\0')
      hash.update(readlinkSync(absolutePath), 'utf8')
      hash.update('\0')
      return
    }
    if (stat.isDirectory()) {
      hash.update('D\0')
      hash.update(displayPath, 'utf8')
      hash.update('\0')
      const names = readdirSync(absolutePath).filter((name) => name !== excludeName).sort(compare)
      for (const name of names) {
        visit(join(absolutePath, name), displayPath === '' ? name : `${displayPath}/${name}`)
      }
      return
    }
    if (!stat.isFile()) return
    hash.update('F\0')
    hash.update(displayPath, 'utf8')
    hash.update('\0')
    hash.update(readFileSync(absolutePath))
    hash.update('\0')
  }
  visit(start, relativePath.split(sep).join('/'))
  return hash.digest('hex')
}

function snapshot(packageDir, paths) {
  return Object.fromEntries(paths.map((path) => [path, digestPath(packageDir, path)]))
}

/** Write a content manifest after a build; stored under dist/ so it is ignored by git. */
export function writePackageBuildManifest(packageDir, { inputs, outputs }) {
  const manifestPath = join(packageDir, 'dist', MANIFEST_NAME)
  mkdirSync(dirname(manifestPath), { recursive: true })
  writeFileSync(manifestPath, `${JSON.stringify({
    schema: 1,
    inputs: snapshot(packageDir, inputs),
    outputs: snapshot(packageDir, outputs),
  }, null, 2)}\n`)
}

/** Verify built files against their recorded content manifest (never mtimes). */
export function verifyPackageBuildManifest(packageDir, { inputs, outputs }) {
  const manifestPath = join(packageDir, 'dist', MANIFEST_NAME)
  if (!existsSync(manifestPath)) {
    throw new Error(`missing build manifest at ${relative(process.cwd(), manifestPath)}; run "node scripts/workspace.mjs build" first`)
  }
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch {
    throw new Error(`unreadable build manifest at ${relative(process.cwd(), manifestPath)}; rerun the build`)
  }
  if (manifest?.schema !== 1) throw new Error(`unsupported build manifest schema for ${packageDir}`)
  const currentInputs = snapshot(packageDir, inputs)
  const currentOutputs = snapshot(packageDir, outputs)
  if (JSON.stringify(manifest.inputs) !== JSON.stringify(currentInputs)) {
    throw new Error(`build inputs changed since last build for ${packageDir}; rerun "node scripts/workspace.mjs build"`)
  }
  if (JSON.stringify(manifest.outputs) !== JSON.stringify(currentOutputs)) {
    throw new Error(`build outputs changed or are stale for ${packageDir}; rerun "node scripts/workspace.mjs build"`)
  }
  if (Object.values(currentOutputs).some((value) => value === 'missing')) {
    throw new Error(`missing build output for ${packageDir}; rerun "node scripts/workspace.mjs build"`)
  }
}
