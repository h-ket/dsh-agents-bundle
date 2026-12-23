import { isAbsolute } from 'node:path'
import {
  PROTOCOL_VERSION,
  client,
  methods,
  type ActiveSession,
  type ClientApp,
  type ClientConnection,
  type InitializeResponse,
  type McpServer,
  type SessionConfigOption,
  type SessionConfigSelectOption,
  type SessionModeState,
  type SessionUpdate,
} from '@agentclientprotocol/sdk'
import {
  AgentRuntimeError,
  type AgentRuntime,
  type RuntimeCapability,
  type RuntimeDescriptor,
  type RuntimeEvent,
  type RuntimeHealth,
  type RuntimeModel,
  type RuntimeMcpServer,
  type RuntimeMode,
  type RuntimeReasoning,
  type RuntimePermissionOption,
  type RuntimePromptInput,
  type RuntimePromptOptions,
  type RuntimeSession,
  type RuntimeSessionOptions,
  type RuntimeSessionSummary,
} from 'dsh-agent-runtime'
import type { AcpTransport } from './transport.js'

export interface AcpRuntimeOptions {
  readonly id: string
  readonly displayName: string
  readonly transport: AcpTransport
  readonly version?: string
  readonly cwd?: string
  readonly modes?: readonly RuntimeMode[]
  readonly capabilities?: readonly RuntimeCapability[]
  readonly clientInfo?: { readonly name: string; readonly version: string }
  readonly metadata?: Readonly<Record<string, unknown>>
}

interface AcpSessionState {
  active: ActiveSession
  session: RuntimeSession
  configOptions: readonly SessionConfigOption[]
  readonly queue: AsyncEventQueue<RuntimeEvent>
  readonly pendingPermissions: Map<string, {
    readonly resolve: (optionId: string | undefined) => void
    readonly options: ReadonlySet<string>
  }>
  readonly mcpServers: readonly RuntimeMcpServer[]
  turnSerial: number
  activeTurn: number | undefined
  attached: boolean
  attaching?: Promise<void>
  draining?: Promise<void>
  resolveDraining?: () => void
  busy: boolean
  pump: Promise<void> | undefined
}

class AsyncEventQueue<T> implements AsyncIterable<T> {
  private readonly items: T[] = []
  private readonly waiters: Array<(result: IteratorResult<T>) => void> = []
  private closed = false

  push(item: T): void {
    if (this.closed) return
    const waiter = this.waiters.shift()
    if (waiter) {
      waiter({ value: item, done: false })
    } else {
      this.items.push(item)
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    for (const waiter of this.waiters.splice(0)) {
      waiter({ value: undefined, done: true })
    }
  }

  next(): Promise<IteratorResult<T>> {
    const item = this.items.shift()
    if (item !== undefined) return Promise.resolve({ value: item, done: false })
    if (this.closed) return Promise.resolve({ value: undefined, done: true })
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  /** Discard queued events belonging to an abandoned/previous turn. */
  drain(): void {
    this.items.length = 0
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return { next: () => this.next() }
  }
}

const DEFAULT_CAPABILITIES: readonly RuntimeCapability[] = [
  'session',
  'modes',
  'modelCatalog',
  'approvalBridge',
]

type SelectConfigOption = Extract<SessionConfigOption, { type: 'select' }>

function selectConfigOption(
  configOptions: readonly SessionConfigOption[],
  category: string,
): SelectConfigOption | undefined {
  return configOptions.find(
    (option): option is SelectConfigOption => option.type === 'select' && option.category === category,
  )
}

function flattenSelectOptions(option: SelectConfigOption): SessionConfigSelectOption[] {
  return option.options.flatMap((entry) => 'group' in entry ? entry.options : [entry])
}

function modelsFromConfigOptions(
  configOptions: readonly SessionConfigOption[],
): RuntimeModel[] | undefined {
  const option = selectConfigOption(configOptions, 'model')
  if (option === undefined) return undefined
  const reasoning = reasoningFromConfigOptions(configOptions)
  return flattenSelectOptions(option).map((entry) => ({
    id: entry.value,
    name: entry.name,
    ...(entry.description ? { description: entry.description } : {}),
    ...(reasoning === undefined ? {} : { reasoning }),
  }))
}

function reasoningFromConfigOptions(
  configOptions: readonly SessionConfigOption[],
): RuntimeReasoning | undefined {
  const option = selectConfigOption(configOptions, 'thought_level')
  if (option === undefined) return undefined
  const efforts = flattenSelectOptions(option).map((entry) => ({
    id: entry.value,
    name: entry.name,
    ...(entry.description ? { description: entry.description } : {}),
  }))
  if (efforts.length === 0) return undefined
  const meta = (option as { _meta?: unknown })._meta
  const defaultEffort = meta !== null && typeof meta === 'object'
    && 'defaultEffort' in meta && typeof meta.defaultEffort === 'string'
    ? meta.defaultEffort
    : undefined
  return {
    efforts,
    ...(defaultEffort === undefined ? {} : { defaultEffort }),
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function agentSupportsSessionResume(initialized: InitializeResponse | undefined): boolean {
  const capabilities = initialized?.agentCapabilities as
    | { loadSession?: boolean; sessionCapabilities?: { resume?: unknown } }
    | undefined
  const resume = capabilities?.sessionCapabilities?.resume
  return (resume !== undefined && resume !== null && resume !== false)
    || capabilities?.loadSession === true
}

function agentSupportsPromptImages(initialized: InitializeResponse | undefined): boolean {
  const capabilities = initialized?.agentCapabilities as
    | { promptCapabilities?: { image?: boolean } }
    | undefined
  return capabilities?.promptCapabilities?.image === true
}

function agentMcpCapabilities(initialized: InitializeResponse | undefined): {
  readonly http: boolean
  readonly sse: boolean
} {
  const capabilities = (initialized?.agentCapabilities as
    | { mcpCapabilities?: { http?: unknown; sse?: unknown } }
    | undefined)?.mcpCapabilities
  return {
    http: capabilities?.http === true,
    sse: capabilities?.sse === true,
  }
}

function toAcpMcpServers(
  servers: readonly RuntimeMcpServer[] | undefined,
  initialized: InitializeResponse | undefined,
): McpServer[] {
  const capabilities = agentMcpCapabilities(initialized)
  return (servers ?? []).flatMap((server): McpServer[] => {
    if ('command' in server) {
      return [{
        name: server.name,
        command: server.command,
        args: [...(server.args ?? [])],
        env: Object.entries(server.env ?? {}).map(([name, value]) => ({ name, value })),
      }]
    }
    if (server.type === 'http' || server.type === 'sse') {
      if (!capabilities[server.type]) return []
      return [{
        type: server.type,
        name: server.name,
        url: server.url,
        headers: Object.entries(server.headers ?? {}).map(([name, value]) => ({ name, value })),
      }]
    }
    throw new AgentRuntimeError('INVALID_ARGUMENT', `unsupported MCP server declaration for "${server.name}"`)
  })
}

type AcpPromptBlock =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly data: string; readonly mimeType: string }

function promptContent(
  input: RuntimePromptInput,
  supportsImages: boolean,
): string | readonly AcpPromptBlock[] {
  const parts = input.parts
  if (parts === undefined || parts.length === 0) return input.text
  const blocks: AcpPromptBlock[] = []
  const appendText = (text: string): void => {
    if (text.length === 0) return
    const last = blocks.at(-1)
    if (last?.type === 'text') {
      blocks[blocks.length - 1] = { type: 'text', text: last.text + text }
    } else {
      blocks.push({ type: 'text', text })
    }
  }
  for (const part of parts) {
    if (part.type === 'text') {
      appendText(part.text)
    } else if (supportsImages) {
      blocks.push({ type: 'image', data: part.data, mimeType: part.mediaType })
    } else {
      appendText(
        `[Image${part.name === undefined ? '' : ` "${part.name}"`} omitted: the connected ACP agent does not accept image input.]`,
      )
    }
  }
  if (blocks.length === 0) return input.text
  return blocks
}

/**
 * ACP runtime for DSH Agents. It starts an ACP agent (through `deveco acp`,
 * `opencode acp`, or an in-process test agent), creates DSH-facing sessions,
 * and translates ACP session updates and permission requests into the
 * RuntimeEvent contract. The external agent keeps its own model, tools,
 * skills, and login state.
 */
export class AcpAgentRuntime implements AgentRuntime {
  private currentDescriptor: RuntimeDescriptor
  private connection: ClientConnection | undefined
  private connecting: Promise<ClientConnection> | undefined
  private initializeResponse: InitializeResponse | undefined
  private disposed = false
  private disposePromise: Promise<void> | undefined
  private readonly sessions = new Map<string, AcpSessionState>()

  constructor(private readonly options: AcpRuntimeOptions) {
    this.currentDescriptor = {
      id: options.id,
      displayName: options.displayName,
      protocol: 'acp',
      ...(options.version === undefined ? {} : { version: options.version }),
      capabilities: [...(options.capabilities ?? DEFAULT_CAPABILITIES)],
      ...(options.modes === undefined ? {} : { modes: options.modes }),
      ...(options.metadata === undefined ? {} : { metadata: options.metadata }),
    }
  }

  get descriptor(): RuntimeDescriptor {
    return this.currentDescriptor
  }

  async health(): Promise<RuntimeHealth> {
    if (this.disposed) return { status: 'unavailable', message: 'runtime disposed' }
    if (this.connection?.signal.aborted) {
      return {
        status: 'unavailable',
        message: 'ACP connection closed',
        ...(this.options.transport.diagnostics
          ? { details: { stderrTail: this.options.transport.diagnostics() } }
          : {}),
      }
    }
    return { status: 'ok' }
  }

  async createSession(options: RuntimeSessionOptions): Promise<RuntimeSession> {
    this.assertUsable()
    if (!options.cwd || !isAbsolute(options.cwd)) {
      throw new AgentRuntimeError('INVALID_ARGUMENT', 'cwd must be an absolute path')
    }
    const connection = await this.ensureConnection()
    const mcpServers = toAcpMcpServers(options.mcpServers, this.initializeResponse)
    const active = await connection.agent.buildSession({
      cwd: options.cwd,
      mcpServers,
    }).start()
    let configOptions: readonly SessionConfigOption[] =
      active.newSessionResponse.configOptions ?? []
    try {
      if (options.mode !== undefined) {
        await connection.agent.request(methods.agent.session.setMode, {
          sessionId: active.sessionId,
          modeId: options.mode,
        })
      }
      if (options.model !== undefined) {
        const modelOption = selectConfigOption(configOptions, 'model')
        if (modelOption === undefined) {
          throw new AgentRuntimeError(
            'CAPABILITY_UNSUPPORTED',
            'ACP agent does not expose a selectable model configuration',
          )
        }
        const response = await connection.agent.request(methods.agent.session.setConfigOption, {
          sessionId: active.sessionId,
          configId: modelOption.id,
          value: options.model,
        })
        configOptions = response.configOptions
      }
      if (options.reasoningEffort !== undefined) {
        const effortOption = selectConfigOption(configOptions, 'thought_level')
        if (effortOption === undefined) {
          throw new AgentRuntimeError(
            'CAPABILITY_UNSUPPORTED',
            'ACP agent does not expose a selectable reasoning effort configuration',
          )
        }
        const response = await connection.agent.request(methods.agent.session.setConfigOption, {
          sessionId: active.sessionId,
          configId: effortOption.id,
          value: options.reasoningEffort,
        })
        configOptions = response.configOptions
      }
    } catch (error) {
      active.dispose()
      if (!connection.signal.aborted) {
        await connection.agent.request(methods.agent.session.close, {
          sessionId: active.sessionId,
        }).catch(() => {})
      }
      throw error
    }
    const modeOption = selectConfigOption(configOptions, 'mode')
    const currentMode = active.modes?.currentModeId
      ?? (typeof modeOption?.currentValue === 'string' ? modeOption.currentValue : undefined)
    const effortOption = selectConfigOption(configOptions, 'thought_level')
    const currentEffort = options.reasoningEffort
      ?? (typeof effortOption?.currentValue === 'string' ? effortOption.currentValue : undefined)

    const session: RuntimeSession = {
      id: active.sessionId,
      runtimeId: this.descriptor.id,
      cwd: options.cwd,
      status: 'ready',
      ...(options.mode === undefined && currentMode === undefined
        ? {}
        : { mode: options.mode ?? currentMode }),
      ...(options.model === undefined ? {} : { model: options.model }),
      ...(currentEffort === undefined ? {} : { reasoningEffort: currentEffort }),
    }
    const state: AcpSessionState = {
      active,
      session,
      configOptions,
      queue: new AsyncEventQueue<RuntimeEvent>(),
      pendingPermissions: new Map(),
      mcpServers: [...(options.mcpServers ?? [])],
      turnSerial: 0,
      activeTurn: undefined,
      attached: true,
      draining: undefined,
      resolveDraining: undefined,
      busy: false,
      pump: undefined,
    }
    if (active.modes?.availableModes) {
      this.currentDescriptor = {
        ...this.currentDescriptor,
        modes: active.modes.availableModes.map((mode) => ({
          id: mode.id,
          name: mode.name,
          ...(mode.description ? { description: mode.description } : {}),
        })),
      }
    }
    const models = modelsFromConfigOptions(configOptions)
    if (models !== undefined) {
      this.currentDescriptor = { ...this.currentDescriptor, models }
    }
    this.sessions.set(session.id, state)
    state.pump = this.pump(state)
    return session
  }

  /**
   * Reattach to an existing ACP session after this runtime reconnects. Prefers
   * session/resume (no history replay), falling back to session/load when the
   * agent only advertises that method. Requested mode/model/effort are applied
   * before the session is exposed.
   */
  async resumeSession(
    sessionId: string,
    options: Partial<RuntimeSessionOptions> = {},
  ): Promise<RuntimeSession> {
    this.assertUsable()
    const existing = this.sessions.get(sessionId)
    if (existing !== undefined) {
      await this.ensureSessionAttached(existing)
      return existing.session
    }
    const cwd = options.cwd
    if (!cwd || !isAbsolute(cwd)) {
      throw new AgentRuntimeError('INVALID_ARGUMENT', 'cwd must be an absolute path')
    }
    const connection = await this.ensureConnection()
    const capabilities = this.initializeResponse?.agentCapabilities as
      | { loadSession?: boolean; sessionCapabilities?: { resume?: unknown } }
      | undefined
    const resume = capabilities?.sessionCapabilities?.resume
    const canResume = resume !== undefined && resume !== null && resume !== false
    const canLoad = capabilities?.loadSession === true
    if (!canResume && !canLoad) {
      throw new AgentRuntimeError(
        'CAPABILITY_UNSUPPORTED',
        'ACP agent does not support session/resume or session/load',
      )
    }

    type ResumedSessionState = {
      readonly modes?: SessionModeState | null
      readonly configOptions?: readonly SessionConfigOption[] | null
    }
    const request = { sessionId, cwd, mcpServers: toAcpMcpServers(options.mcpServers, this.initializeResponse) }
    let configOptions: readonly SessionConfigOption[]
    let modes: SessionModeState | null | undefined
    if (canResume) {
      const response = await connection.agent.request<ResumedSessionState>(
        methods.agent.session.resume,
        request,
      )
      configOptions = response.configOptions ?? []
      modes = response.modes
    } else {
      const response = await connection.agent.request<ResumedSessionState>(
        methods.agent.session.load,
        request,
      )
      configOptions = response?.configOptions ?? []
      modes = response?.modes
    }

    let currentMode = modes?.currentModeId
    if (options.mode !== undefined) {
      await connection.agent.request(methods.agent.session.setMode, {
        sessionId,
        modeId: options.mode,
      })
      currentMode = options.mode
    }
    if (options.model !== undefined) {
      const modelOption = selectConfigOption(configOptions, 'model')
      if (modelOption === undefined) {
        throw new AgentRuntimeError(
          'CAPABILITY_UNSUPPORTED',
          'ACP agent does not expose a selectable model configuration',
        )
      }
      const response = await connection.agent.request(methods.agent.session.setConfigOption, {
        sessionId,
        configId: modelOption.id,
        value: options.model,
      })
      configOptions = response.configOptions
    }
    if (options.reasoningEffort !== undefined) {
      const effortOption = selectConfigOption(configOptions, 'thought_level')
      if (effortOption === undefined) {
        throw new AgentRuntimeError(
          'CAPABILITY_UNSUPPORTED',
          'ACP agent does not expose a selectable reasoning effort configuration',
        )
      }
      const response = await connection.agent.request(methods.agent.session.setConfigOption, {
        sessionId,
        configId: effortOption.id,
        value: options.reasoningEffort,
      })
      configOptions = response.configOptions
    }

    const modeOption = selectConfigOption(configOptions, 'mode')
    currentMode = currentMode
      ?? (typeof modeOption?.currentValue === 'string' ? modeOption.currentValue : undefined)
    const effortOption = selectConfigOption(configOptions, 'thought_level')
    const currentEffort = options.reasoningEffort
      ?? (typeof effortOption?.currentValue === 'string' ? effortOption.currentValue : undefined)
    const modelOption = selectConfigOption(configOptions, 'model')
    const currentModel = options.model
      ?? (typeof modelOption?.currentValue === 'string' ? modelOption.currentValue : undefined)
    const active = this.attachResumedSession(connection, sessionId, modes, configOptions)
    const session: RuntimeSession = {
      id: sessionId,
      runtimeId: this.descriptor.id,
      cwd,
      status: 'ready',
      ...(currentMode === undefined ? {} : { mode: currentMode }),
      ...(currentModel === undefined ? {} : { model: currentModel }),
      ...(currentEffort === undefined ? {} : { reasoningEffort: currentEffort }),
    }
    const state: AcpSessionState = {
      active,
      session,
      configOptions,
      queue: new AsyncEventQueue<RuntimeEvent>(),
      pendingPermissions: new Map(),
      mcpServers: [...(options.mcpServers ?? [])],
      turnSerial: 0,
      activeTurn: undefined,
      attached: true,
      draining: undefined,
      resolveDraining: undefined,
      busy: false,
      pump: undefined,
    }
    if (modes?.availableModes) {
      this.currentDescriptor = {
        ...this.currentDescriptor,
        modes: modes.availableModes.map((mode) => ({
          id: mode.id,
          name: mode.name,
          ...(mode.description ? { description: mode.description } : {}),
        })),
      }
    }
    const models = modelsFromConfigOptions(configOptions)
    if (models !== undefined) {
      this.currentDescriptor = { ...this.currentDescriptor, models }
    }
    this.sessions.set(sessionId, state)
    state.pump = this.pump(state)
    return session
  }

  /**
   * List sessions when the connected ACP agent advertises
   * `sessionCapabilities.list`. Used only for reconciliation/diagnostics; it
   * never mutates external session state.
   */
  async listSessions(
    options?: { readonly cwd?: string; readonly signal?: AbortSignal },
  ): Promise<readonly RuntimeSessionSummary[]> {
    this.assertUsable()
    const signal = options?.signal
    const ensureNotAborted = (): void => {
      if (signal?.aborted) {
        const error = new Error('session/list was cancelled')
        error.name = 'AbortError'
        throw error
      }
    }
    ensureNotAborted()
    const connection = await this.ensureConnection()
    ensureNotAborted()
    const capabilities = this.initializeResponse?.agentCapabilities as
      | { sessionCapabilities?: { list?: unknown } }
      | undefined
    const listCapability = capabilities?.sessionCapabilities?.list
    if (listCapability === undefined || listCapability === null || listCapability === false) {
      throw new AgentRuntimeError(
        'CAPABILITY_UNSUPPORTED',
        'ACP agent does not advertise session/list',
      )
    }
    type RawSessionList = {
      readonly sessions?: readonly {
        readonly sessionId?: unknown
        readonly cwd?: unknown
        readonly title?: unknown
        readonly updatedAt?: unknown
      }[]
      readonly nextCursor?: unknown
    }
    const sessions = new Map<string, RuntimeSessionSummary>()
    const seenCursors = new Set<string>()
    let cursor: string | undefined
    let completed = false
    for (let page = 0; page < 100; page += 1) {
      ensureNotAborted()
      let response: RawSessionList
      try {
        response = await connection.agent.request<RawSessionList>(methods.agent.session.list, {
          ...(options?.cwd === undefined ? {} : { cwd: options.cwd }),
          ...(cursor === undefined ? {} : { cursor }),
        }, signal === undefined ? undefined : { cancellationSignal: signal, stopWaitingOnCancel: true })
      } catch (error) {
        if (signal?.aborted) {
          const aborted = new Error('session/list was cancelled')
          aborted.name = 'AbortError'
          throw aborted
        }
        throw error
      }
      ensureNotAborted()
      if (response === null || typeof response !== 'object' || !Array.isArray(response.sessions)) {
        throw new AgentRuntimeError('PROTOCOL_ERROR', 'session/list returned a malformed response')
      }
      for (const item of response.sessions) {
        if (item === null || typeof item !== 'object'
          || typeof item.sessionId !== 'string' || item.sessionId.length === 0
          || typeof item.cwd !== 'string'
          || (item.title !== undefined && item.title !== null && typeof item.title !== 'string')
          || (item.updatedAt !== undefined && item.updatedAt !== null && typeof item.updatedAt !== 'string')) {
          throw new AgentRuntimeError('PROTOCOL_ERROR', 'session/list returned a malformed session entry')
        }
        if (sessions.has(item.sessionId)) continue
        sessions.set(item.sessionId, {
          id: item.sessionId,
          cwd: item.cwd,
          ...(typeof item.title === 'string' ? { title: item.title } : {}),
          ...(typeof item.updatedAt === 'string' ? { updatedAt: item.updatedAt } : {}),
        })
      }
      const next = response?.nextCursor
      if (next === undefined || next === null) {
        completed = true
        break
      }
      if (typeof next !== 'string' || next.length === 0) {
        throw new AgentRuntimeError('PROTOCOL_ERROR', 'session/list returned a malformed cursor')
      }
      if (next === cursor || seenCursors.has(next)) {
        throw new AgentRuntimeError('PROTOCOL_ERROR', 'session/list returned a repeated cursor')
      }
      seenCursors.add(next)
      cursor = next
    }
    if (!completed) {
      throw new AgentRuntimeError('PROTOCOL_ERROR', 'session/list exceeded the maximum page limit')
    }
    return [...sessions.values()]
  }

  async *prompt(
    sessionId: string,
    input: RuntimePromptInput,
    options?: RuntimePromptOptions,
  ): AsyncGenerator<RuntimeEvent> {
    const state = this.requireSession(sessionId)
    if (state.busy) {
      throw new AgentRuntimeError('SESSION_BUSY', `session ${sessionId} already has a prompt in flight`)
    }
    if (state.draining !== undefined) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        state.draining,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 5_000)
        }),
      ])
      if (timer !== undefined) clearTimeout(timer)
    }
    await this.ensureSessionAttached(state)
    state.busy = true
    state.session = { ...state.session, status: 'busy' }
    state.queue.drain()
    const turnId = ++state.turnSerial
    state.activeTurn = turnId
    let ended = false
    const onAbort = () => {
      void this.cancel(sessionId).catch(() => {})
    }
    options?.signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const content = promptContent(input, agentSupportsPromptImages(this.initializeResponse))
      const promptPromise = state.active.prompt(
        content as unknown as Parameters<ActiveSession['prompt']>[0],
      )
      promptPromise.catch((error: unknown) => {
        if (state.activeTurn !== turnId) return
        state.queue.push({
          type: 'error',
          sessionId,
          message: messageOf(error),
          code: 'PROTOCOL_ERROR',
        })
        state.queue.push({ type: 'turn/end', sessionId, stopReason: 'error' })
      })
      yield { type: 'turn/start', sessionId }

      while (true) {
        const next = await state.queue.next()
        if (next.done) break
        const event = next.value
        if (event.type === 'mode/changed') {
          state.session = { ...state.session, mode: event.modeId }
        }
        yield event
        if (event.type === 'turn/end') {
          ended = true
          break
        }
      }
    } finally {
      options?.signal?.removeEventListener('abort', onAbort)
      if (state.activeTurn === turnId) state.activeTurn = undefined
      state.queue.drain()
      if (!ended && state.attached && !this.disposed
        && this.sessions.get(sessionId) === state && state.draining === undefined) {
        state.draining = new Promise<void>((resolve) => {
          state.resolveDraining = resolve
        })
        await this.cancel(sessionId).catch(() => {})
      }
      state.busy = false
      state.session = { ...state.session, status: 'ready' }
    }
  }

  async cancel(sessionId: string): Promise<void> {
    const state = this.requireSession(sessionId)
    if (!state.busy || !state.attached) return
    const connection = await this.ensureConnection()
    if (!state.attached || connection.signal.aborted) return
    await connection.agent.notify(methods.agent.session.cancel, { sessionId })
  }

  async close(sessionId: string): Promise<void> {
    const state = this.sessions.get(sessionId)
    if (!state) return
    this.sessions.delete(sessionId)
    state.session = { ...state.session, status: 'closed' }
    state.queue.close()
    for (const pending of state.pendingPermissions.values()) pending.resolve(undefined)
    state.pendingPermissions.clear()
    state.active.dispose()
    if (this.connection !== undefined && !this.connection.signal.aborted) {
      await this.connection.agent.request(methods.agent.session.close, { sessionId }).catch(() => {})
    }
  }

  async setMode(sessionId: string, modeId: string): Promise<void> {
    const state = this.requireSession(sessionId)
    const connection = await this.ensureSessionAttached(state)
    await connection.agent.request(methods.agent.session.setMode, { sessionId, modeId })
    state.session = { ...state.session, mode: modeId }
  }

  async selectModel(sessionId: string, modelId: string, reasoningEffort?: string): Promise<void> {
    const state = this.requireSession(sessionId)
    const option = selectConfigOption(state.configOptions, 'model')
    if (option === undefined) {
      throw new AgentRuntimeError(
        'CAPABILITY_UNSUPPORTED',
        `ACP session ${sessionId} does not expose a model configuration`,
      )
    }
    if (reasoningEffort !== undefined
      && selectConfigOption(state.configOptions, 'thought_level') === undefined) {
      throw new AgentRuntimeError(
        'CAPABILITY_UNSUPPORTED',
        `ACP session ${sessionId} does not expose a reasoning effort configuration`,
      )
    }
    const connection = await this.ensureSessionAttached(state)
    const response = await connection.agent.request(methods.agent.session.setConfigOption, {
      sessionId,
      configId: option.id,
      value: modelId,
    })
    state.configOptions = response.configOptions
    const modelOptions = modelsFromConfigOptions(response.configOptions)
    if (modelOptions !== undefined) {
      this.currentDescriptor = { ...this.currentDescriptor, models: modelOptions }
    }
    // Record the applied model before attempting the optional effort write.
    // If the effort request fails, callers can still see the model that is
    // actually active instead of retrying a stale previous model forever.
    const { reasoningEffort: _previousEffort, ...sessionWithoutEffort } = state.session
    state.session = { ...sessionWithoutEffort, model: modelId }
    if (reasoningEffort !== undefined) {
      const effortOption = selectConfigOption(state.configOptions, 'thought_level')
      if (effortOption === undefined) {
        throw new AgentRuntimeError(
          'CAPABILITY_UNSUPPORTED',
          `ACP session ${sessionId} does not expose a reasoning effort configuration`,
        )
      }
      const effortResponse = await connection.agent.request(methods.agent.session.setConfigOption, {
        sessionId,
        configId: effortOption.id,
        value: reasoningEffort,
      })
      state.configOptions = effortResponse.configOptions
      const effortModels = modelsFromConfigOptions(state.configOptions)
      if (effortModels !== undefined) {
        this.currentDescriptor = { ...this.currentDescriptor, models: effortModels }
      }
      state.session = { ...state.session, reasoningEffort }
    }
  }

  async respondPermission(sessionId: string, requestId: string, optionId: string): Promise<void> {
    const state = this.requireSession(sessionId)
    const pending = state.pendingPermissions.get(requestId)
    if (!pending) {
      throw new AgentRuntimeError('PERMISSION_UNKNOWN', `no pending permission request ${requestId}`)
    }
    if (!pending.options.has(optionId)) {
      throw new AgentRuntimeError(
        'INVALID_ARGUMENT',
        `permission request ${requestId} did not offer option ${optionId}`,
      )
    }
    state.pendingPermissions.delete(requestId)
    pending.resolve(optionId)
  }

  dispose(): Promise<void> {
    if (this.disposePromise !== undefined) return this.disposePromise
    this.disposePromise = this.disposeInternal()
    return this.disposePromise
  }

  private async disposeInternal(): Promise<void> {
    this.disposed = true
    const connecting = this.connecting
    this.connection?.close()
    this.connection = undefined
    try {
      await this.options.transport.close?.()
    } catch {
      // Transport cleanup is best-effort; sessions below are still released.
    }
    if (connecting !== undefined) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          connecting.then(() => {}, () => {}),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 5_000)
          }),
        ])
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    }
    // A connection whose setup raced the dispose must not survive as an orphan.
    const lateConnection = (this as unknown as { connection?: ClientConnection }).connection
    lateConnection?.close()
    this.connection = undefined
    await Promise.resolve(this.options.transport.close?.()).catch(() => {})
    for (const [sessionId, state] of this.sessions) {
      state.queue.close()
      for (const pending of state.pendingPermissions.values()) pending.resolve(undefined)
      state.pendingPermissions.clear()
      state.resolveDraining?.()
      state.resolveDraining = undefined
      state.draining = undefined
      state.active.dispose()
      this.sessions.delete(sessionId)
    }
  }

  private async ensureConnection(): Promise<ClientConnection> {
    this.assertUsable()
    if (this.connection !== undefined && !this.connection.signal.aborted) return this.connection
    if (this.connection !== undefined) await this.detachDeadConnection()
    if (this.connecting) return this.connecting

    this.connecting = (async () => {
      const app: ClientApp = client({ name: this.options.clientInfo?.name ?? 'dsh-agents' })
        .onRequest(methods.client.session.requestPermission, async (context) => {
          const params = context.params
          const state = this.sessions.get(params.sessionId)
          if (!state || this.disposed) return { outcome: { outcome: 'cancelled' as const } }

          const requestId = String(context.requestId)
          const options: RuntimePermissionOption[] = params.options.map((option) => ({
            id: option.optionId,
            name: option.name,
            kind: option.kind,
          }))
          const answer = new Promise<string | undefined>((resolve) => {
            state.pendingPermissions.set(requestId, {
              resolve,
              options: new Set(params.options.map((option) => option.optionId)),
            })
          })
          state.queue.push({
            type: 'permission/request',
            sessionId: params.sessionId,
            requestId,
            toolCall: params.toolCall,
            options,
          })
          const optionId = await answer
          return optionId === undefined
            ? { outcome: { outcome: 'cancelled' as const } }
            : { outcome: { outcome: 'selected' as const, optionId } }
        })

      const connection = await this.options.transport.connect(app)
      try {
        if (this.disposed) throw new AgentRuntimeError('SESSION_CLOSED', 'ACP runtime was disposed')
        const initialized = await connection.agent.request<InitializeResponse>(methods.agent.initialize, {
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: {},
          clientInfo: this.options.clientInfo ?? { name: 'dsh-agents', version: '0.0.1' },
        })
        if (initialized.protocolVersion !== PROTOCOL_VERSION) {
          throw new AgentRuntimeError(
            'PROTOCOL_ERROR',
            `agent negotiated unsupported ACP version ${initialized.protocolVersion}`,
          )
        }
        if (this.disposed) throw new AgentRuntimeError('SESSION_CLOSED', 'ACP runtime was disposed')
        this.initializeResponse = initialized
        const agentInfo = initialized.agentInfo
        const requestedCapabilities = this.options.capabilities ?? DEFAULT_CAPABILITIES
        const capabilities: RuntimeCapability[] = requestedCapabilities
          .filter((capability) => capability !== 'resume')
        if (agentSupportsSessionResume(initialized)) capabilities.push('resume')
        this.currentDescriptor = {
          ...this.currentDescriptor,
          ...(agentInfo?.version === undefined ? {} : { version: agentInfo.version }),
          capabilities,
        }
        if (this.disposed) throw new AgentRuntimeError('SESSION_CLOSED', 'ACP runtime was disposed')
        this.connection = connection
        return connection
      } catch (error) {
        connection.close()
        throw error
      }
    })()

    try {
      const connection = await this.connecting
      this.assertUsable()
      return connection
    } finally {
      this.connecting = undefined
    }
  }

  private async detachDeadConnection(): Promise<void> {
    const dead = this.connection
    if (dead === undefined) return
    this.connection = undefined
    for (const state of this.sessions.values()) {
      if (!state.attached) continue
      state.attached = false
      if (state.busy) {
        state.queue.push({
          type: 'error',
          sessionId: state.session.id,
          message: 'ACP connection closed',
          code: 'PROTOCOL_ERROR',
        })
        state.queue.push({ type: 'turn/end', sessionId: state.session.id, stopReason: 'error' })
      }
      for (const pending of state.pendingPermissions.values()) pending.resolve(undefined)
      state.pendingPermissions.clear()
      state.active.dispose()
    }
    try {
      dead.close()
    } catch {
      // The connection is already closed.
    }
    try {
      await this.options.transport.close?.()
    } catch {
      // A dead transport may fail to report its own close.
    }
  }

  private async ensureSessionAttached(state: AcpSessionState): Promise<ClientConnection> {
    const connection = await this.ensureConnection()
    if (state.attached) return connection
    if (state.attaching === undefined) {
      state.attaching = this.reattachSession(state, connection).finally(() => {
        state.attaching = undefined
      })
    }
    await state.attaching
    return connection
  }

  private async reattachSession(
    state: AcpSessionState,
    connection: ClientConnection,
  ): Promise<void> {
    const capabilities = this.initializeResponse?.agentCapabilities as
      | { loadSession?: boolean; sessionCapabilities?: { resume?: unknown } }
      | undefined
    const resumeFlag = capabilities?.sessionCapabilities?.resume
    const canResume = resumeFlag !== undefined && resumeFlag !== null && resumeFlag !== false
    const canLoad = capabilities?.loadSession === true
    if (!canResume && !canLoad) {
      throw new AgentRuntimeError(
        'SESSION_CLOSED',
        'ACP connection closed and the agent supports neither session/resume nor session/load',
      )
    }
    type ResumedState = {
      readonly modes?: SessionModeState | null
      readonly configOptions?: readonly SessionConfigOption[] | null
    }
    const request = {
      sessionId: state.session.id,
      cwd: state.session.cwd,
      mcpServers: toAcpMcpServers(state.mcpServers, this.initializeResponse),
    }
    const response = canResume
      ? await connection.agent.request<ResumedState>(methods.agent.session.resume, request)
      : await connection.agent.request<ResumedState>(methods.agent.session.load, request)
    let configOptions = response.configOptions ?? state.configOptions
    let modes = response.modes
    if (state.session.mode !== undefined && modes !== undefined && modes !== null
      && modes.currentModeId !== state.session.mode) {
      await connection.agent.request(methods.agent.session.setMode, {
        sessionId: state.session.id,
        modeId: state.session.mode,
      })
      modes = { ...modes, currentModeId: state.session.mode }
    }
    if (state.session.model !== undefined) {
      const modelOption = selectConfigOption(configOptions, 'model')
      if (modelOption !== undefined && modelOption.currentValue !== state.session.model) {
        const updated = await connection.agent.request<{ configOptions: readonly SessionConfigOption[] }>(
          methods.agent.session.setConfigOption,
          { sessionId: state.session.id, configId: modelOption.id, value: state.session.model },
        )
        configOptions = updated.configOptions
      }
    }
    if (state.session.reasoningEffort !== undefined) {
      const effortOption = selectConfigOption(configOptions, 'thought_level')
      if (effortOption !== undefined && effortOption.currentValue !== state.session.reasoningEffort) {
        const updated = await connection.agent.request<{ configOptions: readonly SessionConfigOption[] }>(
          methods.agent.session.setConfigOption,
          { sessionId: state.session.id, configId: effortOption.id, value: state.session.reasoningEffort },
        )
        configOptions = updated.configOptions
      }
    }
    const active = this.attachResumedSession(connection, state.session.id, modes, configOptions)
    state.active = active
    state.configOptions = configOptions
    state.session = { ...state.session, status: 'ready' }
    state.attached = true
    state.pump = this.pump(state)
  }

  private pump(state: AcpSessionState): Promise<void> {
    return (async () => {
      while (!this.disposed && state.attached && this.sessions.get(state.session.id) === state) {
        try {
          const message = await state.active.nextUpdate()
          if (message.kind === 'stop') {
            state.resolveDraining?.()
            state.resolveDraining = undefined
            state.draining = undefined
            if (state.activeTurn !== undefined) {
              state.queue.push({ type: 'turn/end', sessionId: state.session.id, stopReason: message.stopReason })
            }
            continue
          }
          this.translateUpdate(state, message.update, state.activeTurn !== undefined)
        } catch (error) {
          if (this.disposed || !state.attached || this.sessions.get(state.session.id) !== state) return
          // The SDK's ActiveSession queue rejects nextUpdate() for a prompt
          // failure; prompt()'s own promise rejection is the single source of
          // runtime error events. Keep pumping so a later turn works.
          void error
        }
      }
    })()
  }

  private attachResumedSession(
    connection: ClientConnection,
    sessionId: string,
    modes: SessionModeState | null | undefined,
    configOptions: readonly SessionConfigOption[],
  ): ActiveSession {
    // The pinned SDK has no public builder for resume/load; its runtime
    // context exposes the same session-update attachment used by buildSession.
    const agent = connection.agent as unknown as {
      attachSession?: (response: {
        sessionId: string
        modes?: SessionModeState | null
        configOptions?: readonly SessionConfigOption[]
      }) => ActiveSession
    }
    if (typeof agent.attachSession !== 'function') {
      throw new AgentRuntimeError(
        'PROTOCOL_ERROR',
        'installed ACP SDK cannot attach updates to a resumed session',
      )
    }
    return agent.attachSession({
      sessionId,
      ...(modes === undefined ? {} : { modes }),
      configOptions: [...configOptions],
    })
  }

  private translateUpdate(state: AcpSessionState, update: SessionUpdate, emit = true): void {
    const sessionId = state.session.id
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        if (update.content.type === 'text') {
          if (emit) state.queue.push({ type: 'text/delta', sessionId, text: update.content.text })
          return
        }
        break
      }
      case 'agent_thought_chunk': {
        if (update.content.type === 'text') {
          if (emit) state.queue.push({ type: 'thought/delta', sessionId, text: update.content.text })
          return
        }
        break
      }
      case 'tool_call': {
        if (emit) {
          state.queue.push({
            type: 'tool/start',
            sessionId,
            callId: update.toolCallId,
            title: update.title,
            ...(update.kind === undefined ? {} : { kind: update.kind }),
            ...(update.rawInput === undefined ? {} : { input: update.rawInput }),
          })
        }
        return
      }
      case 'tool_call_update': {
        if (emit) {
          state.queue.push({
            type: 'tool/update',
            sessionId,
            callId: update.toolCallId,
            ...(update.status === undefined || update.status === null ? {} : { status: update.status }),
            ...(update.title === undefined || update.title === null ? {} : { title: update.title }),
            ...(update.content === undefined || update.content === null ? {} : { content: update.content }),
          })
        }
        return
      }
      case 'plan': {
        if (emit) state.queue.push({ type: 'plan', sessionId, entries: update.entries })
        return
      }
      case 'current_mode_update': {
        state.session = { ...state.session, mode: update.currentModeId }
        if (emit) state.queue.push({ type: 'mode/changed', sessionId, modeId: update.currentModeId })
        return
      }
      case 'config_option_update': {
        state.configOptions = update.configOptions
        const models = modelsFromConfigOptions(update.configOptions)
        if (models !== undefined) {
          this.currentDescriptor = { ...this.currentDescriptor, models }
        }
        break
      }
      default:
        break
    }
    if (emit) state.queue.push({ type: 'session/update', sessionId, update })
  }

  private requireSession(sessionId: string): AcpSessionState {
    this.assertUsable()
    const state = this.sessions.get(sessionId)
    if (!state) throw new AgentRuntimeError('SESSION_NOT_FOUND', `unknown ACP session ${sessionId}`)
    return state
  }

  private assertUsable(): void {
    if (this.disposed) {
      throw new AgentRuntimeError('RUNTIME_DISPOSED', `runtime ${this.descriptor.id} is disposed`)
    }
  }
}
