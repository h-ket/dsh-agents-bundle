import test from 'node:test'
import assert from 'node:assert/strict'
import { Context, Service } from '@deepseek-ai/cordis'
import { LlmAdapter, LlmRuntime } from '@deepseek-ai/dsh-llm'
import AgentRuntimeRegistry from 'dsh-agent-runtime'
import AgentCatalog from '../dist/index.js'

class FakeAgents extends Service {
  constructor(ctx) {
    super(ctx, 'agents')
    this.live = new Map()
  }

  get(id) {
    return this.live.get(id)
  }
}

class FakeConnection extends Service {
  constructor(ctx) {
    super(ctx, 'connection')
    this.channels = new Map()
    this.rpc = {
      handle: (channel, handler) => {
        this.channels.set(channel, handler)
        return async () => {
          this.channels.delete(channel)
        }
      },
    }
  }
}

class FakeWebServer extends Service {
  constructor(ctx) {
    super(ctx, 'webServer')
  }
}

class FakeConfigEditor extends Service {
  constructor(ctx) {
    super(ctx, 'configEditor')
    this.current = { customAgents: [] }
    this.edits = []
  }

  async edit(entry, change) {
    const next = change(this.current)
    this.edits.push({ entry, next })
    this.current = next
  }
}

class SentinelAdapter extends LlmAdapter {
  providerInfo(provider) {
    return { id: provider, name: 'Native Sentinel' }
  }

  async *stream() {
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

function customAgent(overrides = {}) {
  return {
    id: 'custom-1',
    name: 'Custom One',
    protocol: 'acp',
    launch: { command: 'custom-agent', args: ['acp'] },
    modes: [{ id: 'default', label: 'Default', providerId: 'custom-1-default' }],
    discoverModels: false,
    ...overrides,
  }
}

async function setup(config) {
  const ctx = new Context()
  const llmFiber = await ctx.plugin(LlmRuntime)
  const agentsFiber = await ctx.plugin(FakeAgents)
  const registryFiber = await ctx.plugin(AgentRuntimeRegistry)
  const webServerFiber = await ctx.plugin(FakeWebServer)
  const connectionFiber = await ctx.plugin(FakeConnection)
  const configEditorFiber = await ctx.plugin(FakeConfigEditor)
  const unregisterSentinel = ctx.llm.registerAdapter(['native'], new SentinelAdapter())
  const catalogFiber = await ctx.plugin(AgentCatalog, config)
  await ctx.agentCatalog.idle()
  return {
    ctx,
    catalogFiber,
    async dispose() {
      await catalogFiber.dispose()
      unregisterSentinel()
      await configEditorFiber.dispose()
      await connectionFiber.dispose()
      await webServerFiber.dispose()
      await registryFiber.dispose()
      await agentsFiber.dispose()
      await llmFiber.dispose()
    },
  }
}

test('activates configured custom agents as runtimes and provider routes', async () => {
  const env = await setup({ customAgents: [customAgent()] })
  try {
    const agents = await env.ctx.agentCatalog.list()
    assert.equal(agents.length, 1)
    assert.equal(agents[0].id, 'custom-1')
    assert.equal(agents[0].editable, true)
    assert.equal(agents[0].error, undefined)
    assert.deepEqual(agents[0].providerIds, ['custom-1-default'])
    assert.equal(env.ctx.agentRuntimes.require('custom-1').descriptor.displayName, 'Custom One')
    assert.deepEqual(env.ctx.agentRuntimes.require('custom-1').descriptor.capabilities, [
      'session',
      'modelCatalog',
      'approvalBridge',
    ])
    assert.deepEqual(env.ctx.llm.listProviders().map((provider) => provider.id), [
      'native',
      'custom-1-default',
    ])
    assert.equal(env.ctx.llm.listProviders()[1].name, 'Custom One · Default')
    assert.deepEqual(
      (await env.ctx.llm.listModels('custom-1-default')).map((model) => model.id),
      ['__custom_1_current__'],
    )
  } finally {
    await env.dispose()
  }
})

test('exposes an owner-only browser RPC channel', async () => {
  const env = await setup({ customAgents: [customAgent()] })
  try {
    const handler = env.ctx.connection.channels.get('/dsh-agents')
    assert.equal(typeof handler, 'function')
    const signal = new AbortController().signal
    const listed = await handler('list', {}, signal, { principal: { kind: 'owner' } })
    assert.equal(listed.ok, true)
    assert.equal(listed.value.agents[0].id, 'custom-1')

    const refused = await handler('list', {}, signal, { principal: { kind: 'guest' } })
    assert.equal(refused.ok, false)
    assert.equal(refused.error.code, 'permission-denied')

    const unknown = await handler('missing', {}, signal, { principal: { kind: 'owner' } })
    assert.equal(unknown.ok, false)
    assert.equal(unknown.error.code, 'unknown-endpoint')
  } finally {
    await env.dispose()
  }
})

test('probe queries the protocol backend and assigns stable provider ids', async () => {
  const env = await setup({})
  try {
    assert.equal(
      (await env.ctx.agentCatalog.list()).length,
      0,
    )
    const disposeBackend = env.ctx.agentCatalog.registerBackend({
      protocol: 'fake',
      async probe() {
        return {
          modes: [
            { id: 'fast', label: 'Fast', acpModeId: 'fast' },
            { id: 'deep', label: 'Deep', description: 'More thinking' },
          ],
          models: [],
        }
      },
      async activate() {
        throw new Error('not used')
      },
    })
    const handler = env.ctx.connection.channels.get('/dsh-agents')
    const result = await handler('probe', {
      id: 'probe-agent',
      name: 'Probe Agent',
      protocol: 'fake',
      launch: { command: 'unused' },
      modes: [],
    }, new AbortController().signal, { principal: { kind: 'owner' } })
    assert.equal(result.ok, true)
    assert.deepEqual(result.value.modes.map((mode) => mode.id), ['fast', 'deep'])
    assert.deepEqual(result.value.modes.map((mode) => mode.providerId), [
      'probe-agent-fast',
      'probe-agent-deep',
    ])
    disposeBackend()
  } finally {
    await env.dispose()
  }
})

test('rejects reserved ids and duplicate template registrations', async () => {
  const env = await setup({})
  try {
    assert.throws(
      () => env.ctx.agentCatalog.registerTemplate({
        id: 'dsh-native',
        name: 'Reserved',
        protocol: 'acp',
        launch: { command: 'x' },
        modes: [],
      }),
      /reserved/,
    )
    const dispose = env.ctx.agentCatalog.registerTemplate({
      id: 'template-1',
      name: 'Template',
      protocol: 'acp',
      launch: { command: 'x' },
      modes: [{ id: 'only', label: 'Only', providerId: 'template-1-only' }],
    })
    assert.throws(
      () => env.ctx.agentCatalog.registerTemplate({
        id: 'template-1',
        name: 'Template Again',
        protocol: 'acp',
        launch: { command: 'x' },
        modes: [{ id: 'only', label: 'Only', providerId: 'template-1-only' }],
      }),
      /already registered/,
    )
    dispose()
  } finally {
    await env.dispose()
  }
})

test('saves and removes custom agents through configEditor', async () => {
  const env = await setup({})
  try {
    env.catalogFiber.entry = { id: 'agent-catalog' }
    const signal = new AbortController().signal
    const saved = await env.ctx.agentCatalog.save({
      id: 'custom-save',
      name: 'Saved Agent',
      description: 'Created through the settings RPC',
      protocol: 'acp',
      launch: { command: 'custom-agent', args: ['acp'] },
      modes: [{ id: 'default', label: 'Default', providerId: 'custom-save-default' }],
      discoverModels: false,
    }, signal)
    assert.equal(saved.id, 'custom-save')
    assert.equal(saved.error, undefined)
    assert.equal(env.ctx.agentRuntimes.require('custom-save').descriptor.displayName, 'Saved Agent')
    assert.deepEqual(env.ctx.llm.listProviders().map((provider) => provider.id), [
      'native',
      'custom-save-default',
    ])
    assert.equal(env.ctx.configEditor.edits.length, 1)
    assert.deepEqual(env.ctx.configEditor.current.customAgents.map((agent) => agent.id), ['custom-save'])
    assert.deepEqual(env.ctx.configEditor.current.customAgents[0].launch.args, ['acp'])

    await env.ctx.agentCatalog.remove('custom-save')
    assert.equal(env.ctx.configEditor.edits.length, 2)
    assert.deepEqual(env.ctx.configEditor.current.customAgents, [])
    assert.equal(env.ctx.agentRuntimes.get('custom-save'), undefined)
    assert.deepEqual(env.ctx.llm.listProviders(), [{ id: 'native', name: 'Native Sentinel' }])
  } finally {
    await env.dispose()
  }
})
