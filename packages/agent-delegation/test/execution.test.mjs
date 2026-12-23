import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, ROUTING_PRESET_IDS } from '../dist/index.js'

const parentAgent = { id: 'parent-agent' }

const localProvider = {
  name: 'spawn',
  continuable: true,
  inheritsParentContext: false,
  capabilities: { agentOptions: true, agentPreset: true, outputSchema: false, depthLimit: true },
}

const externalProvider = {
  name: 'acp',
  inheritsParentContext: false,
  capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: false },
  start: async () => { throw new Error('external provider start is mocked through startActivation') },
}

async function withSnapshot(run) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-readonly-route-'))
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, 'src', 'task.js'), 'export const value = 1\n')
  try {
    return await run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function finding(overrides = {}) {
  return {
    id: 'F1',
    title: 'A defect in the snapshot',
    severity: 'high',
    confidence: 'high',
    file: 'src/task.js',
    lineStart: 1,
    lineEnd: 1,
    trigger: 'Call the affected path',
    impact: 'The operation returns a wrong result',
    evidence: 'The exported value is wrong',
    minimalFix: 'Return the specified value',
    verification: 'Run a focused regression test',
    ...overrides,
  }
}

function harness(config, options = {}) {
  const registered = []
  const calls = []
  let disposed = 0
  const providers = options.providers ?? { spawn: localProvider, acp: externalProvider }
  const subagents = options.noSubagents === true
    ? undefined
    : {
        getProvider(provider) {
          const candidate = providers[provider]
          return candidate?.name === provider ? candidate : undefined
        },
        async startActivation(spec) {
          calls.push(spec)
          if (options.startActivation !== undefined) return options.startActivation(spec)
          if (options.beforeResolve !== undefined) await options.beforeResolve(spec)
          return {
            childId: 'child-1',
            name: 'worker',
            result: Promise.resolve(options.result ?? {
              output: [{ type: 'text', text: options.outputText ?? JSON.stringify({ findings: [] }) }],
              stopReason: 'completed',
            }),
            dispose: async () => {
              disposed += 1
              options.onDispose?.()
            },
          }
        },
      }
  const ctx = {
    effect(fn) { return fn() },
    tools: {
      register(tool) {
        registered.push(tool)
        return () => {
          const index = registered.indexOf(tool)
          if (index >= 0) registered.splice(index, 1)
        }
      },
    },
    get(name) { return name === 'subagents' ? subagents : undefined },
  }
  const effectiveConfig = config.snapshotRoot === undefined
    ? config
    : { acknowledgeExternalPermissionPrerequisite: true, ...config }
  apply(ctx, effectiveConfig)
  return {
    tool: registered.find((entry) => entry.name === 'execute_readonly_route'),
    registered,
    calls,
    disposed: () => disposed,
  }
}

function exec(signal = new AbortController().signal) {
  return { agent: parentAgent, signal }
}

test('execution tool is opt-in and inert by default', () => {
  const disabled = harness({})
  assert.equal(disabled.registered.length, 0)
  assert.equal(disabled.tool, undefined)
})

test('spec consistency executes one fresh spawn subagent with the tool-free preset and Hy model', async () => {
  await withSnapshot(async (root) => {
    const controller = new AbortController()
    const h = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
      enableReadonlyExecution: true,
    }, { outputText: 'Review text' })
    assert.ok(h.tool)
    assert.deepEqual(h.tool.parameters.required, ['taskKind', 'prompt'])
    assert.equal(h.tool.parameters.properties.priority.enum.includes('balanced'), true)

    const value = await h.tool.execute({
      taskKind: 'spec-consistency',
      prompt: 'Return contradictions from the supplied spec only.',
    }, exec(controller.signal))

    assert.equal(value.executed, true)
    assert.equal(value.output, 'Review text')
    assert.deepEqual(value.route.target, {
      kind: 'dsh-subagent',
      llm: { provider: 'opencode-go', model: 'hy4-flash' },
      preset: ROUTING_PRESET_IDS.specConsistency,
    })
    assert.equal(value.trace.status, 'completed')
    assert.equal(value.trace.phase, 'completed')
    assert.equal(typeof value.trace.traceId, 'string')
    assert.equal(value.trace.actualProvider, 'spawn')
    assert.equal(value.trace.stopReason, 'completed')
    assert.equal(value.trace.outputChars, 'Review text'.length)
    assert.equal(value.trace.childId, 'child-1')
    assert.equal(value.trace.cwd, realpathSync.native(root))
    assert.equal(value.trace.usage, null)
    assert.equal(typeof value.trace.startedAt, 'string')
    assert.equal(typeof value.trace.finishedAt, 'string')
    const startedAt = Date.parse(value.trace.startedAt)
    const finishedAt = Date.parse(value.trace.finishedAt)
    assert.ok(startedAt > Date.parse('2020-01-01'), 'startedAt must be a wall-clock timestamp, not a process-relative timer')
    assert.ok(startedAt <= finishedAt, 'startedAt must not be after finishedAt')
    assert.ok(finishedAt - startedAt < 60_000)
    assert.equal(value.trace.boundary.ownership, 'dsh-local')
    assert.equal(value.trace.boundary.dshToolRestriction, 'presetToolFilter-required-on-worker-preset')
    assert.match(value.trace.snapshot.beforeHash, /^[0-9a-f]{64}$/)
    assert.equal(value.trace.snapshot.afterHash, value.trace.snapshot.beforeHash)
    assert.equal(value.trace.snapshot.unchanged, true)
    assert.equal(typeof value.trace.elapsedMs, 'number')
    assert.ok(value.trace.elapsedMs >= 0)

    assert.equal(h.calls.length, 1)
    const spec = h.calls[0]
    assert.equal(spec.provider, 'spawn')
    assert.equal(spec.agentPreset, 'agents-spec-consistency')
    assert.deepEqual(spec.agentOptions, { provider: 'opencode-go', model: 'hy4-flash' })
    assert.equal(spec.parent, parentAgent)
    assert.equal(spec.signal, controller.signal)
    assert.equal(spec.delivery, 'caller')
    assert.equal(spec.cwd, realpathSync.native(root))
    assert.equal(spec.label, 'r1-readonly-route')
    assert.deepEqual(spec.prompt, [{ type: 'text', text: 'Return contradictions from the supplied spec only.' }])
    assert.equal(h.disposed(), 1)
  })
})

test('compact code review routes to configured external ACP, validates findings and exposes the unverified boundary', async () => {
  await withSnapshot(async (root) => {
    const h = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
      enableReadonlyExecution: true,
    }, { outputText: JSON.stringify({ findings: [] }) })
    const value = await h.tool.execute({
      taskKind: 'compact-code-review',
      prompt: 'Audit src/task.js against the supplied specification.',
    }, exec())
    assert.equal(value.executed, true)
    assert.equal(value.trace.actualProvider, 'acp')
    assert.equal(value.trace.boundary.ownership, 'external-provider')
    assert.equal(value.trace.boundary.permissionPolicy, 'deployment-prerequisite-must-configure-reject')
    assert.equal(value.trace.boundary.permissionAcknowledgement, 'operator-acknowledged-not-verified')
    assert.equal(value.route.target.kind, 'external-subagent')
    assert.deepEqual(value.validation, { accepted: [], rejected: [] })
    assert.ok(value.notice.includes('Candidate only'))
    assert.equal(h.calls.length, 1)
    const spec = h.calls[0]
    assert.equal(spec.provider, 'acp')
    assert.equal(spec.agentPreset, undefined)
    assert.equal(spec.agentOptions, undefined)
    assert.equal(spec.cwd, realpathSync.native(root))
    assert.equal(h.disposed(), 1)
  })
})

test('external ACP routes refuse before activation until the permission prerequisite is acknowledged', async () => {
  await withSnapshot(async (root) => {
    const h = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
      enableReadonlyExecution: true,
      acknowledgeExternalPermissionPrerequisite: false,
    })
    const refused = await h.tool.execute({
      taskKind: 'compact-code-review',
      prompt: 'Audit src/task.js against the supplied specification.',
    }, exec())
    assert.equal(refused.executed, false)
    assert.equal(refused.error.code, 'DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED')
    assert.equal(refused.trace.status, 'refused')
    assert.equal(refused.trace.boundary.permissionPolicy, 'deployment-prerequisite-must-configure-reject')
    assert.equal(refused.trace.boundary.permissionAcknowledgement, 'missing')
    assert.equal(h.calls.length, 0)
    assert.equal(h.disposed(), 0)

    const local = await h.tool.execute({
      taskKind: 'spec-consistency',
      prompt: 'Return contradictions from the supplied spec only.',
    }, exec())
    assert.equal(local.executed, true)
    assert.equal(local.trace.actualProvider, 'spawn')
    assert.equal(h.calls.length, 1)
  })
})

test('dense review requires a snapshot of its own, validates findings and renders general with target/evidence', async () => {
  await withSnapshot(async (root) => {
    const h = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
      enableReadonlyExecution: true,
    }, { outputText: JSON.stringify({ findings: [finding()] }) })
    const dense = await h.tool.execute({
      taskKind: 'dense-code-review',
      priority: 'quality',
      prompt: 'Review the dense seeded snapshot.',
    }, exec())
    assert.equal(dense.executed, true)
    assert.equal(dense.trace.actualProvider, 'spawn')
    assert.deepEqual(h.calls[0].agentOptions, { provider: 'opencode-go', model: 'glm-5.3' })
    assert.equal(h.calls[0].agentPreset, 'agents-readonly-review')
    assert.equal(h.calls[0].cwd, realpathSync.native(root))
    assert.equal(dense.validation.accepted.length, 1)
    assert.equal(dense.validation.rejected.length, 0)

    const before = h.calls.length
    const general = await h.tool.execute({ taskKind: 'general', prompt: 'Do something else.' }, exec())
    assert.equal(general.executed, false)
    assert.equal(general.trace.status, 'not-dispatched')
    assert.deepEqual(general.trace.target, { kind: 'self' })
    assert.equal(general.trace.evidence, 'unverified')
    assert.equal(typeof general.trace.traceId, 'string')
    assert.equal(general.trace.usage, null)
    assert.equal(h.calls.length, before)
    assert.equal(h.disposed(), 1)
  })
})

test('external and code-review routes require a configured snapshot and return a refusal trace without starting', async () => {
  const h = harness({ enableReadonlyExecution: true })
  for (const [taskKind, prompt] of [
    ['compact-code-review', 'Audit the spec.'],
    ['dense-code-review', 'Audit the dense code.'],
  ]) {
    const value = await h.tool.execute({ taskKind, prompt }, exec())
    assert.equal(value.executed, false)
    assert.equal(value.error.code, 'READONLY_ROUTE_SNAPSHOT_REQUIRED')
    assert.equal(value.trace.status, 'refused')
    assert.equal(value.trace.phase, 'prepare')
  }
  assert.equal(h.calls.length, 0)
})

test('missing or incompatible providers fail before any activation is started', async () => {
  const missing = harness({ enableReadonlyExecution: true }, { providers: {} })
  const missingValue = await missing.tool.execute({ taskKind: 'spec-consistency', prompt: 'Check the spec.' }, exec())
  assert.equal(missingValue.executed, false)
  assert.equal(missingValue.error.code, 'DELEGATION_PROVIDER_UNAVAILABLE')
  assert.equal(missingValue.trace.status, 'refused')
  assert.equal(missing.calls.length, 0)

  const confusedLocal = harness({ enableReadonlyExecution: true, localProvider: 'acp' })
  const confusedValue = await confusedLocal.tool.execute({ taskKind: 'spec-consistency', prompt: 'Check the spec.' }, exec())
  assert.equal(confusedValue.executed, false)
  assert.equal(confusedValue.error.code, 'DELEGATION_PROVIDER_INCOMPATIBLE')
  assert.equal(confusedLocal.calls.length, 0)

  const weakLocal = {
    ...localProvider,
    capabilities: { ...localProvider.capabilities, agentOptions: false },
  }
  const weak = harness({ enableReadonlyExecution: true }, { providers: { spawn: weakLocal } })
  const weakValue = await weak.tool.execute({ taskKind: 'spec-consistency', prompt: 'Check the spec.' }, exec())
  assert.equal(weakValue.executed, false)
  assert.equal(weakValue.error.code, 'DELEGATION_PROVIDER_INCOMPATIBLE')
  assert.equal(weak.calls.length, 0)

  await withSnapshot(async (root) => {
    const confusedExternal = harness(
      { snapshotRoot: root, allowedPaths: ['src'], provider: 'spawn', enableReadonlyExecution: true },
    )
    const value = await confusedExternal.tool.execute({ taskKind: 'compact-code-review', prompt: 'Audit.' }, exec())
    assert.equal(value.executed, false)
    assert.equal(value.error.code, 'DELEGATION_PROVIDER_INCOMPATIBLE')
    assert.equal(confusedExternal.calls.length, 0)
  })
})

test('snapshot mutation during external execution rejects the output and records both hashes', async () => {
  await withSnapshot(async (root) => {
    const h = harness({ snapshotRoot: root, allowedPaths: ['src'], enableReadonlyExecution: true }, {
      beforeResolve() {
        writeFileSync(join(root, 'src', 'task.js'), 'export const value = 2\n')
      },
    })
    const value = await h.tool.execute({ taskKind: 'compact-code-review', prompt: 'Audit.' }, exec())
    assert.equal(value.executed, false)
    assert.equal(value.error.code, 'SNAPSHOT_MODIFIED')
    assert.equal(value.trace.status, 'failed')
    assert.equal(value.trace.phase, 'snapshot')
    assert.equal(value.trace.snapshot.unchanged, false)
    assert.notEqual(value.trace.snapshot.beforeHash, value.trace.snapshot.afterHash)
    assert.equal(readFileSync(join(root, 'src', 'task.js'), 'utf8'), 'export const value = 2\n')
    assert.equal(h.disposed(), 1)
  })
})

test('non-completed results return a failure trace with a stable code and still dispose once', async () => {
  const h = harness({ enableReadonlyExecution: true }, {
    result: { output: [{ type: 'text', text: 'partial' }], stopReason: 'max_steps', diagnostic: 'limit reached' },
  })
  const value = await h.tool.execute({ taskKind: 'spec-consistency', prompt: 'Check.' }, exec())
  assert.equal(value.executed, false)
  assert.equal(value.error.code, 'READONLY_ROUTE_NOT_COMPLETED')
  assert.match(value.error.message, /max_steps/)
  assert.equal(value.trace.status, 'failed')
  assert.equal(value.trace.stopReason, 'max_steps')
  assert.equal(value.trace.phase, 'execution')
  assert.equal(h.disposed(), 1)
})

test('strict review-output validation reports accepted/rejected candidates and refuses prose or oversized output', async () => {
  await withSnapshot(async (root) => {
    const partial = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
      enableReadonlyExecution: true,
    }, {
      outputText: JSON.stringify({
        findings: [
          finding(),
          finding({ id: 'F2', title: 'Missing line end', lineEnd: undefined }),
        ],
      }),
    })
    const value = await partial.tool.execute({ taskKind: 'compact-code-review', prompt: 'Audit.' }, exec())
    assert.equal(value.executed, true)
    assert.equal(value.validation.accepted.length, 1)
    assert.equal(value.validation.rejected.length, 1)
    assert.match(value.validation.rejected[0].reason, /lineEnd/)
    assert.equal(partial.disposed(), 1)

    const prose = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
      enableReadonlyExecution: true,
    }, { outputText: 'I found a defect, see prose only.' })
    const refused = await prose.tool.execute({ taskKind: 'compact-code-review', prompt: 'Audit.' }, exec())
    assert.equal(refused.executed, false)
    assert.equal(refused.error.code, 'REVIEW_OUTPUT_INVALID')
    assert.equal(refused.trace.status, 'failed')
    assert.equal(refused.trace.phase, 'validation')
    assert.equal(prose.disposed(), 1)

    const oversized = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
      enableReadonlyExecution: true,
    }, { outputText: 'x'.repeat(256 * 1024 + 1) })
    const tooLarge = await oversized.tool.execute({ taskKind: 'compact-code-review', prompt: 'Audit.' }, exec())
    assert.equal(tooLarge.executed, false)
    assert.equal(tooLarge.error.code, 'READONLY_ROUTE_OUTPUT_TOO_LARGE')
    assert.equal(oversized.calls.length, 1)
  })
})

test('outbound secret patterns and diagnostics are refused/redacted without echoing the value', async () => {
  const secret = `sk-${'a'.repeat(24)}`
  const h = harness({ enableReadonlyExecution: true })
  const refused = await h.tool.execute({
    taskKind: 'spec-consistency',
    prompt: `Review this accidentally pasted key: ${secret}`,
  }, exec())
  assert.equal(refused.executed, false)
  assert.equal(refused.error.code, 'DELEGATION_SECRET_DETECTED')
  assert.equal(refused.trace.status, 'refused')
  assert.equal(h.calls.length, 0)
  assert.equal(JSON.stringify(refused).includes(secret), false)

  const withDiagnostic = harness({ enableReadonlyExecution: true }, {
    result: {
      output: [],
      stopReason: 'error',
      diagnostic: `echoed ${secret} while failing`,
    },
  })
  const failed = await withDiagnostic.tool.execute({ taskKind: 'spec-consistency', prompt: 'Check.' }, exec())
  assert.equal(failed.executed, false)
  assert.equal(failed.error.code, 'READONLY_ROUTE_NOT_COMPLETED')
  assert.match(failed.error.message, /\[REDACTED:openai-style-key\]/)
  assert.equal(JSON.stringify(failed).includes(secret), false)
  assert.equal(withDiagnostic.disposed(), 1)
})

test('concurrent execution budget refuses the second call, releases the slot and allows a later call', async () => {
  let started
  const firstStarted = new Promise((resolve) => { started = resolve })
  let releaseFirst
  const firstResult = new Promise((resolve) => { releaseFirst = resolve })
  let callCount = 0
  const h = harness({ enableReadonlyExecution: true, maxConcurrentExecutions: 1 }, {
    startActivation() {
      callCount += 1
      if (callCount === 1) {
        started()
        return {
          childId: 'child-budget-1',
          name: 'worker',
          result: firstResult,
          dispose: async () => {},
        }
      }
      return {
        childId: `child-budget-${callCount}`,
        name: 'worker',
        result: Promise.resolve({ output: [{ type: 'text', text: 'bounded' }], stopReason: 'completed' }),
        dispose: async () => {},
      }
    },
  })
  const first = h.tool.execute({ taskKind: 'spec-consistency', prompt: 'First.' }, exec())
  await firstStarted
  await new Promise((resolve) => setImmediate(resolve))
  const second = await h.tool.execute({ taskKind: 'spec-consistency', prompt: 'Second.' }, exec())
  assert.equal(second.executed, false)
  assert.equal(second.error.code, 'DELEGATION_BUDGET_EXCEEDED')
  assert.equal(second.trace.status, 'refused')
  assert.equal(callCount, 1)
  releaseFirst({ output: [{ type: 'text', text: 'first done' }], stopReason: 'completed' })
  const firstValue = await first
  assert.equal(firstValue.executed, true)
  const third = await h.tool.execute({ taskKind: 'spec-consistency', prompt: 'Third.' }, exec())
  assert.equal(third.executed, true)
  assert.equal(callCount, 2)
})

test('blank or oversized prompts and invalid execution policy values are rejected before dispatch', async () => {
  const h = harness({ enableReadonlyExecution: true })
  await assert.rejects(
    h.tool.execute({ taskKind: 'spec-consistency', prompt: '   ' }, exec()),
    (error) => error.code === 'REVIEW_ARGS_INVALID',
  )
  await assert.rejects(
    h.tool.execute({ taskKind: 'spec-consistency', prompt: 'x'.repeat(65_537) }, exec()),
    (error) => error.code === 'REVIEW_ARGS_INVALID',
  )
  assert.equal(h.calls.length, 0)
  assert.throws(() => harness({ enableReadonlyExecution: true, timeoutMs: 1_200_001 }), /timeoutMs/)
  assert.throws(() => harness({ enableReadonlyExecution: true, maxConcurrentExecutions: 0 }), /maxConcurrentExecutions/)
  assert.throws(() => harness({ enableReadonlyExecution: true, maxConcurrentExecutions: 17 }), /maxConcurrentExecutions/)
})

test('aborting waits for the published activation to dispose once and attaches the aborted trace', async () => {
  const registered = []
  let calls = 0
  let disposed = 0
  let publish
  let rejectResult
  const published = new Promise((resolve) => { publish = resolve })
  const result = new Promise((resolve, reject) => { rejectResult = reject })
  const ctx = {
    effect(fn) { return fn() },
    tools: { register(tool) { registered.push(tool); return () => {} } },
    get(name) {
      return name !== 'subagents' ? undefined : {
        getProvider() { return localProvider },
        async startActivation() {
          calls += 1
          publish()
          return {
            childId: 'child-aborted',
            name: 'worker',
            result,
            dispose: async () => {
              disposed += 1
              const error = new Error('route aborted')
              error.name = 'AbortError'
              rejectResult(error)
            },
          }
        },
      }
    },
  }
  apply(ctx, { enableReadonlyExecution: true })
  const tool = registered.find((entry) => entry.name === 'execute_readonly_route')
  const controller = new AbortController()
  const pending = tool.execute({ taskKind: 'spec-consistency', prompt: 'Check the spec.' }, exec(controller.signal))
  await published
  await new Promise((resolve) => setImmediate(resolve))
  controller.abort()
  await assert.rejects(pending, (error) => error.name === 'AbortError'
    && error.trace?.status === 'aborted'
    && error.trace?.phase === 'execution'
    && error.trace?.childId === 'child-aborted')
  assert.equal(calls, 1)
  assert.equal(disposed, 1)
})

test('aborting an external route also disposes once and attaches the aborted trace', async () => {
  await withSnapshot(async (root) => {
    let disposed = 0
    let publish
    let rejectResult
    const published = new Promise((resolve) => { publish = resolve })
    const result = new Promise((resolve, reject) => { rejectResult = reject })
    const h = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
      enableReadonlyExecution: true,
    }, {
      startActivation() {
        publish()
        return {
          childId: 'child-external-aborted',
          name: 'external-worker',
          result,
          dispose: async () => {
            disposed += 1
            const error = new Error('external route aborted')
            error.name = 'AbortError'
            rejectResult(error)
          },
        }
      },
    })
    const controller = new AbortController()
    const pending = h.tool.execute(
      { taskKind: 'compact-code-review', prompt: 'Audit the snapshot.' },
      exec(controller.signal),
    )
    await published
    await new Promise((resolve) => setImmediate(resolve))
    controller.abort()
    await assert.rejects(pending, (error) => error.name === 'AbortError'
      && error.trace?.status === 'aborted'
      && error.trace?.childId === 'child-external-aborted'
      && error.trace?.boundary?.ownership === 'external-provider')
    assert.equal(h.calls.length, 1)
    assert.equal(disposed, 1)
  })
})
