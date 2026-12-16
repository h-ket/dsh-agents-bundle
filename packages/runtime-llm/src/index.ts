import {
  LlmAdapter,
  LlmError,
  type FinishReason,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmResolvedModelInfo,
  type RequestMessage,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import type {
  AgentRuntime,
  RuntimeEvent,
  RuntimePermissionOption,
  RuntimeReasoning,
  RuntimeSession,
} from 'dsh-agent-runtime'

/** One selectable model entry shown by DSH for a runtime provider route. */
export interface RuntimeLlmModel {
  readonly id: string
  readonly name: string
  readonly description?: string
  /** Provider-owned context capacity used by DSH model-switch compaction. */
  readonly contextWindow?: number
  /** Selectable reasoning/thinking levels for DSH's model selector. */
  readonly reasoning?: RuntimeReasoning
  /**
   * Runtime-side model id. Omit to use `id`; `null` means keep the runtime's
   * current model instead of selecting one.
   */
  readonly runtimeModelId?: string | null
}

/** One provider route backed by a fixed runtime mode. */
export interface RuntimeLlmRoute {
  readonly provider: string
  readonly displayName: string
  /** Runtime mode this route selects; omitted keeps the runtime's current mode. */
  readonly mode?: string
  readonly models: readonly RuntimeLlmModel[]
}

export type RuntimeLlmPermissionEvent = Extract<RuntimeEvent, { type: 'permission/request' }>

export interface RuntimeLlmPermissionContext {
  readonly dshSessionId: string
  readonly runtimeSessionId: string
  readonly signal?: AbortSignal
}

/**
 * Decide one permission request. Return an option id from the event to answer
 * it; undefined (or an unknown id) falls back to a reject option.
 */
export type RuntimeLlmPermissionHandler = (
  event: RuntimeLlmPermissionEvent,
  context: RuntimeLlmPermissionContext,
) => Promise<string | undefined> | string | undefined

/**
 * Durable link between one DSH session and one external runtime session.
 * The binding contains no user content or credentials; `fingerprint` only
 * identifies the launch configuration that created the external session.
 */
export interface RuntimeLlmSessionBinding {
  readonly runtimeId: string
  readonly runtimeSessionId: string
  readonly cwd: string
  readonly fingerprint: string
}

/** Persistence seam supplied by the Agent catalog for cross-restart resume. */
export interface RuntimeLlmSessionBindingStore {
  load(dshSessionId: string): Promise<RuntimeLlmSessionBinding | undefined> | RuntimeLlmSessionBinding | undefined
  save(dshSessionId: string, binding: RuntimeLlmSessionBinding): Promise<void> | void
  remove?(dshSessionId: string): Promise<void> | void
}

export interface AgentRuntimeLlmAdapterOptions {
  readonly runtime: AgentRuntime
  readonly routes: readonly RuntimeLlmRoute[]
  /** Fallback context capacity for models that do not declare their own. */
  readonly contextWindow?: number
  /** Resolve the live DSH session's working directory for a new runtime session. */
  readonly resolveCwd: (dshSessionId: string) => Promise<string | undefined> | string | undefined
  /**
   * Optional approval bridge. Without it, permission requests are rejected by
   * choosing a reject option rather than being left pending.
   */
  readonly resolvePermission?: RuntimeLlmPermissionHandler
  /**
   * Optional lazy model-catalog discovery. Called at most once per provider,
   * before its models are read; returned entries replace the route's initial
   * models, while undefined keeps them.
   */
  readonly prepareModels?: (
    provider: string,
  ) => Promise<readonly RuntimeLlmModel[] | undefined> | readonly RuntimeLlmModel[] | undefined
  /** Optional durable DSH→runtime session bindings used to resume after restart. */
  readonly sessionBindings?: RuntimeLlmSessionBindingStore
  /** Launch-configuration identity; bindings from another fingerprint are not resumed. */
  readonly sessionFingerprint?: string
}

interface RouteEntry {
  readonly provider: string
  displayName: string
  readonly mode?: string
  models: RuntimeLlmModel[]
  prepared: boolean
}

interface SessionEntry {
  readonly dshSessionId: string
  readonly runtimeSessionId: string
  provider: string
  mode?: string
  /** Runtime-side model id; null means the runtime's current model is left alone. */
  runtimeModelId: string | null
  reasoningEffort?: string
  busy: boolean
}

interface OpenBlock {
  readonly index: number
  readonly blockType: 'text' | 'reasoning'
  text: string
}

function blockEnd(block: OpenBlock): StreamChunk {
  return {
    type: 'block-end',
    index: block.index,
    block: block.blockType === 'text'
      ? { type: 'text', text: block.text }
      : { type: 'reasoning', text: block.text },
  }
}

function runtimeFailure(code: string, message: string, cause?: unknown): LlmError {
  return LlmError.fromFailure(
    { code, message },
    cause === undefined ? undefined : { cause },
  )
}

function asLlmError(error: unknown, fallbackCode: string): LlmError {
  if (error instanceof LlmError) return error
  const message = error instanceof Error ? error.message : String(error)
  const code = typeof (error as { code?: unknown } | undefined)?.code === 'string'
    ? (error as { code: string }).code
    : fallbackCode
  return runtimeFailure(code, message, error)
}

/**
 * The newest direct user message in DSH's projected request. Generated
 * runtime-context and other sourced user-role messages are not sent as prompts.
 */
function lastUserText(messages: readonly RequestMessage[]): string | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined || message.role !== 'user') continue
    const source = 'source' in message ? message.source : undefined
    if (source !== undefined && source.kind !== 'user') continue
    const text = message.content
      .flatMap((block) => block.type === 'text' ? [block.text] : [])
      .join('')
    if (text.trim().length > 0) return text
  }
  return undefined
}

function fallbackRejectOption(options: readonly RuntimePermissionOption[]): string | undefined {
  const reject = options.find((option) => option.kind === 'reject_once')
    ?? options.find((option) => option.kind === 'reject_always')
    ?? options.find((option) => option.kind?.startsWith('reject') === true)
    ?? options.at(-1)
  return reject?.id
}

function finishForStopReason(stopReason: string | undefined): FinishReason {
  switch (stopReason) {
    case 'max_tokens':
      return { kind: 'max-tokens' }
    case 'cancelled':
      return {
        kind: 'aborted',
        failure: { code: 'RUNTIME_ABORTED', message: 'The agent runtime cancelled the prompt.' },
      }
    case 'refusal':
      return {
        kind: 'error',
        failure: { code: 'RUNTIME_REFUSAL', message: 'The agent runtime refused the request.' },
      }
    case 'max_turn_requests':
      return {
        kind: 'error',
        failure: {
          code: 'RUNTIME_MAX_TURN_REQUESTS',
          message: 'The agent runtime reached its turn-request limit.',
        },
      }
    default:
      return { kind: 'stop' }
  }
}

function isDefinitiveResumeFailure(error: unknown): boolean {
  const code = (error as { code?: unknown } | undefined)?.code
  if (code === 'CAPABILITY_UNSUPPORTED' || code === 'SESSION_NOT_FOUND' || code === -32002) return true
  const message = error instanceof Error ? error.message : String(error)
  return /(?:session.{0,40}(?:not found|does not exist|unknown)|unknown session|no such session|does not support session\/(?:resume|load))/i.test(message)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function removeSessionBinding(
  store: RuntimeLlmSessionBindingStore,
  dshSessionId: string,
): Promise<void> {
  try {
    await store.remove?.(dshSessionId)
  } catch {
    // A stale binding is harmless compared with failing the user's turn.
  }
}

/**
 * Exposes one or more DSH LLM provider routes backed by one AgentRuntime.
 *
 * DSH's agent loop keeps owning the Session log and UI. Each DSH Session maps
 * to one runtime Session, shared across the adapter's routes so changing
 * provider route can switch the runtime mode without losing context. Each
 * model call forwards the newest direct user message and streams the runtime's
 * text/reasoning as one assistant reply. Auxiliary DSH model calls (titles,
 * compaction) are rejected: the external agent owns its own loop and cannot
 * act as a stateless summarizer.
 */
export class AgentRuntimeLlmAdapter extends LlmAdapter {
  private readonly routes = new Map<string, RouteEntry>()
  private readonly sessions = new Map<string, SessionEntry>()
  private readonly contextWindow: number

  constructor(private readonly options: AgentRuntimeLlmAdapterOptions) {
    super()
    // External runtimes manage their own conversation context. A large
    // advertised capacity keeps DSH's model-switch compaction from trying to
    // summarize a history the adapter deliberately does not forward.
    this.contextWindow = options.contextWindow ?? 1_000_000
    if (!Number.isInteger(this.contextWindow) || this.contextWindow <= 0) {
      throw new Error('runtime LLM adapter contextWindow must be a positive integer')
    }
    if (options.routes.length === 0) throw new Error('runtime LLM adapter requires at least one route')
    for (const route of options.routes) {
      if (route.provider.length === 0) throw new Error('runtime LLM route requires a provider id')
      if (route.displayName.length === 0) throw new Error('runtime LLM route requires a display name')
      if (this.routes.has(route.provider)) {
        throw new Error(`duplicate runtime LLM provider route ${route.provider}`)
      }
      this.routes.set(route.provider, {
        provider: route.provider,
        displayName: route.displayName,
        ...(route.mode === undefined ? {} : { mode: route.mode }),
        models: [...route.models],
        prepared: false,
      })
    }
  }

  override providerInfo(provider: string): { id: string; name: string } {
    return { id: provider, name: this.requireRoute(provider).displayName }
  }

  /**
   * Refresh one route's display metadata without recreating this adapter or
   * its runtime sessions. Used when an Agent's display name changes while the
   * route ids and runtime stay unchanged.
   */
  updateRouteDisplay(provider: string, displayName: string, fallbackModelName?: string): void {
    const route = this.routes.get(provider)
    if (route === undefined) return
    route.displayName = displayName
    if (fallbackModelName !== undefined) {
      route.models = route.models.map((model) =>
        model.runtimeModelId === null ? { ...model, name: fallbackModelName } : model)
    }
  }

  /** A failed prompt may already have reached the external agent; never retry blindly. */
  override providerRetryPolicy(): {
    mode: 'normal'
    maxRetries: number
    retryableCodes: string[]
    initialDelayMs: number
    maxDelayMs: number
    jitterRatio: number
  } {
    return {
      mode: 'normal',
      maxRetries: 0,
      retryableCodes: [],
      initialDelayMs: 0,
      maxDelayMs: 0,
      jitterRatio: 0,
    }
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const route = await this.prepareRoute(provider)
    return route.models.map((model) => ({
      provider,
      id: model.id,
      name: model.name,
      inputModalities: ['text'],
      ...(model.description === undefined ? {} : { description: model.description }),
    }))
  }

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    const route = await this.prepareRoute(provider)
    const definition = route.models.find((entry) => entry.id === model)
    return {
      provider,
      id: model,
      name: definition?.name ?? model,
      inputModalities: ['text'],
      ...(definition?.description === undefined ? {} : { description: definition.description }),
      ...(definition?.reasoning === undefined
        ? {}
        : {
            // DSH brands reasoning effort ids; external runtimes supply plain
            // protocol strings that are revalidated by the receiving adapter.
            reasoning: definition.reasoning as unknown as NonNullable<LlmResolvedModelInfo['reasoning']>,
          }),
      context: {
        contextWindow: definition?.contextWindow ?? this.contextWindow,
      },
    }
  }

  /** Replace one route's advertised models (for a manual catalog refresh). */
  setRouteModels(provider: string, models: readonly RuntimeLlmModel[]): void {
    const route = this.requireRoute(provider)
    route.models = [...models]
    route.prepared = true
  }

  /** Close every external runtime session this adapter created. */
  async dispose(): Promise<void> {
    const entries = [...this.sessions.values()]
    this.sessions.clear()
    await Promise.allSettled(entries.map((entry) => this.options.runtime.close(entry.runtimeSessionId)))
  }

  /** Close the runtime session bound to one DSH session, if any. */
  async releaseSession(dshSessionId: string): Promise<void> {
    const entry = this.sessions.get(dshSessionId)
    if (entry === undefined) return
    this.sessions.delete(dshSessionId)
    await this.options.runtime.close(entry.runtimeSessionId)
  }

  override async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
    if (options.purpose !== undefined) {
      throw runtimeFailure(
        'RUNTIME_AUXILIARY_CALL',
        'This external agent runtime cannot run auxiliary DSH model requests (titles, compaction, or reviews).',
      )
    }
    if (options.sessionId === undefined) {
      throw runtimeFailure(
        'RUNTIME_SESSION_REQUIRED',
        'A DSH session id is required to bind an external agent session.',
      )
    }
    if (options.signal?.aborted) {
      yield {
        type: 'finish',
        reason: {
          kind: 'aborted',
          failure: { code: 'RUNTIME_ABORTED', message: 'The request was cancelled before it started.' },
        },
      }
      return
    }

    const route = await this.prepareRoute(options.provider)
    const model = route.models.find((entry) => entry.id === options.model)
    if (model === undefined) {
      throw runtimeFailure(
        'RUNTIME_UNKNOWN_MODEL',
        `model "${options.model}" is not served by runtime provider "${options.provider}"`,
      )
    }
    const dshSessionId = String(options.sessionId)
    const targetRuntimeModelId = model.runtimeModelId === null
      ? null
      : (model.runtimeModelId ?? model.id)
    const targetReasoningEffort = options.reasoningEffort

    let entry = this.sessions.get(dshSessionId)
    if (entry?.busy === true) {
      throw runtimeFailure(
        'RUNTIME_SESSION_BUSY',
        `DSH session ${dshSessionId} already has a prompt in flight in the external runtime.`,
      )
    }
    try {
      if (entry === undefined) {
        const cwd = await this.options.resolveCwd(dshSessionId)
        if (cwd === undefined || cwd.length === 0) {
          throw runtimeFailure(
            'RUNTIME_CWD_UNAVAILABLE',
            `The working directory for DSH session ${dshSessionId} is unavailable.`,
          )
        }
        const bindings = this.options.sessionBindings
        const fingerprint = this.options.sessionFingerprint
        const canPersist = bindings !== undefined && fingerprint !== undefined
        let restored: RuntimeSession | undefined
        if (canPersist) {
          let stored: RuntimeLlmSessionBinding | undefined
          try {
            stored = await bindings.load(dshSessionId)
          } catch {
            stored = undefined
          }
          if (stored !== undefined) {
            const compatible = stored.runtimeId === this.options.runtime.descriptor.id
              && stored.cwd === cwd
              && stored.fingerprint === fingerprint
            const resume = this.options.runtime.resumeSession
            if (compatible && typeof resume === 'function') {
              try {
                restored = await resume.call(this.options.runtime, stored.runtimeSessionId, { cwd })
              } catch (error) {
                const definitive = isDefinitiveResumeFailure(error)
                if (definitive) await removeSessionBinding(bindings, dshSessionId)
                throw runtimeFailure(
                  'RUNTIME_RESUME_FAILED',
                  definitive
                    ? `The external agent session could not be resumed and its saved mapping was cleared (${errorMessage(error)}). Send the message again to start a new external session.`
                    : `The external agent session could not be resumed (${errorMessage(error)}). Its saved mapping was kept for retry.`,
                  error,
                )
              }
            } else if (typeof bindings.remove === 'function') {
              await removeSessionBinding(bindings, dshSessionId)
            }
          }
        }
        if (restored !== undefined) {
          entry = {
            dshSessionId,
            runtimeSessionId: restored.id,
            provider: route.provider,
            ...(restored.mode === undefined ? {} : { mode: restored.mode }),
            runtimeModelId: restored.model ?? null,
            ...(restored.reasoningEffort === undefined
              ? {}
              : { reasoningEffort: restored.reasoningEffort }),
            busy: false,
          }
        } else {
          const created = await this.options.runtime.createSession({
            cwd,
            ...(route.mode === undefined ? {} : { mode: route.mode }),
            ...(targetRuntimeModelId === null ? {} : { model: targetRuntimeModelId }),
            ...(targetReasoningEffort === undefined ? {} : { reasoningEffort: targetReasoningEffort }),
          })
          entry = {
            dshSessionId,
            runtimeSessionId: created.id,
            provider: route.provider,
            ...(created.mode === undefined && route.mode === undefined
              ? {}
              : { mode: created.mode ?? route.mode }),
            runtimeModelId: targetRuntimeModelId,
            ...(targetReasoningEffort === undefined && created.reasoningEffort === undefined
              ? {}
              : { reasoningEffort: targetReasoningEffort ?? created.reasoningEffort }),
            busy: false,
          }
          if (canPersist
            && typeof this.options.runtime.resumeSession === 'function'
            && this.options.runtime.descriptor.capabilities.includes('resume')) {
            try {
              await bindings.save(dshSessionId, {
                runtimeId: this.options.runtime.descriptor.id,
                runtimeSessionId: created.id,
                cwd,
                fingerprint,
              })
            } catch {
              // Persistence is best-effort; the live session can still proceed.
            }
          }
        }
        this.sessions.set(dshSessionId, entry)
      }
      entry.busy = true
    } catch (error) {
      throw asLlmError(error, 'RUNTIME_UNAVAILABLE')
    }

    try {
      if (route.mode !== undefined && entry.mode !== route.mode) {
        if (this.options.runtime.setMode === undefined) {
          throw runtimeFailure(
            'RUNTIME_MODE_UNSUPPORTED',
            `runtime ${this.options.runtime.descriptor.id} cannot switch modes`,
          )
        }
        await this.options.runtime.setMode(entry.runtimeSessionId, route.mode)
        entry.mode = route.mode
      }
      const modelChanged = targetRuntimeModelId !== null && entry.runtimeModelId !== targetRuntimeModelId
      const effortChanged = targetReasoningEffort !== undefined
        && targetReasoningEffort !== entry.reasoningEffort
      if (modelChanged || effortChanged) {
        if (targetRuntimeModelId === null) {
          throw runtimeFailure(
            'RUNTIME_MODEL_UNSUPPORTED',
            `runtime ${this.options.runtime.descriptor.id} cannot select a reasoning effort without an explicit model`,
          )
        }
        if (this.options.runtime.selectModel === undefined) {
          throw runtimeFailure(
            'RUNTIME_MODEL_UNSUPPORTED',
            `runtime ${this.options.runtime.descriptor.id} cannot select models`,
          )
        }
        await this.options.runtime.selectModel(
          entry.runtimeSessionId,
          targetRuntimeModelId,
          targetReasoningEffort,
        )
        entry.runtimeModelId = targetRuntimeModelId
        if (targetReasoningEffort !== undefined) {
          entry.reasoningEffort = targetReasoningEffort
        } else if (modelChanged) {
          entry.reasoningEffort = undefined
        }
      } else if (targetRuntimeModelId === null) {
        entry.runtimeModelId = null
      }
      entry.provider = route.provider
    } catch (error) {
      entry.busy = false
      throw asLlmError(error, 'RUNTIME_UNAVAILABLE')
    }

    const text = lastUserText(options.messages)
    if (text === undefined) {
      entry.busy = false
      throw runtimeFailure(
        'RUNTIME_NO_USER_PROMPT',
        'No direct user message was found to send to the external agent.',
      )
    }

    let open: OpenBlock | undefined
    let nextIndex = 0
    let finish: FinishReason = { kind: 'stop' }
    let failed = false
    let completed = false
    const controller = new AbortController()
    const onAbort = () => controller.abort(options.signal?.reason)
    if (options.signal?.aborted) controller.abort(options.signal.reason)
    else options.signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const events = this.options.runtime.prompt(entry.runtimeSessionId, { text }, { signal: controller.signal })
      for await (const event of events) {
        switch (event.type) {
          case 'text/delta': {
            if (event.text.length === 0) break
            if (open?.blockType !== 'text') {
              if (open !== undefined) yield blockEnd(open)
              open = { index: nextIndex++, blockType: 'text', text: '' }
              yield { type: 'block-start', index: open.index, blockType: 'text' }
            }
            open.text += event.text
            yield { type: 'text-delta', index: open.index, text: event.text }
            break
          }
          case 'thought/delta': {
            if (event.text.length === 0) break
            if (open?.blockType !== 'reasoning') {
              if (open !== undefined) yield blockEnd(open)
              open = { index: nextIndex++, blockType: 'reasoning', text: '' }
              yield { type: 'block-start', index: open.index, blockType: 'reasoning' }
            }
            open.text += event.text
            yield { type: 'reasoning-delta', index: open.index, text: event.text }
            break
          }
          case 'permission/request': {
            const optionId = await this.choosePermissionOption(event, entry, controller.signal)
            if (optionId === undefined) {
              failed = true
              finish = {
                kind: 'aborted',
                failure: {
                  code: 'RUNTIME_PERMISSION_UNAVAILABLE',
                  message: 'The permission request offered no option the adapter could answer.',
                },
              }
              await this.options.runtime.cancel(entry.runtimeSessionId).catch(() => {})
              break
            }
            if (this.options.runtime.respondPermission === undefined) {
              throw runtimeFailure(
                'RUNTIME_PERMISSION_UNSUPPORTED',
                `runtime ${this.options.runtime.descriptor.id} cannot answer permission requests`,
              )
            }
            await this.options.runtime.respondPermission(
              entry.runtimeSessionId,
              event.requestId,
              optionId,
            )
            break
          }
          case 'turn/end': {
            if (!failed) finish = finishForStopReason(event.stopReason)
            break
          }
          case 'error': {
            failed = true
            finish = {
              kind: 'error',
              failure: { code: event.code ?? 'RUNTIME_ERROR', message: event.message },
            }
            break
          }
          case 'mode/changed': {
            entry.mode = event.modeId
            break
          }
          default:
            break
        }
      }
      completed = true
    } catch (error) {
      throw asLlmError(error, 'RUNTIME_PROTOCOL_ERROR')
    } finally {
      if (!completed) controller.abort('runtime LLM stream ended early')
      options.signal?.removeEventListener('abort', onAbort)
      entry.busy = false
    }

    if (open !== undefined) yield blockEnd(open)
    yield { type: 'finish', reason: finish }
  }

  private requireRoute(provider: string): RouteEntry {
    const route = this.routes.get(provider)
    if (route === undefined) {
      throw runtimeFailure(
        'RUNTIME_PROVIDER_UNKNOWN',
        `runtime provider "${provider}" is not served by this adapter`,
      )
    }
    return route
  }

  private async prepareRoute(provider: string): Promise<RouteEntry> {
    const route = this.requireRoute(provider)
    if (!route.prepared && this.options.prepareModels !== undefined) {
      const prepared = await this.options.prepareModels(provider)
      if (prepared !== undefined) route.models = [...prepared]
      route.prepared = true
    }
    return route
  }

  private async choosePermissionOption(
    event: RuntimeLlmPermissionEvent,
    entry: SessionEntry,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    try {
      const optionId = await this.options.resolvePermission?.(event, {
        dshSessionId: entry.dshSessionId,
        runtimeSessionId: entry.runtimeSessionId,
        signal,
      })
      if (optionId !== undefined && event.options.some((option) => option.id === optionId)) {
        return optionId
      }
    } catch {
      // Fail closed: an unavailable approval service falls back to a reject option.
    }
    return fallbackRejectOption(event.options)
  }
}
