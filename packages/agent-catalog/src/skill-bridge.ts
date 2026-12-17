import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { RuntimeMcpServer } from 'dsh-agent-runtime'
import {
  startSkillsMcpServer,
  type SkillBridgeBackend,
  type SkillBridgeDefinition,
  type SkillBridgeSummary,
  type SkillsMcpServerOptions,
} from 'dsh-agent-tool-bridge'
import { resolveDshCwd } from './dsh-context.js'
import type { AgentToolBridgeHandle } from './types.js'

interface DshSkillLike {
  readonly name?: unknown
  readonly description?: unknown
  readonly whenToUse?: unknown
  readonly source?: unknown
  readonly provider?: unknown
  readonly path?: unknown
  readonly content?: unknown
  readonly invocation?: { readonly modelInvocable?: unknown } | undefined
}

interface DshSkillsServiceLike {
  list(options: Record<string, unknown>): Promise<readonly DshSkillLike[]>
  snapshot?(options: Record<string, unknown>): Promise<{
    readonly skills: readonly DshSkillLike[]
    readonly complete?: unknown
  }>
  get(name: string, options: Record<string, unknown>): Promise<DshSkillLike | undefined>
}

interface DshWorkingDirectoryLike {
  ensure?(agent: unknown, signal: AbortSignal): Promise<string>
  host?(session: unknown): { readonly cwd?: unknown; readonly id?: unknown } | undefined
}

interface DshAgentLike {
  readonly session?: unknown
}

interface DshAgentsServiceLike {
  get?(sessionId: unknown): DshAgentLike | undefined
}

function summaryOf(skill: DshSkillLike): SkillBridgeSummary | undefined {
  if (skill.invocation?.modelInvocable !== true) return undefined
  if (typeof skill.name !== 'string' || typeof skill.description !== 'string') return undefined
  return {
    name: skill.name,
    description: skill.description,
    ...(typeof skill.whenToUse === 'string' && skill.whenToUse.length > 0
      ? { whenToUse: skill.whenToUse }
      : {}),
    ...(typeof skill.source === 'string' ? { source: skill.source } : {}),
    ...(typeof skill.provider === 'string' ? { provider: skill.provider } : {}),
    ...(typeof skill.path === 'string' ? { path: skill.path } : {}),
  }
}

function definitionOf(skill: DshSkillLike): SkillBridgeDefinition | undefined {
  const summary = summaryOf(skill)
  if (summary === undefined || typeof skill.content !== 'string') return undefined
  return { ...summary, content: skill.content }
}

function requireSkillsService(ctx: Context): DshSkillsServiceLike {
  const skills = (ctx as unknown as {
    get(name: string, required?: boolean): unknown
  }).get('skills', false) as DshSkillsServiceLike | undefined
  if (skills === undefined || typeof skills.list !== 'function' || typeof skills.get !== 'function') {
    throw new Error('DSH skills service is unavailable')
  }
  return skills
}

async function skillLookupFor(
  ctx: Context,
  dshSessionId: string,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const agents = (ctx as unknown as {
    get(name: string, required?: boolean): unknown
  }).get('agents', false) as DshAgentsServiceLike | undefined
  const agent = agents?.get?.(SessionId(dshSessionId))
  if (agent === undefined) {
    throw new Error(`DSH session ${dshSessionId} is not active`)
  }
  const workingDirectory = (ctx as unknown as {
    get(name: string, required?: boolean): unknown
  }).get('workingDirectory', false) as DshWorkingDirectoryLike | undefined
  let host: { readonly cwd?: unknown; readonly id?: unknown } | undefined
  if (typeof workingDirectory?.host === 'function') {
    try {
      host = workingDirectory.host(agent.session)
    } catch {
      host = undefined
    }
  }
  if (host !== undefined && typeof host.cwd === 'string' && typeof host.id === 'string') {
    return { cwd: host.cwd, host: host.id, signal, scope: agent }
  }
  if (typeof workingDirectory?.ensure === 'function') {
    const cwd = await workingDirectory.ensure(agent, signal)
    return { cwd, signal, scope: agent }
  }
  const cwd = resolveDshCwd(ctx, dshSessionId)
  if (cwd === undefined) {
    throw new Error(`working directory for DSH session ${dshSessionId} is unavailable`)
  }
  return { cwd, signal, scope: agent }
}

/**
 * Start a read-only MCP bridge for one DSH session. The returned HTTP server
 * declaration is passed to the external Agent on session/new and
 * session/resume; every MCP request resolves the live DSH agent and skill
 * registry using the same scope/cwd/host rules as DSH's own skill tool.
 */
export async function startDshSkillsBridge(
  ctx: Context,
  dshSessionId: string,
  options: Omit<SkillsMcpServerOptions, 'backend'> = {},
): Promise<AgentToolBridgeHandle> {
  const backend: SkillBridgeBackend = {
    async list(signal) {
      const skills = requireSkillsService(ctx)
      const lookup = await skillLookupFor(ctx, dshSessionId, signal)
      if (typeof skills.snapshot === 'function') {
        const snapshot = await skills.snapshot(lookup)
        return {
          skills: Array.isArray(snapshot.skills)
            ? snapshot.skills.flatMap((skill) => {
                const summary = summaryOf(skill)
                return summary === undefined ? [] : [summary]
              })
            : [],
          complete: snapshot.complete === true,
        }
      }
      const entries = await skills.list(lookup)
      return {
        skills: entries.flatMap((skill) => {
          const summary = summaryOf(skill)
          return summary === undefined ? [] : [summary]
        }),
        complete: true,
      }
    },
    async load(name, signal) {
      const skills = requireSkillsService(ctx)
      const lookup = await skillLookupFor(ctx, dshSessionId, signal)
      const skill = await skills.get(name, lookup)
      if (skill === undefined) return undefined
      return definitionOf(skill)
    },
  }
  const running = await startSkillsMcpServer({
    ...options,
    backend,
    serverName: options.serverName ?? 'dsh',
  })
  const server: RuntimeMcpServer = running.server
  return {
    mcpServers: [server],
    close: running.close,
  }
}
