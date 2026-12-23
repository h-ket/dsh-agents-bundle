import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolRestriction } from '@deepseek-ai/dsh-tools'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {
  SubagentActivation,
  SubagentActivationSpec,
  SubagentProvider,
} from '@deepseek-ai/dsh-subagent'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { performance } from 'node:perf_hooks'
import {
  MAX_RELATIVE_PATH_CHARS,
  MAX_REVIEW_OUTPUT_CHARS,
  MAX_SCOPE_PATH_ENTRIES,
  ReviewError,
  buildReviewPrompt,
  createReviewScope,
  fingerprintScope,
  narrowReviewScope,
  parseReviewFindings,
  type ReviewScope,
  type ReviewValidation,
} from './review.js'
import { detectOutboundSecret, redactSensitiveText } from './safety.js'
import {
  ROUTE_PRIORITIES,
  READ_ONLY_TASK_KINDS,
  chooseWorkflowRoute,
  type ReadOnlyTaskKind,
  type RoutePriority,
} from './routing.js'

export * from './review.js'
export * from './routing.js'
export { detectOutboundSecret, redactSensitiveText } from './safety.js'

/** Plugin name registered with the DSH Loader. */
export const name = 'agent-delegation'

/**
 * The delegation plugin only needs the tool registry at load time. The
 * subagent service is optional and resolved per call, so installing the core
 * bundle does not require a subagent-capable profile until the feature is used.
 */
export const inject = ['tools']

export interface AgentDelegationConfig {
  /**
   * When mounted inside a scoped Agent Preset, restrict tools inherited from
   * the host composition. The preset's own tools stay visible by DSH design.
   * This mode registers no delegation tools.
   */
  readonly presetToolFilter?: {
    readonly allow?: readonly string[]
    readonly deny?: readonly string[]
  }
  /** R1 policy preview: when true, register the read-only route advisor tool. Defaults to false. */
  readonly enableRouteAdvisor?: boolean
  /** R1 execution preview: when true, register the single-child read-only route executor. Defaults to false. */
  readonly enableReadonlyExecution?: boolean
  /**
   * Explicit deployment acknowledgment that external ACP providers must be
   * configured with native permission "reject" on a disposable snapshot.
   * Missing/false keeps local routes available but refuses external ACP
   * execution before activation; this acknowledgment is not verified proof.
   */
  readonly acknowledgeExternalPermissionPrerequisite?: boolean
  /**
   * Absolute path to a disposable/read-only review snapshot. The feature stays
   * disabled when this is omitted.
   */
  readonly snapshotRoot?: string
  /** Paths relative to snapshotRoot that the reviewer may inspect. Defaults to the whole root. */
  readonly allowedPaths?: readonly string[]
  /** Registered DSH subagent provider. Defaults to "acp" (official dsh-subagent-acp). */
  readonly provider?: string
  /** Model-facing tool name. Defaults to "delegate_review". */
  readonly toolName?: string
  /** Maximum findings accepted per call. Defaults to 5. */
  readonly maxFindings?: number
  /** Cooperative tool timeout in milliseconds. Defaults to 300000. */
  readonly timeoutMs?: number
  /**
   * Maximum number of in-flight delegation executions shared by this plugin
   * instance (delegate_review and execute_readonly_route). Defaults to 2.
   */
  readonly maxConcurrentExecutions?: number
  /** Local DSH subagent provider used by execute_readonly_route. Defaults to "spawn". */
  readonly localProvider?: string
}

export interface ResolvedAgentDelegationConfig {
  readonly snapshotRoot: string
  readonly allowedPaths: readonly string[]
  readonly provider: string
  readonly toolName: string
  readonly maxFindings: number
  readonly timeoutMs: number
  readonly maxConcurrentExecutions: number
  readonly externalPermissionAcknowledged: boolean
}

interface SubagentsApi {
  getProvider(name: string): SubagentProvider | undefined
  startActivation(spec: SubagentActivationSpec): Promise<SubagentActivation>
}

/** Bounded execution policy shared by the plugin's read-only tools. */
export interface ExecutionPolicy {
  readonly timeoutMs: number
  readonly maxConcurrentExecutions: number
}

class ExecutionBudget {
  private active = 0

  constructor(private readonly max: number) {}

  tryAcquire(): (() => void) | undefined {
    if (this.active >= this.max) return undefined
    this.active += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.active -= 1
    }
  }
}

const ALLOWED_TOOL_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const MAX_FOCUS_CHARS = 8000
const MAX_CONFIG_FINDINGS = 20
const MAX_ROUTE_PROMPT_CHARS = 65_536
const MAX_TIMEOUT_MS = 20 * 60 * 1000
const MAX_CONCURRENT_EXECUTIONS = 16
const DEFAULT_TIMEOUT_MS = 300_000
const DEFAULT_MAX_CONCURRENT_EXECUTIONS = 2
const DEFAULT_MAX_FINDINGS = 5
const MAX_PROVIDER_NAME_CHARS = 128
const DISALLOWED_PRESET_TOOLS = new Set(['run_code'])

function configError(message: string): ReviewError {
  return new ReviewError('DELEGATION_CONFIG_INVALID', message)
}

function argsError(message: string): ReviewError {
  return new ReviewError('REVIEW_ARGS_INVALID', message)
}

function abortError(): Error {
  const error = new Error('delegated review aborted')
  error.name = 'AbortError'
  return error
}

function safeMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return redactSensitiveText(raw)
}

function errorDetails(error: unknown): { readonly code: string; readonly message: string } {
  const code = error instanceof ReviewError
    ? error.code
    : error instanceof Error && error.name === 'AbortError'
      ? 'DELEGATION_ABORTED'
      : 'READONLY_ROUTE_FAILED'
  return { code, message: safeMessage(error) }
}

/** Validate the execution bounds even when snapshotRoot is omitted (route advisor mode). */
export function resolveExecutionPolicy(config: AgentDelegationConfig | undefined): ExecutionPolicy {
  const timeoutMs = config?.timeoutMs ?? DEFAULT_TIMEOUT_MS
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isInteger(timeoutMs)) {
    throw configError('timeoutMs must be a positive integer')
  }
  if (timeoutMs > MAX_TIMEOUT_MS) {
    throw configError(`timeoutMs must not exceed ${MAX_TIMEOUT_MS}`)
  }
  const maxConcurrentExecutions = config?.maxConcurrentExecutions ?? DEFAULT_MAX_CONCURRENT_EXECUTIONS
  if (!Number.isInteger(maxConcurrentExecutions)
    || maxConcurrentExecutions < 1
    || maxConcurrentExecutions > MAX_CONCURRENT_EXECUTIONS) {
    throw configError(`maxConcurrentExecutions must be an integer between 1 and ${MAX_CONCURRENT_EXECUTIONS}`)
  }
  return { timeoutMs, maxConcurrentExecutions }
}

/** Resolve and validate plugin configuration. Undefined means the feature is disabled. */
export function resolveDelegationConfig(
  config: AgentDelegationConfig | undefined,
): ResolvedAgentDelegationConfig | undefined {
  if (config === undefined) return undefined
  if (typeof config !== 'object' || config === null) {
    throw configError('config must be an object')
  }
  const rawRoot = config.snapshotRoot
  if (rawRoot === undefined) return undefined
  if (typeof rawRoot !== 'string' || rawRoot.trim().length === 0) {
    throw configError('snapshotRoot must be a non-empty absolute path')
  }
  if (!isAbsolute(rawRoot)) {
    throw configError('snapshotRoot must be an absolute path')
  }
  const rawAllowed = config.allowedPaths ?? ['.']
  if (!Array.isArray(rawAllowed) || rawAllowed.length === 0) {
    throw configError('allowedPaths must be a non-empty array of relative paths')
  }
  if (rawAllowed.length > MAX_SCOPE_PATH_ENTRIES) {
    throw configError(`allowedPaths must contain at most ${MAX_SCOPE_PATH_ENTRIES} entries`)
  }
  for (const entry of rawAllowed) {
    if (typeof entry !== 'string' || entry.trim().length === 0 || entry.length > MAX_RELATIVE_PATH_CHARS || entry.includes('\0')) {
      throw configError('allowedPaths entries must be non-empty strings')
    }
  }
  const provider = config.provider ?? 'acp'
  if (typeof provider !== 'string' || provider.trim().length === 0 || provider.length > MAX_PROVIDER_NAME_CHARS) {
    throw configError(`provider must be a non-empty string of at most ${MAX_PROVIDER_NAME_CHARS} characters`)
  }
  const toolName = config.toolName ?? 'delegate_review'
  if (typeof toolName !== 'string' || !ALLOWED_TOOL_NAME.test(toolName)) {
    throw configError('toolName must match /^[A-Za-z][A-Za-z0-9_-]{0,63}$/')
  }
  const maxFindings = config.maxFindings ?? DEFAULT_MAX_FINDINGS
  if (!Number.isInteger(maxFindings) || maxFindings < 1 || maxFindings > MAX_CONFIG_FINDINGS) {
    throw configError(`maxFindings must be an integer between 1 and ${MAX_CONFIG_FINDINGS}`)
  }
  const executionPolicy = resolveExecutionPolicy(config)
  if (config.acknowledgeExternalPermissionPrerequisite !== undefined
    && typeof config.acknowledgeExternalPermissionPrerequisite !== 'boolean') {
    throw configError('acknowledgeExternalPermissionPrerequisite must be a boolean')
  }
  const externalPermissionAcknowledged = config.acknowledgeExternalPermissionPrerequisite === true
  return {
    snapshotRoot: rawRoot,
    allowedPaths: [...rawAllowed],
    provider: provider.trim(),
    toolName,
    maxFindings,
    timeoutMs: executionPolicy.timeoutMs,
    maxConcurrentExecutions: executionPolicy.maxConcurrentExecutions,
    externalPermissionAcknowledged,
  }
}

function renderResult(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

function toJsonValue(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue
}

function requireExternalProvider(subagents: SubagentsApi, providerName: string): SubagentProvider {
  const provider = subagents.getProvider(providerName)
  if (provider === undefined) {
    throw new ReviewError('DELEGATION_PROVIDER_UNAVAILABLE', `no DSH subagent provider is registered under ${JSON.stringify(providerName)}`)
  }
  if (provider.continuable === true || typeof provider.start !== 'function') {
    throw new ReviewError(
      'DELEGATION_PROVIDER_INCOMPATIBLE',
      `DSH subagent provider ${JSON.stringify(providerName)} is not an external one-shot provider; refusing to run an unreviewed local or continuable child`,
    )
  }
  return provider
}

function requireLocalProvider(subagents: SubagentsApi, providerName: string): SubagentProvider {
  const provider = subagents.getProvider(providerName)
  if (provider === undefined) {
    throw new ReviewError('DELEGATION_PROVIDER_UNAVAILABLE', `no DSH subagent provider is registered under ${JSON.stringify(providerName)}`)
  }
  if (provider.continuable !== true
    || provider.capabilities?.agentPreset !== true
    || provider.capabilities?.agentOptions !== true) {
    throw new ReviewError(
      'DELEGATION_PROVIDER_INCOMPATIBLE',
      `DSH subagent provider ${JSON.stringify(providerName)} cannot run a local continuable worker with agentPreset and agentOptions`,
    )
  }
  return provider
}

function buildReviewTool(
  ctx: Context,
  config: ResolvedAgentDelegationConfig,
  configuredScope: ReviewScope,
  executionPolicy: ExecutionPolicy,
  budget: ExecutionBudget,
) {
  return defineTool({
    name: config.toolName,
    description:
      'Delegate a bounded READ-ONLY code review to an external ACP reviewer through the DSH subagent seam. '
      + 'The tool sends only the configured snapshot scope and the focus question; the reviewer cannot modify files as part of this contract. '
      + 'After the reviewer returns strict JSON findings (one object, optional single fence, no surrounding prose), the host checks their shape, bounded fields, paths, allowed scope, and line ranges before returning them. '
      + 'External provider native tools are outside DSH control: the provider permission policy must be configured to reject and the task must use a disposable snapshot; this plugin cannot verify that policy. '
      + 'This is a candidate review result, not verified truth; independently judge the findings and never treat this tool as permission to write or integrate code.',
    parameters: {
      focus: {
        type: 'string',
        required: true,
        description: 'The review question and the risk areas to focus on. Be specific and concise.',
      },
      paths: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional subset of the configured allowedPaths to review. Relative to the snapshot root; never widens the configured scope.',
      },
      max_findings: {
        type: 'integer',
        description: 'Optional positive finding cap; cannot exceed the configured maxFindings.',
      },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: renderResult(value) }],
    },
    timeoutMs: executionPolicy.timeoutMs,
    async execute(args, exec) {
      if (!config.externalPermissionAcknowledged) {
        throw new ReviewError(
          'DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED',
          'external ACP reviewer permission is a deployment prerequisite: configure the provider with permission "reject" on a disposable snapshot, then set acknowledgeExternalPermissionPrerequisite: true; the plugin cannot verify that setting',
        )
      }
      const focus = typeof args.focus === 'string' ? args.focus.trim() : ''
      if (focus.length === 0) throw argsError('focus must be a non-empty string')
      if (focus.length > MAX_FOCUS_CHARS) throw argsError(`focus must not exceed ${MAX_FOCUS_CHARS} characters`)

      let scope = configuredScope
      if (args.paths !== undefined) {
        if (!Array.isArray(args.paths)) throw argsError('paths must be an array of relative paths')
        if (args.paths.length > MAX_SCOPE_PATH_ENTRIES) {
          throw argsError(`paths must contain at most ${MAX_SCOPE_PATH_ENTRIES} entries`)
        }
        scope = narrowReviewScope(configuredScope, args.paths)
      }

      const requestedMax = args.max_findings
      if (requestedMax !== undefined
        && (!Number.isInteger(requestedMax) || requestedMax < 1 || requestedMax > MAX_CONFIG_FINDINGS)) {
        throw argsError(`max_findings must be an integer between 1 and ${MAX_CONFIG_FINDINGS}`)
      }
      const maxFindings = requestedMax === undefined
        ? config.maxFindings
        : Math.min(requestedMax, config.maxFindings)

      const agent = exec.agent
      if (agent === undefined) {
        throw new ReviewError('DELEGATION_NO_AGENT', 'delegate_review must be called by a live DSH Agent')
      }
      const subagents = ctx.get('subagents') as SubagentsApi | undefined
      if (subagents === undefined) {
        throw new ReviewError('DELEGATION_SUBAGENTS_UNAVAILABLE', 'delegate_review requires the DSH subagent service (ctx.subagents)')
      }
      requireExternalProvider(subagents, config.provider)
      if (exec.signal.aborted) throw abortError()

      const prompt = buildReviewPrompt(scope, { focus, maxFindings })
      const detectedSecret = detectOutboundSecret(prompt)
      if (detectedSecret !== null) {
        throw new ReviewError('DELEGATION_SECRET_DETECTED', `refusing to send the review prompt: it matches the outbound ${detectedSecret} pattern`)
      }
      let activation: SubagentActivation | undefined
      let releaseBudget: (() => void) | undefined
      let primaryError: unknown
      let disposal: Promise<void> | undefined
      const disposeOnce = (): Promise<void> => {
        if (activation === undefined) return Promise.resolve()
        if (disposal === undefined) disposal = activation.dispose()
        return disposal
      }
      const onAbort = (): void => {
        void disposeOnce().catch(() => {
          // dispose errors are surfaced by the awaited path below
        })
      }
      exec.signal.addEventListener('abort', onAbort, { once: true })

      try {
        releaseBudget = budget.tryAcquire()
        if (releaseBudget === undefined) {
          throw new ReviewError('DELEGATION_BUDGET_EXCEEDED', 'the maximum number of concurrent delegation executions is already active')
        }
        const before = fingerprintScope(scope)
        const parent: Agent = agent
        activation = await subagents.startActivation({
          provider: config.provider,
          label: 'read-only review',
          prompt: [{ type: 'text', text: prompt }],
          parent,
          cwd: scope.root,
          signal: exec.signal,
          delivery: 'caller',
        })
        if (exec.signal.aborted) throw abortError()
        const result = await activation.result
        if (exec.signal.aborted) throw abortError()
        if (result.stopReason !== 'completed') {
          const detail = result.diagnostic === undefined ? '' : `: ${redactSensitiveText(result.diagnostic)}`
          throw new ReviewError('REVIEW_NOT_COMPLETED', `delegated review stopped with ${result.stopReason}${detail}`)
        }
        const after = fingerprintScope(scope)
        if (after !== before) {
          throw new ReviewError('SNAPSHOT_MODIFIED', 'snapshot content changed during the review; findings were rejected')
        }
        const text = result.output
          .filter((block): block is Extract<(typeof result.output)[number], { type: 'text' }> => block.type === 'text')
          .map((block) => block.text)
          .join('\n')
        const validation: ReviewValidation = parseReviewFindings(text, scope, maxFindings)
        return toJsonValue({
          kind: 'verified-review',
          provider: config.provider,
          stopReason: 'completed',
          notice: 'Host validated finding shape, allowed paths, and line ranges only. The findings are candidates, not confirmed truth.',
          accepted: validation.accepted,
          rejected: validation.rejected,
        })
      } catch (error) {
        primaryError = error
        throw error
      } finally {
        exec.signal.removeEventListener('abort', onAbort)
        releaseBudget?.()
        try {
          await disposeOnce()
        } catch (cleanupError) {
          if (primaryError === undefined) throw cleanupError
        }
      }
    },
  })
}

function buildRouteAdvisorTool() {
  return defineTool({
    name: 'choose_workflow_route',
    description:
      'Preview the lab-derived R1 routing policy for a READ-ONLY task. Returns a recommended executor/model and rationale; it does NOT execute work, grant permissions, or validate results. '
      + 'Use only when the task shape can be stated explicitly: spec-consistency, compact-code-review, dense-code-review, or general. Always confirm model/provider availability and run read-only work against a disposable snapshot.',
    parameters: {
      taskKind: {
        type: 'string',
        enum: [...READ_ONLY_TASK_KINDS],
        required: true,
        description: 'Observable task shape; do not guess when the task does not fit.',
      },
      priority: {
        type: 'string',
        enum: [...ROUTE_PRIORITIES],
        description: 'quality, balanced (default), or speed for the read-only route.',
      },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: renderResult(value) }],
    },
    async execute(args) {
      return toJsonValue(chooseWorkflowRoute({
        taskKind: args.taskKind as ReadOnlyTaskKind,
        priority: args.priority as RoutePriority | undefined,
      }))
    },
  })
}

function buildRouteExecutorTool(
  ctx: Context,
  config: ResolvedAgentDelegationConfig | undefined,
  configuredScope: ReviewScope | undefined,
  localProvider: string,
  executionPolicy: ExecutionPolicy,
  budget: ExecutionBudget,
) {
  return defineTool({
    name: 'execute_readonly_route',
    description:
      'Execute ONE read-only task using the lab-derived routing policy. Local DSH routes start a fresh child Agent with the chosen read-only worker preset and model and require a provider with continuable+agentPreset+agentOptions; external ACP routes require the configured snapshotRoot and reject non-external providers. Code-review routes require a snapshot and host-validate strict JSON findings; spec-consistency returns bounded raw text. '
      + 'Returns a unified trace for completed, failed, refused, and not-dispatched outcomes. External provider native tools and permission policy are outside DSH control (deployment prerequisite, not verified here). It does not verify finding semantics or integrate results; the calling DSH main Agent owns acceptance. Not for write tasks.',
    parameters: {
      taskKind: {
        type: 'string',
        enum: [...READ_ONLY_TASK_KINDS],
        required: true,
        description: 'Observable task shape: spec-consistency, compact-code-review, dense-code-review, or general.',
      },
      priority: {
        type: 'string',
        enum: [...ROUTE_PRIORITIES],
        description: 'quality, balanced (default), or speed.',
      },
      prompt: {
        type: 'string',
        required: true,
        description: 'Complete read-only task prompt for the selected child executor (bounded; high-confidence secret patterns are refused). Do not include secrets or write instructions.',
      },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: renderResult(value) }],
    },
    timeoutMs: executionPolicy.timeoutMs,
    async execute(args, exec) {
      const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : ''
      if (prompt.length === 0) throw argsError('prompt must be a non-empty string')
      if (prompt.length > MAX_ROUTE_PROMPT_CHARS) throw argsError(`prompt must not exceed ${MAX_ROUTE_PROMPT_CHARS} characters`)

      const route = chooseWorkflowRoute({
        taskKind: args.taskKind as ReadOnlyTaskKind,
        priority: args.priority as RoutePriority | undefined,
      })
      const startedAtWallMs = Date.now()
      const startedAtMs = performance.now()
      const startedAt = new Date(startedAtWallMs).toISOString()
      let phase = 'prepare'
      const traceMeta: {
        childId?: string
        snapshot?: { readonly beforeHash?: string; readonly afterHash?: string; readonly unchanged?: boolean }
        outputChars?: number
        stopReason?: string
      } = {}
      const target = route.target
      const scope = configuredScope
      const providerName = target.kind === 'dsh-subagent'
        ? localProvider
        : target.kind === 'external-subagent'
          ? (config?.provider ?? target.provider)
          : undefined
      const boundary = target.kind === 'external-subagent'
        ? {
            ownership: 'external-provider',
            dshToolRestriction: 'not-applicable',
            nativeTools: 'external-unverified',
            permissionPolicy: 'deployment-prerequisite-must-configure-reject',
            permissionAcknowledgement: config?.externalPermissionAcknowledged === true
              ? 'operator-acknowledged-not-verified'
              : 'missing',
            snapshotEnforcement: 'host-before-after-fingerprint',
          }
        : target.kind === 'dsh-subagent'
          ? {
              ownership: 'dsh-local',
              dshToolRestriction: 'presetToolFilter-required-on-worker-preset',
              nativeTools: 'dsh-governed',
              permissionPolicy: 'dsh-governed',
              snapshotEnforcement: scope === undefined ? 'not-required-no-snapshot' : 'host-before-after-fingerprint',
            }
          : { ownership: 'dsh-main-agent', dshToolRestriction: 'not-applicable' }
      const finalizeTrace = (status: string, extra: Record<string, unknown> = {}) => ({
        traceId: randomUUID(),
        policyVersion: route.policyVersion,
        taskKind: route.taskKind,
        priority: route.priority,
        target: route.target,
        evidence: route.evidence,
        status,
        phase,
        usage: null,
        usageNote: 'DSH activation results do not expose per-execution token accounting to this plugin',
        startedAt,
        finishedAt: new Date().toISOString(),
        elapsedMs: Math.max(0, Math.round(performance.now() - startedAtMs)),
        ...(providerName === undefined ? {} : { actualProvider: providerName }),
        ...(target.kind === 'self' ? {} : { boundary }),
        ...(scope === undefined ? {} : { cwd: scope.root }),
        ...(traceMeta.childId === undefined ? {} : { childId: traceMeta.childId }),
        ...(traceMeta.snapshot === undefined ? {} : { snapshot: traceMeta.snapshot }),
        ...(traceMeta.outputChars === undefined ? {} : { outputChars: traceMeta.outputChars }),
        ...(traceMeta.stopReason === undefined ? {} : { stopReason: traceMeta.stopReason }),
        ...extra,
      })
      if (route.target.kind === 'self') {
        return toJsonValue({
          executed: false,
          route,
          trace: finalizeTrace('not-dispatched', {
            reason: 'route recommends that the single DSH main Agent handle the task itself',
          }),
        })
      }

      let activation: SubagentActivation | undefined
      let releaseBudget: (() => void) | undefined
      let disposal: Promise<void> | undefined
      let failure: unknown
      let completed: Record<string, unknown> | undefined
      const disposeOnce = (): Promise<void> => {
        if (activation === undefined) return Promise.resolve()
        if (disposal === undefined) disposal = activation.dispose()
        return disposal
      }
      const onAbort = (): void => {
        void disposeOnce().catch(() => {
          // dispose errors are surfaced by the awaited path below
        })
      }
      exec.signal.addEventListener('abort', onAbort, { once: true })

      try {
        const agent = exec.agent
        if (agent === undefined) {
          throw new ReviewError('DELEGATION_NO_AGENT', 'execute_readonly_route must be called by a live DSH Agent')
        }
        const subagents = ctx.get('subagents') as SubagentsApi | undefined
        if (subagents === undefined) {
          throw new ReviewError('DELEGATION_SUBAGENTS_UNAVAILABLE', 'execute_readonly_route requires the DSH subagent service (ctx.subagents)')
        }
        if (exec.signal.aborted) throw abortError()
        if (target.kind === 'dsh-subagent') requireLocalProvider(subagents, providerName!)
        else requireExternalProvider(subagents, providerName!)
        if (scope === undefined
          && (target.kind === 'external-subagent'
            || route.taskKind === 'compact-code-review'
            || route.taskKind === 'dense-code-review')) {
          throw new ReviewError(
            'READONLY_ROUTE_SNAPSHOT_REQUIRED',
            'this read-only route requires the plugin snapshotRoot and allowedPaths for snapshot fingerprinting and findings validation',
          )
        }
        if (target.kind === 'external-subagent' && config?.externalPermissionAcknowledged !== true) {
          throw new ReviewError(
            'DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED',
            'external ACP native permission is a deployment prerequisite: configure permission "reject" on a disposable snapshot and set acknowledgeExternalPermissionPrerequisite: true; the plugin cannot verify the external provider policy',
          )
        }
        const detectedSecret = detectOutboundSecret(prompt)
        if (detectedSecret !== null) {
          throw new ReviewError('DELEGATION_SECRET_DETECTED', `refusing to send the route prompt: it matches the outbound ${detectedSecret} pattern`)
        }
        let before: string | undefined
        if (scope !== undefined) {
          phase = 'snapshot'
          before = fingerprintScope(scope)
          traceMeta.snapshot = { beforeHash: before }
        }
        releaseBudget = budget.tryAcquire()
        if (releaseBudget === undefined) {
          throw new ReviewError('DELEGATION_BUDGET_EXCEEDED', 'the maximum number of concurrent delegation executions is already active')
        }
        const parent: Agent = agent
        const baseSpec = {
          label: 'r1-readonly-route',
          prompt: [{ type: 'text' as const, text: prompt }],
          parent,
          signal: exec.signal,
          delivery: 'caller' as const,
          ...(scope === undefined ? {} : { cwd: scope.root }),
        }
        phase = 'activation'
        activation = target.kind === 'dsh-subagent'
          ? await subagents.startActivation({
              ...baseSpec,
              provider: localProvider,
              agentPreset: target.preset,
              agentOptions: { provider: target.llm.provider, model: target.llm.model },
            })
          : await subagents.startActivation({
              ...baseSpec,
              provider: providerName!,
            })
        traceMeta.childId = activation.childId
        if (exec.signal.aborted) throw abortError()
        phase = 'execution'
        const result = await activation.result
        if (exec.signal.aborted) throw abortError()
        traceMeta.stopReason = result.stopReason
        if (result.stopReason !== 'completed') {
          const detail = result.diagnostic === undefined ? '' : `: ${redactSensitiveText(result.diagnostic)}`
          throw new ReviewError('READONLY_ROUTE_NOT_COMPLETED', `read-only route stopped with ${result.stopReason}${detail}`)
        }
        if (scope !== undefined && before !== undefined) {
          phase = 'snapshot'
          const after = fingerprintScope(scope)
          traceMeta.snapshot = { beforeHash: before, afterHash: after, unchanged: after === before }
          if (after !== before) {
            throw new ReviewError('SNAPSHOT_MODIFIED', 'snapshot content changed during the read-only route; output was rejected')
          }
        }
        phase = 'validation'
        const output = result.output
          .filter((block): block is Extract<(typeof result.output)[number], { type: 'text' }> => block.type === 'text')
          .map((block) => block.text)
          .join('\n')
        if (output.length > MAX_REVIEW_OUTPUT_CHARS) {
          throw new ReviewError('READONLY_ROUTE_OUTPUT_TOO_LARGE', `route output exceeds ${MAX_REVIEW_OUTPUT_CHARS} characters`)
        }
        traceMeta.outputChars = output.length
        let validation: ReviewValidation | undefined
        if (route.taskKind === 'compact-code-review' || route.taskKind === 'dense-code-review') {
          if (scope === undefined) {
            throw new ReviewError('READONLY_ROUTE_SNAPSHOT_REQUIRED', 'code-review routes require snapshotRoot and allowedPaths')
          }
          validation = parseReviewFindings(output, scope, config?.maxFindings ?? DEFAULT_MAX_FINDINGS)
        }
        phase = 'completed'
        completed = {
          executed: true,
          route,
          output,
          ...(validation === undefined ? {} : { validation }),
          notice: 'Candidate only: the host validates finding shape, scope, and line ranges; it does not verify semantic truth.',
          trace: finalizeTrace('completed', { stopReason: result.stopReason }),
        }
      } catch (error) {
        failure = error
      } finally {
        exec.signal.removeEventListener('abort', onAbort)
        releaseBudget?.()
        try {
          await disposeOnce()
        } catch (cleanupError) {
          if (failure === undefined) failure = cleanupError
        }
      }
      if (failure !== undefined) {
        const aborted = failure instanceof Error && failure.name === 'AbortError'
        const details = errorDetails(failure)
        const refused = details.code === 'DELEGATION_SECRET_DETECTED'
          || details.code === 'DELEGATION_PROVIDER_INCOMPATIBLE'
          || details.code === 'DELEGATION_PROVIDER_UNAVAILABLE'
          || details.code === 'DELEGATION_BUDGET_EXCEEDED'
          || details.code === 'DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED'
          || details.code === 'READONLY_ROUTE_SNAPSHOT_REQUIRED'
        const trace = finalizeTrace(aborted ? 'aborted' : refused ? 'refused' : 'failed', { error: details })
        if (aborted) {
          const withTrace = failure as Error & { trace?: unknown }
          withTrace.trace = trace
          throw failure
        }
        return toJsonValue({ executed: false, route, error: details, trace })
      }
      return toJsonValue(completed)
    },
  })
}

function resolveLocalProvider(config: AgentDelegationConfig): string {
  const localProvider = config.localProvider ?? 'spawn'
  if (typeof localProvider !== 'string' || localProvider.trim().length === 0 || localProvider.length > MAX_PROVIDER_NAME_CHARS) {
    throw configError(`localProvider must be a non-empty string of at most ${MAX_PROVIDER_NAME_CHARS} characters`)
  }
  return localProvider.trim()
}

function resolvePresetToolFilter(config: AgentDelegationConfig): ToolRestriction | undefined {
  const raw = config.presetToolFilter
  if (raw === undefined) return undefined
  if (typeof raw !== 'object' || raw === null) {
    throw configError('presetToolFilter must be an object with allow and/or deny tool-name arrays')
  }
  if (raw.allow === undefined && raw.deny === undefined) {
    throw configError('presetToolFilter must declare allow and/or deny')
  }
  const normalize = (label: 'allow' | 'deny', value: readonly string[] | undefined): string[] | undefined => {
    if (value === undefined) return undefined
    if (!Array.isArray(value)) throw configError(`presetToolFilter.${label} must be an array of tool names`)
    const seen = new Set<string>()
    for (const name of value) {
      if (typeof name !== 'string' || !ALLOWED_TOOL_NAME.test(name)) {
        throw configError(`presetToolFilter.${label} contains an invalid tool name`)
      }
      if (DISALLOWED_PRESET_TOOLS.has(name)) {
        throw configError(`presetToolFilter.${label} must not request the DSH-internal tool ${JSON.stringify(name)}`)
      }
      if (seen.has(name)) throw configError(`presetToolFilter.${label} contains duplicate tool name ${JSON.stringify(name)}`)
      seen.add(name)
    }
    return [...value]
  }
  const allow = normalize('allow', raw.allow)
  const deny = normalize('deny', raw.deny)
  if (allow === undefined && (deny === undefined || deny.length === 0)) {
    throw configError('presetToolFilter must provide a non-empty allow/deny rule (allow: [] is valid)')
  }
  return {
    ...(allow === undefined ? {} : { allow }),
    ...(deny === undefined ? {} : { deny }),
  }
}

/**
 * Register the configured read-only review tool. Without snapshotRoot the
 * plugin is intentionally inert (default disabled).
 */
export function apply(ctx: Context, config: AgentDelegationConfig = {}): void {
  const executionPolicy = resolveExecutionPolicy(config)
  const budget = new ExecutionBudget(executionPolicy.maxConcurrentExecutions)
  const presetToolFilter = resolvePresetToolFilter(config)
  if (presetToolFilter !== undefined) {
    if (typeof ctx.tools?.restrict !== 'function') {
      throw new ReviewError(
        'DELEGATION_TOOL_RESTRICTION_UNAVAILABLE',
        'presetToolFilter requires DSH ctx.tools.restrict from rc.4 or newer',
      )
    }
    try {
      ctx.effect(() => ctx.tools.restrict(presetToolFilter), 'agent-delegation: preset-tool-restriction')
    } catch (error) {
      throw new ReviewError(
        'DELEGATION_TOOL_RESTRICTION_UNAVAILABLE',
        'presetToolFilter requires a scoped Agent Preset context with ctx.tools.restrict',
        { cause: error },
      )
    }
  }
  if (config.enableRouteAdvisor === true) {
    const routeTool = buildRouteAdvisorTool()
    ctx.effect(() => ctx.tools.register(routeTool), 'agent-delegation: choose_workflow_route')
  }
  const resolved = resolveDelegationConfig(config)
  const configuredScope = resolved === undefined ? undefined : createReviewScope(resolved.snapshotRoot, resolved.allowedPaths)
  if (config.enableReadonlyExecution === true) {
    const localProvider = resolveLocalProvider(config)
    const executorTool = buildRouteExecutorTool(ctx, resolved, configuredScope, localProvider, executionPolicy, budget)
    ctx.effect(() => ctx.tools.register(executorTool), 'agent-delegation: execute_readonly_route')
  }
  if (resolved === undefined) return
  const tool = buildReviewTool(ctx, resolved, configuredScope!, executionPolicy, budget)
  ctx.effect(() => ctx.tools.register(tool), 'agent-delegation: delegate_review')
}
