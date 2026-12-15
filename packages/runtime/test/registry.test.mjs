import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import AgentRuntimeRegistry, {
  AgentRuntimeError,
  MockAgentRuntime,
  runtimeTier,
} from '../dist/index.js'

const cwd = process.cwd()

test('registers a Cordis service and lists runtimes', async () => {
  const ctx = new Context()
  const fiber = await ctx.plugin(AgentRuntimeRegistry)
  assert.ok(ctx.agentRuntimes instanceof AgentRuntimeRegistry)

  const runtime = new MockAgentRuntime()
  const unregister = ctx.agentRuntimes.register(runtime)
  assert.deepEqual(ctx.agentRuntimes.list().map((descriptor) => descriptor.id), ['mock'])
  assert.equal(ctx.agentRuntimes.get('mock'), runtime)

  unregister()
  assert.equal(ctx.agentRuntimes.get('mock'), undefined)
  await fiber.dispose()
})

test('disposes registered runtimes when the service fiber unloads', async () => {
  const ctx = new Context()
  const fiber = await ctx.plugin(AgentRuntimeRegistry)
  let disposed = false
  const runtime = new MockAgentRuntime()
  runtime.dispose = async () => { disposed = true }
  ctx.agentRuntimes.register(runtime)

  await fiber.dispose()
  assert.equal(disposed, true)
})

test('streams a basic prompt turn through the runtime contract', async () => {
  const runtime = new MockAgentRuntime()
  const session = await runtime.createSession({ cwd, mode: 'build', model: 'mock-fast' })
  assert.equal(session.status, 'ready')
  assert.equal(session.mode, 'build')

  const events = []
  for await (const event of runtime.prompt(session.id, { text: 'hello DSH' })) {
    events.push(event)
  }

  assert.equal(events[0]?.type, 'turn/start')
  assert.ok(events.some((event) => event.type === 'text/delta'))
  assert.equal(events.at(-1)?.type, 'turn/end')
  assert.equal(events.at(-1)?.stopReason, 'end_turn')

  const resumed = await runtime.resumeSession(session.id)
  assert.equal(resumed.status, 'ready')
})

test('routes a permission request through respondPermission', async () => {
  const runtime = new MockAgentRuntime()
  const session = await runtime.createSession({ cwd })
  const iterator = runtime
    .prompt(session.id, { text: '[permission] modify a file' })
    [Symbol.asyncIterator]()

  const start = await iterator.next()
  assert.equal(start.value.type, 'turn/start')
  const permission = await iterator.next()
  assert.equal(permission.value.type, 'permission/request')
  assert.deepEqual(permission.value.options.map((option) => option.id), ['allow', 'deny'])

  await runtime.respondPermission(session.id, permission.value.requestId, 'allow')

  let next = await iterator.next()
  while (!next.done) {
    assert.notEqual(next.value.type, 'error')
    next = await iterator.next()
  }
  const resumed = await runtime.resumeSession(session.id)
  assert.equal(resumed.status, 'ready')
})

test('registry gates capabilities and validates registrations', async () => {
  const ctx = new Context()
  const fiber = await ctx.plugin(AgentRuntimeRegistry)
  const registry = ctx.agentRuntimes

  const limited = new MockAgentRuntime({ id: 'limited', capabilities: ['session'] })
  registry.register(limited)
  const session = await registry.createSession('limited', { cwd })

  await assert.rejects(
    registry.resumeSession('limited', session.id),
    (error) => error instanceof AgentRuntimeError && error.code === 'CAPABILITY_UNSUPPORTED',
  )
  await assert.rejects(
    registry.setMode('limited', session.id, 'plan'),
    (error) => error instanceof AgentRuntimeError && error.code === 'CAPABILITY_UNSUPPORTED',
  )
  await assert.rejects(
    registry.health('missing'),
    (error) => error instanceof AgentRuntimeError && error.code === 'RUNTIME_NOT_FOUND',
  )
  assert.throws(
    () => registry.register(new MockAgentRuntime({ id: 'limited' })),
    (error) => error instanceof AgentRuntimeError && error.code === 'RUNTIME_ALREADY_REGISTERED',
  )
  assert.throws(
    () => registry.register(new MockAgentRuntime({ id: 'invalid', capabilities: [] })),
    (error) => error instanceof AgentRuntimeError && error.code === 'RUNTIME_INVALID',
  )

  await fiber.dispose()
})

test('derives capability tiers from advertised capabilities', () => {
  assert.equal(
    runtimeTier({
      capabilities: ['session', 'resume', 'approvalBridge', 'toolBridge', 'subagents', 'teams'],
    }),
    'A',
  )
  assert.equal(
    runtimeTier({ capabilities: ['session', 'resume', 'approvalBridge', 'modes'] }),
    'B',
  )
  assert.equal(runtimeTier({ capabilities: ['session'] }), 'C')
})
