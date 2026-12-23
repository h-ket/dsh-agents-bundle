import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, createReviewScope, fingerprintScope, resolveDelegationConfig } from '../dist/index.js'

const parentAgent = { id: 'parent-agent' }
const externalProvider = {
  name: 'acp',
  inheritsParentContext: false,
  capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: false },
  start: async () => { throw new Error('provider start must not be called by this fake') },
}
const localProvider = {
  name: 'spawn',
  continuable: true,
  inheritsParentContext: false,
  capabilities: { agentOptions: true, agentPreset: true, outputSchema: false, depthLimit: true },
}

async function withSnapshot(run) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-agent-delegation-'))
  mkdirSync(join(root, 'src'), { recursive: true })
  mkdirSync(join(root, 'other'), { recursive: true })
  writeFileSync(join(root, 'src', 'A.ets'), 'line one\nline two\nline three\n')
  writeFileSync(join(root, 'src', 'B.ets'), 'alpha\nbeta\n')
  writeFileSync(join(root, 'other', 'C.ets'), 'outside\n')
  try {
    return await run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function finding(overrides = {}) {
  return {
    id: 'F1',
    title: 'A concrete defect',
    severity: 'high',
    confidence: 'high',
    file: 'src/A.ets',
    lineStart: 1,
    lineEnd: 2,
    trigger: 'Use the affected path',
    impact: 'The operation fails or leaks state',
    evidence: 'The cited branch shows the fault',
    minimalFix: 'Correct the branch condition',
    verification: 'Run a focused regression test',
    ...overrides,
  }
}

function harness(config, options = {}) {
  const registered = []
  const disposers = []
  const calls = []
  const providers = options.providers ?? { acp: externalProvider, spawn: localProvider }
  const subagents = options.noSubagents === true
    ? undefined
    : options.subagents === undefined
    ? {
        getProvider(provider) {
          return providers[provider]
        },
        async startActivation(spec) {
          calls.push(spec)
          if (options.startActivation !== undefined) return options.startActivation(spec)
          return {
            childId: 'child-1',
            name: 'reviewer',
            result: Promise.resolve(options.result ?? {
              output: [{ type: 'text', text: JSON.stringify({ findings: options.findings ?? [] }) }],
              stopReason: 'completed',
            }),
            dispose: async () => {
              options.onDispose?.()
            },
          }
        },
      }
    : options.subagents
  const ctx = {
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    tools: {
      register(tool) {
        registered.push(tool)
        return () => {
          const index = registered.indexOf(tool)
          if (index >= 0) registered.splice(index, 1)
          }
        },
      ...(options.restrict === undefined ? {} : {
        restrict(filter) {
          return options.restrict(filter)
        },
      }),
    },
    get(name) {
      return name === 'subagents' ? subagents : undefined
    },
  }
  const effectiveConfig = config.snapshotRoot === undefined
    ? config
    : { acknowledgeExternalPermissionPrerequisite: true, ...config }
  apply(ctx, effectiveConfig)
  return { ctx, registered, disposers, calls, tool: registered[0] }
}

function exec(signal = new AbortController().signal, agent = parentAgent) {
  return { agent, signal }
}

test('plugin is inert without snapshotRoot and registers a configured read-only tool', async () => {
  const disabled = harness({})
  assert.equal(disabled.registered.length, 0)

  await withSnapshot((root) => {
    const enabled = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
      provider: 'acp',
      toolName: 'review_snapshot',
      maxFindings: 3,
      timeoutMs: 5_000,
    })
    assert.equal(enabled.registered.length, 1)
    const tool = enabled.registered[0]
    assert.equal(tool.name, 'review_snapshot')
    assert.match(tool.description, /READ-ONLY/)
    assert.match(tool.description, /candidates, not confirmed truth|candidate review result/i)
    assert.deepEqual(tool.parameters.required, ['focus'])
    assert.equal(tool.parameters.properties.focus.type, 'string')
    assert.equal(tool.parameters.properties.paths.type, 'array')
    assert.equal(tool.parameters.properties.max_findings.type, 'integer')
    assert.equal(tool.timeoutMs, 5_000)
    assert.equal(typeof enabled.disposers[0], 'function')
    enabled.disposers[0]()
    assert.equal(enabled.registered.length, 0)
  })
})

test('delegate_review refuses external activation until the permission prerequisite is acknowledged', async () => {
  await withSnapshot(async (root) => {
    const unacknowledged = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
      acknowledgeExternalPermissionPrerequisite: false,
    })
    await assert.rejects(
      unacknowledged.tool.execute({ focus: 'Review src/A.ets for correctness.' }, exec()),
      (error) => error.code === 'DELEGATION_EXTERNAL_PERMISSION_UNACKNOWLEDGED'
        && /permission/.test(error.message),
    )
    assert.equal(unacknowledged.calls.length, 0)

    const acknowledged = harness({ snapshotRoot: root, allowedPaths: ['src'] })
    const result = await acknowledged.tool.execute({ focus: 'Review src/A.ets for correctness.' }, exec())
    assert.equal(result.kind, 'verified-review')
    assert.equal(acknowledged.calls.length, 1)
  })
})

test('delegates one read-only review, parses JSON and host-validates paths and line ranges', async () => {
  await withSnapshot(async (root) => {
    let disposeCount = 0
    const controller = new AbortController()
    const result = {
      output: [{
        type: 'text',
        text: [
          '```json',
          JSON.stringify({
            findings: [
              finding({ id: 'F-ok', lineEnd: 2 }),
              finding({ id: 'F-range', title: 'Out of range', lineEnd: 99 }),
              finding({ id: 'F-scope', title: 'Outside allowed scope', file: 'other/C.ets' }),
              finding({ id: 'F-escape', title: 'Escapes snapshot', file: '../outside.ets' }),
              { title: 'Malformed', severity: 'high', confidence: 'high', file: 'src/A.ets', lineStart: 1, lineEnd: 1 },
            ],
          }),
          '```',
        ].join('\n'),
      }],
      stopReason: 'completed',
    }
    const { tool, calls } = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
      maxFindings: 5,
      timeoutMs: 5_000,
    }, { result, onDispose: () => { disposeCount += 1 } })

    const value = await tool.execute({ focus: 'Review the branch logic' }, exec(controller.signal))
    assert.equal(value.kind, 'verified-review')
    assert.equal(value.provider, 'acp')
    assert.equal(value.stopReason, 'completed')
    assert.equal(value.accepted.length, 1)
    assert.equal(value.accepted[0].id, 'F-ok')
    assert.equal(value.accepted[0].file, 'src/A.ets')
    assert.equal(value.accepted[0].verified, true)
    assert.equal(value.rejected.length, 4)
    assert.match(value.rejected.map((item) => item.reason).join('\n'), /exceeds|line range|outside the allowed review scope|escapes the snapshot root|missing required fields/)
    assert.ok(value.notice.includes('not confirmed truth'))

    assert.equal(calls.length, 1)
    const spec = calls[0]
    assert.equal(spec.provider, 'acp')
    assert.equal(spec.label, 'read-only review')
    assert.equal(spec.delivery, 'caller')
    assert.equal(spec.parent, parentAgent)
    assert.equal(spec.cwd, realpathSync.native(root))
    assert.equal(spec.signal, controller.signal)
    assert.equal(spec.outputSchema, undefined)
    assert.equal(spec.agentOptions, undefined)
    assert.equal(spec.prompt.length, 1)
    assert.equal(spec.prompt[0].type, 'text')
    assert.match(spec.prompt[0].text, /Review the branch logic/)
    assert.match(spec.prompt[0].text, /src\/\*\*/)
    assert.match(spec.prompt[0].text, /Return ONLY one JSON object/)
    assert.equal(disposeCount, 1)

    const rendered = tool.output.render({}, value)
    assert.equal(rendered.length, 1)
    assert.equal(rendered[0].type, 'text')
    assert.match(rendered[0].text, /"verified": true/)
  })
})

test('narrowing paths never widens the configured scope and rejects outside evidence', async () => {
  await withSnapshot(async (root) => {
    const result = {
      output: [{
        type: 'text',
        text: JSON.stringify({
          findings: [
            finding({ id: 'in-scope', file: 'src/A.ets', lineEnd: 1 }),
            finding({ id: 'out-of-narrow', file: 'src/B.ets', lineEnd: 1 }),
          ],
        }),
      }],
      stopReason: 'completed',
    }
    const { tool, calls } = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
    }, { result })

    const value = await tool.execute({ focus: 'Only this file', paths: ['src/A.ets'] }, exec())
    assert.equal(value.accepted.length, 1)
    assert.equal(value.accepted[0].file, 'src/A.ets')
    assert.equal(value.rejected.length, 1)
    assert.match(value.rejected[0].reason, /outside the allowed review scope/)
    assert.match(calls[0].prompt[0].text, /Allowed review scope[\s\S]*src\/A\.ets/)
    assert.doesNotMatch(calls[0].prompt[0].text, /src\/B\.ets/)

    await assert.rejects(
      tool.execute({ focus: 'Try to widen', paths: ['other'] }, exec()),
      (error) => error.code === 'REVIEW_SCOPE_INVALID',
    )
    assert.equal(calls.length, 1)
  })
})

test('detects snapshot changes made during the delegated review', async () => {
  await withSnapshot(async (root) => {
    let disposeCount = 0
    let calls = 0
    const { tool } = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
    }, {
      startActivation: async () => {
        calls += 1
        writeFileSync(join(root, 'src', 'A.ets'), 'tampered\n')
        return {
          childId: 'child-1',
          name: 'reviewer',
          result: Promise.resolve({
            output: [{ type: 'text', text: JSON.stringify({ findings: [finding({ lineEnd: 1 })] }) }],
            stopReason: 'completed',
          }),
          dispose: async () => { disposeCount += 1 },
        }
      },
    })
    await assert.rejects(
      tool.execute({ focus: 'Check for changes' }, exec()),
      (error) => error.code === 'SNAPSHOT_MODIFIED' && /findings were rejected/.test(error.message),
    )
    assert.equal(calls, 1)
    assert.equal(disposeCount, 1)
  })
})

test('aborts a published activation and waits for its disposal', async () => {
  await withSnapshot(async (root) => {
    const controller = new AbortController()
    let disposeCount = 0
    let started
    const startedPromise = new Promise((resolve) => { started = resolve })
    let finishResult
    const { tool } = harness({
      snapshotRoot: root,
      allowedPaths: ['src'],
    }, {
      startActivation: async () => {
        started()
        return {
          childId: 'child-1',
          name: 'reviewer',
          result: new Promise((resolve) => { finishResult = resolve }),
          dispose: async () => {
            disposeCount += 1
            finishResult({ output: [], stopReason: 'aborted' })
          },
        }
      },
    })

    const pending = tool.execute({ focus: 'Abort this review' }, exec(controller.signal))
    await startedPromise
    await new Promise((resolve) => setImmediate(resolve))
    controller.abort()
    await assert.rejects(pending, (error) => error.name === 'AbortError')
    assert.equal(disposeCount, 1)
  })
})

test('maps provider failures and non-completed results to clear errors and always disposes', async () => {
  await withSnapshot(async (root) => {
    let disposeCount = 0
    const { tool: failedTool } = harness({ snapshotRoot: root, allowedPaths: ['src'] }, {
      result: { output: [], stopReason: 'error', diagnostic: 'Subagent failure (provider: ACP; stage: prompt)' },
      onDispose: () => { disposeCount += 1 },
    })
    await assert.rejects(
      failedTool.execute({ focus: 'Check' }, exec()),
      (error) => error.code === 'REVIEW_NOT_COMPLETED' && /Subagent failure/.test(error.message),
    )
    assert.equal(disposeCount, 1)

    const { tool: missingProvider } = harness(
      { snapshotRoot: root, allowedPaths: ['src'], provider: 'missing' },
    )
    await assert.rejects(
      missingProvider.execute({ focus: 'Check' }, exec()),
      (error) => error.code === 'DELEGATION_PROVIDER_UNAVAILABLE',
    )

    const { tool: noSubagents } = harness(
      { snapshotRoot: root, allowedPaths: ['src'] },
      { noSubagents: true },
    )
    await assert.rejects(
      noSubagents.execute({ focus: 'Check' }, exec()),
      (error) => error.code === 'DELEGATION_SUBAGENTS_UNAVAILABLE',
    )

    await assert.rejects(
      failedTool.execute({ focus: 'Check' }, { agent: undefined, signal: new AbortController().signal }),
      (error) => error.code === 'DELEGATION_NO_AGENT',
    )
  })
})

test('rejects malformed findings and handles fenced-free JSON and excessive counts', async () => {
  await withSnapshot(async (root) => {
    const { tool } = harness({ snapshotRoot: root, allowedPaths: ['src'], maxFindings: 2 }, {
      result: {
        output: [{ type: 'text', text: JSON.stringify({ findings: [
          finding({ id: 'F1' }),
          finding({ id: 'F2', severity: 'bogus' }),
          finding({ id: 'F3' }),
        ] }) }],
        stopReason: 'completed',
      },
    })
    const value = await tool.execute({ focus: 'Check' }, exec())
    assert.equal(value.accepted.length, 1)
    assert.equal(value.rejected.length, 2)
    assert.match(value.rejected[0].reason, /severity/)
    assert.match(value.rejected[1].reason, /exceeding max_findings=2/)

    const { tool: malformed } = harness({ snapshotRoot: root, allowedPaths: ['src'] }, {
      result: { output: [{ type: 'text', text: 'I found problems, see prose only.' }], stopReason: 'completed' },
    })
    await assert.rejects(
      malformed.execute({ focus: 'Check' }, exec()),
      (error) => error.code === 'REVIEW_OUTPUT_INVALID',
    )
  })
})

test('config and scope validation fail closed', async () => {
  await withSnapshot(async (root) => {
    assert.equal(resolveDelegationConfig({}), undefined)
    assert.throws(() => resolveDelegationConfig({ snapshotRoot: '' }), /snapshotRoot/)
    assert.throws(() => resolveDelegationConfig({ snapshotRoot: root, allowedPaths: [] }), /allowedPaths/)
    assert.throws(() => resolveDelegationConfig({ snapshotRoot: root, maxFindings: 0 }), /maxFindings/)
    assert.throws(() => resolveDelegationConfig({ snapshotRoot: root, toolName: 'bad name' }), /toolName/)
    assert.throws(() => resolveDelegationConfig({ snapshotRoot: root, timeoutMs: 1_200_001 }), /timeoutMs/)
    assert.throws(() => resolveDelegationConfig({ snapshotRoot: root, maxConcurrentExecutions: 0 }), /maxConcurrentExecutions/)
    assert.throws(
      () => resolveDelegationConfig({ snapshotRoot: root, acknowledgeExternalPermissionPrerequisite: 'yes' }),
      /acknowledgeExternalPermissionPrerequisite/,
    )
    assert.equal(resolveDelegationConfig({ snapshotRoot: root }).externalPermissionAcknowledged, false)
    assert.equal(
      resolveDelegationConfig({ snapshotRoot: root, acknowledgeExternalPermissionPrerequisite: true }).externalPermissionAcknowledged,
      true,
    )
    assert.throws(() => createReviewScope(root, ['../']), /escapes the snapshot root/)
    assert.throws(() => createReviewScope(root, ['C:\\outside']), /must be relative/)
    assert.throws(() => createReviewScope(root, ['missing']), /does not exist/)
  })
})

test('provider shape is checked before dispatch and secret-bearing prompts never leave the host', async () => {
  await withSnapshot(async (root) => {
    const localAsExternal = harness({ snapshotRoot: root, allowedPaths: ['src'], provider: 'spawn' })
    await assert.rejects(
      localAsExternal.tool.execute({ focus: 'Check' }, exec()),
      (error) => error.code === 'DELEGATION_PROVIDER_INCOMPATIBLE',
    )
    assert.equal(localAsExternal.calls.length, 0)

    const externalAsLocal = harness({ snapshotRoot: root, allowedPaths: ['src'], provider: 'acp' }, {
      providers: { acp: { name: 'acp', capabilities: {}, inheritsParentContext: false } },
    })
    await assert.rejects(
      externalAsLocal.tool.execute({ focus: 'Check' }, exec()),
      (error) => error.code === 'DELEGATION_PROVIDER_INCOMPATIBLE',
    )
    assert.equal(externalAsLocal.calls.length, 0)

    const secret = `sk-${'b'.repeat(24)}`
    const secretHarness = harness({ snapshotRoot: root, allowedPaths: ['src'] })
    await assert.rejects(
      secretHarness.tool.execute({ focus: `Review this key accidentally: ${secret}` }, exec()),
      (error) => error.code === 'DELEGATION_SECRET_DETECTED' && !error.message.includes(secret),
    )
    assert.equal(secretHarness.calls.length, 0)
  })
})

test('presetToolFilter rejects run_code, empty rules and unavailable restrict, and forwards valid filters', () => {
  assert.throws(
    () => harness({ presetToolFilter: { allow: ['run_code'] } }),
    (error) => error.code === 'DELEGATION_CONFIG_INVALID' && /run_code/.test(error.message),
  )
  assert.throws(
    () => harness({ presetToolFilter: { deny: [] } }),
    (error) => error.code === 'DELEGATION_CONFIG_INVALID',
  )
  assert.throws(
    () => harness({ presetToolFilter: { allow: ['read'] } }, { noRestrict: true }),
    (error) => error.code === 'DELEGATION_TOOL_RESTRICTION_UNAVAILABLE',
  )
  assert.throws(
    () => harness({ presetToolFilter: { allow: ['read'] } }, {
      restrict: () => { throw new Error('unscoped context') },
    }),
    (error) => error.code === 'DELEGATION_TOOL_RESTRICTION_UNAVAILABLE',
  )
  let observed
  const allowed = harness({ presetToolFilter: { allow: [] } }, {
    restrict: (filter) => {
      observed = filter
      return () => {}
    },
  })
  assert.deepEqual(observed, { allow: [] })
  assert.equal(allowed.registered.length, 0)
})

test('review parser requires exact JSON, bounds fields/paths, and preserves root filenames beginning with dots', async () => {
  await withSnapshot(async (root) => {
    writeFileSync(join(root, '..notes'), 'inside root\n')
    const scope = createReviewScope(root, ['..notes'])
    assert.equal(scope.entries[0].path, '..notes')
    assert.throws(() => createReviewScope(`${root}\0extra`, ['src']), /NUL/)
    assert.throws(() => createReviewScope(root, [`src/${'a'.repeat(2000)}`]), /must not exceed/)
    assert.throws(() => createReviewScope(root, Array.from({ length: 65 }, () => 'src')), /at most 64/)

    const fenced = harness({ snapshotRoot: root, allowedPaths: ['src'] }, {
      result: {
        output: [{ type: 'text', text: '```json\n' + JSON.stringify({ findings: [finding()] }) + '\n```' }],
        stopReason: 'completed',
      },
    })
    const accepted = await fenced.tool.execute({ focus: 'Check' }, exec())
    assert.equal(accepted.accepted.length, 1)

    const preamble = harness({ snapshotRoot: root, allowedPaths: ['src'] }, {
      result: {
        output: [{ type: 'text', text: `Here is the review:\n${JSON.stringify({ findings: [] })}` }],
        stopReason: 'completed',
      },
    })
    await assert.rejects(
      preamble.tool.execute({ focus: 'Check' }, exec()),
      (error) => error.code === 'REVIEW_OUTPUT_INVALID',
    )

    const longField = harness({ snapshotRoot: root, allowedPaths: ['src'], maxFindings: 2 }, {
      result: {
        output: [{ type: 'text', text: JSON.stringify({ findings: [finding({ title: 'x'.repeat(4001) }), finding()] }) }],
        stopReason: 'completed',
      },
    })
    const bounded = await longField.tool.execute({ focus: 'Check' }, exec())
    assert.equal(bounded.accepted.length, 1)
    assert.equal(bounded.rejected.length, 1)
    assert.match(bounded.rejected[0].reason, /must not exceed 4000 characters/)

    await assert.rejects(
      fenced.tool.execute({ focus: 'Check', paths: Array.from({ length: 65 }, () => 'src/A.ets') }, exec()),
      (error) => error.code === 'REVIEW_ARGS_INVALID',
    )
    const oversized = harness({ snapshotRoot: root, allowedPaths: ['src'] }, {
      result: { output: [{ type: 'text', text: 'x'.repeat(256 * 1024 + 1) }], stopReason: 'completed' },
    })
    await assert.rejects(
      oversized.tool.execute({ focus: 'Check' }, exec()),
      (error) => error.code === 'REVIEW_OUTPUT_TOO_LARGE',
    )
  })
})

test('fingerprinting skips in-tree symlinks, rejects a replaced scope directory, and is deterministic', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'dsh-agent-outside-'))
  writeFileSync(join(outside, 'secret.txt'), 'outside\n')
  try {
    await withSnapshot((root) => {
      const scope = createReviewScope(root, ['src'])
      const first = fingerprintScope(scope)
      assert.equal(fingerprintScope(scope), first)
      const link = join(root, 'src', 'escape')
      symlinkSync(outside, link, 'junction')
      assert.equal(fingerprintScope(scope), first)
      rmSync(link, { recursive: true, force: true })

      renameSync(join(root, 'src'), join(root, 'src-original'))
      symlinkSync(outside, join(root, 'src'), 'junction')
      try {
        assert.throws(
          () => fingerprintScope(scope),
          (error) => error.code === 'REVIEW_SNAPSHOT_UNSAFE' || error.code === 'REVIEW_SNAPSHOT_CHANGED',
        )
      } finally {
        rmSync(join(root, 'src'), { recursive: true, force: true })
        renameSync(join(root, 'src-original'), join(root, 'src'))
      }
    })
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
})
