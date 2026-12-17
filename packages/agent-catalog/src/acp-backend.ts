import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import type { AgentRuntime, RuntimeCapability, RuntimeMcpServer, RuntimeModel } from 'dsh-agent-runtime'
import { AcpAgentRuntime, StdioAcpTransport } from 'dsh-runtime-acp'
import {
  AgentRuntimeLlmAdapter,
  type RuntimeLlmModel,
  type RuntimeLlmRoute,
} from 'dsh-runtime-llm'
import type {
  ActiveAgentBackend,
  AgentBackend,
  AgentBackendContext,
  AgentBackendProbeResult,
  AgentDefinition,
  AgentToolBridgeHandle,
} from './types.js'

const BASE_CAPABILITIES: readonly RuntimeCapability[] = [
  'session',
  'modelCatalog',
  'approvalBridge',
]

/** Fallback model id for a provider route that leaves the runtime's current model alone. */
export function currentRuntimeModelId(agentId: string): string {
  return `__${agentId.replace(/[^A-Za-z0-9_]/g, '_')}_current__`
}

function runtimeModelToLlmModel(model: RuntimeModel): RuntimeLlmModel {
  return {
    id: model.id,
    name: model.name,
    ...(model.description === undefined ? {} : { description: model.description }),
    ...(model.reasoning === undefined ? {} : { reasoning: model.reasoning }),
  }
}

function currentFallbackModel(definition: AgentDefinition): RuntimeLlmModel {
  return {
    id: currentRuntimeModelId(definition.id),
    name: `Current ${definition.name} model`,
    description: 'Keep the model currently configured in the external agent.',
    runtimeModelId: null,
  }
}

function sessionFingerprintOf(definition: AgentDefinition): string {
  const env = Object.entries(definition.launch.env ?? {}).sort(([left], [right]) => (
    left < right ? -1 : left > right ? 1 : 0
  ))
  const secretEnv = Object.entries(definition.launch.secretEnv ?? {}).sort(([left], [right]) => (
    left < right ? -1 : left > right ? 1 : 0
  ))
  return createHash('sha256').update(JSON.stringify({
    protocol: definition.protocol,
    platform: process.platform,
    command: definition.launch.command,
    args: definition.launch.args,
    cwd: definition.launch.cwd ?? null,
    env,
    secretEnv,
    shell: definition.launch.shell ?? null,
  })).digest('hex')
}

function errorDetails(error: unknown): string[] {
  const details: string[] = []
  const seen = new Set<unknown>()
  let current: unknown = error
  for (let depth = 0; depth < 5 && current !== null && current !== undefined && !seen.has(current); depth += 1) {
    seen.add(current)
    if (current instanceof Error) {
      if (current.message.length > 0) details.push(current.message)
      const code = (current as unknown as { code?: unknown }).code
      if (typeof code === 'string' && code.length > 0) details.push(code)
      current = current.cause
    } else {
      details.push(String(current))
      break
    }
  }
  return details
}

function createAcpRuntime(
  definition: AgentDefinition,
  context?: AgentBackendContext,
): AcpAgentRuntime {
  const hasAcpModes = definition.modes.some((mode) => mode.acpModeId !== undefined)
  const capabilities = definition.capabilities
    ?? [...BASE_CAPABILITIES, ...(hasAcpModes ? ['modes' as const] : [])]
  const secretEnv = definition.launch.secretEnv
  const hasSecretEnv = secretEnv !== undefined && Object.keys(secretEnv).length > 0
  return new AcpAgentRuntime({
    id: definition.id,
    displayName: definition.name,
    transport: new StdioAcpTransport({
      command: definition.launch.command,
      args: [...definition.launch.args],
      ...(definition.launch.cwd === undefined ? {} : { cwd: definition.launch.cwd }),
      ...(definition.launch.env === undefined ? {} : { env: definition.launch.env }),
      ...(hasSecretEnv
        ? {
            envProvider: async (signal) => {
              if (context?.resolveSecretEnv === undefined) {
                throw new Error('DSH credentials resolver is unavailable for secret environment references')
              }
              return await context.resolveSecretEnv(secretEnv as Readonly<Record<string, string>>, signal)
            },
          }
        : {}),
      shell: definition.launch.shell ?? process.platform === 'win32',
    }),
    capabilities,
    ...(definition.version === undefined ? {} : { version: definition.version }),
    ...(definition.metadata === undefined ? {} : { metadata: definition.metadata }),
  })
}

/**
 * Discover modes and models through a short-lived ACP session. The runtime
 * process is disposed in all outcomes; no prompt is sent.
 */
async function probeAcpAgent(
  definition: AgentDefinition,
  signal: AbortSignal,
  context?: AgentBackendContext,
  createRuntime: AcpRuntimeFactory = createAcpRuntime,
): Promise<AgentBackendProbeResult> {
  if (signal.aborted) throw new Error('agent connection test was cancelled')
  const runtime = createRuntime(definition, context)
  const abort = () => {
    void runtime.dispose?.().catch(() => {})
  }
  signal.addEventListener('abort', abort, { once: true })
  try {
    await runtime.createSession({ cwd: homedir() })
    return {
      modes: (runtime.descriptor.modes ?? []).map((mode) => ({
        id: mode.id,
        label: mode.name || mode.id,
        ...(mode.description === undefined ? {} : { description: mode.description }),
        acpModeId: mode.id,
      })),
      models: (runtime.descriptor.models ?? []).map(runtimeModelToLlmModel),
    }
  } catch (error) {
    if (signal.aborted) throw new Error('agent connection test was cancelled')
    const details = errorDetails(error)
    const combined = details.join(' ')
    if (/\bENOENT\b/.test(combined)) {
      throw new Error(
        `Agent CLI not found: "${definition.launch.command}". Check the command and that it is available on PATH.`,
        { cause: error },
      )
    }
    throw new Error(
      `ACP connection test failed for "${definition.name}" (${definition.launch.command}): ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    )
  } finally {
    signal.removeEventListener('abort', abort)
    await runtime.dispose?.().catch(() => {})
  }
}

async function activateAcpAgent(
  definition: AgentDefinition,
  context: AgentBackendContext,
  createRuntime: AcpRuntimeFactory = createAcpRuntime,
): Promise<ActiveAgentBackend> {
  const runtime = createRuntime(definition, context)
  let currentDefinition = definition
  const fallbackModel = currentFallbackModel(definition)
  const routes: RuntimeLlmRoute[] = definition.modes.map((mode) => ({
    provider: mode.providerId,
    displayName: `${definition.name} · ${mode.label}`,
    ...(mode.acpModeId === undefined ? {} : { mode: mode.acpModeId }),
    models: [fallbackModel],
  }))

  let models: RuntimeLlmModel[] = [fallbackModel]
  let discovery: Promise<void> | undefined
  const ensureModels = async (): Promise<void> => {
    discovery ??= (async () => {
      try {
        const probe = await runtime.createSession({ cwd: homedir() })
        try {
          const discovered = (runtime.descriptor.models ?? []).map(runtimeModelToLlmModel)
          if (discovered.length === 0) return
          const currentFallback = currentFallbackModel(currentDefinition)
          const byId = new Map<string, RuntimeLlmModel>([[currentFallback.id, currentFallback]])
          for (const model of discovered) byId.set(model.id, model)
          models = [...byId.values()]
        } finally {
          await runtime.close(probe.id).catch(() => {})
        }
      } catch {
        // The current-model fallback remains usable; a later plugin reload may retry.
      }
    })()
    await discovery
  }

  const toolBridges = new Map<string, Promise<AgentToolBridgeHandle>>()
  const ensureMcpServers = async (
    dshSessionId: string,
  ): Promise<readonly RuntimeMcpServer[] | undefined> => {
    const mode = currentDefinition.toolBridge
    if (mode !== 'skills' && mode !== 'context') return undefined
    if (context.openToolBridge === undefined) {
      throw new Error('the DSH skills tool bridge is not available in this composition')
    }
    let pending = toolBridges.get(dshSessionId)
    if (pending === undefined) {
      pending = context.openToolBridge(dshSessionId, mode)
      toolBridges.set(dshSessionId, pending)
    }
    try {
      const handle = await pending
      return handle.mcpServers
    } catch (error) {
      if (toolBridges.get(dshSessionId) === pending) toolBridges.delete(dshSessionId)
      throw error
    }
  }

  const adapter = new AgentRuntimeLlmAdapter({
    runtime,
    routes,
    ...(definition.modelContextWindow === undefined
      ? {}
      : { contextWindow: definition.modelContextWindow }),
    resolveCwd: context.resolveCwd,
    resolvePermission: context.resolvePermission,
    ...(context.resolveImage === undefined ? {} : { resolveImage: context.resolveImage }),
    ...(context.openToolBridge === undefined
      ? {}
      : { resolveMcpServers: ensureMcpServers }),
    ...(context.sessionBindings === undefined
      ? {}
      : {
          sessionBindings: context.sessionBindings,
          sessionFingerprint: sessionFingerprintOf(definition),
        }),
    ...(definition.discoverModels === false
      ? {}
      : {
          prepareModels: async (): Promise<readonly RuntimeLlmModel[]> => {
            await ensureModels()
            return models
          },
        }),
  })

  return {
    runtime,
    adapter,
    routes,
    refreshDefinition: async (next) => {
      if (next.id !== definition.id) return
      currentDefinition = next
      const fallback = currentFallbackModel(next)
      models = models.map((model) => model.runtimeModelId === null ? { ...fallback } : model)
      for (const mode of next.modes) {
        adapter.updateRouteDisplay(
          mode.providerId,
          `${next.name} · ${mode.label}`,
          fallback.name,
        )
      }
    },
    releaseSession: async (dshSessionId) => {
      try {
        await adapter.releaseSession(dshSessionId)
      } finally {
        const pending = toolBridges.get(dshSessionId)
        toolBridges.delete(dshSessionId)
        if (pending !== undefined) {
          try {
            await (await pending).close()
          } catch {
            // Bridge cleanup is best-effort.
          }
        }
      }
    },
    dispose: async () => {
      await adapter.dispose().catch(() => {})
      const pendingBridges = [...toolBridges.values()]
      toolBridges.clear()
      await Promise.allSettled(pendingBridges.map(async (pending) => {
        try {
          await (await pending).close()
        } catch {
          // Bridge cleanup is best-effort.
        }
      }))
      await runtime.dispose?.().catch(() => {})
    },
  }
}

type AcpRuntimeFactory = (definition: AgentDefinition, context?: AgentBackendContext) => AgentRuntime

/**
 * Create an ACP backend. The default factory builds the real AcpAgentRuntime;
 * embedded callers/tests may supply another AgentRuntime implementation.
 */
export function createAcpAgentBackend(
  createRuntime: AcpRuntimeFactory = createAcpRuntime,
): AgentBackend {
  return {
    protocol: 'acp',
    probe: (definition, signal, context) => probeAcpAgent(definition, signal, context, createRuntime),
    activate: (definition, context) => activateAcpAgent(definition, context, createRuntime),
  }
}

/** Generic ACP backend usable by any ACP agent definition. */
export const acpAgentBackend: AgentBackend = createAcpAgentBackend()
