import test from 'node:test'
import assert from 'node:assert/strict'
import { Context, Service } from '@deepseek-ai/cordis'
import { LlmAdapter, LlmRuntime } from '@deepseek-ai/dsh-llm'
import AgentCatalog from 'dsh-agent-catalog'
import AgentRuntimeRegistry from 'dsh-agent-runtime'
import * as devecoPlugin from '../dist/index.js'

class FakeAgents extends Service {
  constructor(ctx) {
    super(ctx, 'agents')
    this.live = new Map()
  }

  get(id) {
    return this.live.get(id)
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

async function setup() {
  const ctx = new Context()
  const llmFiber = await ctx.plugin(LlmRuntime)
  const agentsFiber = await ctx.plugin(FakeAgents)
  const registryFiber = await ctx.plugin(AgentRuntimeRegistry)
  const catalogFiber = await ctx.plugin(AgentCatalog)
  const unregisterSentinel = ctx.llm.registerAdapter(['native'], new SentinelAdapter())
  await ctx.agentCatalog.idle()
  return {
    ctx,
    async dispose() {
      unregisterSentinel()
      await catalogFiber.dispose()
      await registryFiber.dispose()
      await agentsFiber.dispose()
      await llmFiber.dispose()
    },
  }
}

test('contributes a DevEco template that activates as four provider routes', async () => {
  const env = await setup()
  try {
    const devecoFiber = await env.ctx.plugin(devecoPlugin, { discoverModels: false })
    await env.ctx.agentCatalog.idle()

    assert.equal(env.ctx.agentRuntimes.list().length, 1)
    assert.equal(env.ctx.agentRuntimes.list()[0].id, 'deveco')
    const descriptor = env.ctx.agentRuntimes.require('deveco').descriptor
    assert.equal(descriptor.displayName, 'DevEco Code')
    assert.equal(descriptor.protocol, 'acp')
    assert.deepEqual(descriptor.capabilities, [
      'session',
      'modes',
      'modelCatalog',
      'approvalBridge',
    ])

    assert.deepEqual(env.ctx.llm.listProviders().map((provider) => provider.id), [
      'native',
      'deveco-plan',
      'deveco-build',
      'deveco-ask',
      'deveco-goal',
    ])
    assert.equal(env.ctx.llm.listProviders()[1].name, 'DevEco Code · Plan')
    for (const mode of ['plan', 'build', 'ask', 'goal']) {
      assert.deepEqual(
        (await env.ctx.llm.listModels(`deveco-${mode}`)).map((model) => model.id),
        ['__deveco_current__'],
      )
    }

    const views = await env.ctx.agentCatalog.list()
    assert.equal(views[0].id, 'deveco')
    assert.equal(views[0].editable, false)
    assert.equal(views[0].error, undefined)
    assert.equal(views[0].defaultModeId, 'plan')
    assert.deepEqual(views[0].modes.map((mode) => mode.id), ['plan', 'build', 'ask', 'goal'])

    await devecoFiber.dispose()
    await env.ctx.agentCatalog.idle()
    assert.equal(env.ctx.agentRuntimes.get('deveco'), undefined)
    assert.deepEqual(env.ctx.llm.listProviders(), [{ id: 'native', name: 'Native Sentinel' }])
  } finally {
    await env.dispose()
  }
})

test('accepts deployment overrides without spawning the CLI', async () => {
  const env = await setup()
  try {
    const devecoFiber = await env.ctx.plugin(devecoPlugin, {
      runtimeId: 'deveco-preview',
      displayName: 'DevEco Code Preview',
      discoverModels: false,
    })
    await env.ctx.agentCatalog.idle()

    const descriptor = env.ctx.agentRuntimes.require('deveco-preview').descriptor
    assert.equal(descriptor.displayName, 'DevEco Code Preview')
    assert.deepEqual(
      env.ctx.llm.listProviders().map((provider) => provider.id).sort(),
      [
        'deveco-preview-ask',
        'deveco-preview-build',
        'deveco-preview-goal',
        'deveco-preview-plan',
        'native',
      ],
    )
    assert.ok(env.ctx.llm.listProviders().every((provider) =>
      provider.id === 'native' || provider.name.startsWith('DevEco Code Preview · ')))
    await devecoFiber.dispose()
    await env.ctx.agentCatalog.idle()
  } finally {
    await env.dispose()
  }
})
