import type { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { AgentRuntime, RuntimeCapability, RuntimeMcpServer } from 'dsh-agent-runtime'
import type {
  RuntimeLlmModel,
  RuntimeLlmPermissionContext,
  RuntimeLlmPermissionEvent,
  RuntimeLlmImageResolver,
  RuntimeLlmRoute,
  RuntimeLlmSessionBindingStore,
} from 'dsh-runtime-llm'

/** Browser-facing RPC channel used by the generic Agent UI. */
export const AGENT_CATALOG_RPC_CHANNEL = '/dsh-agents'

/** Reserved for the built-in DSH Native agent synthesized by the client. */
export const RESERVED_NATIVE_AGENT_ID = 'dsh-native'

/** Launch information for an external agent process. */
export interface AgentLaunchDefinition {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string>>
  /**
   * Secret environment variables as target-env-name -> DSH credential
   * reference name. Values are resolved from ctx.credentials per process spawn
   * and are never persisted here.
   */
  readonly secretEnv?: Readonly<Record<string, string>>
  readonly shell?: boolean
}

/** One selectable mode for an external agent. */
export interface AgentModeDefinition {
  /** Stable mode key inside one agent. */
  readonly id: string
  readonly label: string
  readonly description?: string
  /** ACP mode id used by the runtime; omitted for an agent without ACP modes. */
  readonly acpModeId?: string
  /** DSH LLM provider route owning this mode. */
  readonly providerId: string
}

/** One user- or template-supplied external agent. */
export interface AgentDefinition {
  readonly id: string
  readonly name: string
  readonly description?: string
  /** Protocol backend key; v0.1.2 ships `acp`. */
  readonly protocol: string
  readonly launch: AgentLaunchDefinition
  readonly modes: readonly AgentModeDefinition[]
  readonly defaultModeId?: string
  readonly capabilities?: readonly RuntimeCapability[]
  readonly version?: string
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly modelContextWindow?: number
  readonly discoverModels?: boolean
  /** Optional per-session read-only bridge (skills or skills+goal context). */
  readonly toolBridge?: AgentToolBridgeMode
}

export type AgentToolBridgeMode = 'off' | 'skills' | 'context'

export interface AgentToolBridgeHandle {
  readonly mcpServers: readonly RuntimeMcpServer[]
  close(): Promise<void>
}

/** A plugin-contributed Agent definition. */
export type AgentTemplate = AgentDefinition

/** Modes reported by a protocol backend before the catalog assigns provider ids. */
export interface AgentDiscoveredMode {
  readonly id: string
  readonly label: string
  readonly description?: string
  readonly acpModeId?: string
}

/** Model and mode metadata returned by a connection test. */
export interface AgentProbeResult {
  readonly modes: readonly AgentModeDefinition[]
  readonly models: readonly RuntimeLlmModel[]
}

/** Callbacks the catalog supplies to protocol backends. */
export interface AgentBackendContext {
  readonly resolveCwd: (dshSessionId: string) => Promise<string | undefined> | string | undefined
  readonly resolvePermission: (
    event: RuntimeLlmPermissionEvent,
    context: RuntimeLlmPermissionContext,
  ) => Promise<string | undefined> | string | undefined
  /** Optional durable session binding store for cross-restart resume. */
  readonly sessionBindings?: RuntimeLlmSessionBindingStore
  /** Optional DSH attachment-store resolver for image prompt content. */
  readonly resolveImage?: RuntimeLlmImageResolver
  /** Optional per-session tool bridge opener (skills MCP server). */
  readonly openToolBridge?: (
    dshSessionId: string,
    mode?: Exclude<AgentToolBridgeMode, 'off'>,
  ) => Promise<AgentToolBridgeHandle>
  /** Resolve DSH credential references for one launch (values are never stored in AgentView). */
  readonly resolveSecretEnv?: (
    secretEnv: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ) => Promise<Readonly<Record<string, string>>>
}

/** One activated agent's runtime, adapter, and DSH provider routes. */
export interface ActiveAgentBackend {
  readonly runtime: AgentRuntime
  readonly adapter: LlmAdapter
  readonly routes: readonly RuntimeLlmRoute[]
  /** Refresh display-only metadata while keeping the runtime and sessions alive. */
  refreshDefinition?(definition: AgentDefinition): void | Promise<void>
  /** Release the runtime session bound to a disposed DSH session. */
  releaseSession(dshSessionId: string): Promise<void>
  /** Close every runtime session and the backing process. */
  dispose(): Promise<void>
}

/** Protocol backend interface. ACP is the first implementation. */
export interface AgentBackend {
  readonly protocol: string
  probe(
    definition: AgentDefinition,
    signal: AbortSignal,
    context?: AgentBackendContext,
  ): Promise<AgentBackendProbeResult>
  activate(definition: AgentDefinition, context: AgentBackendContext): Promise<ActiveAgentBackend>
}

/** Serializable discovery result for a protocol backend. */
export interface AgentBackendProbeResult {
  readonly modes: readonly AgentDiscoveredMode[]
  readonly models: readonly RuntimeLlmModel[]
}

/** Client-safe mode view. */
export interface AgentModeView extends AgentModeDefinition {
  readonly kind: 'provider'
}

/** Client-safe agent view shown by the composer and Settings. */
export interface AgentView {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly protocol: string
  readonly error?: string
  readonly modes: readonly AgentModeView[]
  readonly providerIds: readonly string[]
  readonly defaultModeId?: string
  readonly launch: AgentLaunchDefinition
  readonly capabilities?: readonly RuntimeCapability[]
  readonly version?: string
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly contextWindow?: number
  readonly discoverModels?: boolean
  readonly toolBridge?: AgentToolBridgeMode
  /** True when a registered package default can replace local edits. */
  readonly canResetToDefault?: boolean
}

/** RPC payload for a list/refresh operation. */
export interface AgentCatalogSnapshot {
  readonly agents: readonly AgentView[]
}

/** Draft accepted by probe and save RPCs. */
export type AgentDraft = AgentDefinition
