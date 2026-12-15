import { AgentRuntimeError } from './errors.js'
import type { AgentRuntime } from './runtime.js'
import type {
  RuntimeCapability,
  RuntimeDescriptor,
  RuntimeEvent,
  RuntimeHealth,
  RuntimeModel,
  RuntimeMode,
  RuntimePermissionOption,
  RuntimePromptInput,
  RuntimePromptOptions,
  RuntimeSession,
  RuntimeSessionOptions,
} from './types.js'

const MOCK_CAPABILITIES: readonly RuntimeCapability[] = [
  'session',
  'resume',
  'modes',
  'modelCatalog',
  'approvalBridge',
]

const MOCK_MODES: readonly RuntimeMode[] = [
  { id: 'build', name: 'Build', description: 'Edit and verify in the workspace.' },
  { id: 'plan', name: 'Plan', description: 'Investigate without making changes.' },
]

const MOCK_MODELS: readonly RuntimeModel[] = [
  { id: 'mock-fast', name: 'Mock Fast', provider: 'mock', reasoningEfforts: ['low', 'high'] },
  { id: 'mock-deep', name: 'Mock Deep', provider: 'mock', reasoningEfforts: ['high'] },
]

const PERMISSION_OPTIONS: readonly RuntimePermissionOption[] = [
  { id: 'allow', name: 'Allow once', kind: 'allow_once' },
  { id: 'deny', name: 'Deny', kind: 'reject_once' },
]

interface MockSessionState {
  session: RuntimeSession
  pendingPermission?: {
    readonly requestId: string
    readonly resolve: (optionId: string) => void
  }
}

export interface MockRuntimeOptions {
  readonly id?: string
  readonly displayName?: string
  readonly capabilities?: readonly RuntimeCapability[]
}

/**
 * In-memory runtime used by contract tests and UI work before a real backend
 * is wired. It implements the same event flow as the ACP adapter.
 */
export class MockAgentRuntime implements AgentRuntime {
  readonly descriptor: RuntimeDescriptor
  private readonly sessions = new Map<string, MockSessionState>()
  private nextSession = 0
  private nextPermission = 0
  private disposed = false

  constructor(options: MockRuntimeOptions = {}) {
    this.descriptor = {
      id: options.id ?? 'mock',
      displayName: options.displayName ?? 'Mock Agent',
      protocol: 'mock',
      version: '0.0.1',
      capabilities: options.capabilities ?? MOCK_CAPABILITIES,
      modes: MOCK_MODES,
      models: MOCK_MODELS,
    }
  }

  async health(): Promise<RuntimeHealth> {
    return this.disposed
      ? { status: 'unavailable', message: 'runtime disposed' }
      : { status: 'ok' }
  }

  async createSession(options: RuntimeSessionOptions): Promise<RuntimeSession> {
    this.assertUsable()
    if (!options.cwd) {
      throw new AgentRuntimeError('INVALID_ARGUMENT', 'cwd is required')
    }
    const id = `mock-${++this.nextSession}`
    const session: RuntimeSession = {
      id,
      runtimeId: this.descriptor.id,
      cwd: options.cwd,
      status: 'ready',
      ...(options.mode === undefined ? {} : { mode: options.mode }),
      ...(options.model === undefined ? {} : { model: options.model }),
      ...(options.reasoningEffort === undefined ? {} : { reasoningEffort: options.reasoningEffort }),
    }
    this.sessions.set(id, { session })
    return session
  }

  async resumeSession(sessionId: string): Promise<RuntimeSession> {
    const state = this.requireSession(sessionId)
    return state.session
  }

  async *prompt(
    sessionId: string,
    input: RuntimePromptInput,
    options?: RuntimePromptOptions,
  ): AsyncIterable<RuntimeEvent> {
    let state = this.requireSession(sessionId)
    state.session = { ...state.session, status: 'busy' }
    yield { type: 'turn/start', sessionId }

    try {
      if (options?.signal?.aborted) {
        yield { type: 'turn/end', sessionId, stopReason: 'cancelled' }
        return
      }

      const permission = input.text.includes('[permission]')
      if (permission) {
        const requestId = `mock-permission-${++this.nextPermission}`
        let resolvePermission!: (optionId: string) => void
        const permissionPromise = new Promise<string>((resolve) => {
          resolvePermission = resolve
        })
        state.pendingPermission = { requestId, resolve: resolvePermission }
        yield { type: 'permission/request', sessionId, requestId, options: PERMISSION_OPTIONS }
        const optionId = await permissionPromise
        state = this.requireSession(sessionId)
        if (optionId === 'deny') {
          yield { type: 'turn/end', sessionId, stopReason: 'permission_denied' }
          return
        }
      }

      const text = `mock: ${input.text.replace('[permission]', '').trim()}`.trim()
      for (const chunk of text.match(/.{1,6}/gu) ?? []) {
        if (options?.signal?.aborted) {
          yield { type: 'turn/end', sessionId, stopReason: 'cancelled' }
          return
        }
        yield { type: 'text/delta', sessionId, text: chunk }
      }
      yield { type: 'turn/end', sessionId, stopReason: 'end_turn' }
    } catch (error) {
      yield {
        type: 'error',
        sessionId,
        message: error instanceof Error ? error.message : String(error),
        code: error instanceof AgentRuntimeError ? error.code : 'PROTOCOL_ERROR',
      }
    } finally {
      const current = this.sessions.get(sessionId)
      if (current) current.session = { ...current.session, status: 'ready' }
    }
  }

  async cancel(): Promise<void> {
    // Prompts check the AbortSignal at chunk boundaries; a production adapter
    // maps this to the protocol's cancel method.
  }

  async close(sessionId: string): Promise<void> {
    const state = this.requireSession(sessionId)
    state.session = { ...state.session, status: 'closed' }
  }

  async setMode(sessionId: string, modeId: string): Promise<void> {
    const state = this.requireSession(sessionId)
    state.session = { ...state.session, mode: modeId }
  }

  async selectModel(sessionId: string, modelId: string, reasoningEffort?: string): Promise<void> {
    const state = this.requireSession(sessionId)
    state.session = {
      ...state.session,
      model: modelId,
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    }
  }

  async respondPermission(sessionId: string, requestId: string, optionId: string): Promise<void> {
    const state = this.requireSession(sessionId)
    const pending = state.pendingPermission
    if (!pending || pending.requestId !== requestId) {
      throw new AgentRuntimeError('PERMISSION_UNKNOWN', `no pending permission request ${requestId}`)
    }
    state.pendingPermission = undefined
    pending.resolve(optionId)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.sessions.clear()
  }

  private assertUsable(): void {
    if (this.disposed) {
      throw new AgentRuntimeError('RUNTIME_DISPOSED', `runtime ${this.descriptor.id} is disposed`)
    }
  }

  private requireSession(sessionId: string): MockSessionState {
    this.assertUsable()
    const state = this.sessions.get(sessionId)
    if (!state) throw new AgentRuntimeError('SESSION_NOT_FOUND', `unknown session ${sessionId}`)
    if (state.session.status === 'closed') {
      throw new AgentRuntimeError('SESSION_CLOSED', `session ${sessionId} is closed`)
    }
    return state
  }
}
