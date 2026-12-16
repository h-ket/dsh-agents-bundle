import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { RuntimePermissionOption } from 'dsh-agent-runtime'
import type { RuntimeLlmPermissionContext, RuntimeLlmPermissionEvent } from 'dsh-runtime-llm'

interface ApprovalServiceLike {
  request(request: {
    readonly agent: unknown
    readonly toolName: string
    readonly callId?: string
    readonly reason?: string
    readonly signal?: AbortSignal
  }): Promise<'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'>
}

function allowPermissionOption(options: readonly RuntimePermissionOption[]): string | undefined {
  return options.find((option) => option.kind === 'allow_once')?.id
    ?? options.find((option) => option.kind === 'allow_always')?.id
    ?? options.find((option) => option.kind?.startsWith('allow') === true)?.id
}

function rejectPermissionOption(options: readonly RuntimePermissionOption[]): string | undefined {
  return options.find((option) => option.kind === 'reject_once')?.id
    ?? options.find((option) => option.kind === 'reject_always')?.id
    ?? options.find((option) => option.kind?.startsWith('reject') === true)?.id
    ?? options.at(-1)?.id
}

/** Resolve the DSH session's working directory for a new external-agent session. */
export function resolveDshCwd(ctx: Context, dshSessionId: string): string | undefined {
  const session = ctx.agents.get(SessionId(dshSessionId))?.session
  if (session === undefined) return undefined
  const workingDirectory = ctx.get('workingDirectory', false) as
    | { get?: (session: unknown) => string }
    | undefined
  if (typeof workingDirectory?.get === 'function') {
    try {
      return workingDirectory.get(session)
    } catch {
      // Fall through to the session header.
    }
  }
  return session.header.cwd
}

/** Bridge ACP permission attempts through DSH's approval service, failing closed. */
export async function resolveDshPermission(
  ctx: Context,
  event: RuntimeLlmPermissionEvent,
  permissionContext: RuntimeLlmPermissionContext,
): Promise<string | undefined> {
  const agent = ctx.agents.get(SessionId(permissionContext.dshSessionId))
  const approval = ctx.get('approval', false) as ApprovalServiceLike | undefined
  if (agent === undefined || approval === undefined) {
    return rejectPermissionOption(event.options)
  }
  const toolCall = event.toolCall as
    | { toolCallId?: unknown; title?: unknown; name?: unknown }
    | undefined
  const title = typeof toolCall?.title === 'string' && toolCall.title.length > 0
    ? toolCall.title
    : undefined
  const toolName = typeof toolCall?.name === 'string' && toolCall.name.length > 0
    ? toolCall.name
    : title ?? 'external agent tool'
  let outcome: string | undefined
  try {
    outcome = await approval.request({
      agent,
      toolName,
      ...(typeof toolCall?.toolCallId === 'string' ? { callId: toolCall.toolCallId } : {}),
      ...(title === undefined ? {} : { reason: title }),
      ...(permissionContext.signal === undefined ? {} : { signal: permissionContext.signal }),
    })
  } catch {
    return rejectPermissionOption(event.options)
  }
  return outcome === 'allowed-once'
    ? allowPermissionOption(event.options) ?? rejectPermissionOption(event.options)
    : rejectPermissionOption(event.options)
}
