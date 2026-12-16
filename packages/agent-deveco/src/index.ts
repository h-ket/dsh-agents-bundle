import type { Context } from '@deepseek-ai/cordis'
import type { RuntimeCapability } from 'dsh-agent-runtime'
import type { AgentModeDefinition, AgentTemplate } from 'dsh-agent-catalog'

/** Plugin name registered with the DSH Loader. */
export const name = 'agent-deveco'

/** Only the catalog service is required; ACP activation is generic. */
export const inject = ['agentCatalog']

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
 * DevEco Code's ACP session agents, observed on CLI 0.3.0-stable. This is data
 * for the generic catalog, not a special provider implementation. The order is
 * the user-facing Mode-chip order; Plan is the default when switching to DevEco.
 */
export const DEVECO_AGENTS: readonly DevEcoAgentMode[] = [
  {
    mode: 'plan',
    name: 'Plan',
    description: 'Plan mode. Disallows all edit tools.',
  },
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
]

export const DEVECO_DEFAULT_MODE_ID = 'plan'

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

function devEcoModes(runtimeId: string): AgentModeDefinition[] {
  return DEVECO_AGENTS.map((agent) => ({
    id: agent.mode,
    label: agent.name,
    description: agent.description,
    acpModeId: agent.mode,
    providerId: `${runtimeId}-${agent.mode}`,
  }))
}

/**
 * Contribute DevEco Code as a built-in ACP agent template. The generic catalog
 * creates the runtime and provider routes, so DevEco-specific code is limited
 * to its name, launch defaults, and mode metadata.
 */
export function apply(ctx: Context, config: DevEcoAgentConfig = {}): void {
  const runtimeId = config.runtimeId ?? DEVECO_RUNTIME_ID
  const displayName = config.displayName ?? DEVECO_DISPLAY_NAME
  const template: AgentTemplate = {
    id: runtimeId,
    name: displayName,
    description: 'DevEco Code ACP agent.',
    protocol: 'acp',
    launch: {
      command: config.command ?? DEVECO_DEFAULT_COMMAND,
      args: config.args ?? DEVECO_DEFAULT_ARGS,
      ...(config.cwd === undefined ? {} : { cwd: config.cwd }),
      ...(config.env === undefined ? {} : { env: config.env }),
      shell: config.shell ?? process.platform === 'win32',
    },
    modes: devEcoModes(runtimeId),
    defaultModeId: DEVECO_DEFAULT_MODE_ID,
    capabilities: config.capabilities ?? DEVECO_DEFAULT_CAPABILITIES,
    ...(config.version === undefined ? {} : { version: config.version }),
    metadata: {
      vendor: 'Huawei',
      product: 'DevEco Code',
      protocol: 'acp',
    },
    ...(config.modelContextWindow === undefined ? {} : { modelContextWindow: config.modelContextWindow }),
    ...(config.discoverModels === undefined ? {} : { discoverModels: config.discoverModels }),
  }
  ctx.effect(() => ctx.agentCatalog.registerTemplate(template), 'agent-deveco: built-in template')
}
