import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const expectedDsh = '0.3.0-rc.3'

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
if (process.env.DSH_INSTALL_DIR && existsSync(join(process.env.DSH_INSTALL_DIR, 'package.json'))) {
  runtimeChecks = 'verified'
  runtimeDsh = packageJsonAt(join(process.env.DSH_INSTALL_DIR, 'package.json')).version
  check(runtimeDsh === expectedDsh, `installed DSH runtime is ${runtimeDsh}, expected ${expectedDsh}`)
  const base = dirname(process.env.DSH_INSTALL_DIR)
  const toolSkill = join(base, 'dsh-tool-skill', 'src', 'index.ts')
  if (existsSync(toolSkill)) {
    const source = readFileSync(toolSkill, 'utf8')
    check(source.includes('excludedSkills') && source.includes('allowHostSwitch')
      && source.includes('ctx.skills.snapshot') && source.includes('isModelInvocable'),
    'installed dsh-tool-skill no longer matches the visibility contract this bridge mirrors')
  }
  const skill = join(base, 'dsh-skill', 'src', 'index.ts')
  if (existsSync(skill)) {
    check(readFileSync(skill, 'utf8').includes('function isSkillName'),
      'installed dsh-skill no longer exposes isSkillName validation')
  }
  const credentials = join(base, 'dsh-credentials', 'src', 'index.ts')
  if (existsSync(credentials)) {
    const source = readFileSync(credentials, 'utf8')
    check(source.includes("super(ctx, 'credentials')") && source.includes('abstract resolve(ref: CredentialRef)'),
      'installed dsh-credentials no longer matches the per-spawn credential resolution contract')
  }
  const goals = join(base, 'dsh-goal', 'src', 'index.ts')
  if (existsSync(goals)) {
    const source = readFileSync(goals, 'utf8')
    check(source.includes("super(ctx, 'goals')") && /@Remote\('get'\)[\s\S]{0,120}get\(agent: Agent\)/.test(source),
      'installed dsh-goal no longer exposes the read-only ctx.goals.get(agent) contract')
  }
} else if (process.env.DSH_INSTALL_DIR) {
  runtimeChecks = 'skipped'
  console.warn(
    'DSH runtime source checks: SKIPPED (DSH_INSTALL_DIR is not readable by this Node runtime; '
    + 'run with the DSH application bundled Electron-as-Node to verify installed source features)',
  )
}

console.log('DSH compatibility probe: OK')
console.log(JSON.stringify({
  expectedDsh,
  devPackages: versions,
  runtimeChecks,
  installedDshRuntime: runtimeDsh ?? 'not detectable (set DSH_INSTALL_DIR to enforce runtime source checks)',
}, null, 2))
