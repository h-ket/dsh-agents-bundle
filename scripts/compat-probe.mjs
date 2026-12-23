import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProjectMetadata } from './project-metadata.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const expectedDsh = loadProjectMetadata(root).dshBaseline

function packageJsonAt(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function installedVersion(name) {
  const path = join(root, 'node_modules', ...name.split('/'), 'package.json')
  assert.ok(existsSync(path), `missing installed package ${name}; run pnpm install`)
  return packageJsonAt(path).version
}

function check(condition, message) {
  assert.ok(condition, message)
}

const versions = {
  'dsh-llm': installedVersion('@deepseek-ai/dsh-llm'),
  'dsh-agent': installedVersion('@deepseek-ai/dsh-agent'),
  'dsh-session': installedVersion('@deepseek-ai/dsh-session'),
  'cordis': installedVersion('@deepseek-ai/cordis'),
  'schemastery': installedVersion('@deepseek-ai/schemastery'),
  'acp-sdk': installedVersion('@agentclientprotocol/sdk'),
  'zod': installedVersion('zod'),
}
for (const name of ['dsh-llm', 'dsh-agent', 'dsh-session']) {
  assert.equal(versions[name], expectedDsh, `DSH dev/types package ${name} is ${versions[name]}, expected ${expectedDsh}`)
}
check(versions.cordis.startsWith('4.2.'), `cordis ${versions.cordis} is outside the tested 4.2.x line`)
check(versions.schemastery.startsWith('3.20.'), `schemastery ${versions.schemastery} is outside the tested 3.20.x line`)
const sdkParts = versions['acp-sdk'].split('.').map(Number)
check(sdkParts[0] === 2 && (sdkParts[1] ?? 0) >= 15,
  `@agentclientprotocol/sdk ${versions['acp-sdk']} is older than the tested 2.15 contract`)
check(versions.zod.startsWith('4.'), `zod ${versions.zod} is outside the tested 4.x line`)

const llm = await import('@deepseek-ai/dsh-llm')
check(typeof llm.LlmAdapter === 'function', 'DSH LLM adapter base class is missing')
check(typeof llm.LlmError === 'function' && typeof llm.LlmError.fromFailure === 'function',
  'DSH LlmError.fromFailure contract is missing')
const cordis = await import('@deepseek-ai/cordis')
check(typeof cordis.Context === 'function' && typeof cordis.Service === 'function',
  'Cordis Context/Service contract is missing')
const session = await import('@deepseek-ai/dsh-session')
check(typeof session.SessionId === 'function', 'DSH SessionId helper is missing')
const acp = await import('@agentclientprotocol/sdk')
check(typeof acp.agent === 'function' && typeof acp.methods === 'object',
  'ACP SDK agent/methods exports are missing')

let runtimeDsh
let runtimeChecks = 'not-requested'
const unverifiedSources = []
if (process.env.DSH_INSTALL_DIR && existsSync(join(process.env.DSH_INSTALL_DIR, 'package.json'))) {
  runtimeChecks = 'verified'
  try {
    runtimeDsh = packageJsonAt(join(process.env.DSH_INSTALL_DIR, 'package.json')).version
    check(runtimeDsh === expectedDsh, `installed DSH runtime is ${runtimeDsh}, expected ${expectedDsh}`)
    const base = dirname(process.env.DSH_INSTALL_DIR)
    const requireSource = (pkg, rel = 'src/index.ts') => {
      const file = join(base, pkg, rel)
      if (!existsSync(file)) {
        unverifiedSources.push(`${pkg}/${rel}`)
        return undefined
      }
      return readFileSync(file, 'utf8')
    }
    const toolSkill = requireSource('dsh-tool-skill')
    if (toolSkill !== undefined) {
      check(toolSkill.includes('excludedSkills') && toolSkill.includes('allowHostSwitch')
        && toolSkill.includes('ctx.skills.snapshot') && toolSkill.includes('isModelInvocable'),
      'installed dsh-tool-skill no longer matches the visibility contract this bridge mirrors')
    }
    const skill = requireSource('dsh-skill')
    if (skill !== undefined) {
      check(skill.includes('function isSkillName'),
        'installed dsh-skill no longer exposes isSkillName validation')
    }
    const credentials = requireSource('dsh-credentials')
    if (credentials !== undefined) {
      check(credentials.includes("super(ctx, 'credentials')") && credentials.includes('abstract resolve(ref: CredentialRef)'),
        'installed dsh-credentials no longer matches the per-spawn credential resolution contract')
    }
    const goals = requireSource('dsh-goal')
    if (goals !== undefined) {
      check(goals.includes("super(ctx, 'goals')") && /@Remote\('get'\)[\s\S]{0,120}get\(agent: Agent\)/.test(goals),
        'installed dsh-goal no longer exposes the read-only ctx.goals.get(agent) contract')
    }

    // R1/alpha.1 contracts: these are the rc.4 seams the delegation plugin and
    // its two Agent Presets depend on. A readable source tree that no longer
    // matches them must fail the probe rather than reporting a bare OK.
    const tools = requireSource('dsh-tools')
    if (tools !== undefined) {
      check(tools.includes('restrict(filter: ToolRestriction): () => void')
        && tools.includes('tools.restrict() requires a scoped context')
        && tools.includes('cannot name reserved PTC program entry'),
      'installed dsh-tools no longer exposes the scoped ctx.tools.restrict contract (DSH >=0.3.0-rc.4)')
    }
    const subagent = requireSource('dsh-subagent')
    if (subagent !== undefined) {
      check(subagent.includes('getProvider(name: string): SubagentProvider | undefined')
        && subagent.includes('startActivation(spec: SubagentActivationSpec)'),
      'installed dsh-subagent no longer exposes getProvider/startActivation (DSH >=0.3.0-rc.4)')
    }
    const presets = requireSource('dsh-agent-preset-registry')
    if (presets !== undefined) {
      check(presets.includes('mountPreset(') && presets.includes('createScope(') && presets.includes('bindScopeParent('),
        'installed dsh-agent-preset-registry no longer exposes the scoped preset mount contract')
    }
    const persona = requireSource('dsh-persona')
    if (persona !== undefined) {
      check(persona.includes('complete?: boolean') && persona.includes('suppressRuntimeContext()'),
        'installed dsh-persona no longer exposes complete/includeRuntimeContext prompt control')
    }
    const toolFs = requireSource('dsh-tool-fs')
    if (toolFs !== undefined) {
      check(toolFs.includes('readImage?: boolean') && toolFs.includes('applyPatch?: boolean')
        && toolFs.includes('write?: boolean') && toolFs.includes('edit?: boolean'),
      'installed dsh-tool-fs no longer exposes the readImage/write/edit/applyPatch configuration contract')
    }
    const toolFsSearch = requireSource('dsh-tool-fs-search')
    if (toolFsSearch !== undefined) {
      check(toolFsSearch.includes('sampleOverCapGlobResults'),
        'installed dsh-tool-fs-search no longer exposes sampleOverCapGlobResults')
    }
  } catch (error) {
    runtimeChecks = 'failed'
    console.error(`DSH runtime source checks: FAILED (${error instanceof Error ? error.message : String(error)})`)
    throw error
  }
  if (unverifiedSources.length > 0) {
    runtimeChecks = 'partial'
    console.warn(
      `DSH runtime source checks: PARTIAL (${unverifiedSources.length} expected source file(s) missing: `
      + `${unverifiedSources.join(', ')}; dev-package checks alone do not verify the installed runtime)`,
    )
  }
} else if (process.env.DSH_INSTALL_DIR) {
  runtimeChecks = 'skipped'
  console.warn(
    'DSH runtime source checks: SKIPPED (DSH_INSTALL_DIR is not readable by this Node runtime; '
    + 'run with the DSH application bundled Electron-as-Node to verify installed source features)',
  )
} else {
  console.warn(
    'DSH runtime source checks: NOT VERIFIED (DSH_INSTALL_DIR is unset; this probe checked only pinned dev packages, not the installed rc.4 runtime seams)',
  )
}

const resultLabel = runtimeChecks === 'verified'
  ? 'OK'
  : `OK (dev package pins only; runtime source checks=${runtimeChecks})`
console.log(`DSH compatibility probe: ${resultLabel}`)
console.log(JSON.stringify({
  expectedDsh,
  devPackages: versions,
  runtimeChecks,
  ...(unverifiedSources.length > 0 ? { unverifiedSources } : {}),
  installedDshRuntime: runtimeDsh ?? 'not detectable (set DSH_INSTALL_DIR to enforce runtime source checks)',
}, null, 2))
