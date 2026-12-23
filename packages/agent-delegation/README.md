# dsh-agent-delegation

Read-only delegated review for DSH Agents, built on the public DSH subagent seam
(`ctx.subagents`) introduced in DSH `0.3.0-rc.4`. Experimental R1 entry in
`dsh-agents-bundle` `0.2.0-alpha.2`.

The plugin is **default disabled** and **read-only in scope**. It does not
implement a task kernel, a workspace lease, automatic approvals, or write
delegation.

## R1 routing policy and thin read-only executor (experimental)

The package also exports the pure `chooseWorkflowRoute({ taskKind, priority })`
function from the R0/R1 experiment. With plugin config
`enableRouteAdvisor: true` (default false, independent of `snapshotRoot`) it
registers the model-facing tool `choose_workflow_route`.

- `taskKind`: `spec-consistency`, `compact-code-review`, `dense-code-review`, or
  `general`; `priority`: `quality`, `balanced` (default), or `speed`.
- It returns a **recommendation only**: target (self / DSH subagent with an
  `opencode-go` model / external `acp` subagent provider), rationale, evidence
  strength (`heldout-validated`, `pilot`, or `unverified`), optional fallback,
  and warnings. It does **not** start agents, modify files, approve anything, or
  verify a future result.
- Current lab-derived rules (`r1-lab-2`, evidence downgraded): spec consistency →
  Hy4 Flash (pilot); compact code review →
  external ACP (DevEco; pilot C1); dense code review quality → GLM-5.3,
  balanced → DeepSeek V4.1 Flash, speed → external ACP with a lower-recall
  warning; general → the main Agent handles it.
- The post-hardening paired synthetic smoke (v0.2.0-alpha.2, n=3) found no
  routed net advantage: both arms matched 11 target seeds with 0 misses, but
  routed added 3 false positives, was slower in mean outer time, and used more
  tokens where both arms were measured. The `r1-lab-2` warnings surface this
  per route; treat all recommendations as pilots to re-test, and do not infer
  generalized quality or dollar-cost benefit. No new routing capability is
  being added during the alpha.3 convergence phase.
- Evidence is synthetic-lab data only; real-task validity, model availability,
  and dollar cost are not established. The DSH main Agent owns acceptance.

With plugin config `enableReadonlyExecution: true` (default false, independent
of `enableRouteAdvisor`), it also registers `execute_readonly_route`. One call
executes **one** read-only task with the routed target:

- a DSH subagent target requires a registered **continuable local provider**
  that advertises `agentPreset` and `agentOptions` (the built-in `spawn`
  provider does); it starts a fresh activation with `agentPreset`
  (`agents-readonly-review` or `agents-spec-consistency`, shipped by the
  agents-bundle) and `agentOptions` for the selected `opencode-go` model; those
  presets use this package's `presetToolFilter` mode to hide inherited host
  tools through `ctx.tools.restrict` (verified: `[]` for spec, only
  `read/glob/grep` for readonly review);
- an external ACP target requires an **external one-shot provider** (`start`
  present, not `continuable`) plus the plugin `snapshotRoot` and `allowedPaths`;
  the host fingerprints the scope before/after and rejects output on change.
  Provider shape is checked before dispatch, so a `spawn`/`fork` provider cannot
  be passed as the external reviewer and an ACP provider cannot receive local
  preset options.
- code-review routes (`compact-code-review` and `dense-code-review`) require a
  configured snapshot; their final text is strictly parsed as one JSON object
  (optionally one fenced block with no surrounding prose) and findings are
  host-validated. `spec-consistency` returns bounded raw text (no finding
  semantics).
- a successful result carries `route`, `output`, and a unified trace:
  `traceId`, policy version, taskKind/priority, target, evidence, actual
  provider, status/phase, elapsed time, `startedAt`/`finishedAt`, `cwd`,
  `childId`, before/after snapshot SHA-256 hashes and `unchanged`, `usage: null`
  (DSH activation results do not expose per-run token accounting), output
  length, boundary metadata, stopReason. `general` returns `not-dispatched`
  with target and evidence. There is no separate trace store; the tool result
  is what DSH persists in the session log.
- failed/refused routes return `{ executed: false, route, error, trace }` with
  the same shape and a failure phase; aborted calls reject with the abort error
  carrying `.trace` with `status: "aborted"`. It never retries automatically,
  never approves anything, and does not verify semantic quality.
- dispatch budget: `prompt` is capped at 65,536 chars, `timeoutMs` at
  1,200,000 ms, and a plugin-wide `maxConcurrentExecutions` limit (default 2,
  min 1, max 16) refuses excess calls with a refusal trace. No automatic
  retry/failover/price-based circuit breaker is implemented.
- outbound high-confidence secret patterns are refused before an activation is
  started; diagnostics returned in errors are redacted.

Real-model end-to-end smoke was completed in an isolated DSH `0.3.0-rc.4`
profile (see `docs/execution-record-r1-iteration1.md`). The prototype remains
experimental: synthetic tasks only, no real-user validation, one observed audit
run produced an extra overreach finding, and subsequent independent review
requires the hardening listed in `docs/multi-model-review.md` (七审处置记录).

## What it does

When configured with a snapshot root, the plugin registers a model-facing tool
(`delegate_review` by default). One call:

1. resolves the configured snapshot scope (optionally narrowed by `paths`);
2. fingerprints every in-scope regular file, revalidating `lstat`/native
   `realpath` on every pass, rejecting symlinks/FIFOs and a replaced scope
   directory, and bounding file count/total bytes;
3. asks a registered DSH subagent provider (default `acp`) to review that scope
   in a fresh external execution, using the provider's own runtime;
4. parses the reviewer's final JSON findings;
5. rejects findings whose shape is invalid, whose path escapes or lies outside
   the allowed scope, or whose line range is not present in the cited file;
6. re-fingerprints the scope and rejects all findings if any in-scope content
   changed during the run;
7. returns candidate findings plus rejection reasons to the calling DSH Agent.

The host checks are mechanical. They do **not** prove that a finding is true,
important, or in scope semantically. The main DSH Agent remains responsible for
judging the candidates and composing the final answer.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `enableRouteAdvisor` | `false` | Register the advisory `choose_workflow_route` tool (works without `snapshotRoot`). |
| `enableReadonlyExecution` | `false` | Register the thin `execute_readonly_route` tool. `spec-consistency` local routes work without `snapshotRoot`; all code-review routes (compact/dense) and external routes require it. |
| `acknowledgeExternalPermissionPrerequisite` | `false` | Explicit deployment acknowledgment that external ACP providers must be configured with native `permission: reject` on a disposable snapshot. Missing/false refuses external ACP execution (`DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED`) before activation; local routes still work. The acknowledgment is operator-declared, not verified proof. |
| `presetToolFilter` | — | Only for mounting this plugin inside a scoped Agent Preset: `{allow?: string[], deny?: string[]}` passed to `ctx.tools.restrict`; registers no delegation tools. Invalid/empty/no-op filters and `run_code` fail closed; missing/scoped-unavailable `ctx.tools.restrict` yields `DELEGATION_TOOL_RESTRICTION_UNAVAILABLE`. |
| `localProvider` | `"spawn"` | Local DSH continuable provider used by `execute_readonly_route`; it must advertise `agentPreset` and `agentOptions`. |
| `snapshotRoot` | — | Absolute path to the disposable review snapshot. Omit to keep `delegate_review` disabled. |
| `allowedPaths` | `["."]` | Relative paths inside the snapshot that define the allowed scope; directories include their descendants. |
| `provider` | `"acp"` | Name of a registered DSH subagent provider. The official `@deepseek-ai/dsh-subagent-acp@0.3.0-rc.4` registers `acp` when configured with the child ACP command. |
| `toolName` | `"delegate_review"` | Model-facing tool name. |
| `maxFindings` | `5` | Maximum accepted findings per call (1–20). A per-call `max_findings` may only lower it. |
| `timeoutMs` | `300000` | Cooperative timeout declared on the tool; DSH's timeout policy aborts the call signal, which disposes the published activation. |
| `maxConcurrentExecutions` | `2` | Shared in-flight limit for `delegate_review` and `execute_readonly_route` (integer 1–16); excess calls fail with `DELEGATION_BUDGET_EXCEEDED` (route executor returns a refusal trace). Maximum `timeoutMs` is 1,200,000. |

The `delegate_review` tool is deliberately inert without `snapshotRoot`, so the
default bundle row does not expose it. External ACP execution additionally
requires `acknowledgeExternalPermissionPrerequisite: true`; otherwise
`delegate_review` throws `DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED` before
provider lookup or activation, and external `execute_readonly_route` returns a
refused trace with the same code before snapshotting or activation.

The external provider must be configured separately. For example, the official
out-of-process backend can be composed over `ctx.subagents` with an ACP command
such as `deveco acp`. This package does not install or configure that backend.

## Tool input and output

Input:

- `focus` (required): the review question and risk areas.
- `paths` (optional): subset of `allowedPaths` to narrow this review.
- `max_findings` (optional): lower or equal to configured `maxFindings`.

Output (canonical JSON):

- `kind: "verified-review"`;
- `provider`, `stopReason: "completed"`;
- `accepted`: findings whose schema, path, scope, and line range passed host
  checks, each with `verified: true`;
- `rejected`: invalid or out-of-scope findings with a reason;
- `notice`: reminder that verification is mechanical, not semantic.

The reviewer output must be exactly one JSON object with a `findings` array,
optionally inside a single Markdown code fence; any surrounding prose, multiple
fences, or embedded object is rejected (`REVIEW_OUTPUT_INVALID`). Output is
capped at 256 KiB; each finding string field at 4,000 characters; file paths at
1,024 characters; `paths` entries at 64; in-scope fingerprinting at 2,000
files / 32 MiB.

## Read-only limits

- The contract with the external reviewer is read-only, but an external native
  CLI still runs with its own tools and OS identity. This plugin does **not**
  provide an OS sandbox and **cannot verify or enforce the external provider's
  native permission mode**. Requiring `permission: reject` is a deployment
  prerequisite, not a guarantee of this plugin; it must be explicitly
  acknowledged in config before external execution. The trace reports
  `permissionPolicy: "deployment-prerequisite-must-configure-reject"` and
  `permissionAcknowledgement: "operator-acknowledged-not-verified"` (or
  `"missing"` on a refused run) so callers cannot mistake it for enforced
  policy. Use a disposable/read-only
  snapshot outside the caller's write authority, never a live repository with
  signing material or credentials.
- Fingerprinting covers only in-scope content (`allowedPaths`). A write outside
  that scope, an external command with network side effects, or a write that is
  reverted before the post-check is not detected by this plugin.
- A cached scope path is never trusted for hashing: every pass re-resolves with
  native `realpath`/`lstat`, skips/refuses symlinks and non-regular files,
  rejects a replaced scope directory, includes mode bits and content, and caps
  work. Residual filesystem TOCTOU during a single file read is minimized
  (pre/post lstat checks), not an OS-level immutability guarantee.
- The official external backend executes once and returns final assistant text;
  there is no follow-up conversation, structured-output capability, model
  selection, or tool bridge in this alpha slice.

## Compatibility

Requires DSH `>=0.3.0-rc.4 <0.4.0-0` for `ctx.tools` and `ctx.subagents` APIs.
The rest of the workspace (v0.1.x direct-mode features) remains available.
