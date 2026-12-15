import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { LlmRuntime } from '@deepseek-ai/dsh-llm'
import { MockAgentRuntime } from 'dsh-agent-runtime'
import { AgentRuntimeLlmAdapter } from '../dist/index.js'

test('registers and streams through the real DSH LlmRuntime', async () => {
  const ctx = new Context()
  const llmFiber = await ctx.plugin(LlmRuntime)
  const runtime = new MockAgentRuntime()
  const adapter = new AgentRuntimeLlmAdapter({
    runtime,
    routes: [{
      provider: 'mock',
      displayName: 'Mock Agent',
      models: [{ id: 'mock', name: 'Mock' }],
    }],
    resolveCwd: () => process.cwd(),
  })
  const unregister = ctx.llm.registerAdapter(['mock'], adapter)

  assert.deepEqual(ctx.llm.listProviders(), [{ id: 'mock', name: 'Mock Agent' }])
  assert.deepEqual(await ctx.llm.listModels('mock'), [
    { provider: 'mock', id: 'mock', name: 'Mock', inputModalities: ['text'] },
  ])

  const chunks = []
  for await (const chunk of ctx.llm.stream({
    provider: 'mock',
    model: 'mock',
    sessionId: 'dsh-test',
    messages: [{
      id: 'm-1',
      role: 'user',
      content: [{ type: 'text', text: 'hello' }],
      source: { kind: 'user' },
    }],
  })) {
    chunks.push(chunk)
  }

  assert.equal(chunks[0]?.type, 'block-start')
  assert.ok(chunks.some((chunk) => chunk.type === 'text-delta'))
  assert.equal(chunks.at(-1)?.type, 'finish')
  assert.equal(chunks.at(-1)?.reason.kind, 'stop')

  unregister()
  await adapter.dispose()
  await llmFiber.dispose()
})
