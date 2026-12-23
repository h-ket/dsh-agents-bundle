import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { agent, methods } from '@agentclientprotocol/sdk'
import { AcpAgentRuntime, InProcessAcpTransport, StdioAcpTransport, redactDiagnosticText } from '../dist/index.js'

const cwd = process.cwd()

async function collectPrompt(runtime, sessionId, text) {
  const events = []
  for await (const event of runtime.prompt(sessionId, { text })) events.push(event)
  return events
}

function createFakeAgent({
  resume = true,
  load = true,
  image = true,
  mcp = true,
  effort = true,
  list = true,
  listBehavior,
} = {}) {
  const state = {
    mode: 'build',
    model: 'model-a',
    effort: 'medium',
    cancelled: false,
    permissionOutcome: undefined,
    releaseWait: undefined,
    lastPrompt: undefined,
    lastNewSession: undefined,
    lastResume: undefined,
    listRequests: [],
  }
  const configOptions = [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: state.model,
      options: [
        { value: 'model-a', name: 'Model A' },
        { value: 'model-b', name: 'Model B' },
      ],
    },
    {
      id: 'mode',
      name: 'Session Mode',
      category: 'mode',
      type: 'select',
      currentValue: state.mode,
      options: [
        { value: 'build', name: 'Build' },
        { value: 'plan', name: 'Plan' },
      ],
    },
    {
      id: 'effort',
      name: 'Effort',
      category: 'thought_level',
      type: 'select',
      currentValue: state.effort,
      options: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
      ],
      _meta: { defaultEffort: 'medium' },
    },
  ]
  const syncOptions = () => {
    for (const option of configOptions) {
      if (option.id === 'model') option.currentValue = state.model
      if (option.id === 'mode') option.currentValue = state.mode
      if (option.id === 'effort') option.currentValue = state.effort
    }
    return effort ? configOptions : configOptions.filter((option) => option.id !== 'effort')
  }

  const app = agent({ name: 'fake-acp-agent' })
    .onRequest(methods.agent.initialize, () => ({
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: load,
        promptCapabilities: { image },
        mcpCapabilities: { http: mcp, sse: mcp },
        ...(resume || list
          ? {
              sessionCapabilities: {
                ...(resume ? { resume: {} } : {}),
                ...(list ? { list: {} } : {}),
              },
            }
          : {}),
      },
      agentInfo: { name: 'Fake ACP Agent', version: '0.1.0' },
      authMethods: [],
    }))
    .onRequest(methods.agent.session.new, (context) => {
      state.lastNewSession = context.params
      return {
        sessionId: 'fake-session-1',
        modes: {
          currentModeId: state.mode,
          availableModes: [
            { id: 'build', name: 'Build', description: 'Build and verify' },
            { id: 'plan', name: 'Plan', description: 'Plan without edits' },
          ],
        },
        configOptions: syncOptions(),
      }
    })
    .onRequest(methods.agent.session.resume, (context) => {
      state.lastResume = context.params
      return {
        modes: {
          currentModeId: state.mode,
          availableModes: [
            { id: 'build', name: 'Build', description: 'Build and verify' },
            { id: 'plan', name: 'Plan', description: 'Plan without edits' },
          ],
        },
        configOptions: syncOptions(),
      }
    })
    .onRequest(methods.agent.session.list, (context) => {
      state.listRequests.push(context.params)
      if (listBehavior !== undefined) return listBehavior(context)
      if (context.params.cursor === 'page-2') {
        return {
          sessions: [{
            sessionId: 'fake-session-2',
            cwd,
            title: 'Second fake',
            updatedAt: '2026-12-17T00:00:00.000Z',
          }],
        }
      }
      return {
        sessions: [{
          sessionId: 'fake-session-1',
          cwd,
          title: 'First fake',
        }],
        nextCursor: 'page-2',
      }
    })
    .onRequest(methods.agent.session.load, () => ({
      modes: {
        currentModeId: state.mode,
        availableModes: [
          { id: 'build', name: 'Build', description: 'Build and verify' },
          { id: 'plan', name: 'Plan', description: 'Plan without edits' },
        ],
      },
      configOptions: syncOptions(),
    }))
    .onRequest(methods.agent.session.setMode, (context) => {
      state.mode = context.params.modeId
      syncOptions()
      return {}
    })
    .onRequest(methods.agent.session.setConfigOption, (context) => {
      if (context.params.configId === 'model') state.model = context.params.value
      if (context.params.configId === 'mode') state.mode = context.params.value
      if (context.params.configId === 'effort') state.effort = context.params.value
      return { configOptions: syncOptions() }
    })
    .onRequest(methods.agent.session.prompt, async (context) => {
      const { sessionId, prompt } = context.params
      state.lastPrompt = prompt
      const text = prompt
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('')

      if (text.includes('fail')) {
        throw new Error('fake prompt failure')
      }

      if (text.includes('wait')) {
        await new Promise((resolve) => {
          state.releaseWait = resolve
        })
        return { stopReason: 'cancelled' }
      }

      if (text.includes('permission')) {
        await context.client.notify(methods.client.session.update, {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'before permission' },
          },
        })
        state.permissionOutcome = await context.client.request(
          methods.client.session.requestPermission,
          {
            sessionId,
            toolCall: { toolCallId: 'tool-1', title: 'Write a file', status: 'pending' },
            options: [
              { optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
              { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
            ],
          },
        ).then((response) => response.outcome)
        await context.client.notify(methods.client.session.update, {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: ' after permission' },
          },
        })
      } else {
        await context.client.notify(methods.client.session.update, {
          sessionId,
          update: {
            sessionUpdate: 'agent_thought_chunk',
            content: { type: 'text', text: 'thinking' },
          },
        })
        await context.client.notify(methods.client.session.update, {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'hello from fake ACP' },
          },
        })
        await context.client.notify(methods.client.session.update, {
          sessionId,
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'tool-2',
            title: 'Inspect project',
            kind: 'read',
            status: 'pending',
          },
        })
        await context.client.notify(methods.client.session.update, {
          sessionId,
          update: {
            sessionUpdate: 'current_mode_update',
            currentModeId: 'plan',
          },
        })
        state.mode = 'plan'
        syncOptions()
      }
      return { stopReason: 'end_turn' }
    })
    .onNotification(methods.agent.session.cancel, () => {
      state.cancelled = true
      state.releaseWait?.()
    })

  return { app, state }
}

test('creates an ACP session and translates prompt updates', async () => {
  const fake = createFakeAgent()
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp',
    displayName: 'Fake ACP',
    transport: new InProcessAcpTransport(fake.app),
  })

  assert.equal(runtime.descriptor.protocol, 'acp')
  assert.ok(runtime.descriptor.capabilities.includes('modelCatalog'))
  const session = await runtime.createSession({ cwd, mode: 'build' })
  assert.equal(session.id, 'fake-session-1')
  assert.equal(session.mode, 'build')
  assert.equal(session.reasoningEffort, 'medium')
  assert.deepEqual(runtime.descriptor.modes?.map((mode) => mode.id), ['build', 'plan'])
  assert.deepEqual(runtime.descriptor.models?.map((model) => model.id), ['model-a', 'model-b'])
  assert.deepEqual(runtime.descriptor.models?.[0]?.reasoning, {
    efforts: [
      { id: 'low', name: 'Low' },
      { id: 'medium', name: 'Medium' },
      { id: 'high', name: 'High' },
    ],
    defaultEffort: 'medium',
  })

  const events = []
  for await (const event of runtime.prompt(session.id, { text: 'hello' })) {
    events.push(event)
  }
  assert.deepEqual(
    events.map((event) => event.type),
    [
      'turn/start',
      'thought/delta',
      'text/delta',
      'tool/start',
      'mode/changed',
      'turn/end',
    ],
  )
  assert.equal(events.find((event) => event.type === 'text/delta')?.text, 'hello from fake ACP')
  assert.equal(events.find((event) => event.type === 'tool/start')?.callId, 'tool-2')
  assert.equal(events.at(-1)?.stopReason, 'end_turn')
  assert.equal(fake.state.mode, 'plan')
})

test('applies and switches ACP model configuration options', async () => {
  const fake = createFakeAgent()
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp',
    displayName: 'Fake ACP',
    transport: new InProcessAcpTransport(fake.app),
  })

  const session = await runtime.createSession({
    cwd,
    mode: 'build',
    model: 'model-b',
    reasoningEffort: 'high',
  })
  assert.equal(session.model, 'model-b')
  assert.equal(fake.state.model, 'model-b')
  assert.equal(session.reasoningEffort, 'high')
  assert.equal(fake.state.effort, 'high')
  assert.deepEqual(runtime.descriptor.models?.map((model) => model.id), ['model-a', 'model-b'])

  await runtime.selectModel(session.id, 'model-a', 'low')
  assert.equal(fake.state.model, 'model-a')
  assert.equal(fake.state.effort, 'low')
})

test('rejects an unsupported effort request before partially changing the model', async () => {
  const fake = createFakeAgent({ effort: false })
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp-no-effort',
    displayName: 'Fake ACP No Effort',
    transport: new InProcessAcpTransport(fake.app),
  })
  try {
    const session = await runtime.createSession({ cwd })
    assert.equal(fake.state.model, 'model-a')
    await assert.rejects(
      () => runtime.selectModel(session.id, 'model-b', 'high'),
      (error) => error.code === 'CAPABILITY_UNSUPPORTED',
    )
    assert.equal(fake.state.model, 'model-a')

    await runtime.selectModel(session.id, 'model-b')
    assert.equal(fake.state.model, 'model-b')
  } finally {
    await runtime.dispose()
  }
})

test('negotiates heterogeneous capability profiles without DevEco-specific assumptions', async () => {
  const profiles = [
    { resume: true, load: false, image: true, mcp: true, expectResume: true, expectImage: true, expectHttp: 1 },
    { resume: false, load: true, image: false, mcp: false, expectResume: true, expectImage: false, expectHttp: 0 },
    { resume: false, load: false, image: false, mcp: true, expectResume: false, expectImage: false, expectHttp: 1 },
  ]
  for (const profile of profiles) {
    const fake = createFakeAgent({
      resume: profile.resume,
      load: profile.load,
      image: profile.image,
      mcp: profile.mcp,
    })
    const runtime = new AcpAgentRuntime({
      id: `matrix-${profile.resume}-${profile.load}-${profile.image}-${profile.mcp}`,
      displayName: 'Capability Matrix ACP',
      transport: new InProcessAcpTransport(fake.app),
    })
    try {
      const session = await runtime.createSession({
        cwd,
        mcpServers: [
          { type: 'http', name: 'remote', url: 'http://127.0.0.1:1/mcp/matrix' },
          { name: 'local', command: 'node', args: ['skill-server.mjs'] },
        ],
      })
      assert.equal(runtime.descriptor.capabilities.includes('resume'), profile.expectResume)
      assert.equal(fake.state.lastNewSession.mcpServers.length, 1 + profile.expectHttp)
      for await (const _event of runtime.prompt(session.id, {
        text: 'inspect capability profile',
        parts: [
          { type: 'text', text: 'inspect capability profile' },
          { type: 'image', data: 'aW1hZ2U=', mediaType: 'image/png', name: 'matrix.png' },
        ],
      })) {
        // Drain the prompt.
      }
      assert.equal(fake.state.lastPrompt.filter((block) => block.type === 'image').length,
        profile.expectImage ? 1 : 0)
      if (!profile.expectImage) {
        assert.ok(fake.state.lastPrompt.some((block) => block.type === 'text' && /omitted/.test(block.text)))
      }
    } finally {
      await runtime.dispose()
    }
  }
})

test('stdio transport resolves envProvider for every spawn including reconnects', async () => {
  let calls = 0
  let secret = 'first-secret'
  const spawnCalls = []
  const transport = new StdioAcpTransport({
    command: 'fake-cli',
    args: ['acp'],
    env: { PLAIN_FLAG: 'plain' },
    envProvider: async () => {
      calls += 1
      return { TEST_SECRET_TOKEN: secret }
    },
    spawnImpl: (command, args, options) => {
      spawnCalls.push({ command, args, env: options.env })
      const child = new EventEmitter()
      child.stdin = new PassThrough()
      child.stdout = new PassThrough()
      child.stderr = new PassThrough()
      child.exitCode = 0
      child.signalCode = null
      child.pid = 4242
      child.kill = () => true
      return child
    },
  })
  const client = {
    connect() {
      return { closed: new Promise(() => {}), close() {} }
    },
  }
  try {
    await transport.connect(client)
    assert.equal(calls, 1)
    assert.equal(spawnCalls.length, 1)
    assert.equal(spawnCalls[0].command, 'fake-cli')
    assert.deepEqual(spawnCalls[0].args, ['acp'])
    assert.equal(spawnCalls[0].env.TEST_SECRET_TOKEN, 'first-secret')
    assert.equal(spawnCalls[0].env.PLAIN_FLAG, 'plain')
    await transport.close()
    secret = 'rotated-secret'
    await transport.connect(client)
    assert.equal(calls, 2)
    assert.equal(spawnCalls.length, 2)
    assert.equal(spawnCalls[1].env.TEST_SECRET_TOKEN, 'rotated-secret')
  } finally {
    await transport.close()
  }
})

test('lists ACP sessions with pagination when session/list is advertised', async () => {
  const fake = createFakeAgent()
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp-list', displayName: 'Fake ACP List', transport: new InProcessAcpTransport(fake.app),
  })
  try {
    const listed = await runtime.listSessions({ cwd })
    assert.deepEqual(listed, [
      { id: 'fake-session-1', cwd, title: 'First fake' },
      { id: 'fake-session-2', cwd, title: 'Second fake', updatedAt: '2026-12-17T00:00:00.000Z' },
    ])
    assert.deepEqual(fake.state.listRequests, [
      { cwd },
      { cwd, cursor: 'page-2' },
    ])
  } finally {
    await runtime.dispose()
  }

  const withoutList = createFakeAgent({ resume: false, load: false, list: false })
  const unsupported = new AcpAgentRuntime({
    id: 'fake-acp-no-list', displayName: 'Fake ACP No List',
    transport: new InProcessAcpTransport(withoutList.app),
  })
  try {
    await assert.rejects(
      () => unsupported.listSessions(),
      (error) => error.code === 'CAPABILITY_UNSUPPORTED',
    )
  } finally {
    await unsupported.dispose()
  }
})

test('session/list rejects malformed responses, bad cursors, repeated cursors and page-limit truncation', async () => {
  let infiniteCounter = 0
  const cases = [
    {
      name: 'malformed-sessions',
      behavior: () => ({ sessions: null, nextCursor: 123 }),
      pattern: /malformed response/,
      expectedRequests: 1,
    },
    {
      name: 'malformed-entry',
      behavior: () => ({ sessions: [{ sessionId: 42, cwd: 'relative' }] }),
      pattern: /malformed session entry/,
      expectedRequests: 1,
    },
    {
      name: 'bad-cursor',
      behavior: () => ({ sessions: [], nextCursor: 123 }),
      pattern: /malformed cursor/,
      expectedRequests: 1,
    },
    {
      name: 'repeated-cursor',
      behavior: () => ({ sessions: [], nextCursor: 'same' }),
      pattern: /repeated cursor/,
      expectedRequests: 2,
    },
    {
      name: 'infinite-cursor',
      behavior: () => {
        infiniteCounter += 1
        return { sessions: [], nextCursor: `cursor-${infiniteCounter}` }
      },
      pattern: /maximum page limit/,
      expectedRequests: 100,
    },
  ]
  for (const testCase of cases) {
    const fake = createFakeAgent({ listBehavior: testCase.behavior })
    const runtime = new AcpAgentRuntime({
      id: `list-invalid-${testCase.name}`,
      displayName: 'Invalid List ACP',
      transport: new InProcessAcpTransport(fake.app),
    })
    try {
      await assert.rejects(
        () => runtime.listSessions({ cwd }),
        (error) => error.code === 'PROTOCOL_ERROR' && testCase.pattern.test(error.message),
      )
      assert.equal(fake.state.listRequests.length, testCase.expectedRequests)
    } finally {
      await runtime.dispose()
    }
  }
})

test('session/list deduplicates ids across pages while preserving first-seen order', async () => {
  const fake = createFakeAgent({
    listBehavior: (context) => context.params.cursor === undefined
      ? { sessions: [{ sessionId: 'same', cwd, title: 'first' }], nextCursor: 'next' }
      : { sessions: [{ sessionId: 'same', cwd, title: 'duplicate' }, { sessionId: 'second', cwd }] },
  })
  const runtime = new AcpAgentRuntime({
    id: 'list-dedupe', displayName: 'List Dedupe', transport: new InProcessAcpTransport(fake.app),
  })
  try {
    assert.deepEqual(await runtime.listSessions(), [
      { id: 'same', cwd, title: 'first' },
      { id: 'second', cwd },
    ])
  } finally {
    await runtime.dispose()
  }
})

test('session/list cancellation stops before dispatch and between paginated pages', async () => {
  const preAborted = new AbortController()
  preAborted.abort()
  const untouched = createFakeAgent()
  const runtime = new AcpAgentRuntime({
    id: 'list-cancel-before', displayName: 'List Cancel Before',
    transport: new InProcessAcpTransport(untouched.app),
  })
  try {
    await assert.rejects(
      () => runtime.listSessions({ cwd, signal: preAborted.signal }),
      (error) => error.name === 'AbortError',
    )
    assert.equal(untouched.state.listRequests.length, 0)
  } finally {
    await runtime.dispose()
  }

  const controller = new AbortController()
  const fake = createFakeAgent({
    listBehavior: () => {
      controller.abort()
      return { sessions: [{ sessionId: 'first-page', cwd }], nextCursor: 'next-page' }
    },
  })
  const paginated = new AcpAgentRuntime({
    id: 'list-cancel-between', displayName: 'List Cancel Between',
    transport: new InProcessAcpTransport(fake.app),
  })
  try {
    await assert.rejects(
      () => paginated.listSessions({ cwd, signal: controller.signal }),
      (error) => error.name === 'AbortError',
    )
    assert.equal(fake.state.listRequests.length, 1)
    assert.equal(fake.state.listRequests[0].cursor, undefined)
  } finally {
    await paginated.dispose()
  }
})

test('diagnostic text redacts high-confidence secrets and bounds the tail', () => {
  const secret = `sk-${'c'.repeat(24)}`
  const rendered = redactDiagnosticText(`${'x'.repeat(6000)} stderr echoed ${secret}`)
  assert.equal(rendered.includes(secret), false)
  assert.match(rendered, /\[REDACTED\]/)
  assert.equal(rendered.length, 4096)
})

test('transport close during env resolution aborts the provider and never spawns', async () => {
  let release
  let seenSignal
  let spawnCount = 0
  const gate = new Promise((resolve) => { release = resolve })
  const transport = new StdioAcpTransport({
    command: 'fake-cli',
    envProvider: async (signal) => {
      seenSignal = signal
      await gate
      return { SECRET_TOKEN: 'must-not-spawn' }
    },
    spawnImpl: () => {
      spawnCount += 1
      throw new Error('should not spawn after close')
    },
  })
  const client = { connect: () => ({ closed: new Promise(() => {}), close() {} }) }
  const connecting = transport.connect(client)
  assert.ok(seenSignal instanceof AbortSignal)
  await transport.close()
  assert.equal(seenSignal.aborted, true)
  release()
  await assert.rejects(connecting, /closed while connecting/)
  assert.equal(spawnCount, 0)
})

test('runtime dispose during pending env resolution leaves no child and rejects createSession', async () => {
  let enteredResolve
  let release
  let spawnCount = 0
  const entered = new Promise((resolve) => { enteredResolve = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const transport = new StdioAcpTransport({
    command: 'fake-cli',
    envProvider: async () => {
      enteredResolve()
      await gate
      return { SECRET_TOKEN: 'must-not-spawn' }
    },
    spawnImpl: () => {
      spawnCount += 1
      throw new Error('should not spawn after dispose')
    },
  })
  const runtime = new AcpAgentRuntime({
    id: 'dispose-race', displayName: 'Dispose Race', transport,
  })
  const creating = runtime.createSession({ cwd }).then(() => undefined, (error) => error)
  await entered
  const disposing = runtime.dispose()
  release()
  const error = await creating
  await disposing
  assert.ok(error)
  assert.equal(spawnCount, 0)
  assert.equal((await runtime.health()).status, 'unavailable')
})

test('bridges ACP permission requests through respondPermission', async () => {
  const fake = createFakeAgent()
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp',
    displayName: 'Fake ACP',
    transport: new InProcessAcpTransport(fake.app),
  })
  const session = await runtime.createSession({ cwd })

  const events = []
  for await (const event of runtime.prompt(session.id, { text: 'ask permission' })) {
    events.push(event)
    if (event.type === 'permission/request') {
      assert.equal(event.options[0]?.id, 'allow')
      await assert.rejects(
        () => runtime.respondPermission(session.id, event.requestId, 'not-offered'),
        (error) => error.code === 'INVALID_ARGUMENT',
      )
      await runtime.respondPermission(session.id, event.requestId, 'allow')
    }
  }

  assert.ok(events.some((event) => event.type === 'text/delta' && event.text === 'before permission'))
  assert.ok(events.some((event) => event.type === 'text/delta' && event.text === ' after permission'))
  assert.equal(fake.state.permissionOutcome?.outcome, 'selected')
  assert.equal(fake.state.permissionOutcome?.optionId, 'allow')
  assert.equal(events.at(-1)?.type, 'turn/end')
})

test('setMode and cancel reach the ACP agent', async () => {
  const fake = createFakeAgent()
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp',
    displayName: 'Fake ACP',
    transport: new InProcessAcpTransport(fake.app),
  })
  const session = await runtime.createSession({ cwd })

  await runtime.setMode(session.id, 'plan')
  assert.equal(fake.state.mode, 'plan')

  const iterator = runtime
    .prompt(session.id, { text: 'wait for cancellation' })
    [Symbol.asyncIterator]()
  const start = await iterator.next()
  assert.equal(start.value.type, 'turn/start')

  await runtime.cancel(session.id)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fake.state.cancelled, true)

  const tail = []
  for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
    tail.push(next.value)
  }
  assert.equal(tail.at(-1)?.type, 'turn/end')
  assert.equal(tail.at(-1)?.stopReason, 'cancelled')

  await runtime.dispose()
  assert.equal((await runtime.health()).status, 'unavailable')
})

test('resumes an ACP session after reconnecting and applies requested options', async () => {
  const fake = createFakeAgent()
  const first = new AcpAgentRuntime({
    id: 'fake-acp',
    displayName: 'Fake ACP',
    transport: new InProcessAcpTransport(fake.app),
  })
  const created = await first.createSession({
    cwd,
    mode: 'build',
    model: 'model-a',
    reasoningEffort: 'medium',
  })
  assert.ok(first.descriptor.capabilities.includes('resume'))
  await first.dispose()

  const second = new AcpAgentRuntime({
    id: 'fake-acp',
    displayName: 'Fake ACP',
    transport: new InProcessAcpTransport(fake.app),
  })
  assert.equal(second.descriptor.capabilities.includes('resume'), false)
  const resumed = await second.resumeSession(created.id, {
    cwd,
    mode: 'plan',
    model: 'model-b',
    reasoningEffort: 'high',
  })
  assert.equal(resumed.id, created.id)
  assert.equal(resumed.mode, 'plan')
  assert.equal(resumed.model, 'model-b')
  assert.equal(resumed.reasoningEffort, 'high')
  assert.equal(fake.state.mode, 'plan')
  assert.equal(fake.state.model, 'model-b')
  assert.equal(fake.state.effort, 'high')
  assert.ok(second.descriptor.capabilities.includes('resume'))

  const events = []
  for await (const event of second.prompt(resumed.id, { text: 'hello again' })) {
    events.push(event)
  }
  assert.equal(events.find((event) => event.type === 'text/delta')?.text, 'hello from fake ACP')
  await second.dispose()
})

test('passes session-scoped mcpServers to session/new and session/resume', async () => {
  const fake = createFakeAgent()
  const first = new AcpAgentRuntime({
    id: 'fake-acp-mcp',
    displayName: 'Fake ACP MCP',
    transport: new InProcessAcpTransport(fake.app),
  })
  const mcpServers = [
    {
      type: 'http',
      name: 'dsh',
      url: 'http://127.0.0.1:4321/mcp/probe-token',
      headers: { 'X-Probe': '1' },
    },
    {
      type: 'stdio',
      name: 'local',
      command: process.execPath,
      args: ['server.mjs'],
      env: { PROBE: 'yes' },
    },
  ]
  const created = await first.createSession({ cwd, mcpServers })
  assert.deepEqual(fake.state.lastNewSession.mcpServers, [
    {
      type: 'http',
      name: 'dsh',
      url: 'http://127.0.0.1:4321/mcp/probe-token',
      headers: [{ name: 'X-Probe', value: '1' }],
    },
    {
      name: 'local',
      command: process.execPath,
      args: ['server.mjs'],
      env: [{ name: 'PROBE', value: 'yes' }],
    },
  ])
  await first.dispose()

  const second = new AcpAgentRuntime({
    id: 'fake-acp-mcp',
    displayName: 'Fake ACP MCP',
    transport: new InProcessAcpTransport(fake.app),
  })
  await second.resumeSession(created.id, { cwd, mcpServers })
  assert.deepEqual(fake.state.lastResume.mcpServers, [
    {
      type: 'http',
      name: 'dsh',
      url: 'http://127.0.0.1:4321/mcp/probe-token',
      headers: [{ name: 'X-Probe', value: '1' }],
    },
    {
      name: 'local',
      command: process.execPath,
      args: ['server.mjs'],
      env: [{ name: 'PROBE', value: 'yes' }],
    },
  ])
  await second.dispose()
})

test('omits http and sse MCP servers the ACP agent does not advertise', async () => {
  const fake = createFakeAgent({ mcp: false })
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp-mcp-gated',
    displayName: 'Fake ACP MCP Gated',
    transport: new InProcessAcpTransport(fake.app),
  })
  await runtime.createSession({
    cwd,
    mcpServers: [
      { type: 'http', name: 'remote-http', url: 'http://127.0.0.1:1/mcp/http' },
      { type: 'sse', name: 'remote-sse', url: 'http://127.0.0.1:1/mcp/sse' },
      { name: 'local', command: process.execPath, args: ['server.mjs'] },
    ],
  })
  assert.deepEqual(fake.state.lastNewSession.mcpServers, [{
    name: 'local',
    command: process.execPath,
    args: ['server.mjs'],
    env: [],
  }])
  await runtime.dispose()
})

test('keeps pumping events after a prompt-level ACP error', async () => {
  const fake = createFakeAgent()
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp-recover',
    displayName: 'Fake ACP Recover',
    transport: new InProcessAcpTransport(fake.app),
  })
  const session = await runtime.createSession({ cwd })
  const first = []
  for await (const event of runtime.prompt(session.id, { text: 'fail this turn' })) {
    first.push(event)
  }
  assert.ok(first.some((event) => event.type === 'error'))
  assert.equal(first.at(-1)?.type, 'turn/end')
  assert.equal(first.at(-1)?.stopReason, 'error')

  const second = await collectPrompt(runtime, session.id, 'recover once')
  assert.ok(second.some((event) => event.type === 'text/delta' && event.text === 'hello from fake ACP'))
  assert.equal(second.at(-1)?.type, 'turn/end')
  assert.equal(second.at(-1)?.stopReason, 'end_turn')

  const third = await collectPrompt(runtime, session.id, 'recover twice')
  assert.ok(third.some((event) => event.type === 'text/delta' && event.text === 'hello from fake ACP'))
  assert.equal(third.at(-1)?.type, 'turn/end')
  await runtime.dispose()
})

test('drains abandoned turn residue before the next prompt', async () => {
  const fake = createFakeAgent()
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp-drain',
    displayName: 'Fake ACP Drain',
    transport: new InProcessAcpTransport(fake.app),
  })
  const session = await runtime.createSession({ cwd })
  const iterator = runtime.prompt(session.id, { text: 'wait for cancellation' })[Symbol.asyncIterator]()
  const started = await iterator.next()
  assert.equal(started.value?.type, 'turn/start')
  await runtime.cancel(session.id)
  await iterator.return()

  const events = await collectPrompt(runtime, session.id, 'next message after cancel')
  assert.ok(events.some((event) => event.type === 'text/delta' && event.text === 'hello from fake ACP'))
  assert.equal(events.at(-1)?.type, 'turn/end')
  assert.equal(events.at(-1)?.stopReason, 'end_turn')
  await runtime.dispose()
})

test('reconnects and reattaches sessions after the ACP connection dies', async () => {
  const fake = createFakeAgent()
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp-reconnect',
    displayName: 'Fake ACP Reconnect',
    transport: new InProcessAcpTransport(fake.app),
  })
  const session = await runtime.createSession({
    cwd,
    mcpServers: [{ type: 'http', name: 'dsh', url: 'http://127.0.0.1:1/mcp/token' }],
  })
  runtime.connection.close()
  assert.equal((await runtime.health()).status, 'unavailable')

  const events = await collectPrompt(runtime, session.id, 'hello after connection loss')
  assert.ok(events.some((event) => event.type === 'text/delta' && event.text === 'hello from fake ACP'))
  assert.equal(events.at(-1)?.type, 'turn/end')
  assert.equal(events.at(-1)?.stopReason, 'end_turn')
  assert.deepEqual(fake.state.lastResume.mcpServers, [
    { type: 'http', name: 'dsh', url: 'http://127.0.0.1:1/mcp/token', headers: [] },
  ])
  assert.equal((await runtime.health()).status, 'ok')
  await runtime.dispose()
})

test('falls back to session/load when resume is not advertised', async () => {
  const fake = createFakeAgent({ resume: false, load: true })
  const first = new AcpAgentRuntime({
    id: 'fake-acp-load',
    displayName: 'Fake ACP Load',
    transport: new InProcessAcpTransport(fake.app),
  })
  const created = await first.createSession({ cwd })
  await first.dispose()

  const second = new AcpAgentRuntime({
    id: 'fake-acp-load',
    displayName: 'Fake ACP Load',
    transport: new InProcessAcpTransport(fake.app),
  })
  const resumed = await second.resumeSession(created.id, { cwd })
  assert.equal(resumed.id, created.id)
  assert.ok(second.descriptor.capabilities.includes('resume'))
  await second.dispose()
})

test('rejects resume when the ACP agent supports neither resume nor load', async () => {
  const fake = createFakeAgent({ resume: false, load: false })
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp-no-resume',
    displayName: 'Fake ACP No Resume',
    transport: new InProcessAcpTransport(fake.app),
  })
  await assert.rejects(
    runtime.resumeSession('fake-session-1', { cwd }),
    (error) => error instanceof Error && error.code === 'CAPABILITY_UNSUPPORTED',
  )
  await runtime.dispose()
})

test('forwards image prompt parts to image-capable ACP agents', async () => {
  const fake = createFakeAgent({ image: true })
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp-image',
    displayName: 'Fake ACP Image',
    transport: new InProcessAcpTransport(fake.app),
  })
  const session = await runtime.createSession({ cwd })
  const events = []
  for await (const event of runtime.prompt(session.id, {
    text: 'look [image] now',
    parts: [
      { type: 'text', text: 'look ' },
      { type: 'image', data: 'aGVsbG8=', mediaType: 'image/png', name: 'cat.png' },
      { type: 'text', text: ' now' },
    ],
  })) {
    events.push(event)
  }
  assert.deepEqual(fake.state.lastPrompt, [
    { type: 'text', text: 'look ' },
    { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' },
    { type: 'text', text: ' now' },
  ])
  assert.equal(events.at(-1)?.type, 'turn/end')
  await runtime.dispose()
})

test('replaces image parts with a readable placeholder for text-only ACP agents', async () => {
  const fake = createFakeAgent({ image: false })
  const runtime = new AcpAgentRuntime({
    id: 'fake-acp-text-only',
    displayName: 'Fake ACP Text Only',
    transport: new InProcessAcpTransport(fake.app),
  })
  const session = await runtime.createSession({ cwd })
  for await (const _event of runtime.prompt(session.id, {
    text: 'look [image]',
    parts: [
      { type: 'text', text: 'look ' },
      { type: 'image', data: 'aGVsbG8=', mediaType: 'image/png', name: 'cat.png' },
      { type: 'text', text: ' here' },
    ],
  })) {
    // drain the turn
  }
  assert.equal(fake.state.lastPrompt.length, 1)
  assert.equal(fake.state.lastPrompt[0].type, 'text')
  assert.match(fake.state.lastPrompt[0].text, /look \[Image "cat.png" omitted: the connected ACP agent does not accept image input\.\] here/)
  await runtime.dispose()
})
