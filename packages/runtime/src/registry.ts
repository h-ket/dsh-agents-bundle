import { Context, Service } from '@deepseek-ai/cordis'
import { AgentRuntimeError } from './errors.js'
import type { AgentRuntime } from './runtime.js'
import type {
  RuntimeCapability,
  RuntimeDescriptor,
  RuntimeEvent,
  RuntimeHealth,
  RuntimePromptInput,
  RuntimePromptOptions,
  RuntimeSession,
  RuntimeSessionOptions,
} from './types.js'

declare module '@deepseek-ai/cordis' {
  interface Context {
    agentRuntimes: AgentRuntimeRegistry
  }
}

/**
 * Cordis service (`ctx.agentRuntimes`) that owns the runtime registry. Agent
 * integration plugins register runtimes on activation and remove them with the
 * returned disposer when their fiber unloads.
 */
export class AgentRuntimeRegistry extends Service {
  private readonly runtimes = new Map<string, AgentRuntime>()

  constructor(ctx: Context) {
    super(ctx, 'agentRuntimes')
    ctx.effect(() => () => this.dispose(), 'agentRuntimes.dispose()')
  }

  /** Register one runtime under its descriptor id. */
  register(runtime: AgentRuntime): () => void {
    const id = runtime.descriptor.id
    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new AgentRuntimeError('RUNTIME_INVALID', 'runtime descriptor id must be a non-empty string')
    }
    if (this.runtimes.has(id)) {
      throw new AgentRuntimeError('RUNTIME_ALREADY_REGISTERED', `runtime ${id} is already registered`)
    }
    if (!Array.isArray(runtime.descriptor.capabilities)) {
      throw new AgentRuntimeError('RUNTIME_INVALID', `runtime ${id} must advertise a capabilities array`)
    }
    if (!runtime.descriptor.capabilities.includes('session')) {
      throw new AgentRuntimeError('RUNTIME_INVALID', `runtime ${id} must advertise the session capability`)
    }
    this.runtimes.set(id, runtime)
    return () => {
      if (this.runtimes.get(id) === runtime) this.runtimes.delete(id)
    }
  }

  get(runtimeId: string): AgentRuntime | undefined {
    return this.runtimes.get(runtimeId)
  }

  require(runtimeId: string): AgentRuntime {
    const runtime = this.runtimes.get(runtimeId)
    if (!runtime) throw new AgentRuntimeError('RUNTIME_NOT_FOUND', `runtime ${runtimeId} is not registered`)
    return runtime
  }

  list(): readonly RuntimeDescriptor[] {
    return [...this.runtimes.values()]
      .map((runtime) => runtime.descriptor)
      .sort((left, right) => left.id.localeCompare(right.id))
  }

  async health(runtimeId: string): Promise<RuntimeHealth> {
    return this.require(runtimeId).health()
  }

  async createSession(runtimeId: string, options: RuntimeSessionOptions): Promise<RuntimeSession> {
    return this.require(runtimeId).createSession(options)
  }

  async resumeSession(
    runtimeId: string,
    sessionId: string,
    options?: Partial<RuntimeSessionOptions>,
  ): Promise<RuntimeSession> {
    const runtime = this.require(runtimeId)
    this.requireCapability(runtime, 'resume', runtime.resumeSession)
    return runtime.resumeSession(sessionId, options)
  }

  prompt(
    runtimeId: string,
    sessionId: string,
    input: RuntimePromptInput,
    options?: RuntimePromptOptions,
  ): AsyncIterable<RuntimeEvent> {
    return this.require(runtimeId).prompt(sessionId, input, options)
  }

  async cancel(runtimeId: string, sessionId: string): Promise<void> {
    return this.require(runtimeId).cancel(sessionId)
  }

  async close(runtimeId: string, sessionId: string): Promise<void> {
    return this.require(runtimeId).close(sessionId)
  }

  async setMode(runtimeId: string, sessionId: string, modeId: string): Promise<void> {
    const runtime = this.require(runtimeId)
    this.requireCapability(runtime, 'modes', runtime.setMode)
    return runtime.setMode(sessionId, modeId)
  }

  async selectModel(
    runtimeId: string,
    sessionId: string,
    modelId: string,
    reasoningEffort?: string,
  ): Promise<void> {
    const runtime = this.require(runtimeId)
    this.requireCapability(runtime, 'modelCatalog', runtime.selectModel)
    return runtime.selectModel(sessionId, modelId, reasoningEffort)
  }

  async respondPermission(
    runtimeId: string,
    sessionId: string,
    requestId: string,
    optionId: string,
  ): Promise<void> {
    const runtime = this.require(runtimeId)
    this.requireCapability(runtime, 'approvalBridge', runtime.respondPermission)
    return runtime.respondPermission(sessionId, requestId, optionId)
  }

  /** Dispose every registered runtime. Intended for host teardown and tests. */
  async dispose(): Promise<void> {
    const runtimes = [...this.runtimes.values()]
    this.runtimes.clear()
    await Promise.allSettled(runtimes.map((runtime) => runtime.dispose?.()))
  }

  private requireCapability<M extends (...args: never[]) => unknown>(
    runtime: AgentRuntime,
    capability: RuntimeCapability,
    method: M | undefined,
  ): asserts method is M {
    if (!runtime.descriptor.capabilities.includes(capability) || !method) {
      this.unsupported(runtime.descriptor.id, capability)
    }
  }

  private unsupported(runtimeId: string, capability: RuntimeCapability): never {
    throw new AgentRuntimeError(
      'CAPABILITY_UNSUPPORTED',
      `runtime ${runtimeId} does not implement ${capability}`,
    )
  }
}

export default AgentRuntimeRegistry
