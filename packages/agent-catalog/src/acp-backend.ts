import { homedir } from 'node:os'
import type { RuntimeCapability, RuntimeModel } from 'dsh-agent-runtime'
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

function createAcpRuntime(definition: AgentDefinition): AcpAgentRuntime {
  const hasAcpModes = definition.modes.some((mode) => mode.acpModeId !== undefined)
  const capabilities = definition.capabilities
    ?? [...BASE_CAPABILITIES, ...(hasAcpModes ? ['modes' as const] : [])]
  return new AcpAgentRuntime({
    id: definition.id,
    displayName: definition.name,
    transport: new StdioAcpTransport({
      command: definition.launch.command,
      args: [...definition.launch.args],
      ...(definition.launch.cwd === undefined ? {} : { cwd: definition.launch.cwd }),
      ...(definition.launch.env === undefined ? {} : { env: definition.launch.env }),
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
): Promise<AgentBackendProbeResult> {
  if (signal.aborted) throw new Error('agent connection test was cancelled')
  const runtime = createAcpRuntime(definition)
  const abort = () => {
    void runtime.dispose().catch(() => {})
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
    throw new Error(
      `ACP connection test failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  } finally {
    signal.removeEventListener('abort', abort)
    await runtime.dispose().catch(() => {})
  }
}

async function activateAcpAgent(
  definition: AgentDefinition,
  context: AgentBackendContext,
): Promise<ActiveAgentBackend> {
  const runtime = createAcpRuntime(definition)
  const fallbackModel: RuntimeLlmModel = {
    id: currentRuntimeModelId(definition.id),
    name: `Current ${definition.name} model`,
    description: 'Keep the model currently configured in the external agent.',
    runtimeModelId: null,
  }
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
          const byId = new Map<string, RuntimeLlmModel>([[fallbackModel.id, fallbackModel]])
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

  const adapter = new AgentRuntimeLlmAdapter({
    runtime,
    routes,
    ...(definition.modelContextWindow === undefined
      ? {}
      : { contextWindow: definition.modelContextWindow }),
    resolveCwd: context.resolveCwd,
    resolvePermission: context.resolvePermission,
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
    releaseSession: async (dshSessionId) => adapter.releaseSession(dshSessionId),
    dispose: async () => {
      await adapter.dispose().catch(() => {})
      await runtime.dispose().catch(() => {})
    },
  }
}

/** Generic ACP backend usable by any ACP agent definition. */
export const acpAgentBackend: AgentBackend = {
  protocol: 'acp',
  probe: probeAcpAgent,
  activate: activateAcpAgent,
}
