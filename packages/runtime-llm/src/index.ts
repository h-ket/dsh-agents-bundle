import { createHash } from 'node:crypto'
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
  RuntimeMcpServer,
  RuntimePermissionOption,
  RuntimePromptInput,
  RuntimePromptPart,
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

/** Structural subset of a DSH image attachment reference. */
export interface RuntimeLlmImageAttachment {
  readonly attachmentId: string
  readonly mediaType: string
  readonly name?: string
  readonly bytes?: number
  readonly width?: number
  readonly height?: number
}

/** Image bytes resolved for one runtime prompt, encoded as canonical base64. */
export interface RuntimeLlmResolvedImage {
  readonly data: string
  readonly mediaType: string
}

/** Optional DSH attachment-store bridge used to forward retained images. */
export type RuntimeLlmImageResolver = (
  attachment: RuntimeLlmImageAttachment,
  signal?: AbortSignal,
) => Promise<RuntimeLlmResolvedImage | undefined> | RuntimeLlmResolvedImage | undefined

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
  /** Instruction-context message keys already forwarded to the external session. */
  readonly instructionIds?: readonly string[]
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
  /** Optional retained-image resolver; enables image input and forwarding. */
  readonly resolveImage?: RuntimeLlmImageResolver
  /** Optional session-scoped MCP servers (for example a read-only skills bridge). */
  readonly resolveMcpServers?: (
    dshSessionId: string,
  ) => Promise<readonly RuntimeMcpServer[] | undefined> | readonly RuntimeMcpServer[] | undefined
  /**
   * Maximum wait for an aborted initialization to settle during release/dispose.
   * Defaults to 5000 ms so a stuck external agent cannot block cleanup forever.
   */
  readonly initializationStopTimeoutMs?: number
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
  readonly cwd: string
  provider: string
  mode?: string
  /** Runtime-side model id; null means the runtime's current model is left alone. */
  runtimeModelId: string | null
  reasoningEffort?: string
  /** Instruction-context messages already forwarded into this runtime session. */
  instructionIds: Set<string>
  activeController?: AbortController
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

const RUNTIME_ERROR_CODE_ALIASES: Readonly<Record<string, string>> = {
  CAPABILITY_UNSUPPORTED: 'RUNTIME_CAPABILITY_UNSUPPORTED',
  INVALID_ARGUMENT: 'RUNTIME_INVALID_ARGUMENT',
  SESSION_NOT_FOUND: 'RUNTIME_SESSION_NOT_FOUND',
  SESSION_BUSY: 'RUNTIME_SESSION_BUSY',
  PERMISSION_UNKNOWN: 'RUNTIME_PERMISSION_UNKNOWN',
  PROTOCOL_ERROR: 'RUNTIME_PROTOCOL_ERROR',
}

function publicRuntimeErrorCode(code: string | undefined, fallbackCode: string): string {
  if (code === undefined) return fallbackCode
  if (code.startsWith('RUNTIME_')) return code
  return RUNTIME_ERROR_CODE_ALIASES[code] ?? fallbackCode
}

function asLlmError(error: unknown, fallbackCode: string): LlmError {
  if (error instanceof LlmError) return error
  const message = error instanceof Error ? error.message : String(error)
  const rawCode = (error as { code?: unknown } | undefined)?.code
  const code = publicRuntimeErrorCode(
    typeof rawCode === 'string' ? rawCode : undefined,
    fallbackCode,
  )
  return runtimeFailure(code, message, error)
}

function isDirectUserMessage(message: RequestMessage): boolean {
  if (message.role !== 'user') return false
  if (!('source' in message)) return true
  const source = message.source as unknown as { readonly kind?: unknown } | undefined
  return source?.kind === 'user'
}

function hasDirectPromptContent(message: RequestMessage): boolean {
  let hasText = false
  for (const block of message.content) {
    if (block.type === 'text' && block.text.trim().length > 0) hasText = true
    else if (block.type === 'image') return true
  }
  return hasText
}

/** Durable workspace-instruction context that DSH injects as user-role context. */
function instructionContextKey(message: RequestMessage): string | undefined {
  if (message.role !== 'user' || !('source' in message)) return undefined
  const source = (message.source ?? undefined) as unknown as
    | { readonly form?: unknown }
    | undefined
  if (source?.form !== 'instructions') return undefined
  if ('id' in message && typeof message.id === 'string') return `id:${message.id}`
  const digest = createHash('sha256').update(JSON.stringify(message.content)).digest('hex')
  return `content:${digest}`
}

const MAX_INSTRUCTION_IDS = 128

function rememberInstructionIds(target: Set<string>, ids: readonly string[]): boolean {
  let changed = false
  for (const id of ids) {
    if (target.has(id)) continue
    target.add(id)
    changed = true
  }
  while (target.size > MAX_INSTRUCTION_IDS) {
    const oldest = target.values().next().value as string | undefined
    if (oldest === undefined) break
    target.delete(oldest)
  }
  return changed
}

function messageText(
  content: RequestMessage['content'],
  separator: string,
): string {
  const pieces: string[] = []
  for (const block of content) {
    if (block.type === 'text') pieces.push(block.text)
    else if (block.type === 'image') pieces.push(block.offloaded === true ? '[image omitted]' : '[image]')
  }
  return pieces.join(separator)
}

const INSTRUCTION_HEADING_PREFIXES = [
  'Instructions from: ',
  'Additional instructions from: ',
  'Updated instructions from: ',
  'Instructions removed: ',
] as const

interface InstructionChangeLike {
  readonly action?: unknown
  readonly scope?: unknown
  readonly path?: unknown
}

function isUserGlobalInstructionScope(scope: unknown): boolean {
  if (typeof scope !== 'string') return false
  const separator = scope.indexOf('\u0000')
  const directory = separator < 0 ? scope : scope.slice(0, separator)
  if (directory === 'user-global' || directory === 'agents-global') return true
  // Execution-host home scopes are absolute directories; project scopes are
  // relative (or explicitly escaped relative) directories.
  return directory.startsWith('/')
    || directory.startsWith('\\')
    || /^[A-Za-z]:[\\/]/.test(directory)
}

/**
 * Split a DSH-rendered instruction context into its preamble, one textual
 * section per structured change, and the closing reminder suffix. Returns
 * undefined when the rendered text cannot be matched reliably to the changes,
 * in which case the caller keeps the original message.
 */
function splitRenderedInstructionSections(
  text: string,
  changes: readonly InstructionChangeLike[],
): { preamble: string; sections: string[]; suffix: string } | undefined {
  const closeSuffix = '\n</system-reminder>'
  const suffix = text.endsWith(closeSuffix) ? closeSuffix : ''
  const body = suffix === '' ? text : text.slice(0, -suffix.length)
  const lines = body.split('\n')
  const starts: number[] = []
  let offset = 0
  const positions: Array<{ line: string; start: number }> = []
  for (const line of lines) {
    positions.push({ line, start: offset })
    offset += line.length + 1
  }
  let searchFrom = 0
  for (const change of changes) {
    if (typeof change.path !== 'string' || change.path.length === 0) return undefined
    let found = -1
    for (let index = searchFrom; index < positions.length; index += 1) {
      const line = positions[index]?.line ?? ''
      for (const prefix of INSTRUCTION_HEADING_PREFIXES) {
        if (!line.startsWith(prefix)) continue
        const rest = line.slice(prefix.length)
        if (rest === change.path || rest.startsWith(`${change.path} on host `)) {
          found = index
          break
        }
      }
      if (found >= 0) break
    }
    if (found < 0) return undefined
    starts.push(positions[found]!.start)
    searchFrom = found + 1
  }
  const firstStart = starts[0]
  if (firstStart === undefined) return undefined
  const sections: string[] = []
  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index]!
    const end = index + 1 < starts.length ? starts[index + 1]! : body.length
    sections.push(body.slice(start, end))
  }
  return { preamble: body.slice(0, firstStart), sections, suffix }
}

/**
 * DSH workspace instructions contain both its user-global chain and project
 * AGENTS.md/CLAUDE.md files. External coding agents generally load project
 * instructions themselves, so only the DSH-specific user-global chain is
 * forwarded. Unknown or malformed context is forwarded unchanged.
 */
function instructionContextText(message: RequestMessage): string {
  const text = messageText(message.content, '\n\n')
  if (!('source' in message)) return text
  const source = (message.source ?? undefined) as unknown as
    | { readonly kind?: unknown; readonly changes?: unknown }
    | undefined
  if (source?.kind !== 'agent-instructions' || !Array.isArray(source.changes)
    || source.changes.length === 0) return text
  const changes = source.changes as InstructionChangeLike[]
  const globalFlags = changes.map((change) => isUserGlobalInstructionScope(change.scope))
  if (globalFlags.every(Boolean)) return text
  if (globalFlags.every((flag) => !flag)) return ''
  const split = splitRenderedInstructionSections(text, changes)
  if (split === undefined) return text
  const kept = split.sections.filter((_section, index) => globalFlags[index])
  if (kept.length === 0) return ''
  return `${split.preamble}${kept.join('')}${split.suffix}`
}

interface BuiltPromptInput {
  readonly input: RuntimePromptInput
  readonly contextIds: readonly string[]
}

/**
 * Build the next external prompt from DSH's projected request:
 * - the newest direct user message, including retained images in order;
 * - any unseen workspace-instruction context messages. Instruction context
 *   is forwarded once per runtime session; a resumed session replays the
 *   current instruction context once, after which its ids are remembered.
 */
async function buildPromptInput(
  messages: readonly RequestMessage[],
  entry: SessionEntry,
  resolveImage: RuntimeLlmImageResolver | undefined,
  signal: AbortSignal | undefined,
): Promise<BuiltPromptInput | undefined> {
  let directIndex = -1
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message !== undefined && isDirectUserMessage(message) && hasDirectPromptContent(message)) {
      directIndex = index
      break
    }
  }
  if (directIndex < 0) return undefined
  const direct = messages[directIndex] as RequestMessage

  const pendingContexts: Array<{ readonly index: number; readonly key: string; readonly text: string }> = []
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (message === undefined) continue
    const key = instructionContextKey(message)
    if (key === undefined || entry.instructionIds.has(key)) continue
    pendingContexts.push({ index, key, text: instructionContextText(message) })
  }
  const prefixText = pendingContexts
    .filter((context) => context.index < directIndex && context.text.trim().length > 0)
    .map((context) => context.text)
    .join('\n\n')
  const suffixText = pendingContexts
    .filter((context) => context.index > directIndex && context.text.trim().length > 0)
    .map((context) => context.text)
    .join('\n\n')
  const contextIds = pendingContexts.map((context) => context.key)

  let directText = ''
  let hasImage = false
  const directParts: RuntimePromptPart[] = []
  for (const block of direct.content) {
    if (block.type === 'text') {
      directText += block.text
      directParts.push({ type: 'text', text: block.text })
      continue
    }
    if (block.type !== 'image') continue
    if (block.offloaded === true) {
      directText += '[image omitted]'
      directParts.push({ type: 'text', text: '[image omitted]' })
      continue
    }
    if (resolveImage === undefined) {
      throw runtimeFailure(
        'RUNTIME_IMAGE_UNSUPPORTED',
        'This external runtime route cannot receive image attachments.',
      )
    }
    let resolved: RuntimeLlmResolvedImage | undefined
    try {
      resolved = await resolveImage(block.attachment, signal)
    } catch (error) {
      throw runtimeFailure(
        'RUNTIME_IMAGE_UNAVAILABLE',
        `Unable to read image attachment for the external runtime: ${errorMessage(error)}`,
        error,
      )
    }
    if (resolved === undefined) {
      throw runtimeFailure(
        'RUNTIME_IMAGE_UNAVAILABLE',
        'The image attachment resolver returned no data for the external runtime.',
      )
    }
    hasImage = true
    directText += '[image]'
    directParts.push({
      type: 'image',
      data: resolved.data,
      mediaType: resolved.mediaType,
      ...(block.attachment.name === undefined ? {} : { name: block.attachment.name }),
    })
  }

  let fallbackText = directText
  if (prefixText.length > 0) fallbackText = `${prefixText}\n\n${fallbackText}`
  if (suffixText.length > 0) {
    fallbackText = fallbackText.length > 0 ? `${fallbackText}\n\n${suffixText}` : suffixText
  }
  const input: RuntimePromptInput = { text: fallbackText }
  if (hasImage) {
    const parts: RuntimePromptPart[] = []
    const pushText = (text: string): void => {
      if (text.length === 0) return
      const last = parts.at(-1)
      if (last?.type === 'text') parts[parts.length - 1] = { type: 'text', text: last.text + text }
      else parts.push({ type: 'text', text })
    }
    if (prefixText.length > 0) pushText(`${prefixText}\n\n`)
    for (const part of directParts) {
      if (part.type === 'text') pushText(part.text)
      else parts.push(part)
    }
    if (suffixText.length > 0) pushText(parts.length > 0 ? `\n\n${suffixText}` : suffixText)
    return {
      input: { ...input, ...(parts.length === 0 ? {} : { parts }) },
      contextIds,
    }
  }
  return { input, contextIds }
}

function fallbackRejectOption(options: readonly RuntimePermissionOption[]): string | undefined {
  const once = options.find((option) => option.kind === 'reject_once')
  if (once !== undefined) return once.id
  // Only select a persistent reject when it is the sole offered option;
  // otherwise fail closed instead of silently upgrading a one-off denial.
  if (options.length === 1 && options[0]?.kind === 'reject_always') return options[0].id
  return undefined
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

function waitBounded(promise: Promise<unknown>, milliseconds: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => finish(false), Math.max(0, milliseconds))
    timer.unref?.()
    promise.then(() => finish(true), () => finish(true))
  })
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

async function removeSessionBindingIfPresent(
  store: RuntimeLlmSessionBindingStore | undefined,
  dshSessionId: string,
): Promise<void> {
  if (store === undefined) return
  await removeSessionBinding(store, dshSessionId)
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
  private readonly initializing = new Map<string, {
    readonly controller: AbortController
    readonly done: Promise<void>
  }>()
  private disposed = false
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
    const inputModalities = this.options.resolveImage === undefined
      ? ['text'] as const
      : ['text', 'image'] as const
    return route.models.map((model) => ({
      provider,
      id: model.id,
      name: model.name,
      inputModalities,
      ...(model.description === undefined ? {} : { description: model.description }),
    }))
  }

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    const route = await this.prepareRoute(provider)
    const definition = route.models.find((entry) => entry.id === model)
    const inputModalities = this.options.resolveImage === undefined
      ? ['text'] as const
      : ['text', 'image'] as const
    return {
      provider,
      id: model,
      name: definition?.name ?? model,
      inputModalities,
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
    this.disposed = true
    const initializing = [...this.initializing.values()]
    for (const pending of initializing) pending.controller.abort('adapter disposed')
    await Promise.all(initializing.map((pending) => waitBounded(pending.done, this.initializationStopTimeoutMs())))
    this.initializing.clear()
    const entries = [...this.sessions.values()]
    this.sessions.clear()
    for (const entry of entries) entry.activeController?.abort('adapter disposed')
    await Promise.allSettled(entries.map((entry) => this.options.runtime.close(entry.runtimeSessionId)))
  }

  /** Close the runtime session bound to one DSH session, if any. */
  async releaseSession(dshSessionId: string): Promise<void> {
    const initializing = this.initializing.get(dshSessionId)
    if (initializing !== undefined) {
      initializing.controller.abort('session released')
      await waitBounded(initializing.done, this.initializationStopTimeoutMs())
      if (this.initializing.get(dshSessionId) === initializing) this.initializing.delete(dshSessionId)
    }
    const entry = this.sessions.get(dshSessionId)
    if (entry === undefined) return
    entry.activeController?.abort('session released')
    this.sessions.delete(dshSessionId)
    await this.options.runtime.close(entry.runtimeSessionId)
  }

  private initializationStopTimeoutMs(): number {
    const configured = this.options.initializationStopTimeoutMs
    return typeof configured === 'number' && Number.isFinite(configured) && configured >= 0 ? configured : 5000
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

    if (this.disposed) {
      throw runtimeFailure('RUNTIME_UNAVAILABLE', 'The external runtime adapter is disposed.')
    }
    let entry = this.sessions.get(dshSessionId)
    if (entry?.busy === true) {
      throw runtimeFailure(
        'RUNTIME_SESSION_BUSY',
        `DSH session ${dshSessionId} already has a prompt in flight in the external runtime.`,
      )
    }
    if (entry === undefined) {
      if (this.initializing.has(dshSessionId)) {
        throw runtimeFailure(
          'RUNTIME_SESSION_BUSY',
          `DSH session ${dshSessionId} is already creating an external runtime session.`,
        )
      }
      const controller = new AbortController()
      let finish!: () => void
      const done = new Promise<void>((resolve) => {
        finish = resolve
      })
      const pending = { controller, done }
      this.initializing.set(dshSessionId, pending)
      try {
        entry = await this.initializeSession(
          dshSessionId,
          route,
          targetRuntimeModelId,
          targetReasoningEffort,
          controller.signal,
        )
        if (controller.signal.aborted) {
          await this.options.runtime.close(entry.runtimeSessionId).catch(() => {})
          throw runtimeFailure(
            'RUNTIME_SESSION_RELEASED',
            `DSH session ${dshSessionId} was released before its external session was ready.`,
          )
        }
        this.sessions.set(dshSessionId, entry)
      } catch (error) {
        throw asLlmError(error, 'RUNTIME_UNAVAILABLE')
      } finally {
        if (this.initializing.get(dshSessionId) === pending) this.initializing.delete(dshSessionId)
        finish()
      }
    }
    entry.busy = true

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

    let promptInput: RuntimePromptInput
    let promptContextIds: readonly string[]
    try {
      const prompt = await buildPromptInput(
        options.messages,
        entry,
        this.options.resolveImage,
        options.signal,
      )
      if (prompt === undefined) {
        throw runtimeFailure(
          'RUNTIME_NO_USER_PROMPT',
          'No direct user message was found to send to the external agent.',
        )
      }
      promptInput = prompt.input
      promptContextIds = prompt.contextIds
    } catch (error) {
      entry.busy = false
      throw asLlmError(error, 'RUNTIME_PROMPT_UNAVAILABLE')
    }

    let open: OpenBlock | undefined
    let nextIndex = 0
    let finish: FinishReason = { kind: 'stop' }
    let failed = false
    let completed = false
    let sawRuntimeActivity = false
    const controller = new AbortController()
    entry.activeController = controller
    const onAbort = () => controller.abort(options.signal?.reason)
    if (options.signal?.aborted) controller.abort(options.signal.reason)
    else options.signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const events = this.options.runtime.prompt(entry.runtimeSessionId, promptInput, { signal: controller.signal })
      for await (const event of events) {
        if (event.type !== 'turn/start' && event.type !== 'turn/end' && event.type !== 'error') {
          sawRuntimeActivity = true
        }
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
      // ACP transports can turn a failed send into an error event plus
      // turn/end. If the turn errored before any agent activity, keep the
      // instruction context pending so the next prompt retries it. Once the
      // agent produced any activity (or the turn did not end in error), the
      // context was delivered and must not be duplicated later.
      if (entry.activeController === controller) entry.activeController = undefined
      if (completed && (finish.kind !== 'error' || sawRuntimeActivity)
        && this.sessions.get(dshSessionId) === entry
        && rememberInstructionIds(entry.instructionIds, promptContextIds)) {
        await this.persistBinding(entry)
      }
      entry.busy = false
    }

    if (open !== undefined) yield blockEnd(open)
    yield { type: 'finish', reason: finish }
  }

  private async initializeSession(
    dshSessionId: string,
    route: RouteEntry,
    targetRuntimeModelId: string | null,
    targetReasoningEffort: string | undefined,
    signal: AbortSignal,
  ): Promise<SessionEntry> {
    const releasedError = (): LlmError => runtimeFailure(
      'RUNTIME_SESSION_RELEASED',
      `DSH session ${dshSessionId} was released before its external session was ready.`,
    )
    const ensureActive = (): void => {
      if (!signal.aborted) return
      throw releasedError()
    }
    ensureActive()
    const cwd = await this.options.resolveCwd(dshSessionId)
    ensureActive()
    if (cwd === undefined || cwd.length === 0) {
      throw runtimeFailure(
        'RUNTIME_CWD_UNAVAILABLE',
        `The working directory for DSH session ${dshSessionId} is unavailable.`,
      )
    }
    let mcpServers: readonly RuntimeMcpServer[] | undefined
    if (this.options.resolveMcpServers !== undefined) {
      try {
        mcpServers = await this.options.resolveMcpServers(dshSessionId)
      } catch (error) {
        throw runtimeFailure(
          'RUNTIME_TOOL_BRIDGE_UNAVAILABLE',
          `The session tool bridge could not be started (${errorMessage(error)}).`,
          error,
        )
      }
      ensureActive()
    }
    const mcpServerOption = mcpServers === undefined || mcpServers.length === 0
      ? {}
      : { mcpServers }
    const bindings = this.options.sessionBindings
    const fingerprint = this.options.sessionFingerprint
    const canPersist = bindings !== undefined && fingerprint !== undefined
    let stored: RuntimeLlmSessionBinding | undefined
    if (canPersist) {
      try {
        stored = await bindings.load(dshSessionId)
      } catch {
        stored = undefined
      }
      ensureActive()
    }
    let restored: RuntimeSession | undefined
    let openedSessionId: string | undefined
    try {
      if (canPersist && stored !== undefined) {
        const compatible = stored.runtimeId === this.options.runtime.descriptor.id
          && stored.cwd === cwd
          && stored.fingerprint === fingerprint
        const resume = this.options.runtime.resumeSession
        if (compatible && typeof resume === 'function') {
          try {
            restored = await resume.call(
              this.options.runtime,
              stored.runtimeSessionId,
              { cwd, ...mcpServerOption },
            )
          } catch (error) {
            if (signal.aborted) throw releasedError()
            let definitive = isDefinitiveResumeFailure(error)
            if (!definitive && typeof this.options.runtime.listSessions === 'function') {
              let listed: readonly { readonly id: string }[] | undefined
              try {
                listed = await this.options.runtime.listSessions({
                  cwd,
                  ...(signal === undefined ? {} : { signal }),
                })
              } catch {
                if (signal.aborted) {
                  throw releasedError()
                }
                // Listing is optional reconciliation; keep the binding on lookup failure.
              }
              if (signal.aborted) throw releasedError()
              if (listed !== undefined
                && !listed.some((session) => session.id === stored.runtimeSessionId)) {
                definitive = true
              }
            }
            if (definitive) {
              if (stored.runtimeId === this.options.runtime.descriptor.id) {
                await this.options.runtime.close(stored.runtimeSessionId).catch(() => {})
              }
              await removeSessionBinding(bindings, dshSessionId)
            }
            throw runtimeFailure(
              'RUNTIME_RESUME_FAILED',
              definitive
                ? `The external agent session could not be resumed and its saved mapping was cleared (${errorMessage(error)}). Send the message again to start a new external session.`
                : `The external agent session could not be resumed (${errorMessage(error)}). Its saved mapping was kept for retry.`,
              error,
            )
          }
          if (restored !== undefined) openedSessionId = restored.id
          ensureActive()
        } else {
          if (stored.runtimeId === this.options.runtime.descriptor.id) {
            await this.options.runtime.close(stored.runtimeSessionId).catch(() => {})
          }
          await removeSessionBinding(bindings, dshSessionId)
          ensureActive()
        }
      }
      let entry: SessionEntry
      if (restored !== undefined) {
        entry = {
          dshSessionId,
          runtimeSessionId: restored.id,
          cwd,
          provider: route.provider,
          ...(restored.mode === undefined ? {} : { mode: restored.mode }),
          runtimeModelId: restored.model ?? null,
          ...(restored.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: restored.reasoningEffort }),
          instructionIds: new Set<string>(stored?.instructionIds ?? []),
          busy: false,
        }
      } else {
        const created = await this.options.runtime.createSession({
          cwd,
          ...mcpServerOption,
          ...(route.mode === undefined ? {} : { mode: route.mode }),
          ...(targetRuntimeModelId === null ? {} : { model: targetRuntimeModelId }),
          ...(targetReasoningEffort === undefined ? {} : { reasoningEffort: targetReasoningEffort }),
        })
        openedSessionId = created.id
        ensureActive()
        entry = {
          dshSessionId,
          runtimeSessionId: created.id,
          cwd,
          provider: route.provider,
          ...(created.mode === undefined && route.mode === undefined
            ? {}
            : { mode: created.mode ?? route.mode }),
          runtimeModelId: targetRuntimeModelId,
          ...(targetReasoningEffort === undefined && created.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: targetReasoningEffort ?? created.reasoningEffort }),
          instructionIds: new Set<string>(),
          busy: false,
        }
        await this.persistBinding(entry)
        ensureActive()
      }
      return entry
    } catch (error) {
      if (openedSessionId !== undefined) {
        await removeSessionBindingIfPresent(bindings, dshSessionId)
        await this.options.runtime.close(openedSessionId).catch(() => {})
      }
      throw error
    }
  }

  private async persistBinding(entry: SessionEntry): Promise<void> {
    const bindings = this.options.sessionBindings
    const fingerprint = this.options.sessionFingerprint
    if (bindings === undefined || fingerprint === undefined
      || typeof this.options.runtime.resumeSession !== 'function'
      || !this.options.runtime.descriptor.capabilities.includes('resume')) return
    try {
      await bindings.save(entry.dshSessionId, {
        runtimeId: this.options.runtime.descriptor.id,
        runtimeSessionId: entry.runtimeSessionId,
        cwd: entry.cwd,
        fingerprint,
        ...(entry.instructionIds.size === 0 ? {} : { instructionIds: [...entry.instructionIds] }),
      })
    } catch {
      // Persistence is best-effort; the live session can still proceed.
    }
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
