import type {
  RuntimeDescriptor,
  RuntimeEvent,
  RuntimeHealth,
  RuntimePromptInput,
  RuntimePromptOptions,
  RuntimeSession,
  RuntimeSessionOptions,
  RuntimeSessionSummary,
} from './types.js'

/**
 * One external agent runtime. Methods whose capability is not advertised may
 * be omitted; AgentRuntimeRegistry turns their absence into
 * CAPABILITY_UNSUPPORTED instead of letting callers guess.
 */
export interface AgentRuntime {
  readonly descriptor: RuntimeDescriptor
  health(): Promise<RuntimeHealth>
  createSession(options: RuntimeSessionOptions): Promise<RuntimeSession>
  resumeSession?(sessionId: string, options?: Partial<RuntimeSessionOptions>): Promise<RuntimeSession>
  /** Optional session listing used for reconciliation when the runtime supports it. */
  listSessions?(options?: { readonly cwd?: string; readonly signal?: AbortSignal }): Promise<readonly RuntimeSessionSummary[]>
  prompt(
    sessionId: string,
    input: RuntimePromptInput,
    options?: RuntimePromptOptions,
  ): AsyncIterable<RuntimeEvent>
  cancel(sessionId: string): Promise<void>
  close(sessionId: string): Promise<void>
  setMode?(sessionId: string, modeId: string): Promise<void>
  selectModel?(sessionId: string, modelId: string, reasoningEffort?: string): Promise<void>
  respondPermission?(sessionId: string, requestId: string, optionId: string): Promise<void>
  dispose?(): Promise<void>
}
