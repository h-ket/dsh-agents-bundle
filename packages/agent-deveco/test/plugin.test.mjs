import test from 'node:test'
import assert from 'node:assert/strict'
import { Context, Service } from '@deepseek-ai/cordis'
import { LlmAdapter, LlmRuntime } from '@deepseek-ai/dsh-llm'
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

test('adds four DevEco routes and removes only its own registrations on dispose', async () => {
  const ctx = new Context()
  const llmFiber = await ctx.plugin(LlmRuntime)
  const agentsFiber = await ctx.plugin(FakeAgents)
  const registryFiber = await ctx.plugin(AgentRuntimeRegistry)
  const unregisterSentinel = ctx.llm.registerAdapter(['native'], new SentinelAdapter())
  const devecoFiber = await ctx.plugin(devecoPlugin, { discoverModels: false })

  assert.equal(ctx.agentRuntimes.list().length, 1)
  assert.equal(ctx.agentRuntimes.list()[0].id, 'deveco')
  const descriptor = ctx.agentRuntimes.require('deveco').descriptor
  assert.equal(descriptor.displayName, 'DevEco Code')
  assert.equal(descriptor.protocol, 'acp')
  assert.deepEqual(descriptor.capabilities, [
    'session',
    'modes',
    'modelCatalog',
    'approvalBridge',
  ])

  assert.deepEqual(ctx.llm.listProviders().map((provider) => provider.id), [
    'native',
    'deveco-build',
    'deveco-ask',
    'deveco-goal',
    'deveco-plan',
  ])
  assert.equal(ctx.llm.listProviders()[1].name, 'DevEco Code · Build')
  for (const mode of ['build', 'ask', 'goal', 'plan']) {
    assert.deepEqual(
      (await ctx.llm.listModels(`deveco-${mode}`)).map((model) => model.id),
      ['__deveco_current__'],
    )
  }

  await devecoFiber.dispose()
  assert.equal(ctx.agentRuntimes.get('deveco'), undefined)
  assert.deepEqual(ctx.llm.listProviders(), [{ id: 'native', name: 'Native Sentinel' }])

  unregisterSentinel()
  await registryFiber.dispose()
  await agentsFiber.dispose()
  await llmFiber.dispose()
})

test('accepts deployment overrides without spawning the CLI', async () => {
  const ctx = new Context()
  const llmFiber = await ctx.plugin(LlmRuntime)
  const agentsFiber = await ctx.plugin(FakeAgents)
  const registryFiber = await ctx.plugin(AgentRuntimeRegistry)
  const devecoFiber = await ctx.plugin(devecoPlugin, {
    runtimeId: 'deveco-preview',
    displayName: 'DevEco Code Preview',
    discoverModels: false,
  })

  const descriptor = ctx.agentRuntimes.require('deveco-preview').descriptor
  assert.equal(descriptor.displayName, 'DevEco Code Preview')
  assert.deepEqual(
    ctx.llm.listProviders().map((provider) => provider.id).sort(),
    ['deveco-preview-ask', 'deveco-preview-build', 'deveco-preview-goal', 'deveco-preview-plan'],
  )
  assert.ok(ctx.llm.listProviders().every((provider) =>
    provider.name.startsWith('DevEco Code Preview · ')))

  await devecoFiber.dispose()
  await registryFiber.dispose()
  await agentsFiber.dispose()
  await llmFiber.dispose()
})
