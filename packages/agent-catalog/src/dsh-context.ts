import type { Context } from '@deepseek-ai/cordis'
import { Buffer } from 'node:buffer'
import type {} from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { RuntimePermissionOption } from 'dsh-agent-runtime'
import type {
  RuntimeLlmImageAttachment,
  RuntimeLlmPermissionContext,
  RuntimeLlmPermissionEvent,
  RuntimeLlmResolvedImage,
} from 'dsh-runtime-llm'

interface ApprovalServiceLike {
  request(request: {
    readonly agent: unknown
    readonly toolName: string
    readonly reason?: string
    readonly signal?: AbortSignal
  }): Promise<'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'>
}

function allowPermissionOption(options: readonly RuntimePermissionOption[]): string | undefined {
  // DSH approval only grants once. Never translate that into an ACP
  // allow_always option, even when the agent offers no allow_once choice.
  return options.find((option) => option.kind === 'allow_once')?.id
}

function rejectPermissionOption(options: readonly RuntimePermissionOption[]): string | undefined {
  return options.find((option) => option.kind === 'reject_once')?.id
    ?? options.find((option) => option.kind === 'reject_always')?.id
    ?? options.find((option) => option.kind?.startsWith('reject') === true)?.id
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

/** Read one retained DSH image attachment into base64 prompt data. */
export async function resolveDshImage(
  ctx: Context,
  attachment: RuntimeLlmImageAttachment,
  signal?: AbortSignal,
): Promise<RuntimeLlmResolvedImage> {
  const attachments = (ctx as unknown as {
    get(name: string, required?: boolean): unknown
  }).get('attachments', false) as {
    readImage?: (
      ref: unknown,
      signal?: AbortSignal,
    ) => Promise<{
      readonly data: Uint8Array
      readonly ref?: { readonly mediaType?: string }
    }>
  } | undefined
  if (attachments === undefined || typeof attachments.readImage !== 'function') {
    throw new Error('DSH attachments service is unavailable')
  }
  const stored = await attachments.readImage(attachment, signal)
  return {
    data: Buffer.from(stored.data).toString('base64'),
    mediaType: stored.ref?.mediaType ?? attachment.mediaType,
  }
}

/** Whether this composition currently exposes a readable DSH attachments service. */
export function canResolveDshImage(ctx: Context): boolean {
  const attachments = (ctx as unknown as {
    get(name: string, required?: boolean): unknown
  }).get('attachments', false) as { readImage?: unknown } | undefined
  return attachments !== undefined
    && attachments !== null
    && typeof attachments.readImage === 'function'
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
  const toolCall = event.toolCall as { title?: unknown; name?: unknown } | undefined
  const title = typeof toolCall?.title === 'string' && toolCall.title.length > 0
    ? toolCall.title
    : undefined
  const toolName = typeof toolCall?.name === 'string' && toolCall.name.length > 0
    ? toolCall.name
    : title ?? 'external agent tool'
  const reason = title !== undefined && title !== toolName ? title : undefined
  let outcome: string | undefined
  try {
    outcome = await approval.request({
      agent,
      toolName,
      // ACP toolCallId is not a DSH session tool call: tool events are not
      // projected yet, so leave DSH's callId unset rather than dangling.
      ...(reason === undefined ? {} : { reason }),
      ...(permissionContext.signal === undefined ? {} : { signal: permissionContext.signal }),
    })
  } catch {
    return rejectPermissionOption(event.options)
  }
  return outcome === 'allowed-once'
    ? allowPermissionOption(event.options) ?? rejectPermissionOption(event.options)
    : rejectPermissionOption(event.options)
}
