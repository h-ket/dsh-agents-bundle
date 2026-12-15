import { homedir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {
  RuntimeCapability,
  RuntimePermissionOption,
} from 'dsh-agent-runtime'
import { AcpAgentRuntime, StdioAcpTransport } from 'dsh-runtime-acp'
import {
  AgentRuntimeLlmAdapter,
  type RuntimeLlmModel,
  type RuntimeLlmRoute,
} from 'dsh-runtime-llm'

/** Plugin name registered with the DSH Loader. */
export const name = 'agent-deveco'

/** Services required to register the runtime and the reversible LLM routes. */
export const inject = ['agentRuntimes', 'llm', 'agents']

export const DEVECO_RUNTIME_ID = 'deveco'
export const DEVECO_DISPLAY_NAME = 'DevEco Code'
export const DEVECO_DEFAULT_COMMAND = 'deveco'
export const DEVECO_DEFAULT_ARGS: readonly string[] = ['acp']
export const DEVECO_DEFAULT_CAPABILITIES: readonly RuntimeCapability[] = [
  'session',
  'modes',
  'modelCatalog',
  'approvalBridge',
]

export interface DevEcoAgentMode {
  readonly mode: string
  readonly name: string
  readonly description: string
}

/**
 * DevEco Code's ACP session agents, observed on CLI 0.3.0-stable. Each mode
 * gets its own DSH LLM provider route so that ordinary subagent delegation can
 * select it with the existing provider/model fields.
 */
export const DEVECO_AGENTS: readonly DevEcoAgentMode[] = [
  {
    mode: 'build',
    name: 'Build',
    description: 'The default agent. Executes tools based on configured permissions.',
  },
  {
    mode: 'ask',
    name: 'Ask',
    description: 'HarmonyOS Q&A primary agent. Answers from docs and project context without edits.',
  },
  {
    mode: 'goal',
    name: 'Goal',
    description: 'Multi-turn goal-driven agent with verifiable termination.',
  },
  {
    mode: 'plan',
    name: 'Plan',
    description: 'Plan mode. Disallows all edit tools.',
  },
]

/** Fallback entry for a provider route whose DevEco model list is not yet known. */
export const DEVECO_CURRENT_MODEL_ID = '__deveco_current__'
export const DEVECO_CURRENT_MODEL: RuntimeLlmModel = {
  id: DEVECO_CURRENT_MODEL_ID,
  name: 'Current DevEco model',
  description: 'Keep the model currently configured in DevEco Code.',
  runtimeModelId: null,
}

interface ApprovalServiceLike {
  request(request: {
    readonly agent: unknown
    readonly toolName: string
    readonly callId?: string
    readonly reason?: string
    readonly signal?: AbortSignal
  }): Promise<'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'>
}

function allowPermissionOption(options: readonly RuntimePermissionOption[]): string | undefined {
  return options.find((option) => option.kind === 'allow_once')?.id
    ?? options.find((option) => option.kind === 'allow_always')?.id
    ?? options.find((option) => option.kind?.startsWith('allow') === true)?.id
}

function rejectPermissionOption(options: readonly RuntimePermissionOption[]): string | undefined {
  return options.find((option) => option.kind === 'reject_once')?.id
    ?? options.find((option) => option.kind === 'reject_always')?.id
    ?? options.find((option) => option.kind?.startsWith('reject') === true)?.id
    ?? options.at(-1)?.id
}

/**
 * Probe a temporary DevEco ACP session to read the model list the agent
 * advertises through `configOptions`. The probe session is closed immediately;
 * the ACP process remains available for later real sessions.
 */
async function discoverDevEcoModels(runtime: AcpAgentRuntime): Promise<RuntimeLlmModel[]> {
  const probe = await runtime.createSession({ cwd: homedir() })
  try {
    return (runtime.descriptor.models ?? []).map((model) => ({
      id: model.id,
      name: model.name,
      ...(model.description === undefined ? {} : { description: model.description }),
      ...(model.reasoning === undefined ? {} : { reasoning: model.reasoning }),
    }))
  } finally {
    await runtime.close(probe.id).catch(() => {})
  }
}

export interface DevEcoAgentConfig {
  /** Stable runtime id shown in DSH; defaults to `deveco`. */
  readonly runtimeId?: string
  readonly displayName?: string
  /** Executable or shim on PATH; defaults to `deveco`. */
  readonly command?: string
  /** Arguments after the command; defaults to `acp`. */
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly cwd?: string
  /** Override the Windows shell default when the CLI is not an npm .cmd shim. */
  readonly shell?: boolean
  readonly capabilities?: readonly RuntimeCapability[]
  readonly version?: string
  /** Context capacity advertised to DSH for model-switch compaction. */
  readonly modelContextWindow?: number
  /** Probe DevEco's ACP model option when models are first requested. Defaults to true. */
  readonly discoverModels?: boolean
}

/**
 * Register DevEco Code as one ACP runtime and four reversible DSH LLM routes
 * (one per DevEco agent mode). All routes share one adapter instance so a
 * session that switches mode keeps the same DevEco ACP session. The CLI is
 * started lazily; loading this plugin does not require DevEco to be installed.
 */
export function apply(ctx: Context, config: DevEcoAgentConfig = {}): void {
  const runtimeId = config.runtimeId ?? DEVECO_RUNTIME_ID
  const displayName = config.displayName ?? DEVECO_DISPLAY_NAME
  const runtime = new AcpAgentRuntime({
    id: runtimeId,
    displayName,
    transport: new StdioAcpTransport({
      command: config.command ?? DEVECO_DEFAULT_COMMAND,
      args: config.args ?? DEVECO_DEFAULT_ARGS,
      ...(config.cwd === undefined ? {} : { cwd: config.cwd }),
      ...(config.env === undefined ? {} : { env: config.env }),
      shell: config.shell ?? process.platform === 'win32',
    }),
    capabilities: config.capabilities ?? DEVECO_DEFAULT_CAPABILITIES,
    ...(config.version === undefined ? {} : { version: config.version }),
    metadata: {
      vendor: 'Huawei',
      product: 'DevEco Code',
      protocol: 'acp',
    },
  })

  const routes: RuntimeLlmRoute[] = DEVECO_AGENTS.map((agent) => ({
    provider: `${runtimeId}-${agent.mode}`,
    displayName: `${displayName} · ${agent.name}`,
    mode: agent.mode,
    models: [DEVECO_CURRENT_MODEL],
  }))

  let models: RuntimeLlmModel[] = [DEVECO_CURRENT_MODEL]
  let discovery: Promise<void> | undefined
  const ensureModels = async (): Promise<void> => {
    if (discovery === undefined) {
      discovery = discoverDevEcoModels(runtime)
        .then((discovered) => {
          if (discovered.length === 0) return
          const byId = new Map<string, RuntimeLlmModel>([[DEVECO_CURRENT_MODEL.id, DEVECO_CURRENT_MODEL]])
          for (const model of discovered) byId.set(model.id, model)
          models = [...byId.values()]
        })
        .catch(() => {
          // Keep the "current model" fallback; a later plugin reload can retry discovery.
        })
    }
    await discovery
  }

  const adapter = new AgentRuntimeLlmAdapter({
    runtime,
    routes,
    ...(config.modelContextWindow === undefined ? {} : { contextWindow: config.modelContextWindow }),
    resolveCwd: (sessionId) => {
      const session = ctx.agents.get(SessionId(sessionId))?.session
      if (session === undefined) return undefined
      const workingDirectory = ctx.get('workingDirectory', false) as
        | { get?: (session: unknown) => string }
        | undefined
      if (typeof workingDirectory?.get === 'function') {
        try {
          return workingDirectory.get(session)
        } catch {
          // Fall through to the session header.
        }
      }
      return session.header.cwd
    },
    resolvePermission: async (event, permissionContext) => {
      const agent = ctx.agents.get(SessionId(permissionContext.dshSessionId))
      const approval = ctx.get('approval', false) as ApprovalServiceLike | undefined
      if (agent === undefined || approval === undefined) {
        return rejectPermissionOption(event.options)
      }
      const toolCall = event.toolCall as
        | { toolCallId?: unknown; title?: unknown; name?: unknown }
        | undefined
      const title = typeof toolCall?.title === 'string' && toolCall.title.length > 0
        ? toolCall.title
        : undefined
      const toolName = typeof toolCall?.name === 'string' && toolCall.name.length > 0
        ? toolCall.name
        : title ?? 'external agent tool'
      let outcome: string | undefined
      try {
        outcome = await approval.request({
          agent,
          toolName,
          ...(typeof toolCall?.toolCallId === 'string' ? { callId: toolCall.toolCallId } : {}),
          ...(title === undefined ? {} : { reason: title }),
          ...(permissionContext.signal === undefined ? {} : { signal: permissionContext.signal }),
        })
      } catch {
        return rejectPermissionOption(event.options)
      }
      return outcome === 'allowed-once'
        ? allowPermissionOption(event.options) ?? rejectPermissionOption(event.options)
        : rejectPermissionOption(event.options)
    },
    ...(config.discoverModels === false
      ? {}
      : {
          prepareModels: async (): Promise<readonly RuntimeLlmModel[]> => {
            await ensureModels()
            return models
          },
        }),
  })

  const unregisterRuntime = ctx.agentRuntimes.register(runtime)
  ctx.on('session/disposed', (session) => {
    void adapter.releaseSession(String(session.id)).catch(() => {})
  })
  let unregisterLlm: (() => void) | undefined
  try {
    unregisterLlm = ctx.llm.registerAdapter(routes.map((route) => route.provider), adapter)
  } catch (error) {
    unregisterRuntime()
    void runtime.dispose()
    throw error
  }
  ctx.effect(() => () => (async () => {
    unregisterLlm?.()
    unregisterRuntime()
    await adapter.dispose()
    await runtime.dispose()
  })())
}
