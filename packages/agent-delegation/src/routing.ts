/**
 * Deterministic R1 routing policy preview.
 *
 * The rules below encode only read-only task classes and are deliberately
 * simple. They are derived from synthetic R0 experiments documented in
 * `docs/execution-record-r0-workflow-validation.md` and
 * `docs/execution-record-r1-iteration1.md`, and are not a claim of real-world
 * demand or general model superiority.
 */

export const WORKFLOW_ROUTING_POLICY_VERSION = 'r1-lab-2'

export const READ_ONLY_TASK_KINDS = [
  'spec-consistency',
  'compact-code-review',
  'dense-code-review',
  'general',
] as const

export type ReadOnlyTaskKind = (typeof READ_ONLY_TASK_KINDS)[number]

export const ROUTE_PRIORITIES = ['quality', 'balanced', 'speed'] as const

export type RoutePriority = (typeof ROUTE_PRIORITIES)[number]

export type EvidenceLevel = 'heldout-validated' | 'pilot' | 'unverified'

export const ROUTING_PRESET_IDS = {
  readonlyReview: 'agents-readonly-review',
  specConsistency: 'agents-spec-consistency',
} as const

export interface DshSubagentTarget {
  readonly kind: 'dsh-subagent'
  /** Suggested model for a DSH child Agent started with the local spawn provider. */
  readonly llm: { readonly provider: 'opencode-go'; readonly model: 'hy4-flash' | 'glm-5.3' | 'deepseek-v4.1-flash' }
  /** Worker preset that trims the child's tools to the read-only role. */
  readonly preset: string
}

export interface ExternalSubagentTarget {
  readonly kind: 'external-subagent'
  /** Name of a configured DSH subagent provider, e.g. the official ACP backend. */
  readonly provider: string
}

export interface SelfTarget {
  readonly kind: 'self'
}

export type WorkflowTarget = DshSubagentTarget | ExternalSubagentTarget | SelfTarget

export interface WorkflowRouteRecommendation {
  readonly policyVersion: string
  readonly taskKind: ReadOnlyTaskKind
  readonly priority: RoutePriority
  readonly target: WorkflowTarget
  readonly rationale: string
  readonly evidence: EvidenceLevel
  readonly fallback?: WorkflowTarget
  readonly warnings: readonly string[]
}

export interface WorkflowRouteInput {
  readonly taskKind: ReadOnlyTaskKind
  readonly priority?: RoutePriority
}

const COMMON_WARNINGS = [
  'Policy advisory only: it recommends a read-only route and never approves work; only an explicitly enabled execution helper may start the selected child.',
  'Evidence comes from synthetic lab tasks; real-task validity, dollar cost, and model availability must still be measured.',
  'Post-hardening paired synthetic smoke (v0.2.0-alpha.2, n=3) showed no net routed advantage: both arms found 11 target seeds with 0 misses, but routed added 3 false positives, was slower in mean outer time (32.2 s vs 22.3 s), and used more tokens where both arms were measured. Treat every route below as an unproven pilot to re-test, not a validated policy.',
  'External ACP executors must run against a disposable/read-only snapshot and a deployment-configured reject permission policy; this plugin cannot verify the external provider permission mode, and native external tools are not governed by DSH.',
  'Dynamic routing depends on DSH >=0.3.0-rc.4 contracts (scoped tool restriction, subagent activation, and Agent Presets); no stable-net-benefit claim is made.',
] as const

const DSH_DEEPSEEK: DshSubagentTarget = {
  kind: 'dsh-subagent',
  llm: { provider: 'opencode-go', model: 'deepseek-v4.1-flash' },
  preset: ROUTING_PRESET_IDS.readonlyReview,
}
const DSH_GLM: DshSubagentTarget = {
  kind: 'dsh-subagent',
  llm: { provider: 'opencode-go', model: 'glm-5.3' },
  preset: ROUTING_PRESET_IDS.readonlyReview,
}
const DSH_HY_REVIEW: DshSubagentTarget = {
  kind: 'dsh-subagent',
  llm: { provider: 'opencode-go', model: 'hy4-flash' },
  preset: ROUTING_PRESET_IDS.readonlyReview,
}
const DSH_HY_SPEC: DshSubagentTarget = {
  kind: 'dsh-subagent',
  llm: { provider: 'opencode-go', model: 'hy4-flash' },
  preset: ROUTING_PRESET_IDS.specConsistency,
}
const EXTERNAL_DEVECO: ExternalSubagentTarget = {
  kind: 'external-subagent',
  provider: 'acp',
}

function recommendation(
  taskKind: ReadOnlyTaskKind,
  priority: RoutePriority,
  target: WorkflowTarget,
  rationale: string,
  evidence: EvidenceLevel,
  fallback?: WorkflowTarget,
  extraWarnings: readonly string[] = [],
): WorkflowRouteRecommendation {
  return {
    policyVersion: WORKFLOW_ROUTING_POLICY_VERSION,
    taskKind,
    priority,
    target,
    rationale,
    evidence,
    ...(fallback === undefined ? {} : { fallback }),
    warnings: [...COMMON_WARNINGS, ...extraWarnings],
  }
}

/**
 * Choose a simple, observable task-shape route. The caller (the main DSH Agent)
 * still owns the task, runs the chosen native workflow/subagent mechanism, and
 * verifies the result before integrating anything.
 */
export function chooseWorkflowRoute(input: WorkflowRouteInput): WorkflowRouteRecommendation {
  if (!READ_ONLY_TASK_KINDS.includes(input.taskKind)) {
    throw new RangeError(`unknown read-only taskKind: ${String(input.taskKind)}`)
  }
  const priority = input.priority ?? 'balanced'
  if (!ROUTE_PRIORITIES.includes(priority)) {
    throw new RangeError(`unknown route priority: ${String(priority)}`)
  }

  switch (input.taskKind) {
    case 'spec-consistency':
      return recommendation(
        input.taskKind,
        priority,
        DSH_HY_SPEC,
        'An earlier synthetic B2 run favored Hy4 Flash for explicit contradictions, but the post-hardening paired smoke found 3 extra reports from the routed output versus 0 for the fixed baseline; keep this only as a pilot to re-test.',
        'pilot',
        undefined,
        ['Spec-consistency paired smoke: routed Hy reported 5 target conflicts plus 3 extra reports; fixed single-agent baseline reported 5 plus 0 extra. Earlier held-out validation is not enough to claim current net benefit.'],
      )
    case 'compact-code-review':
      return recommendation(
        input.taskKind,
        priority,
        EXTERNAL_DEVECO,
        'On compact spec-driven audit C1, DevEco Code scored 5/5 in three repeated runs at about 13.3 s and 11.6k self-reported tokens; DSH models also scored 5/5 but were slower or heavier.',
        'pilot',
        DSH_HY_REVIEW,
        ['Compact paired smoke: external ACP output host-validated 5/5 target findings, but external token usage was unavailable and no net cost advantage over the fixed baseline was established.'],
      )
    case 'dense-code-review':
      if (priority === 'speed') {
        return recommendation(
          input.taskKind,
          priority,
          EXTERNAL_DEVECO,
          'On dense seeded review T1, DevEco Code was the fastest/lowest-token option (about 20.6 s, 21.4k self-reported tokens) but recovered fewer seeds than GLM or DeepSeek; use only when lower recall is acceptable.',
          'pilot',
          DSH_HY_REVIEW,
          ['Post-hardening paired smoke covered only dense/balanced: the routed local reviewer matched fixed recall on one seeded defect but was slower and used more tokens.'],
        )
      }
      if (priority === 'quality') {
        return recommendation(
          input.taskKind,
          priority,
          DSH_GLM,
          'GLM-5.3 found all four seeds in both T1 repeats, the highest average seed recall; it was also slow (186–433 s) with meaningful run-to-run variance.',
          'pilot',
          DSH_DEEPSEEK,
          ['Post-hardening paired smoke did not cover dense/quality; evidence remains an earlier synthetic pilot.'],
        )
      }
      return recommendation(
        input.taskKind,
        priority,
        DSH_DEEPSEEK,
        'DeepSeek V4.1 Flash averaged 3.67/4 T1 seeds at about 213 s and 151k totalTokens per run, trading a small average recall gap to GLM for lower typical latency.',
        'pilot',
        DSH_HY_REVIEW,
        ['Post-hardening paired smoke: dense/balanced tied fixed recall on one seeded defect but was slower (25.5 s vs 13.4 s wall) and used more tokens (24.9k vs 15.9k).'],
      )
    case 'general':
    default:
      return recommendation(
        input.taskKind,
        priority,
        { kind: 'self' },
        'No read-only route in this preview has validated evidence for general tasks; let the single DSH main Agent handle them with ordinary tools.',
        'unverified',
      )
  }
}
