import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { RuntimeMcpServer } from 'dsh-agent-runtime'
import {
  startSkillsMcpServer,
  ToolBridgeError,
  type SkillBridgeBackend,
  type SkillBridgeDefinition,
  type SkillBridgeSummary,
  type SkillsMcpServerOptions,
  type ToolBridgeTool,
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
  readonly resourceBase?:
    | { readonly kind?: unknown; readonly host?: unknown }
    | undefined
}

const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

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

interface DshGoalViewLike {
  readonly id?: unknown
  readonly revision?: unknown
  readonly objective?: unknown
  readonly phase?: unknown
  readonly activation?: unknown
  readonly roundsStarted?: unknown
  readonly maxGoalRounds?: unknown
  readonly createdAt?: unknown
  readonly updatedAt?: unknown
  readonly blockedReason?: { readonly code?: unknown; readonly message?: unknown } | undefined
}

interface DshGoalsServiceLike {
  get?(agent: unknown): DshGoalViewLike | undefined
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
    throw new ToolBridgeError('DSH skills service is unavailable.')
  }
  return skills
}

function requireLiveAgent(ctx: Context, dshSessionId: string): DshAgentLike {
  const agents = (ctx as unknown as {
    get(name: string, required?: boolean): unknown
  }).get('agents', false) as DshAgentsServiceLike | undefined
  const agent = agents?.get?.(SessionId(dshSessionId))
  if (agent === undefined) {
    throw new ToolBridgeError('The DSH session is no longer active.')
  }
  return agent
}

async function skillLookupFor(
  ctx: Context,
  dshSessionId: string,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const agent = requireLiveAgent(ctx, dshSessionId)
  const workingDirectory = (ctx as unknown as {
    get(name: string, required?: boolean): unknown
  }).get('workingDirectory', false) as DshWorkingDirectoryLike | undefined
  let host: { readonly cwd?: unknown; readonly id?: unknown } | undefined
  if (typeof workingDirectory?.host === 'function') {
    // DSH's own skill tool lets a host lookup failure propagate instead of
    // silently changing the visible skill set.
    host = workingDirectory.host(agent.session)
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
    throw new ToolBridgeError('The DSH working directory is unavailable.')
  }
  return { cwd, signal, scope: agent }
}

const DEFAULT_MAX_GOAL_CHARS = 16_000

function truncateGoal(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  let end = Math.max(0, maxChars)
  if (end > 0 && end < text.length) {
    const last = text.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff) end -= 1
  }
  return `${text.slice(0, end)}\n… (goal truncated)`
}

function formatGoal(goal: DshGoalViewLike | undefined, maxChars: number): string {
  if (goal === undefined) return 'No current DSH goal for this session.'
  const lines: string[] = ['# DSH goal']
  if (typeof goal.id === 'string' && goal.id.length > 0) lines.push(`id: ${goal.id}`)
  if (typeof goal.revision === 'number' && Number.isFinite(goal.revision)) {
    lines.push(`revision: ${goal.revision}`)
  }
  if (typeof goal.phase === 'string') lines.push(`phase: ${goal.phase}`)
  if (typeof goal.activation === 'string') lines.push(`activation: ${goal.activation}`)
  if (typeof goal.roundsStarted === 'number' && typeof goal.maxGoalRounds === 'number') {
    lines.push(`rounds: ${goal.roundsStarted}/${goal.maxGoalRounds}`)
  } else if (typeof goal.maxGoalRounds === 'number') {
    lines.push(`maxGoalRounds: ${goal.maxGoalRounds}`)
  }
  if (goal.blockedReason !== undefined) {
    const code = typeof goal.blockedReason.code === 'string' ? goal.blockedReason.code : 'blocked'
    const message = typeof goal.blockedReason.message === 'string' ? goal.blockedReason.message : ''
    lines.push(`blockedReason: ${code}${message.length > 0 ? ` — ${message}` : ''}`)
  }
  if (typeof goal.updatedAt === 'number' && Number.isFinite(goal.updatedAt)) {
    lines.push(`updatedAt: ${new Date(goal.updatedAt).toISOString()}`)
  }
  if (typeof goal.objective === 'string') {
    lines.push('', 'Objective:', goal.objective)
  }
  return truncateGoal(lines.join('\n'), maxChars)
}

function createGoalTool(ctx: Context, dshSessionId: string, maxChars: number): ToolBridgeTool {
  return {
    name: 'goal_get',
    description: 'Read the current DeepSeek Harness (DSH) goal for this session: objective, phase, revision and round counters. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    readOnly: true,
    async invoke() {
      const agent = requireLiveAgent(ctx, dshSessionId)
      const goals = (ctx as unknown as {
        get(name: string, required?: boolean): unknown
      }).get('goals', false) as DshGoalsServiceLike | undefined
      if (goals === undefined || typeof goals.get !== 'function') {
        throw new ToolBridgeError('DSH goals service is unavailable.')
      }
      return { text: formatGoal(goals.get(agent), maxChars) }
    },
  }
}

/**
 * DSH's skill tool filters out entries whose resource directory lives on a
 * different host while host switching is disabled. Mirror that policy here.
 */
function isSkillUsable(
  ctx: Context,
  lookup: Record<string, unknown>,
  skill: DshSkillLike,
): boolean {
  if (typeof lookup.host !== 'string') return true
  const toolExecHosts = (ctx as unknown as {
    get(name: string, required?: boolean): unknown
  }).get('toolExecHosts', false) as { readonly allowHostSwitch?: unknown } | undefined
  if (toolExecHosts?.allowHostSwitch !== false) return true
  const base = skill.resourceBase
  if (base === undefined || base.kind === 'url') return true
  return base.kind === 'directory' && base.host === lookup.host
}

/**
 * Best-effort read of the active dsh-tool-skill consumer's `excludedSkills`.
 * The base bundle may mount the consumer in multiple loader subtrees (one per
 * preset); applying the union is fail-closed: a skill excluded by any loaded
 * consumer is not offered through the bridge.
 */
function excludedSkillsFor(ctx: Context): ReadonlySet<string> {
  const excluded = new Set<string>()
  const loader = (ctx as unknown as {
    get(name: string, required?: boolean): unknown
  }).get('loader', false) as
    | { entries?: () => Iterable<{ options?: { name?: unknown; config?: unknown }; fiber?: { config?: unknown } }> }
    | undefined
  if (typeof loader?.entries !== 'function') return excluded
  let entries: Iterable<{ options?: { name?: unknown; config?: unknown }; fiber?: { config?: unknown } }>
  try {
    entries = loader.entries()
  } catch {
    return excluded
  }
  for (const entry of entries) {
    const name = entry.options?.name
    if (typeof name !== 'string'
      || (name !== '@deepseek-ai/dsh-tool-skill'
        && name !== 'dsh-tool-skill'
        && !name.endsWith('/dsh-tool-skill'))) continue
    for (const config of [entry.options?.config, entry.fiber?.config]) {
      if (config === null || typeof config !== 'object') continue
      const raw = (config as { excludedSkills?: unknown }).excludedSkills
      if (!Array.isArray(raw)) continue
      for (const value of raw) {
        if (typeof value === 'string' && SKILL_NAME_PATTERN.test(value)) excluded.add(value)
      }
    }
  }
  return excluded
}

/**
 * Start a read-only MCP bridge for one DSH session. The returned HTTP server
 * declaration is passed to the external Agent on session/new and
 * session/resume; every MCP request resolves the live DSH agent and skill
 * registry using the same scope/cwd/host rules as DSH's own skill tool.
 */
export interface DshReadOnlyBridgeOptions extends Omit<SkillsMcpServerOptions, 'backend' | 'extraTools'> {
  /** Include the read-only current-goal adapter alongside skills. */
  readonly includeGoal?: boolean
  /** Maximum rendered goal text length (surrogate-safe truncation). */
  readonly maxGoalChars?: number
}

/**
 * Start a read-only DSH context bridge for one session. Skills are always
 * included; `includeGoal` adds a read-only current-goal view. No mutating or
 * host execution tools are registered.
 */
export async function startDshReadOnlyBridge(
  ctx: Context,
  dshSessionId: string,
  options: DshReadOnlyBridgeOptions = {},
): Promise<AgentToolBridgeHandle> {
  const { includeGoal = false, maxGoalChars = DEFAULT_MAX_GOAL_CHARS, ...serverOptions } = options
  const backend: SkillBridgeBackend = {
    async list(signal) {
      const skills = requireSkillsService(ctx)
      const lookup = await skillLookupFor(ctx, dshSessionId, signal)
      const excluded = excludedSkillsFor(ctx)
      if (typeof skills.snapshot === 'function') {
        const snapshot = await skills.snapshot(lookup)
        return {
          skills: Array.isArray(snapshot.skills)
            ? snapshot.skills.flatMap((skill) => {
                const summary = summaryOf(skill)
                return summary === undefined || excluded.has(summary.name) || !isSkillUsable(ctx, lookup, skill)
                  ? []
                  : [summary]
              })
            : [],
          complete: snapshot.complete === true,
        }
      }
      const entries = await skills.list(lookup)
      return {
        skills: entries.flatMap((skill) => {
          const summary = summaryOf(skill)
          return summary === undefined || excluded.has(summary.name) || !isSkillUsable(ctx, lookup, skill)
            ? []
            : [summary]
        }),
        complete: true,
      }
    },
    async load(name, signal) {
      const skills = requireSkillsService(ctx)
      const lookup = await skillLookupFor(ctx, dshSessionId, signal)
      if (excludedSkillsFor(ctx).has(name)) return undefined
      const skill = await skills.get(name, lookup)
      if (skill === undefined || !isSkillUsable(ctx, lookup, skill)) return undefined
      return definitionOf(skill)
    },
  }
  const running = await startSkillsMcpServer({
    ...serverOptions,
    backend,
    serverName: serverOptions.serverName ?? 'dsh',
    ...(includeGoal ? { extraTools: [createGoalTool(ctx, dshSessionId, maxGoalChars)] } : {}),
  })
  const server: RuntimeMcpServer = running.server
  return {
    mcpServers: [server],
    close: running.close,
  }
}

/**
 * Backward-compatible skills-only entry point (v0.1.5 API).
 */
export async function startDshSkillsBridge(
  ctx: Context,
  dshSessionId: string,
  options: Omit<SkillsMcpServerOptions, 'backend' | 'extraTools'> = {},
): Promise<AgentToolBridgeHandle> {
  return startDshReadOnlyBridge(ctx, dshSessionId, options)
}
