import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, chooseWorkflowRoute, ROUTING_PRESET_IDS, WORKFLOW_ROUTING_POLICY_VERSION } from '../dist/index.js'

test('spec consistency keeps the Hy4 Flash target as a downgraded pilot after paired smoke', () => {
  const result = chooseWorkflowRoute({ taskKind: 'spec-consistency' })
  assert.equal(result.policyVersion, WORKFLOW_ROUTING_POLICY_VERSION)
  assert.equal(WORKFLOW_ROUTING_POLICY_VERSION, 'r1-lab-2')
  assert.equal(result.priority, 'balanced')
  assert.deepEqual(result.target, {
    kind: 'dsh-subagent',
    llm: { provider: 'opencode-go', model: 'hy4-flash' },
    preset: ROUTING_PRESET_IDS.specConsistency,
  })
  assert.equal(result.evidence, 'pilot')
  assert.equal(result.fallback, undefined)
  assert.ok(result.warnings.some((warning) => warning.includes('synthetic lab tasks')))
  assert.ok(result.warnings.some((warning) => warning.includes('no net routed advantage')))
  assert.ok(result.warnings.some((warning) => warning.includes('5 target conflicts plus 3 extra reports')))
})

test('compact spec-driven code review routes to external ACP with a DSH fallback', () => {
  const result = chooseWorkflowRoute({ taskKind: 'compact-code-review' })
  assert.deepEqual(result.target, { kind: 'external-subagent', provider: 'acp' })
  assert.deepEqual(result.fallback, {
    kind: 'dsh-subagent',
    llm: { provider: 'opencode-go', model: 'hy4-flash' },
    preset: ROUTING_PRESET_IDS.readonlyReview,
  })
  assert.equal(result.evidence, 'pilot')
  assert.ok(result.warnings.some((warning) => warning.includes('external token usage was unavailable')))
})

test('dense code review exposes the observed quality / balanced / speed tradeoff', () => {
  const quality = chooseWorkflowRoute({ taskKind: 'dense-code-review', priority: 'quality' })
  assert.deepEqual(quality.target, {
    kind: 'dsh-subagent',
    llm: { provider: 'opencode-go', model: 'glm-5.3' },
    preset: ROUTING_PRESET_IDS.readonlyReview,
  })
  assert.deepEqual(quality.fallback, {
    kind: 'dsh-subagent',
    llm: { provider: 'opencode-go', model: 'deepseek-v4.1-flash' },
    preset: ROUTING_PRESET_IDS.readonlyReview,
  })

  const balanced = chooseWorkflowRoute({ taskKind: 'dense-code-review' })
  assert.deepEqual(balanced.target, {
    kind: 'dsh-subagent',
    llm: { provider: 'opencode-go', model: 'deepseek-v4.1-flash' },
    preset: ROUTING_PRESET_IDS.readonlyReview,
  })
  assert.deepEqual(balanced.fallback, {
    kind: 'dsh-subagent',
    llm: { provider: 'opencode-go', model: 'hy4-flash' },
    preset: ROUTING_PRESET_IDS.readonlyReview,
  })
  assert.ok(balanced.warnings.some((warning) => warning.includes('dense/balanced') && warning.includes('used more tokens')))

  const speed = chooseWorkflowRoute({ taskKind: 'dense-code-review', priority: 'speed' })
  assert.deepEqual(speed.target, { kind: 'external-subagent', provider: 'acp' })
  assert.match(speed.rationale, /lower recall/)
})

test('unknown or general task shapes stay with the single DSH main Agent', () => {
  const general = chooseWorkflowRoute({ taskKind: 'general', priority: 'speed' })
  assert.deepEqual(general.target, { kind: 'self' })
  assert.equal(general.evidence, 'unverified')
  assert.ok(general.warnings.some((warning) => warning.includes('no net routed advantage')))
  assert.throws(() => chooseWorkflowRoute({ taskKind: 'unknown' }), RangeError)
  assert.throws(() => chooseWorkflowRoute({ taskKind: 'general', priority: 'unknown' }), RangeError)
})

test('route advisor is opt-in, inert by default, and only recommends rather than executing', async () => {
  const registeredDefault = []
  apply({
    effect(fn) { return fn() },
    tools: { register(tool) { registeredDefault.push(tool); return () => {} } },
    get() { return undefined },
  }, {})
  assert.equal(registeredDefault.length, 0)

  const registered = []
  const ctx = {
    effect(fn) { return fn() },
    tools: { register(tool) { registered.push(tool); return () => {} } },
    get() { return undefined },
  }
  apply(ctx, { enableRouteAdvisor: true })
  assert.equal(registered.length, 1)
  const tool = registered[0]
  assert.equal(tool.name, 'choose_workflow_route')
  assert.deepEqual(tool.parameters.required, ['taskKind'])
  assert.equal(tool.parameters.properties.priority.type, 'string')
  const value = await tool.execute({ taskKind: 'spec-consistency' }, {})
  assert.equal(value.policyVersion, WORKFLOW_ROUTING_POLICY_VERSION)
  assert.equal(value.target.kind, 'dsh-subagent')
  assert.match(tool.description, /does NOT execute/)

  const snapshotRoot = mkdtempSync(join(tmpdir(), 'dsh-route-test-'))
  try {
    const both = []
    apply({
      effect(fn) { return fn() },
      tools: { register(tool) { both.push(tool); return () => {} } },
      get() { return undefined },
    }, {
      snapshotRoot,
      allowedPaths: ['.'],
      enableRouteAdvisor: true,
    })
    assert.deepEqual(both.map((entry) => entry.name).sort(), ['choose_workflow_route', 'delegate_review'])
  } finally {
    rmSync(snapshotRoot, { recursive: true, force: true })
  }
})

test('presetToolFilter restricts inherited tools from a scoped preset composition without registering tools', () => {
  const calls = []
  const registered = []
  let disposed = 0
  const ctx = {
    effect(fn) { return fn() },
    tools: {
      register(tool) { registered.push(tool); return () => {} },
      restrict(filter) {
        calls.push(filter)
        return () => { disposed += 1 }
      },
    },
    get() { return undefined },
  }
  apply(ctx, { presetToolFilter: { allow: [] } })
  assert.deepEqual(calls, [{ allow: [] }])
  assert.equal(registered.length, 0)
  assert.equal(disposed, 0)

  const denyCalls = []
  apply({
    effect(fn) { return fn() },
    tools: { register() { return () => {} }, restrict(filter) { denyCalls.push(filter); return () => {} } },
    get() { return undefined },
  }, { presetToolFilter: { deny: ['pwsh', 'write', 'execute_readonly_route'] } })
  assert.deepEqual(denyCalls, [{ deny: ['pwsh', 'write', 'execute_readonly_route'] }])

  for (const invalid of [
    { presetToolFilter: {} },
    { presetToolFilter: { allow: ['bad tool'] } },
    { presetToolFilter: { allow: ['read', 'read'] } },
    { presetToolFilter: { deny: 'write' } },
    { presetToolFilter: { deny: [''] } },
  ]) {
    assert.throws(() => apply({
      effect(fn) { return fn() },
      tools: { register() { return () => {} }, restrict() { return () => {} } },
      get() { return undefined },
    }, invalid), (error) => error.code === 'DELEGATION_CONFIG_INVALID')
  }
})
