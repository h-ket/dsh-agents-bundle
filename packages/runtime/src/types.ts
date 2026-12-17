/**
 * Shared vocabulary for external agent runtimes integrated into DSH.
 *
 * A runtime owns an external agent's loop, model access, tools, and vendor
 * authentication. DSH owns sessions, approvals, subagents, and teams. This
 * module intentionally contains no protocol-specific shapes.
 */

/** Protocol or transport family a runtime speaks. */
export type RuntimeProtocol = 'acp' | 'codex-app-server' | 'claude-code' | 'dsh-sdk' | 'mock' | (string & {})

/** Capabilities an integration may advertise and that DSH may rely on. */
export const RUNTIME_CAPABILITIES = [
  'session',
  'resume',
  'modes',
  'modelCatalog',
  'approvalBridge',
  'toolBridge',
  'subagents',
  'teams',
  'usage',
] as const

export type RuntimeCapability = (typeof RUNTIME_CAPABILITIES)[number]

/** Coarse integration tier. A is full orchestration parity, C is one-shot. */
export type RuntimeTier = 'A' | 'B' | 'C'

export interface RuntimeMode {
  readonly id: string
  readonly name: string
  readonly description?: string
}

export interface RuntimeModel {
  readonly id: string
  readonly name: string
  readonly provider?: string
  readonly description?: string
  readonly reasoningEfforts?: readonly string[]
  readonly reasoning?: RuntimeReasoning
}

export interface RuntimeReasoningEffort {
  readonly id: string
  readonly name: string
  readonly description?: string
}

export interface RuntimeReasoning {
  readonly efforts: readonly RuntimeReasoningEffort[]
  readonly defaultEffort?: string
}

/** Everything DSH needs to list and describe a runtime without starting it. */
export interface RuntimeDescriptor {
  readonly id: string
  readonly displayName: string
  readonly protocol: RuntimeProtocol
  readonly version?: string
  readonly capabilities: readonly RuntimeCapability[]
  readonly modes?: readonly RuntimeMode[]
  readonly models?: readonly RuntimeModel[]
  readonly metadata?: Readonly<Record<string, unknown>>
}

export type RuntimeHealthStatus = 'ok' | 'degraded' | 'unavailable'

export interface RuntimeHealth {
  readonly status: RuntimeHealthStatus
  readonly message?: string
  readonly details?: Readonly<Record<string, unknown>>
}

/** One session-scoped stdio MCP server offered to an external Agent. */
export interface RuntimeMcpStdioServer {
  readonly type?: 'stdio'
  readonly name: string
  readonly command: string
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
}

/** One session-scoped HTTP or legacy SSE MCP server offered to an external Agent. */
export interface RuntimeMcpHttpServer {
  readonly type: 'http' | 'sse'
  readonly name: string
  readonly url: string
  readonly headers?: Readonly<Record<string, string>>
}

export type RuntimeMcpServer = RuntimeMcpStdioServer | RuntimeMcpHttpServer

export interface RuntimeSessionOptions {
  /** Absolute host path. WSL/remote translation is the adapter's job. */
  readonly cwd: string
  readonly mode?: string
  readonly model?: string
  readonly reasoningEffort?: string
  /** Session-scoped MCP servers (for example, a per-session skills bridge). */
  readonly mcpServers?: readonly RuntimeMcpServer[]
  readonly metadata?: Readonly<Record<string, unknown>>
}

export type RuntimeSessionStatus = 'ready' | 'busy' | 'closed' | 'error'

export interface RuntimeSession {
  readonly id: string
  readonly runtimeId: string
  readonly cwd: string
  readonly status: RuntimeSessionStatus
  readonly mode?: string
  readonly model?: string
  readonly reasoningEffort?: string
}

/** Summary of one session known to an external runtime (for example ACP session/list). */
export interface RuntimeSessionSummary {
  readonly id: string
  readonly cwd: string
  readonly title?: string
  readonly updatedAt?: string
}

export interface RuntimePromptTextPart {
  readonly type: 'text'
  readonly text: string
}

export interface RuntimePromptImagePart {
  readonly type: 'image'
  /** Canonical base64 image bytes. */
  readonly data: string
  readonly mediaType: string
  readonly name?: string
}

export type RuntimePromptPart = RuntimePromptTextPart | RuntimePromptImagePart

export interface RuntimePromptInput {
  /** Plain-text representation; runtimes that accept parts may use `parts` instead. */
  readonly text: string
  /** Ordered multimodal prompt content; omitted for legacy text-only prompts. */
  readonly parts?: readonly RuntimePromptPart[]
}

export interface RuntimePromptOptions {
  readonly signal?: AbortSignal
}

export interface RuntimePermissionOption {
  readonly id: string
  readonly name: string
  readonly kind?: string
}

/**
 * Protocol-neutral event stream. A prompt ends with turn/end (or error).
 * Adapters may additionally emit session/update for vendor data DSH should
 * retain without interpreting yet.
 */
export type RuntimeEvent =
  | { readonly type: 'turn/start'; readonly sessionId: string }
  | { readonly type: 'text/delta'; readonly sessionId: string; readonly text: string }
  | { readonly type: 'thought/delta'; readonly sessionId: string; readonly text: string }
  | {
      readonly type: 'tool/start'
      readonly sessionId: string
      readonly callId: string
      readonly title?: string
      readonly kind?: string
      readonly input?: unknown
    }
  | {
      readonly type: 'tool/update'
      readonly sessionId: string
      readonly callId: string
      readonly status?: string
      readonly title?: string
      readonly content?: unknown
    }
  | { readonly type: 'plan'; readonly sessionId: string; readonly entries: unknown }
  | {
      readonly type: 'permission/request'
      readonly sessionId: string
      readonly requestId: string
      readonly toolCall?: unknown
      readonly options: readonly RuntimePermissionOption[]
    }
  | { readonly type: 'mode/changed'; readonly sessionId: string; readonly modeId: string }
  | { readonly type: 'session/update'; readonly sessionId: string; readonly update: unknown }
  | { readonly type: 'turn/end'; readonly sessionId: string; readonly stopReason?: string }
  | { readonly type: 'error'; readonly sessionId: string; readonly message: string; readonly code?: string }
