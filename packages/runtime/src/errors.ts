export type AgentRuntimeErrorCode =
  | 'RUNTIME_INVALID'
  | 'RUNTIME_NOT_FOUND'
  | 'RUNTIME_ALREADY_REGISTERED'
  | 'RUNTIME_DISPOSED'
  | 'CAPABILITY_UNSUPPORTED'
  | 'SESSION_NOT_FOUND'
  | 'SESSION_CLOSED'
  | 'SESSION_BUSY'
  | 'PROTOCOL_ERROR'
  | 'PROCESS_ERROR'
  | 'PERMISSION_UNKNOWN'
  | 'INVALID_ARGUMENT'

/** Typed error surfaced across the runtime contract. */
export class AgentRuntimeError extends Error {
  readonly code: AgentRuntimeErrorCode

  constructor(code: AgentRuntimeErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'AgentRuntimeError'
    this.code = code
  }
}
