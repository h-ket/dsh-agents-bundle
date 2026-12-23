import test from 'node:test'
import assert from 'node:assert/strict'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { AgentRuntimeLlmAdapter } from '../dist/index.js'

function userMessage(text, source = { kind: 'user' }) {
  return {
    id: `user-${Math.random().toString(36).slice(2)}`,
    role: 'user',
    content: [{ type: 'text', text }],
    source,
  }
}

const allowDenyOptions = [
  { id: 'allow', name: 'Allow once', kind: 'allow_once' },
  { id: 'deny', name: 'Deny', kind: 'reject_once' },
]

const models = [
  { id: 'model-a', name: 'Model A' },
  { id: 'model-b', name: 'Model B' },
]

const routes = [
  { provider: 'scripted-build', displayName: 'Scripted Build', mode: 'build', models },
  { provider: 'scripted-plan', displayName: 'Scripted Plan', mode: 'plan', models },
]

class ScriptedRuntime {
  constructor() {
    this.descriptor = {
      id: 'scripted',
      displayName: 'Scripted Agent',
      protocol: 'mock',
      capabilities: ['session', 'resume', 'modes', 'modelCatalog', 'approvalBridge'],
    }
    this.script = [
      { type: 'thought/delta', text: 'thinking' },
      { type: 'text/delta', text: 'hello' },
    ]
    this.created = []
    this.resumed = []
    this.resumeError = undefined
    this.prompts = []
    this.modeChanges = []
    this.modelChanges = []
    this.closed = []
    this.permissionResponses = []
    this.pendingPermission = undefined
    this.nextSession = 0
    this.nextPermission = 0
  }

  async health() {
    return { status: 'ok' }
  }

  async createSession(options) {
    const id = `rt-${++this.nextSession}`
    this.created.push({ id, options })
    return {
      id,
      runtimeId: 'scripted',
      cwd: options.cwd,
      status: 'ready',
      ...(options.mode === undefined ? {} : { mode: options.mode }),
      ...(options.model === undefined ? {} : { model: options.model }),
    }
  }

  async resumeSession(sessionId, options = {}) {
    if (this.resumeError !== undefined) throw this.resumeError
    this.resumed.push({ sessionId, options })
    return {
      id: sessionId,
      runtimeId: 'scripted',
      cwd: options.cwd ?? '/workspace/project',
      status: 'ready',
      mode: 'build',
      model: 'model-a',
    }
  }

  async *prompt(sessionId, input, options) {
    this.prompts.push({
      sessionId,
      text: input.text,
      ...(input.parts === undefined ? {} : { parts: input.parts }),
    })
    this.lastSignal = options?.signal
    yield { type: 'turn/start', sessionId }
    for (const item of this.script) {
      if (item.type === 'permission/request') {
        const requestId = `perm-${++this.nextPermission}`
        const answer = new Promise((resolve) => {
          this.pendingPermission = { requestId, resolve }
        })
        yield { ...item, sessionId, requestId }
        await answer
        continue
      }
      yield { ...item, sessionId }
    }
    yield { type: 'turn/end', sessionId, stopReason: 'end_turn' }
  }

  async cancel() {
    const pending = this.pendingPermission
    if (pending !== undefined) {
      this.pendingPermission = undefined
      pending.resolve(undefined)
    }
  }

  async close(sessionId) {
    this.closed.push(sessionId)
  }

  async setMode(sessionId, modeId) {
    this.modeChanges.push({ sessionId, modeId })
  }

  async selectModel(sessionId, modelId, reasoningEffort) {
    this.modelChanges.push({
      sessionId,
      modelId,
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    })
  }

  async respondPermission(sessionId, requestId, optionId) {
    assert.equal(this.pendingPermission?.requestId, requestId)
    this.permissionResponses.push(optionId)
    this.pendingPermission.resolve(optionId)
    this.pendingPermission = undefined
  }

  async dispose() {}
}

function createAdapter(runtime, extra = {}) {
  return new AgentRuntimeLlmAdapter({
    runtime,
    routes,
    resolveCwd: () => '/workspace/project',
    ...extra,
  })
}

async function collect(adapter, options) {
  const chunks = []
  for await (const chunk of adapter.stream(options)) chunks.push(chunk)
  return chunks
}

test('streams runtime text and reasoning as DSH content blocks', async () => {
  const runtime = new ScriptedRuntime()
  const adapter = createAdapter(runtime)

  const chunks = await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-1',
    messages: [userMessage('hello')],
  })

  assert.deepEqual(chunks.map((chunk) => chunk.type), [
    'block-start',
    'reasoning-delta',
    'block-end',
    'block-start',
    'text-delta',
    'block-end',
    'finish',
  ])
  assert.equal(chunks[0].blockType, 'reasoning')
  assert.equal(chunks[1].text, 'thinking')
  assert.equal(chunks[3].blockType, 'text')
  assert.equal(chunks[4].text, 'hello')
  assert.equal(chunks[5].block.text, 'hello')
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.equal(runtime.created.length, 1)
  assert.deepEqual(runtime.created[0].options, {
    cwd: '/workspace/project',
    mode: 'build',
    model: 'model-a',
  })

  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-1',
    messages: [userMessage('second')],
  })
  assert.equal(runtime.created.length, 1)
  assert.deepEqual(runtime.prompts.map((prompt) => prompt.text), ['hello', 'second'])
})

test('uses only the newest direct user message, not generated context', async () => {
  const runtime = new ScriptedRuntime()
  const adapter = createAdapter(runtime)

  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-2',
    messages: [
      userMessage('actual prompt'),
      userMessage('runtime context snapshot', { kind: 'runtime-context' }),
    ],
  })
  assert.equal(runtime.prompts[0].text, 'actual prompt')
})

test('advertises image input and forwards image attachments as prompt parts', async () => {
  const runtime = new ScriptedRuntime()
  let reads = 0
  const adapter = createAdapter(runtime, {
    resolveImage: async (attachment) => {
      reads += 1
      assert.equal(attachment.attachmentId, 'sha256:img')
      return { data: 'aW1hZ2U=', mediaType: 'image/png' }
    },
  })
  const resolved = await adapter.resolveModel('scripted-build', 'model-a')
  assert.deepEqual([...resolved.inputModalities], ['text', 'image'])
  const listed = await adapter.listModels('scripted-build')
  assert.deepEqual([...listed[0].inputModalities], ['text', 'image'])

  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-image',
    messages: [{
      id: 'user-image',
      role: 'user',
      content: [
        { type: 'text', text: 'look ' },
        {
          type: 'image',
          attachment: {
            attachmentId: 'sha256:img',
            mediaType: 'image/png',
            bytes: 5,
            width: 1,
            height: 1,
            name: 'cat.png',
          },
        },
        { type: 'text', text: ' now' },
      ],
      source: { kind: 'user' },
    }],
  })
  assert.equal(reads, 1)
  assert.equal(runtime.prompts[0].text, 'look [image] now')
  assert.deepEqual(runtime.prompts[0].parts, [
    { type: 'text', text: 'look ' },
    { type: 'image', data: 'aW1hZ2U=', mediaType: 'image/png', name: 'cat.png' },
    { type: 'text', text: ' now' },
  ])
})

test('forwards workspace instruction context once and then only new context', async () => {
  const runtime = new ScriptedRuntime()
  const adapter = createAdapter(runtime)
  const context = (id, text) => ({
    id,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'agent-instructions', form: 'instructions', changes: [] },
  })
  const first = userMessage('first')
  const second = userMessage('second')
  const third = userMessage('third')
  const ctx1 = context('ctx-1', '<system-reminder>AGENTS: follow rules</system-reminder>')
  const ctx2 = context('ctx-2', '<system-reminder>Updated instructions</system-reminder>')

  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-context',
    messages: [ctx1, first],
  })
  assert.equal(
    runtime.prompts[0].text,
    '<system-reminder>AGENTS: follow rules</system-reminder>\n\nfirst',
  )
  assert.equal(runtime.prompts[0].parts, undefined)

  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-context',
    messages: [ctx1, first, second],
  })
  assert.equal(runtime.prompts[1].text, 'second')

  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-context',
    messages: [ctx1, first, second, ctx2, third],
  })
  assert.equal(
    runtime.prompts[2].text,
    '<system-reminder>Updated instructions</system-reminder>\n\nthird',
  )
})

test('keeps instruction context pending when a prompt errors before agent activity', async () => {
  const runtime = new ScriptedRuntime()
  const adapter = createAdapter(runtime)
  const context = {
    id: 'ctx-retry',
    role: 'user',
    content: [{ type: 'text', text: '<system-reminder>Retry rules</system-reminder>' }],
    source: { kind: 'agent-instructions', form: 'instructions', changes: [] },
  }
  const first = userMessage('first')
  const second = userMessage('second')
  const third = userMessage('third')
  runtime.script = [{ type: 'error', code: 'PROTOCOL_ERROR', message: 'connection closed before delivery' }]

  const firstChunks = await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-context-retry',
    messages: [context, first],
  })
  assert.equal(firstChunks.at(-1)?.type, 'finish')
  assert.equal(firstChunks.at(-1)?.reason.kind, 'error')

  runtime.script = [{ type: 'text/delta', text: 'recovered' }]
  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-context-retry',
    messages: [context, first, second],
  })
  assert.equal(runtime.prompts[1].text, '<system-reminder>Retry rules</system-reminder>\n\nsecond')

  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-context-retry',
    messages: [context, first, second, third],
  })
  assert.equal(runtime.prompts[2].text, 'third')
})

test('forwards only DSH user-global instructions and leaves project instructions to the external agent', async () => {
  const runtime = new ScriptedRuntime()
  const adapter = createAdapter(runtime)
  const mixedText = [
    '<system-reminder>',
    'The following workspace instructions may be relevant to your work.',
    '',
    'Instructions from: ~/.dsh/AGENTS.md',
    '',
    'GLOBAL-RULE',
    '',
    'Instructions from: AGENTS.md',
    '',
    'PROJECT-RULE',
    '</system-reminder>',
  ].join('\n')
  const context = {
    id: 'ctx-mixed-scopes',
    role: 'user',
    content: [{ type: 'text', text: mixedText }],
    source: {
      kind: 'agent-instructions',
      form: 'instructions',
      changes: [
        { action: 'set', scope: 'user-global\u0000AGENTS.md', path: '~/.dsh/AGENTS.md' },
        { action: 'set', scope: '.\u0000AGENTS.md', path: 'AGENTS.md' },
      ],
    },
  }
  const first = userMessage('first')
  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-global-only',
    messages: [context, first],
  })
  assert.match(runtime.prompts[0].text, /GLOBAL-RULE/)
  assert.doesNotMatch(runtime.prompts[0].text, /PROJECT-RULE/)
  assert.doesNotMatch(runtime.prompts[0].text, /Instructions from: AGENTS\.md/)

  const projectUpdate = {
    id: 'ctx-project-update',
    role: 'user',
    content: [{
      type: 'text',
      text: '<system-reminder>\nUpdated instructions from: AGENTS.md\n\nPROJECT-UPDATE\n</system-reminder>',
    }],
    source: {
      kind: 'agent-instructions',
      form: 'instructions',
      changes: [{ action: 'replace', scope: '.\u0000AGENTS.md', path: 'AGENTS.md' }],
    },
  }
  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-global-only',
    messages: [context, first, projectUpdate, userMessage('second')],
  })
  assert.equal(runtime.prompts[1].text, 'second')
})

test('publishes per-provider model catalogs and switches modes and models', async () => {
  const runtime = new ScriptedRuntime()
  const adapter = createAdapter(runtime)

  assert.equal(adapter.providerInfo('scripted-build').name, 'Scripted Build')
  assert.equal(adapter.providerInfo('scripted-plan').name, 'Scripted Plan')
  assert.deepEqual(
    (await adapter.listModels('scripted-build')).map((model) => model.id),
    ['model-a', 'model-b'],
  )
  const resolved = await adapter.resolveModel('scripted-plan', 'model-b')
  assert.equal(resolved.name, 'Model B')
  assert.deepEqual(resolved.context, { contextWindow: 1_000_000 })

  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-3',
    messages: [userMessage('build something')],
  })
  await collect(adapter, {
    provider: 'scripted-plan',
    model: 'model-b',
    sessionId: 'dsh-3',
    messages: [userMessage('plan something')],
  })
  assert.equal(runtime.created.length, 1)
  assert.deepEqual(runtime.modeChanges, [{ sessionId: 'rt-1', modeId: 'plan' }])
  assert.deepEqual(runtime.modelChanges, [{ sessionId: 'rt-1', modelId: 'model-b' }])
})

test('a null runtimeModelId keeps the runtime current model', async () => {
  const runtime = new ScriptedRuntime()
  const adapter = new AgentRuntimeLlmAdapter({
    runtime,
    routes: [{
      provider: 'scripted-current',
      displayName: 'Scripted Current',
      mode: 'build',
      models: [{ id: 'current', name: 'Current', runtimeModelId: null }],
    }],
    resolveCwd: () => '/workspace/project',
  })

  await collect(adapter, {
    provider: 'scripted-current',
    model: 'current',
    sessionId: 'dsh-current',
    messages: [userMessage('hello')],
  })
  assert.deepEqual(runtime.created[0].options, {
    cwd: '/workspace/project',
    mode: 'build',
  })
})

test('resolves a context window for model-switch compaction', async () => {
  const runtime = new ScriptedRuntime()
  const adapter = new AgentRuntimeLlmAdapter({
    runtime,
    contextWindow: 64000,
    routes: [{
      provider: 'scripted-context',
      displayName: 'Scripted Context',
      mode: 'build',
      models: [
        { id: 'inherited', name: 'Inherited' },
        {
          id: 'explicit',
          name: 'Explicit',
          contextWindow: 200000,
          reasoning: {
            efforts: [
              { id: 'low', name: 'Low' },
              { id: 'high', name: 'High' },
            ],
            defaultEffort: 'low',
          },
        },
      ],
    }],
    resolveCwd: () => '/workspace/project',
  })

  assert.deepEqual((await adapter.resolveModel('scripted-context', 'inherited')).context, {
    contextWindow: 64000,
  })
  assert.deepEqual((await adapter.resolveModel('scripted-context', 'explicit')).context, {
    contextWindow: 200000,
  })
  assert.deepEqual((await adapter.resolveModel('scripted-context', 'explicit')).reasoning, {
    efforts: [
      { id: 'low', name: 'Low' },
      { id: 'high', name: 'High' },
    ],
    defaultEffort: 'low',
  })
})

test('forwards reasoning effort to the runtime', async () => {
  const runtime = new ScriptedRuntime()
  const adapter = createAdapter(runtime)

  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    reasoningEffort: 'high',
    sessionId: 'dsh-effort',
    messages: [userMessage('first')],
  })
  assert.equal(runtime.created[0].options.reasoningEffort, 'high')

  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    reasoningEffort: 'low',
    sessionId: 'dsh-effort',
    messages: [userMessage('second')],
  })
  assert.deepEqual(runtime.modelChanges, [{
    sessionId: 'rt-1',
    modelId: 'model-a',
    reasoningEffort: 'low',
  }])
})

test('prepareModels can lazily replace a route catalog', async () => {
  const runtime = new ScriptedRuntime()
  let calls = 0
  const adapter = createAdapter(runtime, {
    prepareModels: async (provider) => {
      calls += 1
      return [{ id: 'discovered', name: `Discovered for ${provider}` }]
    },
  })

  assert.deepEqual(
    (await adapter.listModels('scripted-build')).map((model) => model.id),
    ['discovered'],
  )
  assert.equal(calls, 1)
  await adapter.listModels('scripted-build')
  assert.equal(calls, 1)
})

test('bridges permission requests to the configured handler', async () => {
  const runtime = new ScriptedRuntime()
  runtime.script = [
    {
      type: 'permission/request',
      options: allowDenyOptions,
      toolCall: { toolCallId: 'tool-1', title: 'Write a file' },
    },
    { type: 'text/delta', text: 'after permission' },
  ]
  let permissionContext
  const adapter = createAdapter(runtime, {
    resolvePermission: async (event, context) => {
      assert.equal(event.options[0].id, 'allow')
      permissionContext = context
      return 'allow'
    },
  })

  const chunks = await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-4',
    messages: [userMessage('ask permission')],
  })

  assert.deepEqual(runtime.permissionResponses, ['allow'])
  assert.equal(permissionContext.dshSessionId, 'dsh-4')
  assert.equal(permissionContext.runtimeSessionId, 'rt-1')
  assert.ok(permissionContext.signal instanceof AbortSignal)
  assert.ok(chunks.some((chunk) => chunk.type === 'text-delta' && chunk.text === 'after permission'))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
})

test('fails closed when no permission handler is configured', async () => {
  const runtime = new ScriptedRuntime()
  runtime.script = [
    { type: 'permission/request', options: allowDenyOptions },
    { type: 'text/delta', text: 'done' },
  ]
  const adapter = createAdapter(runtime)

  const chunks = await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-5',
    messages: [userMessage('ask permission')],
  })

  assert.deepEqual(runtime.permissionResponses, ['deny'])
  assert.equal(chunks.at(-1).reason.kind, 'stop')
})

test('fails closed when a permission request offers no reject option', async () => {
  const runtime = new ScriptedRuntime()
  runtime.script = [
    {
      type: 'permission/request',
      options: [
        { id: 'always', name: 'Allow always', kind: 'allow_always' },
        { id: 'once', name: 'Allow once', kind: 'allow_once' },
      ],
    },
    { type: 'text/delta', text: 'should not run' },
  ]
  const adapter = createAdapter(runtime)

  const chunks = await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-5-no-reject',
    messages: [userMessage('ask permission without reject options')],
  })

  assert.deepEqual(runtime.permissionResponses, [])
  assert.equal(chunks.at(-1)?.type, 'finish')
  assert.equal(chunks.at(-1)?.reason.kind, 'aborted')
  assert.equal(chunks.at(-1)?.reason.failure.code, 'RUNTIME_PERMISSION_UNAVAILABLE')
})

test('rejects auxiliary DSH requests and unsupported models before creating a session', async () => {
  const runtime = new ScriptedRuntime()
  const adapter = createAdapter(runtime)

  await assert.rejects(
    async () => {
      for await (const chunk of adapter.stream({
        provider: 'scripted-build',
        model: 'model-a',
        sessionId: 'dsh-6',
        purpose: 'title',
        messages: [userMessage('title this')],
      })) void chunk
    },
    (error) => error instanceof LlmError && error.code === 'RUNTIME_AUXILIARY_CALL',
  )
  await assert.rejects(
    async () => {
      for await (const chunk of adapter.stream({
        provider: 'scripted-build',
        model: 'missing',
        sessionId: 'dsh-6',
        messages: [userMessage('hello')],
      })) void chunk
    },
    (error) => error instanceof LlmError && error.code === 'RUNTIME_UNKNOWN_MODEL',
  )
  assert.equal(runtime.created.length, 0)
})

test('closes runtime sessions on dispose', async () => {
  const runtime = new ScriptedRuntime()
  const adapter = createAdapter(runtime)
  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-7',
    messages: [userMessage('hello')],
  })
  await adapter.dispose()
  assert.deepEqual(runtime.closed, ['rt-1'])
})

test('stores and resumes DSH session bindings across adapter instances', async () => {
  const saved = new Map()
  const sessionBindings = {
    load: (id) => saved.get(id),
    save: (id, binding) => { saved.set(id, binding) },
    remove: (id) => { saved.delete(id) },
  }
  const runtime1 = new ScriptedRuntime()
  const adapter1 = createAdapter(runtime1, {
    sessionBindings,
    sessionFingerprint: 'fp-1',
  })
  await collect(adapter1, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-binding',
    messages: [userMessage('first')],
  })
  assert.deepEqual(saved.get('dsh-binding'), {
    runtimeId: 'scripted',
    runtimeSessionId: 'rt-1',
    cwd: '/workspace/project',
    fingerprint: 'fp-1',
  })

  const runtime2 = new ScriptedRuntime()
  const adapter2 = createAdapter(runtime2, {
    sessionBindings,
    sessionFingerprint: 'fp-1',
  })
  await collect(adapter2, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-binding',
    messages: [userMessage('second')],
  })
  assert.equal(runtime2.created.length, 0)
  assert.deepEqual(runtime2.resumed, [{
    sessionId: 'rt-1',
    options: { cwd: '/workspace/project' },
  }])
  assert.deepEqual(runtime2.prompts.map((prompt) => prompt.text), ['second'])
})

test('persists forwarded instruction ids so a resumed adapter does not replay context', async () => {
  const saved = new Map()
  const sessionBindings = {
    load: (id) => saved.get(id),
    save: (id, binding) => { saved.set(id, binding) },
    remove: (id) => { saved.delete(id) },
  }
  const context = (id, text) => ({
    id,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'agent-instructions', form: 'instructions', changes: [] },
  })
  const ctx1 = context('ctx-1', '<system-reminder>Rules one</system-reminder>')
  const ctx2 = context('ctx-2', '<system-reminder>Rules two</system-reminder>')
  const first = userMessage('first')
  const second = userMessage('second')
  const third = userMessage('third')

  const runtime1 = new ScriptedRuntime()
  const adapter1 = createAdapter(runtime1, { sessionBindings, sessionFingerprint: 'fp-ctx' })
  await collect(adapter1, {
    provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-ctx-persist',
    messages: [ctx1, first],
  })
  assert.deepEqual(saved.get('dsh-ctx-persist').instructionIds, ['id:ctx-1'])

  const runtime2 = new ScriptedRuntime()
  const adapter2 = createAdapter(runtime2, { sessionBindings, sessionFingerprint: 'fp-ctx' })
  await collect(adapter2, {
    provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-ctx-persist',
    messages: [ctx1, first, second],
  })
  assert.equal(runtime2.created.length, 0)
  assert.deepEqual(runtime2.prompts.map((prompt) => prompt.text), ['second'])

  await collect(adapter2, {
    provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-ctx-persist',
    messages: [ctx1, first, second, ctx2, third],
  })
  assert.deepEqual(runtime2.prompts.map((prompt) => prompt.text), [
    'second',
    '<system-reminder>Rules two</system-reminder>\n\nthird',
  ])
  assert.deepEqual(saved.get('dsh-ctx-persist').instructionIds, ['id:ctx-1', 'id:ctx-2'])
  await adapter1.dispose()
  await adapter2.dispose()
})

test('rejects a concurrent initialization instead of leaking a second runtime session', async () => {
  const runtime = new ScriptedRuntime()
  const original = runtime.createSession.bind(runtime)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  runtime.createSession = async (options) => {
    await gate
    return original(options)
  }
  const adapter = createAdapter(runtime)
  const options = {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-concurrent',
    messages: [userMessage('first')],
  }
  const first = collect(adapter, options)
  await new Promise((resolve) => setTimeout(resolve, 5))
  await assert.rejects(
    () => collect(adapter, { ...options, messages: [userMessage('second')] }),
    (error) => error.code === 'RUNTIME_SESSION_BUSY',
  )
  release()
  await first
  assert.equal(runtime.created.length, 1)
  assert.equal(runtime.prompts.length, 1)
  await adapter.dispose()
})

test('release during initialization aborts creation, closes the runtime session and leaves no entry', async () => {
  const saved = new Map()
  const sessionBindings = {
    load: (id) => saved.get(id),
    save: (id, binding) => { saved.set(id, binding) },
    remove: (id) => { saved.delete(id) },
  }
  const runtime = new ScriptedRuntime()
  const original = runtime.createSession.bind(runtime)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  runtime.createSession = async (options) => {
    await gate
    return original(options)
  }
  const servers = [{ type: 'http', name: 'dsh', url: 'http://127.0.0.1:1/mcp/first' }]
  let resolutions = 0
  const adapter = createAdapter(runtime, {
    sessionBindings,
    sessionFingerprint: 'fp-release',
    resolveMcpServers: async () => {
      resolutions += 1
      return servers
    },
  })
  const pending = collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-release',
    messages: [userMessage('first')],
  }).then(
    () => undefined,
    (error) => error,
  )
  await new Promise((resolve) => setTimeout(resolve, 5))
  const releasing = adapter.releaseSession('dsh-release')
  release()
  await releasing
  const error = await pending
  assert.equal(error?.code, 'RUNTIME_SESSION_RELEASED')
  assert.deepEqual(runtime.closed, ['rt-1'])
  assert.equal(saved.has('dsh-release'), false)
  assert.equal(resolutions, 1)

  runtime.createSession = original
  servers[0] = { type: 'http', name: 'dsh', url: 'http://127.0.0.1:1/mcp/second' }
  runtime.script = [{ type: 'text/delta', text: 'after release' }]
  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-release',
    messages: [userMessage('again')],
  })
  assert.equal(resolutions, 2)
  assert.equal(runtime.created.length, 2)
  assert.deepEqual(runtime.created[1].options.mcpServers, servers)
  await adapter.dispose()
})

test('reports bridge startup failures and lets the next call retry with a fresh bridge', async () => {
  const runtime = new ScriptedRuntime()
  let calls = 0
  const adapter = createAdapter(runtime, {
    resolveMcpServers: async () => {
      calls += 1
      if (calls === 1) throw new Error('bridge port bind failed')
      return [{ type: 'http', name: 'dsh', url: 'http://127.0.0.1:1/mcp/retry' }]
    },
  })
  await assert.rejects(
    () => collect(adapter, {
      provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-bridge-fail',
      messages: [userMessage('first')],
    }),
    (error) => error.code === 'RUNTIME_TOOL_BRIDGE_UNAVAILABLE',
  )
  await collect(adapter, {
    provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-bridge-fail',
    messages: [userMessage('second')],
  })
  assert.equal(calls, 2)
  assert.equal(runtime.created.length, 1)
  assert.deepEqual(runtime.created[0].options.mcpServers, [
    { type: 'http', name: 'dsh', url: 'http://127.0.0.1:1/mcp/retry' },
  ])
  await adapter.dispose()
})

test('maps runtime error codes into the RUNTIME_* family', async () => {
  const runtime = new ScriptedRuntime()
  runtime.selectModel = async () => {
    throw Object.assign(new Error('capability missing'), { code: 'CAPABILITY_UNSUPPORTED' })
  }
  const adapter = createAdapter(runtime)
  await collect(adapter, {
    provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-error-code',
    messages: [userMessage('first')],
  })
  await assert.rejects(
    () => collect(adapter, {
      provider: 'scripted-build', model: 'model-b', sessionId: 'dsh-error-code',
      messages: [userMessage('second')],
    }),
    (error) => error.code === 'RUNTIME_CAPABILITY_UNSUPPORTED',
  )
  await adapter.dispose()
})

test('fails closed instead of choosing a persistent reject for a one-time denial', async () => {
  const runtime = new ScriptedRuntime()
  runtime.script = [
    {
      type: 'permission/request',
      options: [
        { id: 'allow-always', name: 'Allow always', kind: 'allow_always' },
        { id: 'deny-always', name: 'Deny always', kind: 'reject_always' },
      ],
    },
    { type: 'text/delta', text: 'should not run' },
  ]
  const adapter = createAdapter(runtime)
  const chunks = await collect(adapter, {
    provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-reject-always',
    messages: [userMessage('ask permission')],
  })
  assert.deepEqual(runtime.permissionResponses, [])
  assert.equal(chunks.at(-1)?.reason.kind, 'aborted')
  assert.equal(chunks.at(-1)?.reason.failure.code, 'RUNTIME_PERMISSION_UNAVAILABLE')
  await adapter.dispose()
})

test('uses a sole reject_always option only when it is the entire offered set', async () => {
  const runtime = new ScriptedRuntime()
  runtime.script = [
    {
      type: 'permission/request',
      options: [{ id: 'only-deny', name: 'Deny always', kind: 'reject_always' }],
    },
    { type: 'text/delta', text: 'after single deny' },
  ]
  const adapter = createAdapter(runtime)
  const chunks = await collect(adapter, {
    provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-sole-reject-always',
    messages: [userMessage('ask permission')],
  })
  assert.deepEqual(runtime.permissionResponses, ['only-deny'])
  assert.equal(chunks.at(-1)?.reason.kind, 'stop')
  await adapter.dispose()
})

test('passes session-scoped MCP servers to createSession and resumeSession', async () => {
  const saved = new Map()
  const sessionBindings = {
    load: (id) => saved.get(id),
    save: (id, binding) => { saved.set(id, binding) },
    remove: (id) => { saved.delete(id) },
  }
  const servers = [{
    type: 'http',
    name: 'dsh',
    url: 'http://127.0.0.1:4321/mcp/probe-token',
  }]
  const resolvedFor = []
  const runtime1 = new ScriptedRuntime()
  const adapter1 = createAdapter(runtime1, {
    sessionBindings,
    sessionFingerprint: 'fp-mcp',
    resolveMcpServers: async (dshSessionId) => {
      resolvedFor.push(`one:${dshSessionId}`)
      return servers
    },
  })
  await collect(adapter1, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-mcp-bridge',
    messages: [userMessage('first')],
  })
  assert.deepEqual(runtime1.created[0].options.mcpServers, servers)

  const runtime2 = new ScriptedRuntime()
  const adapter2 = createAdapter(runtime2, {
    sessionBindings,
    sessionFingerprint: 'fp-mcp',
    resolveMcpServers: async (dshSessionId) => {
      resolvedFor.push(`two:${dshSessionId}`)
      return servers
    },
  })
  await collect(adapter2, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-mcp-bridge',
    messages: [userMessage('second')],
  })
  assert.equal(runtime2.created.length, 0)
  assert.deepEqual(runtime2.resumed[0]?.options, {
    cwd: '/workspace/project',
    mcpServers: servers,
  })
  assert.deepEqual(resolvedFor, ['one:dsh-mcp-bridge', 'two:dsh-mcp-bridge'])
})

test('does not persist bindings for runtimes without resume support', async () => {
  const saved = new Map()
  const runtime = new ScriptedRuntime()
  runtime.descriptor.capabilities = ['session']
  const adapter = createAdapter(runtime, {
    sessionBindings: {
      load: (id) => saved.get(id),
      save: (id, binding) => { saved.set(id, binding) },
    },
    sessionFingerprint: 'fp-1',
  })
  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-no-resume',
    messages: [userMessage('hello')],
  })
  assert.equal(runtime.created.length, 1)
  assert.equal(saved.size, 0)
})

test('keeps the saved binding after a retryable resume failure', async () => {
  const binding = {
    runtimeId: 'scripted',
    runtimeSessionId: 'rt-old',
    cwd: '/workspace/project',
    fingerprint: 'fp-1',
  }
  const saved = new Map([['dsh-retry', binding]])
  const runtime = new ScriptedRuntime()
  runtime.resumeError = new Error('transient connection failure')
  const adapter = createAdapter(runtime, {
    sessionBindings: {
      load: (id) => saved.get(id),
      save: (id, value) => { saved.set(id, value) },
      remove: (id) => { saved.delete(id) },
    },
    sessionFingerprint: 'fp-1',
  })
  await assert.rejects(
    () => collect(adapter, {
      provider: 'scripted-build',
      model: 'model-a',
      sessionId: 'dsh-retry',
      messages: [userMessage('hello')],
    }),
    (error) => error instanceof LlmError
      && error.code === 'RUNTIME_RESUME_FAILED'
      && /kept for retry/.test(error.message),
  )
  assert.deepEqual(saved.get('dsh-retry'), binding)
  assert.equal(runtime.created.length, 0)

  runtime.resumeError = undefined
  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-retry',
    messages: [userMessage('retry')],
  })
  assert.equal(runtime.created.length, 0)
  assert.equal(runtime.resumed[0]?.sessionId, 'rt-old')
})

test('clears a definitively dead binding and creates a new session on the next turn', async () => {
  const binding = {
    runtimeId: 'scripted',
    runtimeSessionId: 'rt-dead',
    cwd: '/workspace/project',
    fingerprint: 'fp-1',
  }
  const saved = new Map([['dsh-dead', binding]])
  const runtime = new ScriptedRuntime()
  runtime.resumeError = Object.assign(new Error('session missing'), { code: 'SESSION_NOT_FOUND' })
  const adapter = createAdapter(runtime, {
    sessionBindings: {
      load: (id) => saved.get(id),
      save: (id, value) => { saved.set(id, value) },
      remove: (id) => { saved.delete(id) },
    },
    sessionFingerprint: 'fp-1',
  })
  await assert.rejects(
    () => collect(adapter, {
      provider: 'scripted-build',
      model: 'model-a',
      sessionId: 'dsh-dead',
      messages: [userMessage('hello')],
    }),
    (error) => error instanceof LlmError
      && error.code === 'RUNTIME_RESUME_FAILED'
      && /cleared/.test(error.message),
  )
  assert.equal(saved.has('dsh-dead'), false)
  assert.equal(runtime.created.length, 0)

  runtime.resumeError = undefined
  await collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-dead',
    messages: [userMessage('start again')],
  })
  assert.equal(runtime.created.length, 1)
  assert.deepEqual(saved.get('dsh-dead'), {
    runtimeId: 'scripted',
    runtimeSessionId: 'rt-1',
    cwd: '/workspace/project',
    fingerprint: 'fp-1',
  })
})

test('clears a binding when session/list confirms the saved external session is missing', async () => {
  const binding = {
    runtimeId: 'scripted',
    runtimeSessionId: 'rt-missing',
    cwd: '/workspace/project',
    fingerprint: 'fp-list',
  }
  const saved = new Map([['dsh-list-missing', binding]])
  const runtime = new ScriptedRuntime()
  runtime.resumeError = new Error('transient transport failure')
  let listOptions
  runtime.listSessions = async (options) => {
    listOptions = options
    return []
  }
  const adapter = createAdapter(runtime, {
    sessionBindings: {
      load: (id) => saved.get(id),
      save: (id, value) => { saved.set(id, value) },
      remove: (id) => { saved.delete(id) },
    },
    sessionFingerprint: 'fp-list',
  })
  await assert.rejects(
    () => collect(adapter, {
      provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-list-missing',
      messages: [userMessage('first')],
    }),
    (error) => error instanceof LlmError
      && error.code === 'RUNTIME_RESUME_FAILED'
      && /cleared/.test(error.message),
  )
  assert.equal(listOptions.cwd, '/workspace/project')
  assert.ok(listOptions.signal instanceof AbortSignal)
  assert.equal(saved.has('dsh-list-missing'), false)
  runtime.resumeError = undefined
  await collect(adapter, {
    provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-list-missing',
    messages: [userMessage('start again')],
  })
  assert.equal(runtime.created.length, 1)
  assert.equal(saved.get('dsh-list-missing')?.runtimeSessionId, 'rt-1')
  await adapter.dispose()
})

test('keeps a binding when session/list still lists it or lookup fails', async () => {
  const binding = {
    runtimeId: 'scripted',
    runtimeSessionId: 'rt-still-there',
    cwd: '/workspace/project',
    fingerprint: 'fp-list-keep',
  }
  const saved = new Map([['dsh-list-keep', binding]])
  const runtime = new ScriptedRuntime()
  runtime.resumeError = new Error('transient transport failure')
  const adapter = createAdapter(runtime, {
    sessionBindings: {
      load: (id) => saved.get(id),
      save: (id, value) => { saved.set(id, value) },
      remove: (id) => { saved.delete(id) },
    },
    sessionFingerprint: 'fp-list-keep',
  })
  runtime.listSessions = async () => [{ id: 'rt-still-there', cwd: '/workspace/project' }]
  await assert.rejects(
    () => collect(adapter, {
      provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-list-keep',
      messages: [userMessage('first')],
    }),
    /kept for retry/,
  )
  assert.equal(saved.has('dsh-list-keep'), true)
  runtime.listSessions = async () => { throw new Error('session/list unavailable') }
  await assert.rejects(
    () => collect(adapter, {
      provider: 'scripted-build', model: 'model-a', sessionId: 'dsh-list-keep',
      messages: [userMessage('second')],
    }),
    /kept for retry/,
  )
  assert.equal(saved.has('dsh-list-keep'), true)
  await adapter.dispose()
})

test('release during resume or list reconciliation consistently reports RUNTIME_SESSION_RELEASED', async () => {
  for (const stage of ['resume', 'list']) {
    const binding = {
      runtimeId: 'scripted',
      runtimeSessionId: 'rt-cancel-stage',
      cwd: '/workspace/project',
      fingerprint: 'fp-cancel-stage',
    }
    const saved = new Map([['dsh-cancel-stage', binding]])
    const runtime = new ScriptedRuntime()
    let enteredResolve
    let releaseGate
    const entered = new Promise((resolve) => { enteredResolve = resolve })
    const gate = new Promise((resolve) => { releaseGate = resolve })
    if (stage === 'resume') {
      runtime.resumeSession = async () => {
        enteredResolve()
        await gate
        return {
          id: 'rt-cancel-stage',
          runtimeId: 'scripted',
          cwd: '/workspace/project',
          status: 'ready',
          mode: 'build',
          model: 'model-a',
        }
      }
    } else {
      runtime.resumeError = new Error('transient resume failure')
      runtime.listSessions = async () => {
        enteredResolve()
        await gate
        return []
      }
    }
    const adapter = createAdapter(runtime, {
      sessionBindings: {
        load: (id) => saved.get(id),
        save: (id, value) => { saved.set(id, value) },
        remove: (id) => { saved.delete(id) },
      },
      sessionFingerprint: 'fp-cancel-stage',
    })
    const pending = collect(adapter, {
      provider: 'scripted-build',
      model: 'model-a',
      sessionId: 'dsh-cancel-stage',
      messages: [userMessage(stage)],
    }).then(() => undefined, (error) => error)
    await entered
    const releasing = adapter.releaseSession('dsh-cancel-stage')
    releaseGate()
    await releasing
    const error = await pending
    assert.equal(error?.code, 'RUNTIME_SESSION_RELEASED', `${stage} cancel code`)
    await adapter.dispose()
  }
})

test('releaseSession bounds a stuck initialization wait and late completion cleans its session', async () => {
  const runtime = new ScriptedRuntime()
  const original = runtime.createSession.bind(runtime)
  let releaseCreate
  const gate = new Promise((resolve) => { releaseCreate = resolve })
  runtime.createSession = async (options) => {
    await gate
    return original(options)
  }
  const adapter = createAdapter(runtime, { initializationStopTimeoutMs: 20 })
  const pending = collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-stuck-release',
    messages: [userMessage('first')],
  }).then(() => undefined, (error) => error)
  await new Promise((resolve) => setTimeout(resolve, 5))
  const started = Date.now()
  await adapter.releaseSession('dsh-stuck-release')
  assert.ok(Date.now() - started < 500, 'releaseSession must return within its bounded wait')
  releaseCreate()
  const error = await pending
  assert.equal(error?.code, 'RUNTIME_SESSION_RELEASED')
  assert.deepEqual(runtime.closed, ['rt-1'])
  await adapter.dispose()
})

test('dispose bounds a stuck initialization wait and late completion cleans its session', async () => {
  const runtime = new ScriptedRuntime()
  const original = runtime.createSession.bind(runtime)
  let releaseCreate
  const gate = new Promise((resolve) => { releaseCreate = resolve })
  runtime.createSession = async (options) => {
    await gate
    return original(options)
  }
  const adapter = createAdapter(runtime, { initializationStopTimeoutMs: 20 })
  const pending = collect(adapter, {
    provider: 'scripted-build',
    model: 'model-a',
    sessionId: 'dsh-stuck-dispose',
    messages: [userMessage('first')],
  }).then(() => undefined, (error) => error)
  await new Promise((resolve) => setTimeout(resolve, 5))
  const started = Date.now()
  await adapter.dispose()
  assert.ok(Date.now() - started < 500, 'dispose must return within its bounded wait')
  releaseCreate()
  const error = await pending
  assert.equal(error?.code, 'RUNTIME_SESSION_RELEASED')
  assert.deepEqual(runtime.closed, ['rt-1'])
})
