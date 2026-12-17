import type { Context } from '@deepseek-ai/cordis'
import { Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent'
import type { AdapterRegistrationHandle } from '@deepseek-ai/dsh-llm'
import type {
  ActiveAgentBackend,
  AgentBackend,
  AgentBackendContext,
  AgentBackendProbeResult,
  AgentDefinition,
  AgentDiscoveredMode,
  AgentDraft,
  AgentLaunchDefinition,
  AgentModeDefinition,
  AgentModeView,
  AgentProbeResult,
  AgentTemplate,
  AgentView,
} from './types.js'
import {
  AGENT_CATALOG_RPC_CHANNEL,
  RESERVED_NATIVE_AGENT_ID,
} from './types.js'
import { acpAgentBackend } from './acp-backend.js'
import {
  canResolveDshImage,
  resolveDshCwd,
  resolveDshImage,
  resolveDshPermission,
} from './dsh-context.js'
import { startDshReadOnlyBridge } from './skill-bridge.js'
import { AgentSessionBindingStore } from './session-bindings.js'

/** Base-class name for validation and RPC failures. */
class AgentCatalogError extends Error {
  readonly code: string

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'AgentCatalogError'
    this.code = code
  }
}

interface ConfigEditorLike {
  edit(
    entry: unknown,
    change: (current: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<void>
}

interface ActiveEntry {
  definition: AgentDefinition
  readonly fingerprint: string
  readonly backend: ActiveAgentBackend
  readonly unregisterRuntime: () => void
  readonly unregisterLlm: AdapterRegistrationHandle
}

export interface AgentCatalogPluginConfig {
  readonly customAgents: unknown
  readonly seededDefaults?: unknown
  readonly probeTimeoutMs?: number
}

interface RpcPeerLike {
  readonly principal: { readonly kind?: string }
}

type RpcHandlerResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly details: object } }

function readField<T>(field: unknown): T | undefined {
  if (field !== null && typeof field === 'object' && typeof (field as { get?: unknown }).get === 'function') {
    return (field as { get(): T }).get()
  }
  return field as T | undefined
}

function readStringSet(field: unknown): Set<string> {
  const raw = readField<unknown>(field)
  if (!Array.isArray(raw)) return new Set()
  return new Set(raw.filter((entry): entry is string => typeof entry === 'string'))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new AgentCatalogError('invalid-agent', `${label} must be an object`)
  return value
}

function asString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new AgentCatalogError('invalid-agent', `${label} must be a non-empty string`)
  }
  return value.trim()
}

function asOptionalString(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new AgentCatalogError('invalid-agent', `${label} must be a string`)
  return value
}

function asStringArray(value: unknown, label: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new AgentCatalogError('invalid-agent', `${label} must be an array of strings`)
  }
  return [...value]
}

const ENVIRONMENT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * Environment names are compared case-insensitively on every platform so a
 * profile remains safe when moved to Windows (where PATH and Path collide).
 */
function environmentNameKey(name: string): string {
  return name.toLowerCase()
}

function asEnvironment(value: unknown): Record<string, string> | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value) || Object.values(value).some((entry) => typeof entry !== 'string')) {
    throw new AgentCatalogError('invalid-agent', 'launch.env must be an object of string values')
  }
  const seen = new Set<string>()
  for (const name of Object.keys(value)) {
    if (!ENVIRONMENT_NAME_PATTERN.test(name)) {
      throw new AgentCatalogError('invalid-agent', `launch.env name "${name}" is not a valid environment variable name`)
    }
    const key = environmentNameKey(name)
    if (seen.has(key)) {
      throw new AgentCatalogError('invalid-agent', `launch.env contains duplicate names that differ only by case: "${name}"`)
    }
    seen.add(key)
  }
  return { ...value } as Record<string, string>
}

function asSecretEnvironment(value: unknown): Record<string, string> | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) {
    throw new AgentCatalogError('invalid-agent', 'launch.secretEnv must be an object of credential references')
  }
  const result: Record<string, string> = {}
  const seen = new Set<string>()
  for (const [name, reference] of Object.entries(value)) {
    if (!ENVIRONMENT_NAME_PATTERN.test(name)) {
      throw new AgentCatalogError('invalid-agent', `launch.secretEnv name "${name}" is not a valid environment variable name`)
    }
    if (typeof reference !== 'string' || !ENVIRONMENT_NAME_PATTERN.test(reference)) {
      throw new AgentCatalogError(
        'invalid-agent',
        `launch.secretEnv["${name}"] must name a DSH credential reference (an environment-style identifier)`,
      )
    }
    const key = environmentNameKey(name)
    if (seen.has(key)) {
      throw new AgentCatalogError('invalid-agent', `launch.secretEnv contains duplicate names that differ only by case: "${name}"`)
    }
    seen.add(key)
    result[name] = reference
  }
  return result
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const PROVIDER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * Normalize a string into a DSH provider segment. Provider ids are persistent
 * session data, so callers should keep their existing ids once assigned.
 */
function providerSegment(value: string): string {
  const segment = value.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return segment.length === 0 ? 'mode' : segment
}

function currentModelId(agentId: string): string {
  return `__${agentId.replace(/[^A-Za-z0-9_]/g, '_')}_current__`
}

function defaultMode(agentId: string, previous: readonly AgentModeDefinition[] = []): AgentModeDefinition {
  const existing = previous.find((mode) => mode.id === 'default')
  return {
    id: 'default',
    label: 'Default',
    providerId: existing?.providerId ?? `${agentId}-default`,
  }
}

function assignProviderIds(
  agentId: string,
  discovered: readonly AgentDiscoveredMode[],
  previous: readonly AgentModeDefinition[] = [],
): AgentModeDefinition[] {
  if (discovered.length === 0) return [defaultMode(agentId, previous)]
  const previousByKey = new Map<string, AgentModeDefinition>()
  for (const mode of previous) {
    previousByKey.set(mode.acpModeId ?? mode.id, mode)
  }
  const usedIds = new Set<string>()
  const usedProviders = new Set<string>()
  const modes: AgentModeDefinition[] = []
  for (const [index, entry] of discovered.entries()) {
    const baseId = entry.id.trim().length === 0 ? `mode-${index + 1}` : entry.id.trim()
    let id = baseId
    let suffix = 2
    while (usedIds.has(id)) id = `${baseId}-${suffix++}`
    usedIds.add(id)
    const key = entry.acpModeId ?? id
    const prior = previousByKey.get(key)
    let providerId = prior?.providerId ?? `${agentId}-${providerSegment(id)}`
    if (usedProviders.has(providerId) || providerId === agentId) {
      let next = 2
      const base = providerId
      while (usedProviders.has(`${base}-${next}`)) next += 1
      providerId = `${base}-${next}`
    }
    usedProviders.add(providerId)
    modes.push({
      id,
      label: entry.label.trim().length === 0 ? id : entry.label.trim(),
      ...(entry.description === undefined ? {} : { description: entry.description }),
      ...(entry.acpModeId === undefined ? {} : { acpModeId: entry.acpModeId }),
      providerId,
    })
  }
  return modes
}

function normalizeModes(
  agentId: string,
  rawModes: unknown,
  previous: readonly AgentModeDefinition[] = [],
): AgentModeDefinition[] {
  if (rawModes === undefined) return assignProviderIds(agentId, [], previous)
  if (!Array.isArray(rawModes)) {
    throw new AgentCatalogError('invalid-agent', 'modes must be an array')
  }
  if (rawModes.length === 0) return assignProviderIds(agentId, [], previous)
  const previousById = new Map(previous.map((mode) => [mode.id, mode]))
  const seenIds = new Set<string>()
  const seenProviders = new Set<string>()
  const modes: AgentModeDefinition[] = []
  for (const [index, raw] of rawModes.entries()) {
    const value = asRecord(raw, `modes[${index}]`)
    const id = asString(value.id, `modes[${index}].id`)
    if (seenIds.has(id)) throw new AgentCatalogError('invalid-agent', `duplicate mode id "${id}"`)
    seenIds.add(id)
    const label = asString(value.label, `modes[${index}].label`)
    const acpModeId = asOptionalString(value.acpModeId, `modes[${index}].acpModeId`)
    const prior = previousById.get(id)
    const suppliedProvider = asOptionalString(value.providerId, `modes[${index}].providerId`)
    const providerId = suppliedProvider ?? prior?.providerId ?? `${agentId}-${providerSegment(id)}`
    if (!PROVIDER_PATTERN.test(providerId)) {
      throw new AgentCatalogError('invalid-agent', `invalid provider id "${providerId}"`)
    }
    if (seenProviders.has(providerId)) {
      throw new AgentCatalogError('invalid-agent', `duplicate provider id "${providerId}"`)
    }
    seenProviders.add(providerId)
    modes.push({
      id,
      label,
      ...(asOptionalString(value.description, `modes[${index}].description`) === undefined
        ? {}
        : { description: asOptionalString(value.description, `modes[${index}].description`) }),
      ...(acpModeId === undefined ? {} : { acpModeId }),
      providerId,
    })
  }
  return modes
}

function normalizeAgent(
  raw: unknown,
  previous?: AgentDefinition,
): AgentDefinition {
  const value = asRecord(raw, 'agent')
  const id = asString(value.id, 'agent.id')
  if (!ID_PATTERN.test(id)) {
    throw new AgentCatalogError('invalid-agent', 'agent.id may contain only letters, digits, dots, underscores, and hyphens')
  }
  if (id === RESERVED_NATIVE_AGENT_ID) {
    throw new AgentCatalogError('invalid-agent', `agent id "${id}" is reserved`)
  }
  const protocol = asString(value.protocol, 'agent.protocol')
  const launchValue = asRecord(value.launch, 'agent.launch')
  const environment = asEnvironment(launchValue.env)
  const secretEnvironment = asSecretEnvironment(launchValue.secretEnv)
  if (environment !== undefined && secretEnvironment !== undefined) {
    const plainKeys = new Set(Object.keys(environment).map(environmentNameKey))
    for (const name of Object.keys(secretEnvironment)) {
      if (plainKeys.has(environmentNameKey(name))) {
        throw new AgentCatalogError(
          'invalid-agent',
          `launch.secretEnv["${name}"] must not override the same variable in launch.env (names are compared case-insensitively)`,
        )
      }
    }
  }
  const launch = {
    command: asString(launchValue.command, 'agent.launch.command'),
    args: asStringArray(launchValue.args, 'agent.launch.args'),
    ...(asOptionalString(launchValue.cwd, 'agent.launch.cwd') === undefined
      ? {}
      : { cwd: asOptionalString(launchValue.cwd, 'agent.launch.cwd') }),
    ...(environment === undefined ? {} : { env: environment }),
    ...(secretEnvironment === undefined ? {} : { secretEnv: secretEnvironment }),
    ...(typeof launchValue.shell === 'boolean' ? { shell: launchValue.shell } : {}),
  }
  const modes = normalizeModes(id, value.modes, previous?.modes ?? [])
  const defaultModeIdValue = asOptionalString(value.defaultModeId, 'agent.defaultModeId')
  const defaultModeId = defaultModeIdValue !== undefined && modes.some((mode) => mode.id === defaultModeIdValue)
    ? defaultModeIdValue
    : modes[0]?.id
  const rawCapabilities = value.capabilities
  if (rawCapabilities !== undefined && !Array.isArray(rawCapabilities)) {
    throw new AgentCatalogError('invalid-agent', 'agent.capabilities must be an array')
  }
  const capabilities = rawCapabilities === undefined
    ? undefined
    : ([...rawCapabilities].filter((entry) => typeof entry === 'string') as AgentDefinition['capabilities'])
  const version = asOptionalString(value.version, 'agent.version')
  const metadata = value.metadata === undefined
    ? undefined
    : asRecord(value.metadata, 'agent.metadata')
  const modelContextWindow = value.modelContextWindow
  if (modelContextWindow !== undefined
    && (typeof modelContextWindow !== 'number' || !Number.isInteger(modelContextWindow) || modelContextWindow <= 0)) {
    throw new AgentCatalogError('invalid-agent', 'agent.modelContextWindow must be a positive integer')
  }
  const discoverModels = value.discoverModels
  if (discoverModels !== undefined && typeof discoverModels !== 'boolean') {
    throw new AgentCatalogError('invalid-agent', 'agent.discoverModels must be a boolean')
  }
  const rawToolBridge = value.toolBridge
  if (rawToolBridge !== undefined && rawToolBridge !== 'off'
    && rawToolBridge !== 'skills' && rawToolBridge !== 'context') {
    throw new AgentCatalogError('invalid-agent', 'agent.toolBridge must be "off", "skills", or "context"')
  }
  const toolBridge = rawToolBridge === 'skills' || rawToolBridge === 'context'
    ? rawToolBridge
    : undefined
  return {
    id,
    name: asString(value.name, 'agent.name'),
    ...(asOptionalString(value.description, 'agent.description') === undefined
      ? {}
      : { description: asOptionalString(value.description, 'agent.description') }),
    protocol,
    launch,
    modes,
    ...(defaultModeId === undefined ? {} : { defaultModeId }),
    ...(capabilities === undefined ? {} : { capabilities }),
    ...(version === undefined ? {} : { version }),
    ...(metadata === undefined ? {} : { metadata }),
    ...(typeof modelContextWindow === 'number' ? { modelContextWindow } : {}),
    ...(typeof discoverModels === 'boolean' ? { discoverModels } : {}),
    ...(toolBridge === undefined ? {} : { toolBridge }),
  }
}

/**
 * Only these fields affect the runtime, adapter routes, or provider behavior.
 * Display-name, description, and default-mode changes update the live view
 * without unloading the Agent and closing its ACP sessions.
 */
function canonicalEnvironment(
  environment: Readonly<Record<string, string>> | undefined,
): Record<string, string> | undefined {
  if (environment === undefined) return undefined
  const sorted: Record<string, string> = {}
  for (const name of Object.keys(environment).sort()) sorted[name] = environment[name] as string
  return sorted
}

function canonicalLaunch(
  launch: AgentLaunchDefinition,
): Record<string, unknown> {
  return {
    ...launch,
    ...(launch.env === undefined ? {} : { env: canonicalEnvironment(launch.env) }),
    ...(launch.secretEnv === undefined ? {} : { secretEnv: canonicalEnvironment(launch.secretEnv) }),
  }
}

export function activationFingerprintOf(definition: AgentDefinition): string {
  return JSON.stringify({
    id: definition.id,
    protocol: definition.protocol,
    launch: canonicalLaunch(definition.launch),
    modes: definition.modes,
    capabilities: definition.capabilities,
    version: definition.version,
    metadata: definition.metadata,
    modelContextWindow: definition.modelContextWindow,
    discoverModels: definition.discoverModels,
    toolBridge: definition.toolBridge,
  })
}

function configOf(definition: AgentDefinition): Record<string, unknown> {
  return {
    id: definition.id,
    name: definition.name,
    ...(definition.description === undefined ? {} : { description: definition.description }),
    protocol: definition.protocol,
    launch: {
      command: definition.launch.command,
      args: [...definition.launch.args],
      ...(definition.launch.cwd === undefined ? {} : { cwd: definition.launch.cwd }),
      ...(definition.launch.env === undefined ? {} : { env: { ...definition.launch.env } }),
      ...(definition.launch.secretEnv === undefined
        ? {}
        : { secretEnv: { ...definition.launch.secretEnv } }),
      ...(definition.launch.shell === undefined ? {} : { shell: definition.launch.shell }),
    },
    modes: definition.modes.map((mode) => ({
      id: mode.id,
      label: mode.label,
      ...(mode.description === undefined ? {} : { description: mode.description }),
      ...(mode.acpModeId === undefined ? {} : { acpModeId: mode.acpModeId }),
      providerId: mode.providerId,
    })),
    ...(definition.defaultModeId === undefined ? {} : { defaultModeId: definition.defaultModeId }),
    ...(definition.capabilities === undefined ? {} : { capabilities: [...definition.capabilities] }),
    ...(definition.version === undefined ? {} : { version: definition.version }),
    ...(definition.metadata === undefined ? {} : { metadata: { ...definition.metadata } }),
    ...(definition.modelContextWindow === undefined ? {} : { modelContextWindow: definition.modelContextWindow }),
    ...(definition.discoverModels === undefined ? {} : { discoverModels: definition.discoverModels }),
    ...(definition.toolBridge === undefined ? {} : { toolBridge: definition.toolBridge }),
  }
}

function modeViews(modes: readonly AgentModeDefinition[]): AgentModeView[] {
  return modes.map((mode) => ({ ...mode, kind: 'provider' as const }))
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Host service that owns external agent definitions, activates them as DSH
 * runtimes and LLM provider routes, and exposes owner-only management RPC
 * for the Client UI.
 */
export class AgentCatalogService extends Service {
  static inject = ['agentRuntimes', 'llm', 'agents']

  static Config = z.object({
    customAgents: z.array(z.any()).default([]).volatile(),
    seededDefaults: z.array(z.string()).default([]).volatile(),
    probeTimeoutMs: z.number().default(30_000),
  })

  private readonly templates = new Map<string, AgentDefinition>()
  private readonly backends = new Map<string, AgentBackend>()
  private readonly active = new Map<string, ActiveEntry>()
  private readonly errors = new Map<string, string>()
  private customRaw: unknown[] = []
  private customDefinitions: AgentDefinition[] = []
  private seededDefaults = new Set<string>()
  private readonly probeTimeoutMs: number
  private readonly sessionBindings: AgentSessionBindingStore
  private queue: Promise<void> = Promise.resolve()
  private configQueue: Promise<void> = Promise.resolve()
  private disposed = false

  constructor(
    private readonly ownerContext: Context,
    private readonly config: AgentCatalogPluginConfig,
  ) {
    super(ownerContext, 'agentCatalog')
    const probeTimeout = readField<number>(config.probeTimeoutMs) ?? 30_000
    if (!Number.isFinite(probeTimeout) || probeTimeout <= 0) {
      throw new AgentCatalogError('invalid-config', 'probeTimeoutMs must be a positive number')
    }
    this.probeTimeoutMs = probeTimeout
    this.sessionBindings = new AgentSessionBindingStore(ownerContext)
    this.registerBackendInternal(acpAgentBackend, false)
    this.customRaw = [...(readField<readonly unknown[]>(config.customAgents) ?? [])]
    this.seededDefaults = readStringSet(config.seededDefaults)
    this.reloadCustomDefinitions()
    this.ownerContext.effect(() => () => this.disposeAll(), 'agent-catalog: active agents')
    this.ownerContext.effect(
      () => (this.ownerContext as unknown as {
        on(name: string, listener: () => void): () => void
      }).on('loader/volatile-update', () => {
        this.customRaw = [...(readField<readonly unknown[]>(this.config.customAgents) ?? [])]
        this.seededDefaults = readStringSet(this.config.seededDefaults)
        this.reloadCustomDefinitions()
        this.scheduleReconcile()
      }),
      'agent-catalog: config changes',
    )
    this.ownerContext.effect(
      () => this.ownerContext.on('session/disposed', (session) => {
        const id = String(session.id)
        for (const entry of this.active.values()) {
          void entry.backend.releaseSession(id).catch(() => {})
        }
      }),
      'agent-catalog: session cleanup',
    )
    this.registerRpc()
    this.ownerContext.inject(['settings' as never], (child) => {
      const settings = (child as unknown as {
        settings?: {
          configure(options: { readonly auto: boolean }, fiber: unknown): () => void
        }
      }).settings
      if (settings !== undefined) {
        child.effect(
          () => settings.configure({ auto: false }, this.ownerContext.fiber),
          'agent-catalog: custom settings page',
        )
      }
    })
    this.scheduleReconcile()
  }

  /** Attach an optional owner-only RPC channel to the browser connection. */
  private registerRpc(): void {
    const inject = this.ownerContext.inject as unknown as (
      names: readonly string[],
      callback: (child: Context) => void,
    ) => void
    inject.call(this.ownerContext, ['connection', 'webServer'], (child) => {
      const connection = (child as unknown as {
        connection: {
          rpc: {
            handle(
              channel: string,
              handler: (
                endpoint: string,
                payload: unknown,
                signal: AbortSignal,
                peer: RpcPeerLike,
              ) => Promise<RpcHandlerResult>,
            ): () => Promise<void>
          }
        }
      }).connection
      child.effect(() => {
        try {
          return connection.rpc.handle(AGENT_CATALOG_RPC_CHANNEL, (endpoint, payload, signal, peer) =>
            this.handleRpc(endpoint, payload, signal, peer))
        } catch (error) {
          console.error('dsh-agent-catalog: browser RPC registration failed', error)
          return () => {}
        }
      }, 'agent-catalog: browser rpc')
    })
  }

  /** Register a protocol backend. ACP is built in; future protocols can add theirs. */
  registerBackend(backend: AgentBackend): () => void {
    const dispose = this.registerBackendInternal(backend, true)
    this.scheduleReconcile()
    return dispose
  }

  private registerBackendInternal(backend: AgentBackend, removable: boolean): () => void {
    if (backend.protocol.trim().length === 0) {
      throw new AgentCatalogError('invalid-backend', 'protocol backend requires a protocol id')
    }
    if (this.backends.has(backend.protocol)) {
      throw new AgentCatalogError('invalid-backend', `protocol backend "${backend.protocol}" is already registered`)
    }
    this.backends.set(backend.protocol, backend)
    return () => {
      if (removable && this.backends.get(backend.protocol) === backend) {
        this.backends.delete(backend.protocol)
        this.scheduleReconcile()
      }
    }
  }

  /**
   * Register a built-in agent template. The returned disposer removes the
   * template and closes its active runtime, if any.
   */
  registerTemplate(template: AgentTemplate): () => void {
    const defined = normalizeAgent(template)
    if (this.templates.has(defined.id)) {
      throw new AgentCatalogError('invalid-agent', `agent id "${defined.id}" is already registered`)
    }
    this.templates.set(defined.id, defined)
    this.scheduleReconcile()
    return () => {
      if (this.templates.get(defined.id) !== defined) return
      this.templates.delete(defined.id)
      this.scheduleReconcile()
    }
  }

  private reloadCustomDefinitions(): void {
    const definitions: AgentDefinition[] = []
    const seen = new Set<string>()
    for (const raw of this.customRaw) {
      try {
        const previous = isRecord(raw) && typeof raw.id === 'string'
          ? this.customDefinitions.find((entry) => entry.id === raw.id)
          : undefined
        const definition = normalizeAgent(raw, previous)
        if (seen.has(definition.id)) continue
        seen.add(definition.id)
        definitions.push(definition)
      } catch {
        // Invalid hand-written entries stay in config; the settings page only shows valid agents.
      }
    }
    this.customDefinitions = definitions
  }

  private desiredDefinitions(): AgentDefinition[] {
    const desired: AgentDefinition[] = []
    const seen = new Set<string>()
    for (const definition of this.customDefinitions) {
      if (seen.has(definition.id)) continue
      seen.add(definition.id)
      desired.push(definition)
    }
    for (const [id, definition] of this.templates) {
      if (seen.has(id) || this.seededDefaults.has(id)) continue
      seen.add(id)
      desired.push(definition)
    }
    return desired
  }

  private backendContext(): AgentBackendContext {
    const imageResolverAvailable = canResolveDshImage(this.ownerContext)
    return {
      resolveCwd: (dshSessionId) => resolveDshCwd(this.ownerContext, dshSessionId),
      resolvePermission: (event, context) => resolveDshPermission(this.ownerContext, event, context),
      sessionBindings: this.sessionBindings,
      ...(imageResolverAvailable
        ? { resolveImage: (attachment, signal) => resolveDshImage(this.ownerContext, attachment, signal) }
        : {}),
      openToolBridge: (dshSessionId, mode = 'skills') => startDshReadOnlyBridge(
        this.ownerContext,
        dshSessionId,
        { includeGoal: mode === 'context' },
      ),
      resolveSecretEnv: (secretEnv, signal) => this.resolveSecretEnv(secretEnv, signal),
    }
  }

  /**
   * Resolve DSH credential references for one launch. Values never enter
   * AgentDefinition, AgentView, logs or error text; failures are fail-closed.
   */
  private async resolveSecretEnv(
    secretEnv: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ): Promise<Readonly<Record<string, string>>> {
    const entries = Object.entries(secretEnv)
    if (entries.length === 0) return {}
    let credentials: {
      resolve?(reference: string): Promise<{ readonly value?: unknown } | undefined>
    } | undefined
    try {
      credentials = (this.ownerContext as unknown as {
        get(name: string, required?: boolean): unknown
      }).get('credentials') as typeof credentials
    } catch {
      credentials = undefined
    }
    if (credentials === undefined || typeof credentials.resolve !== 'function') {
      throw new Error('DSH credentials service is unavailable; cannot resolve secret environment references')
    }
    const resolved: Record<string, string> = {}
    for (const [name, reference] of entries) {
      if (signal?.aborted) throw new Error('credential resolution was cancelled')
      if (!ENVIRONMENT_NAME_PATTERN.test(name) || !ENVIRONMENT_NAME_PATTERN.test(reference)) {
        throw new Error(`secret environment reference for ${name} is invalid`)
      }
      let value: unknown
      try {
        value = (await credentials.resolve(reference))?.value
      } catch {
        throw new Error(`could not resolve the DSH credential reference for ${name}`)
      }
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error(`the DSH credential reference for ${name} is not configured`)
      }
      resolved[name] = value
    }
    return resolved
  }

  private scheduleReconcile(): Promise<void> {
    const run = async () => {
      if (this.disposed) return
      try {
        await this.reconcile()
      } catch (error) {
        // A single failed reconciliation must not poison the queue forever.
        console.error('dsh-agent-catalog: agent reconciliation failed', error)
      }
    }
    this.queue = this.queue.then(run, run)
    return this.queue
  }

  /** Wait until all currently queued reconciliation work settles. */
  async idle(): Promise<void> {
    await this.queue
    await this.configQueue
  }

  /** Serialize config writes and their in-memory bookkeeping with the editor lock. */
  private withConfigQueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.configQueue.then(operation, operation)
    this.configQueue = result.then(() => undefined, () => undefined)
    return result
  }

  /**
   * Package-provided Agent defaults are seeded into the local definition list
   * once. After that, the Agent is an ordinary local definition: editing and
   * deleting it behave like any user-added Agent. An id stays in
   * `seededDefaults` after deletion so a still-installed package does not
   * silently recreate it.
   */
  private async seedTemplateDefaults(): Promise<void> {
    if (this.disposed) return
    await this.withConfigQueue(async () => {
      if (this.disposed || !this.needsDefaultSeeding()) return
      const entry = (this.ownerContext.fiber as unknown as { entry?: unknown }).entry
      const editor = this.ownerContext.get('configEditor' as never) as ConfigEditorLike | undefined
      if (entry === undefined || editor === undefined) return
      let nextCustom: unknown[] | undefined
      let nextSeeded: Set<string> | undefined
      try {
        await editor.edit(entry, (current) => {
          const currentCustom = Array.isArray(current.customAgents)
            ? [...current.customAgents]
            : []
          const currentSeeded = readStringSet(current.seededDefaults)
          const seeded = new Set(currentSeeded)
          const existing = new Set(currentCustom
            .filter(isRecord)
            .map((entry) => entry.id)
            .filter((id): id is string => typeof id === 'string'))
          const definitionsToSeed: AgentDefinition[] = []
          for (const [id, template] of this.templates) {
            if (seeded.has(id)) continue
            seeded.add(id)
            if (!existing.has(id)) definitionsToSeed.push(template)
          }
          if (seeded.size === currentSeeded.size) {
            nextCustom = currentCustom
            nextSeeded = seeded
            return current
          }
          const updated = [...currentCustom, ...definitionsToSeed.map(configOf)]
          nextCustom = updated
          nextSeeded = seeded
          return {
            ...current,
            customAgents: updated,
            seededDefaults: [...seeded],
          }
        })
      } catch {
        return
      }
      if (nextCustom !== undefined && nextSeeded !== undefined) {
        this.customRaw = nextCustom
        this.seededDefaults = nextSeeded
        this.reloadCustomDefinitions()
      }
    })
  }

  private needsDefaultSeeding(): boolean {
    for (const id of this.templates.keys()) {
      if (!this.seededDefaults.has(id)) return true
    }
    return false
  }

  private async reconcile(): Promise<void> {
    await this.seedTemplateDefaults()
    const desired = this.desiredDefinitions()
    const desiredById = new Map(desired.map((entry) => [entry.id, entry]))

    for (const [id, entry] of [...this.active]) {
      const next = desiredById.get(id)
      if (next !== undefined && entry.fingerprint === activationFingerprintOf(next)) {
        try {
          if (entry.definition.name !== next.name && entry.backend.refreshDefinition !== undefined) {
            await entry.backend.refreshDefinition(next)
            entry.unregisterLlm.replace(next.modes.map((mode) => mode.providerId))
          }
          entry.definition = next
          continue
        } catch {
          // Refreshing display metadata must not break an active Agent; fall
          // through and rebuild it if the refresh itself failed.
        }
      }
      this.errors.delete(id)
      this.active.delete(id)
      await this.unregister(entry)
    }

    for (const definition of desired) {
      if (this.active.has(definition.id)) continue
      const backend = this.backends.get(definition.protocol)
      if (backend === undefined) {
        this.errors.set(definition.id, `protocol backend "${definition.protocol}" is not registered`)
        continue
      }
      let candidate: ActiveAgentBackend | undefined
      let unregisterLlm: AdapterRegistrationHandle | undefined
      let unregisterRuntime: (() => void) | undefined
      try {
        candidate = await backend.activate(definition, this.backendContext())
        if (candidate.routes.length === 0) {
          throw new AgentCatalogError('invalid-agent', `agent "${definition.id}" registered no provider routes`)
        }
        unregisterRuntime = this.ownerContext.agentRuntimes.register(candidate.runtime)
        unregisterLlm = this.ownerContext.llm.registerAdapter(
          candidate.routes.map((route) => route.provider),
          candidate.adapter,
        )
        if (this.disposed) {
          unregisterLlm()
          unregisterRuntime()
          await candidate.dispose()
          continue
        }
        this.errors.delete(definition.id)
        this.active.set(definition.id, {
          definition,
          fingerprint: activationFingerprintOf(definition),
          backend: candidate,
          unregisterRuntime,
          unregisterLlm,
        })
      } catch (error) {
        if (unregisterLlm !== undefined) unregisterLlm()
        if (unregisterRuntime !== undefined) unregisterRuntime()
        if (candidate !== undefined) await candidate.dispose().catch(() => {})
        this.errors.set(definition.id, errorMessage(error))
      }
    }
  }

  private async unregister(entry: ActiveEntry): Promise<void> {
    try {
      entry.unregisterLlm()
    } catch (error) {
      console.error('dsh-agent-catalog: failed to unregister LLM adapter', error)
    }
    try {
      entry.unregisterRuntime()
    } catch (error) {
      console.error('dsh-agent-catalog: failed to unregister agent runtime', error)
    }
    await entry.backend.dispose().catch(() => {})
  }

  private async disposeAll(): Promise<void> {
    this.disposed = true
    const active = [...this.active.values()]
    this.active.clear()
    await Promise.allSettled(active.map((entry) => this.unregister(entry)))
    await this.sessionBindings.dispose()
  }

  /** Resolve the view for one active or configured agent. */
  private viewOf(definition: AgentDefinition): AgentView {
    const error = this.errors.get(definition.id)
    const template = this.templates.get(definition.id)
    const canResetToDefault = template !== undefined
      && JSON.stringify(configOf(template)) !== JSON.stringify(configOf(definition))
    return {
      id: definition.id,
      name: definition.name,
      ...(definition.description === undefined ? {} : { description: definition.description }),
      protocol: definition.protocol,
      ...(error === undefined ? {} : { error }),
      modes: modeViews(definition.modes),
      providerIds: definition.modes.map((mode) => mode.providerId),
      ...(definition.defaultModeId === undefined ? {} : { defaultModeId: definition.defaultModeId }),
      launch: definition.launch,
      ...(definition.capabilities === undefined ? {} : { capabilities: definition.capabilities }),
      ...(definition.version === undefined ? {} : { version: definition.version }),
      ...(definition.metadata === undefined ? {} : { metadata: definition.metadata }),
      ...(definition.modelContextWindow === undefined ? {} : { contextWindow: definition.modelContextWindow }),
      ...(definition.discoverModels === undefined ? {} : { discoverModels: definition.discoverModels }),
      ...(definition.toolBridge === undefined ? {} : { toolBridge: definition.toolBridge }),
      ...(canResetToDefault ? { canResetToDefault: true } : {}),
    }
  }

  /** List all effective agents after pending seeding and activation settle. */
  async list(): Promise<AgentView[]> {
    await this.idle()
    if (this.needsDefaultSeeding()) await this.scheduleReconcile()
    const views: AgentView[] = []
    for (const definition of this.customDefinitions) {
      views.push(this.viewOf(definition))
    }
    for (const [id, definition] of this.templates) {
      if (this.seededDefaults.has(id) || this.customDefinitions.some((entry) => entry.id === id)) continue
      views.push(this.viewOf(definition))
    }
    return views
  }

  private probeWithTimeout(
    definition: AgentDefinition,
    signal: AbortSignal,
  ): Promise<AgentBackendProbeResult> {
    const backend = this.backends.get(definition.protocol)
    if (backend === undefined) {
      return Promise.reject(
        new AgentCatalogError('unsupported-protocol', `protocol backend "${definition.protocol}" is not registered`),
      )
    }
    const controller = new AbortController()
    return new Promise<AgentBackendProbeResult>((resolve, reject) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const cleanup = () => {
        if (timer !== undefined) clearTimeout(timer)
        timer = undefined
        signal.removeEventListener('abort', onAbortSignal)
      }
      const finish = (outcome: { readonly value: AgentBackendProbeResult } | { readonly error: unknown }) => {
        if (settled) return
        settled = true
        cleanup()
        if ('error' in outcome) reject(outcome.error)
        else resolve(outcome.value)
      }
      const onAbortSignal = () => {
        controller.abort()
        finish({ error: new AgentCatalogError('probe-cancelled', 'Connection test was cancelled') })
      }
      timer = setTimeout(() => {
        controller.abort()
        finish({ error: new AgentCatalogError('probe-timeout', 'Connection test timed out') })
      }, this.probeTimeoutMs)
      if (signal.aborted) {
        onAbortSignal()
        return
      }
      signal.addEventListener('abort', onAbortSignal, { once: true })
      let attempt: Promise<AgentBackendProbeResult>
      try {
        attempt = Promise.resolve(backend.probe(definition, controller.signal, this.backendContext()))
      } catch (error) {
        finish({ error })
        return
      }
      attempt.then(
        (value) => finish({ value }),
        (error) => {
          if (signal.aborted) {
            finish({ error: new AgentCatalogError('probe-cancelled', 'Connection test was cancelled', { cause: error }) })
          } else {
            finish({ error })
          }
        },
      )
    })
  }

  /** Probe a draft through its protocol backend without persisting it. */
  async probe(draft: unknown, signal: AbortSignal): Promise<AgentProbeResult> {
    const definition = normalizeAgent(asRecord(draft, 'draft'))
    const result = await this.probeWithTimeout(definition, signal)
    return {
      modes: assignProviderIds(definition.id, result.modes, definition.modes),
      models: result.models,
    }
  }

  private validateIdentifier(definition: AgentDefinition): void {
    if (definition.id === RESERVED_NATIVE_AGENT_ID) {
      throw new AgentCatalogError('invalid-agent', `agent id "${definition.id}" is reserved`)
    }
  }

  private validateProviderIds(definition: AgentDefinition): void {
    const seen = new Set<string>()
    for (const mode of definition.modes) {
      if (!PROVIDER_PATTERN.test(mode.providerId)) {
        throw new AgentCatalogError('invalid-agent', `invalid provider id "${mode.providerId}"`)
      }
      if (seen.has(mode.providerId)) {
        throw new AgentCatalogError('invalid-agent', `duplicate provider id "${mode.providerId}"`)
      }
      seen.add(mode.providerId)
    }
    const others = this.desiredDefinitions().filter((entry) => entry.id !== definition.id)
    for (const other of others) {
      for (const mode of other.modes) {
        if (seen.has(mode.providerId)) {
          throw new AgentCatalogError(
            'provider-collision',
            `provider id "${mode.providerId}" is already owned by agent "${other.id}"`,
          )
        }
      }
    }
    let existing: readonly { id: string }[] = []
    try {
      existing = this.ownerContext.llm.listProviders()
    } catch (error) {
      throw new AgentCatalogError(
        'provider-check-unavailable',
        `Could not verify existing provider ids; refusing to save the agent (${error instanceof Error ? error.message : String(error)}).`,
      )
    }
    const active = this.active.get(definition.id)
    const own = new Set(active?.definition.modes.map((mode) => mode.providerId) ?? [])
    for (const provider of existing) {
      if (own.has(provider.id)) continue
      if (seen.has(provider.id)) {
        throw new AgentCatalogError(
          'provider-collision',
          `provider id "${provider.id}" is already registered in DSH`,
        )
      }
    }
  }

  /** Persist one custom agent draft; settings RPC calls this. */
  async save(draft: unknown, signal: AbortSignal): Promise<AgentView> {
    const input = asRecord(draft, 'draft')
    const idValue = asString(input.id, 'agent.id')
    if (!ID_PATTERN.test(idValue)) {
      throw new AgentCatalogError('invalid-agent', 'agent.id may contain only letters, digits, dots, underscores, and hyphens')
    }
    if (idValue === RESERVED_NATIVE_AGENT_ID) {
      throw new AgentCatalogError('invalid-agent', `agent id "${idValue}" is reserved`)
    }
    await this.withConfigQueue(async () => {
      const previous = this.customDefinitions.find((entry) => entry.id === idValue)
        ?? this.templates.get(idValue)
      let definition = normalizeAgent(input, previous)
      this.validateIdentifier(definition)
      if (definition.modes.length === 0 || input.modes === undefined
        || (Array.isArray(input.modes) && input.modes.length === 0)) {
        const discovered = await this.probeWithTimeout(definition, signal)
        const modes = assignProviderIds(definition.id, discovered.modes, previous?.modes ?? [])
        definition = {
          ...definition,
          modes,
          defaultModeId: previous?.defaultModeId !== undefined
            && modes.some((mode) => mode.id === previous.defaultModeId)
            ? previous.defaultModeId
            : modes[0]?.id,
        }
      }
      this.validateIdentifier(definition)
      this.validateProviderIds(definition)
      const entry = (this.ownerContext.fiber as unknown as { entry?: unknown }).entry
      const editor = this.ownerContext.get('configEditor' as never) as ConfigEditorLike | undefined
      if (entry === undefined || editor === undefined) {
        throw new AgentCatalogError(
          'config-unavailable',
          'Agent configuration cannot be saved in this profile (configEditor is unavailable).',
        )
      }
      let next: unknown[] = [...this.customRaw]
      let nextSeeded = new Set(this.seededDefaults)
      await editor.edit(entry, (current) => {
        const currentCustom = Array.isArray(current.customAgents)
          ? [...current.customAgents]
          : []
        const currentSeeded = readStringSet(current.seededDefaults)
        const updated = this.withCustomWith(definition, currentCustom)
        const seeded = new Set(currentSeeded)
        if (this.templates.has(definition.id)) seeded.add(definition.id)
        const seededChanged = seeded.size !== currentSeeded.size
        next = updated
        nextSeeded = seeded
        return {
          ...current,
          customAgents: updated,
          ...(seededChanged ? { seededDefaults: [...seeded] } : {}),
        }
      })
      this.customRaw = next
      this.seededDefaults = nextSeeded
      this.reloadCustomDefinitions()
    })
    await this.scheduleReconcile()
    const saved = this.customDefinitions.find((candidate) => candidate.id === idValue)
    if (saved === undefined) {
      throw new AgentCatalogError('internal', `saved agent "${idValue}" could not be reloaded`)
    }
    return this.viewOf(saved)
  }

  private withCustomWith(definition: AgentDefinition, base: readonly unknown[] = this.customRaw): unknown[] {
    const next: unknown[] = []
    let replaced = false
    for (const raw of base) {
      if (isRecord(raw) && raw.id === definition.id) {
        if (!replaced) {
          next.push(configOf(definition))
          replaced = true
        }
      } else {
        next.push(raw)
      }
    }
    if (!replaced) next.push(configOf(definition))
    return next
  }

  /** Remove one Agent definition, including a seeded package default. */
  async remove(id: string): Promise<void> {
    if (id === RESERVED_NATIVE_AGENT_ID) {
      throw new AgentCatalogError('invalid-agent', `agent id "${id}" is reserved`)
    }
    await this.withConfigQueue(async () => {
      const isTemplate = this.templates.has(id)
      const isCustom = this.customDefinitions.some((entry) => entry.id === id)
      if (!isCustom && !(isTemplate && !this.seededDefaults.has(id))) {
        throw new AgentCatalogError('unknown-agent', `agent "${id}" was not found`)
      }
      const entry = (this.ownerContext.fiber as unknown as { entry?: unknown }).entry
      const editor = this.ownerContext.get('configEditor' as never) as ConfigEditorLike | undefined
      if (entry === undefined || editor === undefined) {
        throw new AgentCatalogError(
          'config-unavailable',
          'Agent configuration cannot be saved in this profile (configEditor is unavailable).',
        )
      }
      let next: unknown[] = [...this.customRaw]
      let nextSeeded = new Set(this.seededDefaults)
      await editor.edit(entry, (current) => {
        const currentCustom = Array.isArray(current.customAgents)
          ? [...current.customAgents]
          : []
        const updated = currentCustom.filter((raw) => !(isRecord(raw) && raw.id === id))
        const currentSeeded = readStringSet(current.seededDefaults)
        const seeded = new Set(currentSeeded)
        if (isTemplate) seeded.add(id)
        const seededChanged = seeded.size !== currentSeeded.size
        next = updated
        nextSeeded = seeded
        return {
          ...current,
          customAgents: updated,
          ...(seededChanged ? { seededDefaults: [...seeded] } : {}),
        }
      })
      this.customRaw = next
      this.seededDefaults = nextSeeded
      this.reloadCustomDefinitions()
    })
    await this.scheduleReconcile()
  }

  /**
   * Re-add missing package-default Agents. Existing stored definitions
   * (including edited ones) are left untouched; deleting an edited default
   * first and then restoring gives a fresh copy of the package default.
   */
  async restoreDefaults(): Promise<string[]> {
    let restored: string[] = []
    let shouldReconcile = false
    await this.withConfigQueue(async () => {
      if (this.templates.size === 0) return
      const existing = new Set(this.customDefinitions.map((definition) => definition.id))
      const previewSeeded = new Set(this.seededDefaults)
      let previewCount = 0
      for (const [id] of this.templates) {
        previewSeeded.add(id)
        if (!existing.has(id)) previewCount += 1
      }
      if (previewCount === 0 && previewSeeded.size === this.seededDefaults.size) return
      const entry = (this.ownerContext.fiber as unknown as { entry?: unknown }).entry
      const editor = this.ownerContext.get('configEditor' as never) as ConfigEditorLike | undefined
      if (entry === undefined || editor === undefined) {
        throw new AgentCatalogError(
          'config-unavailable',
          'Agent configuration cannot be saved in this profile (configEditor is unavailable).',
        )
      }
      let nextCustom: unknown[] = [...this.customRaw]
      let nextSeeded = new Set(this.seededDefaults)
      await editor.edit(entry, (current) => {
        const currentCustom = Array.isArray(current.customAgents)
          ? [...current.customAgents]
          : []
        const currentSeeded = readStringSet(current.seededDefaults)
        const ids = new Set(currentCustom
          .filter(isRecord)
          .map((entry) => entry.id)
          .filter((id): id is string => typeof id === 'string'))
        const updated = [...currentCustom]
        const seeded = new Set(currentSeeded)
        const restoredIds: string[] = []
        for (const [id, template] of this.templates) {
          seeded.add(id)
          if (ids.has(id)) continue
          updated.push(configOf(template))
          restoredIds.push(id)
        }
        nextCustom = updated
        nextSeeded = seeded
        restored = restoredIds
        return {
          ...current,
          customAgents: updated,
          seededDefaults: [...seeded],
        }
      })
      this.customRaw = nextCustom
      this.seededDefaults = nextSeeded
      this.reloadCustomDefinitions()
      shouldReconcile = true
    })
    if (shouldReconcile) await this.scheduleReconcile()
    return restored
  }

  /** Replace one Agent with the currently registered package default, in place. */
  async resetDefault(id: string): Promise<AgentView> {
    if (id === RESERVED_NATIVE_AGENT_ID) {
      throw new AgentCatalogError('invalid-agent', `agent id "${id}" is reserved`)
    }
    const template = this.templates.get(id)
    if (template === undefined) {
      throw new AgentCatalogError('unknown-agent', `agent "${id}" has no package default to reset to`)
    }
    await this.withConfigQueue(async () => {
      const entry = (this.ownerContext.fiber as unknown as { entry?: unknown }).entry
      const editor = this.ownerContext.get('configEditor' as never) as ConfigEditorLike | undefined
      if (entry === undefined || editor === undefined) {
        throw new AgentCatalogError(
          'config-unavailable',
          'Agent configuration cannot be saved in this profile (configEditor is unavailable).',
        )
      }
      let next: unknown[] = [...this.customRaw]
      let nextSeeded = new Set(this.seededDefaults)
      await editor.edit(entry, (current) => {
        const currentCustom = Array.isArray(current.customAgents)
          ? [...current.customAgents]
          : []
        const updated = [...currentCustom]
        const index = updated.findIndex((raw) => isRecord(raw) && raw.id === id)
        const config = configOf(template)
        if (index >= 0) updated[index] = config
        else updated.push(config)
        const currentSeeded = readStringSet(current.seededDefaults)
        const seeded = new Set(currentSeeded)
        seeded.add(id)
        const seededChanged = seeded.size !== currentSeeded.size
        next = updated
        nextSeeded = seeded
        return {
          ...current,
          customAgents: updated,
          ...(seededChanged ? { seededDefaults: [...seeded] } : {}),
        }
      })
      this.customRaw = next
      this.seededDefaults = nextSeeded
      this.reloadCustomDefinitions()
    })
    await this.scheduleReconcile()
    return this.viewOf(this.customDefinitions.find((definition) => definition.id === id) ?? template)
  }

  private async handleRpc(
    endpoint: string,
    payload: unknown,
    signal: AbortSignal,
    peer: RpcPeerLike,
  ): Promise<RpcHandlerResult> {
    if ((peer.principal as { kind?: string }).kind !== 'owner') {
      return {
        ok: false,
        error: {
          code: 'permission-denied',
          message: 'Agent management is available only to the host owner.',
          details: {},
        },
      }
    }
    try {
      if (endpoint === 'list') {
        return { ok: true, value: { agents: await this.list() } }
      }
      if (endpoint === 'probe') {
        return { ok: true, value: await this.probe(payload, signal) }
      }
      if (endpoint === 'save') {
        return { ok: true, value: { agent: await this.save(payload, signal) } }
      }
      if (endpoint === 'remove') {
        const id = asString(asRecord(payload, 'payload').id, 'id')
        await this.remove(id)
        return { ok: true, value: { removed: id } }
      }
      if (endpoint === 'restoreDefaults') {
        return { ok: true, value: { restored: await this.restoreDefaults() } }
      }
      if (endpoint === 'resetDefault') {
        const id = asString(asRecord(payload, 'payload').id, 'id')
        return { ok: true, value: { agent: await this.resetDefault(id) } }
      }
      return {
        ok: false,
        error: { code: 'unknown-endpoint', message: `unknown agent catalog endpoint "${endpoint}"`, details: {} },
      }
    } catch (error) {
      const code = error instanceof AgentCatalogError ? error.code : 'agent-catalog/internal'
      return {
        ok: false,
        error: { code, message: errorMessage(error), details: {} },
      }
    }
  }
}

/**
 * Keep TypeScript aware of the context property without changing the runtime
 * service registration (`agentCatalog`).
 */
declare module '@deepseek-ai/cordis' {
  interface Context {
    agentCatalog: AgentCatalogService
  }
}

export type { AgentBackend, AgentDraft, AgentTemplate, AgentView }
