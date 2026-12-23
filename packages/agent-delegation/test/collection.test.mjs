import test from 'node:test'
import assert from 'node:assert/strict'
import {
  collectDirectRuns,
  collectRunsFromSessions,
  loadTaskPrompts,
} from '../../../scripts/r1-collect-runs.mjs'

function collectorPack() {
  return {
    schema: 1,
    packId: 'collector-pack',
    arms: [
      { id: 'fixed', role: 'baseline' },
      { id: 'routed', role: 'candidate' },
    ],
    tasks: [
      { id: 'review', taskKind: 'compact-code-review', priority: 'balanced', prompt: '  Review X  ', scoring: { kind: 'manual' } },
      { id: 'spec', taskKind: 'spec-consistency', promptFile: 'prompts/spec.txt', scoring: { kind: 'manual' } },
      { id: 'external', taskKind: 'compact-code-review', priority: 'balanced', prompt: 'Audit C1', scoring: { kind: 'manual' } },
    ],
  }
}

function envelope(overrides = {}) {
  return {
    executed: true,
    route: { taskKind: 'compact-code-review' },
    output: '{"findings":[]}',
    validation: { accepted: [], rejected: [] },
    trace: {
      traceId: 'trace-1',
      policyVersion: 'r1-lab-1',
      status: 'completed',
      phase: 'completed',
      elapsedMs: 500,
      startedAt: '2026-12-23T08:00:00.000Z',
      finishedAt: '2026-12-23T08:00:00.500Z',
      actualProvider: 'spawn',
      childId: 'child-1',
      cwd: 'C:/Users/private/workspace',
      usageNote: 'private note not needed in evidence',
      target: { kind: 'dsh-subagent' },
      boundary: { ownership: 'dsh-local' },
      snapshot: { beforeHash: 'a', afterHash: 'a', unchanged: true },
    },
    ...overrides,
  }
}

function call(callId, args) {
  return { type: 'tool/call', data: { name: 'execute_readonly_route', callId, arguments: JSON.stringify(args) } }
}

function result(callId, text) {
  return { type: 'tool/result', data: { message: { content: [{ type: 'text', text }], source: { callId } } } }
}

function assistantUsage(totalTokens) {
  return { type: 'assistant/message', data: { usage: { totalTokens } } }
}

function sessionsFixture() {
  return [
    {
      id: 'child-1',
      mtimeMs: 99,
      events: [assistantUsage(50)],
    },
    {
      id: 'session-old-review',
      mtimeMs: 50,
      events: [
        call('old', { taskKind: 'compact-code-review', priority: 'balanced', prompt: 'Review X' }),
        result('old', JSON.stringify(envelope({ output: 'old output' }))),
        assistantUsage(5),
      ],
    },
    {
      id: 'session-unmatched',
      mtimeMs: 80,
      events: [
        call('unmatched', { taskKind: 'general', prompt: 'Do something else' }),
        result('unmatched', JSON.stringify(envelope({ output: 'unmatched' }))),
        assistantUsage(10),
      ],
    },
    {
      id: 'session-review',
      mtimeMs: 100,
      events: [
        { type: 'tool/call', data: { name: 'other_tool', callId: 'ignored', arguments: '{}' } },
        { type: 'tool/call', data: { name: 'execute_readonly_route', callId: 'bad-json', arguments: 'not-json' } },
        { type: 'tool/result', data: { message: { content: [{ type: 'text', text: '{}' }], source: { callId: 'bad-json' } } } },
        call('c1', { taskKind: 'compact-code-review', priority: 'balanced', prompt: 'Review X  ' }),
        result('c1', JSON.stringify(envelope())),
        assistantUsage(100),
      ],
    },
    {
      id: 'child-spec',
      mtimeMs: 149,
      events: [assistantUsage(30)],
    },
    {
      id: 'session-spec',
      mtimeMs: 150,
      events: [
        call('spec', { taskKind: 'spec-consistency', prompt: 'Spec body' }),
        result('spec', JSON.stringify(envelope({
          taskKind: 'spec-consistency',
          output: '{"conflicts":[]}',
          validation: undefined,
          trace: {
            ...envelope().trace,
            traceId: 'trace-spec',
            taskKind: 'spec-consistency',
            childId: 'child-spec',
          },
        }))),
        assistantUsage(70),
      ],
    },
    {
      id: 'session-external',
      mtimeMs: 200,
      events: [
        call('ext', { taskKind: 'compact-code-review', priority: 'balanced', prompt: 'Audit C1' }),
        result('ext', JSON.stringify(envelope({
          trace: {
            ...envelope().trace,
            traceId: 'trace-ext',
            actualProvider: 'acp',
            childId: 'acp-session-id',
            target: { kind: 'external-subagent', provider: 'acp' },
            boundary: { ownership: 'external-provider' },
          },
        }))),
        assistantUsage(200),
      ],
    },
  ]
}

test('loadTaskPrompts resolves inline trimmed prompts and promptFile relative to the pack', () => {
  const pack = collectorPack()
  const seen = []
  const prompts = loadTaskPrompts(pack, 'C:/evidence/pack.json', (path) => {
    seen.push(path)
    return '  Spec body  \n'
  })
  assert.equal(prompts.review, 'Review X')
  assert.equal(prompts.spec, 'Spec body')
  assert.equal(prompts.external, 'Audit C1')
  assert.equal(seen.length, 1)
  assert.match(seen[0], /prompts[\\/]spec\.txt$/)
  const expanded = loadTaskPrompts(
    { ...pack, tasks: [{ ...pack.tasks[1], id: 'rooted', promptFile: 'rooted.txt' }] },
    'C:/evidence/pack.json',
    () => 'Snapshot root: ${snapshotRoot}',
    { snapshotRoot: 'C:/isolated/snapshot' },
  )
  assert.equal(expanded.rooted, 'Snapshot root: C:/isolated/snapshot')
})

test('collectRunsFromSessions maps latest matching tool results, child usage, validation and sanitized traces', () => {
  const pack = collectorPack()
  const prompts = { review: 'Review X', spec: 'Spec body', external: 'Audit C1' }
  const { document, summary } = collectRunsFromSessions(pack, sessionsFixture(), {
    armId: 'routed',
    promptTexts: prompts,
    timing: { review: 1234 },
  })
  assert.equal(document.packId, 'collector-pack')
  assert.deepEqual(document.runs.map((run) => run.taskId), ['review', 'spec', 'external'])

  const review = document.runs.find((run) => run.taskId === 'review')
  assert.equal(review.status, 'completed')
  assert.equal(review.output, '{"findings":[]}')
  assert.deepEqual(review.validation, { accepted: [], rejected: [] })
  assert.equal(review.elapsedMs, 1234)
  assert.deepEqual(review.usage, { totalTokens: 150, source: 'dsh-session-log:main+child' })
  assert.equal(review.trace.cwd, undefined)
  assert.equal(review.trace.usageNote, undefined)
  assert.equal(review.trace.childId, undefined)
  assert.deepEqual(review.trace.snapshot, { beforeHash: 'a', afterHash: 'a', unchanged: true })
  assert.deepEqual(review.trace.boundary, { ownership: 'dsh-local' })

  const spec = document.runs.find((run) => run.taskId === 'spec')
  assert.equal(spec.validation, undefined)
  assert.deepEqual(spec.usage, { totalTokens: 100, source: 'dsh-session-log:main+child' })
  assert.equal(spec.elapsedMs, undefined)
  const external = document.runs.find((run) => run.taskId === 'external')
  assert.equal(external.usage, undefined, 'main-only usage must not be reported as the whole external run')
  assert.deepEqual(external.trace.boundary, { ownership: 'external-provider' })

  assert.equal(summary.toolResultsSeen, 6)
  assert.equal(summary.matchedTasks, 3)
  assert.equal(summary.tasksInPack, 3)
  assert.equal(summary.unmatchedCalls, 2)
  assert.equal(summary.unparseableResults, 0)
  assert.deepEqual(summary.duplicateTasks, { review: 2 })
})

test('collectRunsFromSessions records failed/refused envelopes and rejects undeclared arms', () => {
  const pack = collectorPack()
  const prompts = { review: 'Review X', spec: 'Spec body', external: 'Audit C1' }
  const sessions = [
    {
      id: 'session-refused',
      mtimeMs: 10,
      events: [
        call('r', { taskKind: 'spec-consistency', prompt: 'Spec body' }),
        result('r', JSON.stringify({
          executed: false,
          error: { code: 'DELEGATION_PROVIDER_INCOMPATIBLE', message: 'bad provider' },
          trace: { status: 'refused', phase: 'prepare', elapsedMs: 1, childId: 'not-a-session', actualProvider: 'spawn' },
        })),
        assistantUsage(20),
      ],
    },
    {
      id: 'session-failed',
      mtimeMs: 20,
      events: [
        call('f', { taskKind: 'compact-code-review', priority: 'balanced', prompt: 'Audit C1' }),
        result('f', 'not JSON at all'),
        assistantUsage(20),
      ],
    },
  ]
  const { document, summary } = collectRunsFromSessions(pack, sessions, { armId: 'routed', promptTexts: prompts })
  const refused = document.runs.find((run) => run.taskId === 'spec')
  assert.equal(refused.status, 'refused')
  assert.equal(refused.error.code, 'DELEGATION_PROVIDER_INCOMPATIBLE')
  assert.equal(refused.trace.status, 'refused')
  const unparseable = document.runs.find((run) => run.taskId === 'external')
  assert.equal(unparseable.status, 'failed')
  assert.equal(unparseable.error.code, 'TOOL_RESULT_UNPARSEABLE')
  assert.equal(unparseable.usage, undefined)
  assert.equal(summary.unparseableResults, 1)
  assert.throws(
    () => collectRunsFromSessions(pack, [], { armId: 'not-declared', promptTexts: prompts }),
    /not declared by the pack/,
  )
})

test('collectDirectRuns takes final assistant text and main-only usage from manifest-named sessions', () => {
  const pack = collectorPack()
  const sessions = [
    {
      id: 'session-direct',
      mtimeMs: 50,
      events: [
        {
          type: 'assistant/message',
          data: {
            message: { content: [{ type: 'text', text: 'Let me inspect the files.' }, { type: 'tool-call' }] },
            usage: { totalTokens: 40 },
          },
        },
        {
          type: 'assistant/message',
          data: {
            message: { content: [{ type: 'text', text: '{"findings":[]}' }] },
            usage: { totalTokens: 10 },
          },
        },
      ],
    },
    {
      id: 'session-exit',
      mtimeMs: 60,
      events: [
        {
          type: 'assistant/message',
          data: {
            message: { content: [{ type: 'text', text: 'partial output' }] },
            usage: { totalTokens: 7 },
          },
        },
      ],
    },
  ]
  const { document, summary } = collectDirectRuns(pack, sessions, {
    armId: 'fixed',
    entries: [
      { taskId: 'review', sessionId: 'session-direct', elapsedMs: 900 },
      { taskId: 'spec', sessionId: 'session-exit', exitCode: 2 },
    ],
  })
  const review = document.runs.find((run) => run.taskId === 'review')
  assert.deepEqual(review, {
    taskId: 'review',
    armId: 'fixed',
    status: 'completed',
    output: '{"findings":[]}',
    elapsedMs: 900,
    usage: { totalTokens: 50, source: 'dsh-session-log:main-only' },
  })
  const failed = document.runs.find((run) => run.taskId === 'spec')
  assert.equal(failed.status, 'failed')
  assert.equal(failed.output, 'partial output')
  assert.equal(failed.error.code, 'DSH_EXIT_2')
  assert.equal(failed.usage.totalTokens, 7)
  assert.deepEqual(summary, {
    entries: 2,
    matchedTasks: 2,
    tasksInPack: 3,
    missingTasks: ['external'],
  })
  assert.throws(
    () => collectDirectRuns(pack, sessions, {
      armId: 'fixed',
      entries: [
        { taskId: 'review', sessionId: 'session-direct' },
        { taskId: 'review', sessionId: 'session-direct' },
      ],
    }),
    /duplicate direct entry/,
  )
  assert.throws(
    () => collectDirectRuns(pack, sessions, {
      armId: 'fixed',
      entries: [{ taskId: 'review', sessionId: 'absent' }],
    }),
    /unknown sessionId/,
  )
  assert.throws(
    () => collectDirectRuns(pack, sessions, { armId: 'not-declared', entries: [] }),
    /not declared by the pack/,
  )
})
