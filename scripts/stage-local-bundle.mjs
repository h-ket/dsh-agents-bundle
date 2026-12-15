import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Build a local-install variant of dsh-agents-bundle. The source workspace
 * uses workspace:* links, which pnpm cannot resolve when a DSH profile adds
 * the bundle directory as a file dependency. This copies the built packages
 * into vendor/ and rewrites internal dependencies to relative file: paths.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outRoot = join(root, 'dist', 'local')
const bundleDir = join(outRoot, 'dsh-agents-bundle')
const vendorDir = join(bundleDir, 'vendor')
const packages = {
  'dsh-agent-runtime': 'runtime',
  'dsh-runtime-acp': 'runtime-acp',
  'dsh-runtime-llm': 'runtime-llm',
  'dsh-agent-deveco': 'agent-deveco',
  'dsh-agent-mode': 'agent-mode',
}

const buildless = new Set(['dsh-agent-mode'])

for (const [name, directory] of Object.entries(packages)) {
  if (buildless.has(name)) continue
  const entry = join(root, 'packages', directory, 'dist', 'index.js')
  if (!existsSync(entry)) {
    console.error(`Missing build output ${entry}; run "node scripts/workspace.mjs build" first.`)
    process.exit(1)
  }
}

rmSync(outRoot, { recursive: true, force: true })
mkdirSync(vendorDir, { recursive: true })

for (const [name, directory] of Object.entries(packages)) {
  const source = join(root, 'packages', directory)
  const destination = join(vendorDir, directory)
  mkdirSync(destination, { recursive: true })
  cpSync(join(source, 'package.json'), join(destination, 'package.json'))
  if (buildless.has(name)) {
    for (const file of ['index.js', 'client.js']) {
      if (existsSync(join(source, file))) cpSync(join(source, file), join(destination, file))
    }
  } else {
    cpSync(join(source, 'dist'), join(destination, 'dist'), { recursive: true })
  }
  if (existsSync(join(source, 'README.md'))) {
    cpSync(join(source, 'README.md'), join(destination, 'README.md'))
  }

  const manifest = JSON.parse(readFileSync(join(destination, 'package.json'), 'utf8'))
  for (const [dependency, specifier] of Object.entries(manifest.dependencies ?? {})) {
    if (typeof specifier === 'string' && specifier.startsWith('workspace:') && packages[dependency]) {
      manifest.dependencies[dependency] = `file:../${packages[dependency]}`
    }
  }
  delete manifest.devDependencies
  delete manifest.scripts
  writeFileSync(join(destination, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`vendored ${name} -> vendor/${directory}`)
}

// DSH binds a bundle patch row to the bundle directory and resolves that row
// again as an import of the bundle's own package.json. A local package-manager
// link does not install a linked package's dependencies, so make the bundle
// self-contained: the plugin packages must be physically reachable under this
// directory's own node_modules. DSH supplies the installation's @deepseek-ai
// packages to plugin imports; the ACP SDK is not part of that installation.
const modulesDir = join(bundleDir, 'node_modules')
for (const [name, directory] of Object.entries(packages)) {
  cpSync(join(vendorDir, directory), join(modulesDir, name), { recursive: true })
}
const acpSdk = join(root, 'node_modules', '@agentclientprotocol', 'sdk')
if (!existsSync(acpSdk)) {
  console.error(`Missing ${acpSdk}; run "pnpm install" first.`)
  process.exit(1)
}
cpSync(acpSdk, join(modulesDir, '@agentclientprotocol', 'sdk'), { recursive: true })
console.log('staged self-contained runtime packages under node_modules/')

const metaSource = join(root, 'packages', 'agents-bundle')
const metaManifest = JSON.parse(readFileSync(join(metaSource, 'package.json'), 'utf8'))
for (const [dependency, specifier] of Object.entries(metaManifest.dependencies ?? {})) {
  if (typeof specifier === 'string' && specifier.startsWith('workspace:') && packages[dependency]) {
    metaManifest.dependencies[dependency] = `file:./vendor/${packages[dependency]}`
  }
}
delete metaManifest.devDependencies
delete metaManifest.scripts
metaManifest.files = [...new Set([...(metaManifest.files ?? []), 'vendor'])]
writeFileSync(join(bundleDir, 'package.json'), `${JSON.stringify(metaManifest, null, 2)}\n`)
cpSync(join(metaSource, 'cordis.patch.yml'), join(bundleDir, 'cordis.patch.yml'))
cpSync(join(metaSource, 'locale'), join(bundleDir, 'locale'), { recursive: true })
if (existsSync(join(metaSource, 'README.md'))) {
  cpSync(join(metaSource, 'README.md'), join(bundleDir, 'README.md'))
}

console.log(`\nLocal install bundle: ${bundleDir}`)
console.log('Install it from DSH Plugins → Add plugin with this absolute directory.')
