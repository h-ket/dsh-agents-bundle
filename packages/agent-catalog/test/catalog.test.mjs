import test from 'node:test'
import assert from 'node:assert/strict'
import { Context, Service } from '@deepseek-ai/cordis'
import { LlmAdapter, LlmRuntime } from '@deepseek-ai/dsh-llm'
import AgentRuntimeRegistry from 'dsh-agent-runtime'
import AgentCatalog, {
  canResolveDshImage,
  createAcpAgentBackend,
  resolveDshImage,
  resolveDshPermission,
  startDshReadOnlyBridge,
  startDshSkillsBridge,
} from '../dist/index.js'
import { activationFingerprintOf } from '../dist/service.js'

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

class FakeCredentials extends Service {
  constructor(ctx) {
    super(ctx, 'credentials')
    this.values = new Map()
    this.calls = []
  }

  async resolve(ref) {
    this.calls.push(String(ref))
    const value = this.values.get(ref)
    return value === undefined ? undefined : { value, source: 'fake' }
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

test('reads retained DSH image attachments as base64 prompt data', async () => {
  const attachment = { attachmentId: 'sha256:img', mediaType: 'image/jpeg' }
  const calls = []
  const controller = new AbortController()
  const ctx = {
    get(name, required) {
      assert.equal(name, 'attachments')
      assert.equal(required, false)
      return {
        async readImage(ref, signal) {
          calls.push({ ref, signal })
          return { data: Buffer.from('hello'), ref: { mediaType: 'image/png' } }
        },
      }
    },
  }
  const resolved = await resolveDshImage(ctx, attachment, controller.signal)
  assert.equal(resolved.data, 'aGVsbG8=')
  assert.equal(resolved.mediaType, 'image/png')
  assert.deepEqual(calls, [{ ref: attachment, signal: controller.signal }])
})

test('reports a missing DSH attachments service clearly', async () => {
  await assert.rejects(
    () => resolveDshImage({ get: () => undefined }, { attachmentId: 'sha256:img', mediaType: 'image/png' }),
    /attachments service is unavailable/,
  )
})

test('only advertises image resolution when the attachments service can read images', () => {
  assert.equal(canResolveDshImage({ get: () => ({ readImage() {} }) }), true)
  assert.equal(canResolveDshImage({ get: () => ({}) }), false)
  assert.equal(canResolveDshImage({ get: () => undefined }), false)
})

test('maps DSH allowed-once only to an offered allow_once option without callId', async () => {
  const requests = []
  const ctx = {
    agents: { get: () => ({}) },
    get(name) {
      assert.equal(name, 'approval')
      return {
        async request(request) {
          requests.push(request)
          return 'allowed-once'
        },
      }
    },
  }
  const options = [
    { id: 'once', name: 'Allow once', kind: 'allow_once' },
    { id: 'always', name: 'Allow always', kind: 'allow_always' },
    { id: 'deny', name: 'Deny', kind: 'reject_once' },
  ]
  const withName = await resolveDshPermission(ctx, {
    type: 'permission/request',
    sessionId: 's',
    requestId: 'r',
    options,
    toolCall: { toolCallId: 'acp-tool-1', title: 'Write a file', name: 'write_file' },
  }, { dshSessionId: 'dsh-1' })
  assert.equal(withName, 'once')
  assert.equal(requests[0].toolName, 'write_file')
  assert.equal(requests[0].reason, 'Write a file')
  assert.equal('callId' in requests[0], false)

  const titleOnly = await resolveDshPermission(ctx, {
    type: 'permission/request',
    sessionId: 's',
    requestId: 'r2',
    options,
    toolCall: { toolCallId: 'acp-tool-2', title: 'Only a title' },
  }, { dshSessionId: 'dsh-1' })
  assert.equal(titleOnly, 'once')
  assert.equal(requests[1].toolName, 'Only a title')
  assert.equal('reason' in requests[1], false)
  assert.equal('callId' in requests[1], false)
})

test('never upgrades a DSH allowed-once decision to ACP allow_always', async () => {
  const ctx = {
    agents: { get: () => ({}) },
    get: () => ({ request: async () => 'allowed-once' }),
  }
  const option = await resolveDshPermission(ctx, {
    type: 'permission/request',
    sessionId: 's',
    requestId: 'r',
    options: [
      { id: 'always', name: 'Allow always', kind: 'allow_always' },
      { id: 'deny', name: 'Deny', kind: 'reject_once' },
    ],
  }, { dshSessionId: 'dsh-1' })
  assert.equal(option, 'deny')
})

test('fails closed when approval is unavailable and no reject option is offered', async () => {
  const ctx = {
    agents: { get: () => ({}) },
    get: () => undefined,
  }
  const option = await resolveDshPermission(ctx, {
    type: 'permission/request',
    sessionId: 's',
    requestId: 'r',
    options: [
      { id: 'always', name: 'Allow always', kind: 'allow_always' },
      { id: 'once', name: 'Allow once', kind: 'allow_once' },
    ],
  }, { dshSessionId: 'dsh-1' })
  assert.equal(option, undefined)
})

test('exposes toolBridge in the Agent view and validates its values', async () => {
  const env = await setup({ customAgents: [customAgent({ toolBridge: 'skills' })] })
  try {
    const agents = await env.ctx.agentCatalog.list()
    assert.equal(agents[0]?.toolBridge, 'skills')
    await assert.rejects(
      () => env.ctx.agentCatalog.save(customAgent({ id: 'bad-bridge', name: 'Bad Bridge', toolBridge: 'write' }), new AbortController().signal),
      (error) => error instanceof Error && /toolBridge/.test(error.message),
    )
  } finally {
    await env.dispose()
  }
})

test('accepts and exposes the skills+goal context bridge mode', async () => {
  const env = await setup({ customAgents: [customAgent({ toolBridge: 'context' })] })
  try {
    const agents = await env.ctx.agentCatalog.list()
    assert.equal(agents[0]?.toolBridge, 'context')
  } finally {
    await env.dispose()
  }
})

test('validates secretEnv references without exposing secret values in AgentView', async () => {
  const env = await setup({ customAgents: [customAgent({ id: 'secret-agent' })] })
  try {
    env.catalogFiber.entry = { id: 'agent-catalog' }
    await env.ctx.agentCatalog.save(customAgent({
      id: 'secret-agent',
      launch: {
        command: 'custom-agent',
        args: ['acp'],
        env: { SAFE_FLAG: '1' },
        secretEnv: { API_TOKEN: 'DSH_REF_TOKEN' },
      },
    }), new AbortController().signal)
    const listed = await env.ctx.agentCatalog.list()
    assert.deepEqual(listed[0].launch.secretEnv, { API_TOKEN: 'DSH_REF_TOKEN' })
    assert.equal(JSON.stringify(listed[0]).includes('super-secret-value'), false)
    await assert.rejects(
      () => env.ctx.agentCatalog.save(customAgent({
        id: 'secret-agent',
        launch: { command: 'custom-agent', args: ['acp'], secretEnv: { API_TOKEN: 'bad-ref' } },
      }), new AbortController().signal),
      /secretEnv/,
    )
    await assert.rejects(
      () => env.ctx.agentCatalog.save(customAgent({
        id: 'secret-agent',
        launch: {
          command: 'custom-agent', args: ['acp'],
          env: { API_TOKEN: 'plain' }, secretEnv: { API_TOKEN: 'REF_TOKEN' },
        },
      }), new AbortController().signal),
      /must not override/,
    )
    await assert.rejects(
      () => env.ctx.agentCatalog.save(customAgent({
        id: 'secret-agent',
        launch: { command: 'custom-agent', args: ['acp'], env: { 'BAD NAME': '1' } },
      }), new AbortController().signal),
      /launch\.env name/,
    )
    await assert.rejects(
      () => env.ctx.agentCatalog.save(customAgent({
        id: 'secret-agent',
        launch: {
          command: 'custom-agent', args: ['acp'],
          env: { Path: 'plain' }, secretEnv: { PATH: 'REF_TOKEN' },
        },
      }), new AbortController().signal),
      /case-insensitively/,
    )
    await assert.rejects(
      () => env.ctx.agentCatalog.save(customAgent({
        id: 'secret-agent',
        launch: {
          command: 'custom-agent', args: ['acp'],
          secretEnv: { PATH: 'REF_ONE', Path: 'REF_TWO' },
        },
      }), new AbortController().signal),
      /differ only by case/,
    )
  } finally {
    await env.dispose()
  }
})

test('activation fingerprints ignore env/secretEnv key order but detect value/reference changes', () => {
  const base = customAgent({
    id: 'fingerprint-agent',
    launch: {
      command: 'agent',
      args: ['acp'],
      env: { B: '2', A: '1' },
      secretEnv: { Z_REF: 'REF_Z', A_REF: 'REF_A' },
    },
  })
  const reordered = customAgent({
    id: 'fingerprint-agent',
    launch: {
      command: 'agent',
      args: ['acp'],
      env: { A: '1', B: '2' },
      secretEnv: { A_REF: 'REF_A', Z_REF: 'REF_Z' },
    },
  })
  assert.equal(activationFingerprintOf(base), activationFingerprintOf(reordered))
  assert.notEqual(
    activationFingerprintOf(base),
    activationFingerprintOf(customAgent({
      ...base,
      launch: { ...base.launch, env: { A: '1', B: 'changed' } },
    })),
  )
  assert.notEqual(
    activationFingerprintOf(base),
    activationFingerprintOf(customAgent({
      ...base,
      launch: { ...base.launch, secretEnv: { A_REF: 'REF_A', Z_REF: 'REF_CHANGED' } },
    })),
  )
})

test('resolves secretEnv references through DSH credentials at backend probe time', async () => {
  const env = await setup({})
  const credentialsFiber = await env.ctx.plugin(FakeCredentials)
  try {
    env.ctx.credentials.values.set('DSH_REF_TOKEN', 'super-secret-value')
    let resolved
    const disposeBackend = env.ctx.agentCatalog.registerBackend({
      protocol: 'secret-probe',
      async probe(definition, _signal, context) {
        resolved = await context.resolveSecretEnv(definition.launch.secretEnv)
        return { modes: [{ id: 'default', label: 'Default' }], models: [] }
      },
      async activate() { throw new Error('not used') },
    })
    try {
      await env.ctx.agentCatalog.probe({
        id: 'secret-probe-agent',
        name: 'Secret Probe',
        protocol: 'secret-probe',
        launch: { command: 'unused', args: [], secretEnv: { API_TOKEN: 'DSH_REF_TOKEN' } },
        modes: [],
      }, new AbortController().signal)
      assert.deepEqual(resolved, { API_TOKEN: 'super-secret-value' })
      assert.deepEqual(env.ctx.credentials.calls, ['DSH_REF_TOKEN'])

      for (const invalidValue of ['', 123, null]) {
        env.ctx.credentials.values.set('INVALID_REF', invalidValue)
        await assert.rejects(
          () => env.ctx.agentCatalog.probe({
            id: 'invalid-secret-agent',
            name: 'Invalid Secret',
            protocol: 'secret-probe',
            launch: { command: 'unused', args: [], secretEnv: { API_TOKEN: 'INVALID_REF' } },
            modes: [],
          }, new AbortController().signal),
          /not configured/,
        )
      }
      const originalResolve = env.ctx.credentials.resolve.bind(env.ctx.credentials)
      env.ctx.credentials.resolve = async () => { throw new Error('vault unavailable: secret material') }
      try {
        await assert.rejects(
          () => env.ctx.agentCatalog.probe({
            id: 'throwing-secret-agent',
            name: 'Throwing Secret',
            protocol: 'secret-probe',
            launch: { command: 'unused', args: [], secretEnv: { API_TOKEN: 'DSH_REF_TOKEN' } },
            modes: [],
          }, new AbortController().signal),
          (error) => /could not resolve the DSH credential reference for API_TOKEN/.test(error.message)
            && !error.message.includes('secret material'),
        )
      } finally {
        env.ctx.credentials.resolve = originalResolve
      }

      let missingMessage
      disposeBackend()
      const disposeMissing = env.ctx.agentCatalog.registerBackend({
        protocol: 'secret-missing',
        async probe(definition, _signal, context) {
          try {
            await context.resolveSecretEnv(definition.launch.secretEnv)
            return { modes: [], models: [] }
          } catch (error) {
            missingMessage = error instanceof Error ? error.message : String(error)
            throw error
          }
        },
        async activate() { throw new Error('not used') },
      })
      await assert.rejects(
        () => env.ctx.agentCatalog.probe({
          id: 'missing-secret-agent',
          name: 'Missing Secret',
          protocol: 'secret-missing',
          launch: { command: 'unused', args: [], secretEnv: { API_TOKEN: 'UNKNOWN_REF' } },
          modes: [],
        }, new AbortController().signal),
        /not configured/,
      )
      assert.match(missingMessage, /UNKNOWN_REF|not configured/)
      assert.equal(missingMessage.includes('super-secret-value'), false)
      disposeMissing()

      let unavailableMessage
      disposeBackend()
      const disposeNoService = env.ctx.agentCatalog.registerBackend({
        protocol: 'secret-no-service',
        async probe(definition, _signal, context) {
          try {
            await context.resolveSecretEnv(definition.launch.secretEnv)
            return { modes: [], models: [] }
          } catch (error) {
            unavailableMessage = error instanceof Error ? error.message : String(error)
            throw error
          }
        },
        async activate() { throw new Error('not used') },
      })
      await credentialsFiber.dispose()
      await assert.rejects(
        () => env.ctx.agentCatalog.probe({
          id: 'no-credentials-agent', name: 'No Credentials', protocol: 'secret-no-service',
          launch: { command: 'unused', args: [], secretEnv: { API_TOKEN: 'DSH_REF_TOKEN' } }, modes: [],
        }, new AbortController().signal),
        /credentials service is unavailable/,
      )
      assert.match(unavailableMessage, /credentials service is unavailable/)
      disposeNoService()
    } finally {
      disposeBackend()
    }
  } finally {
    try { await credentialsFiber.dispose() } catch {}
    await env.dispose()
  }
})

test('bridges model-invocable DSH skills over a session-scoped MCP endpoint', async () => {
  const agent = { session: { id: 'session-dsh' } }
  const lookups = []
  const context = {
    get(name) {
      if (name === 'agents') {
        return {
          get(id) {
            assert.equal(String(id), 'dsh-session')
            return agent
          },
        }
      }
      if (name === 'workingDirectory') {
        return {
          host: () => ({ cwd: '/workspace/project', id: 'local' }),
          async ensure(scope, signal) {
            assert.equal(scope, agent)
            assert.ok(signal instanceof AbortSignal)
            return '/workspace/project'
          },
        }
      }
      if (name === 'loader') {
        return {
          *entries() {
            yield {
              options: {
                name: '@deepseek-ai/dsh-tool-skill',
                config: { excludedSkills: ['excluded-skill', 'Invalid_Name'] },
              },
            }
            yield {
              options: {
                name: 'some-other-plugin',
                config: { excludedSkills: ['local-skill'] },
              },
            }
          },
        }
      }
      if (name === 'toolExecHosts') {
        return { allowHostSwitch: false }
      }
      if (name === 'skills') {
        return {
          async list(options) {
            lookups.push('list')
            assert.equal(options.scope, agent)
            assert.equal(options.cwd, '/workspace/project')
            assert.equal(options.host, 'local')
            return [
              {
                name: 'alpha-skill',
                description: 'Alpha skill',
                whenToUse: 'When probing the bridge',
                source: 'project-dsh',
                provider: 'filesystem',
                invocation: { modelInvocable: true, userInvocable: true },
                content: 'Follow the alpha instructions.',
              },
              {
                name: 'excluded-skill',
                description: 'Explicitly excluded by DSH consumer config',
                invocation: { modelInvocable: true, userInvocable: true },
                content: 'Must not be exposed through the bridge.',
              },
              {
                name: 'local-skill',
                description: 'Local directory resource skill',
                invocation: { modelInvocable: true, userInvocable: true },
                resourceBase: { kind: 'directory', path: '/workspace/project/skills/local-skill', host: 'local' },
                content: 'Use local resources.',
              },
              {
                name: 'remote-skill',
                description: 'Skill whose resources live on another host',
                invocation: { modelInvocable: true, userInvocable: true },
                resourceBase: { kind: 'directory', path: '/remote/skills/remote-skill', host: 'remote-host' },
                content: 'Do not expose while host switching is disabled.',
              },
              {
                name: 'url-skill',
                description: 'URL-backed resource skill',
                invocation: { modelInvocable: true, userInvocable: true },
                resourceBase: { kind: 'url', url: 'https://example.invalid/skill' },
                content: 'URL resources stay usable from any host.',
              },
              {
                name: 'user-only-skill',
                description: 'User-only skill',
                invocation: { modelInvocable: false, userInvocable: true },
                content: 'Not for models',
              },
            ]
          },
          async snapshot(options) {
            lookups.push('snapshot')
            const skills = await this.list(options)
            return { skills, complete: false }
          },
          async get(name, options) {
            lookups.push(`get:${name}`)
            assert.equal(options.scope, agent)
            return [
              {
                name: 'alpha-skill',
                description: 'Alpha skill',
                invocation: { modelInvocable: true, userInvocable: true },
                content: 'Follow the alpha instructions.',
              },
              {
                name: 'user-only-skill',
                description: 'User-only skill',
                invocation: { modelInvocable: false, userInvocable: true },
                content: 'Not for models',
              },
              {
                name: 'excluded-skill',
                description: 'Explicitly excluded by DSH consumer config',
                invocation: { modelInvocable: true, userInvocable: true },
                content: 'Must not be exposed through the bridge.',
              },
              {
                name: 'remote-skill',
                description: 'Skill whose resources live on another host',
                invocation: { modelInvocable: true, userInvocable: true },
                resourceBase: { kind: 'directory', path: '/remote/skills/remote-skill', host: 'remote-host' },
                content: 'Do not expose while host switching is disabled.',
              },
            ].find((skill) => skill.name === name)
          },
        }
      }
      return undefined
    },
  }
  const handle = await startDshSkillsBridge(context, 'dsh-session', { token: 'catalog-token' })
  try {
    assert.equal(handle.mcpServers.length, 1)
    const server = handle.mcpServers[0]
    assert.equal(server.name, 'dsh')
    assert.equal(server.type, 'http')
    assert.match(server.url, /\/mcp\/catalog-token$/)
    const call = async (body) => {
      const response = await fetch(server.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return response.json()
    }
    const catalog = await call({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'skills_list', arguments: {} },
    })
    assert.match(catalog.result.content[0].text, /alpha-skill/)
    assert.match(catalog.result.content[0].text, /local-skill/)
    assert.match(catalog.result.content[0].text, /url-skill/)
    assert.doesNotMatch(catalog.result.content[0].text, /user-only-skill/)
    assert.doesNotMatch(catalog.result.content[0].text, /excluded-skill/)
    assert.doesNotMatch(catalog.result.content[0].text, /remote-skill/)
    assert.match(catalog.result.content[0].text, /skill discovery was incomplete/)
    assert.equal(catalog.result.isError, false)

    const loaded = await call({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'skills_load', arguments: { name: 'alpha-skill' } },
    })
    assert.match(loaded.result.content[0].text, /Follow the alpha instructions\./)
    assert.equal(loaded.result.isError, false)

    const hidden = await call({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'skills_load', arguments: { name: 'user-only-skill' } },
    })
    assert.equal(hidden.result.isError, true)
    const excluded = await call({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'skills_load', arguments: { name: 'excluded-skill' } },
    })
    assert.equal(excluded.result.isError, true)
    const remote = await call({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'skills_load', arguments: { name: 'remote-skill' } },
    })
    assert.equal(remote.result.isError, true)
    assert.deepEqual(lookups, [
      'snapshot',
      'list',
      'get:alpha-skill',
      'get:user-only-skill',
      'get:remote-skill',
    ])
  } finally {
    await handle.close()
  }
})

test('context bridge adds a read-only goal_get tool and never mutates goals', async () => {
  const agent = { session: { id: 'goal-session' } }
  let currentGoal
  const context = {
    get(name) {
      if (name === 'agents') return { get: () => agent }
      if (name === 'goals') return { get: (received) => { assert.equal(received, agent); return currentGoal } }
      return undefined
    },
  }
  const handle = await startDshReadOnlyBridge(context, 'dsh-goal-session', {
    token: 'goal-token',
    includeGoal: true,
    maxGoalChars: 200,
  })
  try {
    const server = handle.mcpServers[0]
    const call = async (body) => (await fetch(server.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })).json()
    const tools = await call({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    assert.deepEqual(tools.result.tools.map((tool) => tool.name), ['skills_list', 'skills_load', 'goal_get'])
    assert.ok(tools.result.tools.every((tool) => tool.annotations?.readOnlyHint === true))

    currentGoal = {
      id: 'goal-7',
      revision: 3,
      objective: 'Ship single-Agent depth',
      phase: 'active',
      activation: 'armed',
      roundsStarted: 2,
      maxGoalRounds: 12,
      updatedAt: 1_700_000_000_000,
    }
    const active = await call({
      jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'goal_get', arguments: {} },
    })
    assert.equal(active.result.isError, false)
    assert.match(active.result.content[0].text, /Ship single-Agent depth/)
    assert.match(active.result.content[0].text, /phase: active/)
    assert.match(active.result.content[0].text, /rounds: 2\/12/)

    currentGoal = undefined
    const empty = await call({
      jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'goal_get', arguments: {} },
    })
    assert.equal(empty.result.isError, false)
    assert.match(empty.result.content[0].text, /No current DSH goal/)

    currentGoal = {
      id: 'goal-long',
      revision: 4,
      objective: '😀'.repeat(300),
      phase: 'blocked',
      activation: 'disarmed',
      roundsStarted: 1,
      maxGoalRounds: 8,
      blockedReason: { code: 'needs-input', message: 'Waiting for the user' },
      updatedAt: 1_700_000_000_000,
    }
    const long = await call({
      jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'goal_get', arguments: {} },
    })
    assert.match(long.result.content[0].text, /blockedReason: needs-input — Waiting for the user/)
    assert.match(long.result.content[0].text, /goal truncated/)
    assert.doesNotMatch(long.result.content[0].text, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
  } finally {
    await handle.close()
  }
})

test('ACP backend lazily opens, caches, releases and disposes session tool bridges', async () => {
  const opened = []
  const closed = []
  const created = []
  const prompts = []
  let runtimeDisposed = 0
  const runtime = {
    descriptor: {
      id: 'mock-acp',
      displayName: 'Mock ACP',
      protocol: 'acp',
      capabilities: ['session', 'modelCatalog', 'approvalBridge'],
    },
    async health() { return { status: 'ok' } },
    async createSession(options) {
      const id = `acp-${created.length + 1}`
      created.push({ id, options })
      return { id, runtimeId: 'mock-acp', cwd: options.cwd, status: 'ready' }
    },
    async *prompt(sessionId, input) {
      prompts.push({ sessionId, text: input.text })
      yield { type: 'text/delta', sessionId, text: 'hello' }
      yield { type: 'turn/end', sessionId, stopReason: 'end_turn' }
    },
    async cancel() {},
    async close() {},
    async dispose() { runtimeDisposed += 1 },
  }
  const backend = createAcpAgentBackend(() => runtime)
  const context = {
    resolveCwd: () => '/workspace/project',
    resolvePermission: async () => undefined,
    openToolBridge: async (sessionId, mode) => {
      const url = `http://127.0.0.1:${opened.length + 1}/mcp/${mode}`
      opened.push({ sessionId, mode, url })
      return {
        mcpServers: [{ type: 'http', name: 'dsh', url }],
        close: async () => { closed.push(`${sessionId}:${mode}`) },
      }
    },
  }
  const definition = customAgent({
    id: 'lifecycle-agent',
    toolBridge: 'context',
    discoverModels: false,
  })
  const active = await backend.activate(definition, context)
  const collect = async (text) => {
    const chunks = []
    const options = {
      provider: active.routes[0].provider,
      model: active.routes[0].models[0].id,
      sessionId: 'dsh-lifecycle',
      messages: [{
        id: `user-${text}`,
        role: 'user',
        content: [{ type: 'text', text }],
        source: { kind: 'user' },
      }],
    }
    for await (const chunk of active.adapter.stream(options)) chunks.push(chunk)
    return chunks
  }
  await collect('first')
  await collect('second')
  assert.equal(opened.length, 1)
  assert.deepEqual(opened[0], {
    sessionId: 'dsh-lifecycle',
    mode: 'context',
    url: 'http://127.0.0.1:1/mcp/context',
  })
  assert.equal(created.length, 1)
  assert.equal(created[0].options.mcpServers[0].url, 'http://127.0.0.1:1/mcp/context')
  assert.equal(prompts.length, 2)
  assert.deepEqual(closed, [])

  await active.releaseSession('dsh-lifecycle')
  assert.deepEqual(closed, ['dsh-lifecycle:context'])
  await collect('third')
  assert.equal(opened.length, 2)
  assert.equal(created.length, 2)
  assert.equal(created[1].options.mcpServers[0].url, 'http://127.0.0.1:2/mcp/context')
  await active.dispose()
  assert.deepEqual(closed, ['dsh-lifecycle:context', 'dsh-lifecycle:context'])
  assert.equal(runtimeDisposed, 1)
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

test('serializes concurrent config writes without losing Agent definitions', async () => {
  const env = await setup({})
  try {
    env.catalogFiber.entry = { id: 'agent-catalog' }
    const editor = env.ctx.configEditor
    let tail = Promise.resolve()
    editor.edit = (entry, change) => {
      const run = tail.then(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        const next = change(structuredClone(editor.current))
        editor.current = next
        editor.edits.push({ entry, next })
      })
      tail = run.then(() => undefined, () => undefined)
      return run
    }
    const raceA = customAgent({
      id: 'race-a',
      name: 'Race A',
      modes: [{ id: 'default', label: 'Default', providerId: 'race-a-default' }],
    })
    const raceB = customAgent({
      id: 'race-b',
      name: 'Race B',
      modes: [{ id: 'default', label: 'Default', providerId: 'race-b-default' }],
    })
    const signal = new AbortController().signal
    await Promise.all([
      env.ctx.agentCatalog.save(raceA, signal),
      env.ctx.agentCatalog.save(raceB, signal),
    ])
    await env.ctx.agentCatalog.idle()
    const storedIds = editor.current.customAgents.map((entry) => entry.id)
    assert.ok(storedIds.includes('race-a'))
    assert.ok(storedIds.includes('race-b'))
    const listedIds = (await env.ctx.agentCatalog.list()).map((agent) => agent.id)
    assert.ok(listedIds.includes('race-a'))
    assert.ok(listedIds.includes('race-b'))
  } finally {
    await env.dispose()
  }
})

test('refuses to save an Agent when existing provider ids cannot be verified', async () => {
  const env = await setup({})
  try {
    env.catalogFiber.entry = { id: 'agent-catalog' }
    const original = env.ctx.llm.listProviders.bind(env.ctx.llm)
    env.ctx.llm.listProviders = () => {
      throw new Error('llm registry unavailable')
    }
    try {
      await assert.rejects(
        () => env.ctx.agentCatalog.save(customAgent({ id: 'provider-check-agent' }), new AbortController().signal),
        /Could not verify existing provider ids/,
      )
    } finally {
      env.ctx.llm.listProviders = original
    }
    assert.deepEqual(env.ctx.configEditor.current.customAgents, [])
  } finally {
    await env.dispose()
  }
})

test('seeds package-provided Agent defaults into local definitions once', async () => {
  const env = await setup({})
  try {
    env.catalogFiber.entry = { id: 'agent-catalog' }
    const template = {
      id: 'template-seed',
      name: 'Template Seed',
      protocol: 'acp',
      launch: { command: 'custom-agent', args: ['acp'] },
      modes: [{ id: 'default', label: 'Default', providerId: 'template-seed-default' }],
      discoverModels: false,
    }
    const disposeTemplate = env.ctx.agentCatalog.registerTemplate(template)
    await env.ctx.agentCatalog.idle()
    assert.deepEqual(env.ctx.configEditor.current.customAgents.map((agent) => agent.id), ['template-seed'])
    assert.deepEqual(env.ctx.configEditor.current.seededDefaults, ['template-seed'])
    const seeded = await env.ctx.agentCatalog.list()
    assert.equal(seeded.length, 1)
    assert.equal(seeded[0].id, 'template-seed')
    assert.equal(seeded[0].canResetToDefault, undefined)

    const saved = await env.ctx.agentCatalog.save({
      ...template,
      name: 'Edited Seed',
    }, new AbortController().signal)
    assert.equal(saved.name, 'Edited Seed')
    assert.ok(env.ctx.agentRuntimes.get('template-seed'))
    assert.equal((await env.ctx.agentCatalog.list())[0].canResetToDefault, true)

    const reset = await env.ctx.agentCatalog.resetDefault('template-seed')
    assert.equal(reset.id, 'template-seed')
    assert.equal(reset.name, 'Template Seed')
    assert.equal(reset.canResetToDefault, undefined)
    assert.equal(env.ctx.configEditor.current.customAgents[0].name, 'Template Seed')
    assert.ok(env.ctx.agentRuntimes.get('template-seed'))

    disposeTemplate()
    await env.ctx.agentCatalog.idle()
    assert.ok(env.ctx.agentRuntimes.get('template-seed'))
    assert.equal((await env.ctx.agentCatalog.list()).length, 1)

    await env.ctx.agentCatalog.remove('template-seed')
    assert.deepEqual(await env.ctx.agentCatalog.list(), [])
    assert.deepEqual(env.ctx.configEditor.current.customAgents, [])
    assert.deepEqual(env.ctx.configEditor.current.seededDefaults, ['template-seed'])

    const disposeAgain = env.ctx.agentCatalog.registerTemplate(template)
    await env.ctx.agentCatalog.idle()
    assert.deepEqual(await env.ctx.agentCatalog.list(), [])
    assert.deepEqual(env.ctx.configEditor.current.customAgents, [])

    assert.deepEqual(await env.ctx.agentCatalog.restoreDefaults(), ['template-seed'])
    const restored = await env.ctx.agentCatalog.list()
    assert.equal(restored.length, 1)
    assert.equal(restored[0].id, 'template-seed')
    assert.equal(restored[0].name, 'Template Seed')
    assert.equal((await env.ctx.agentCatalog.restoreDefaults()).length, 0)
    disposeAgain()
  } finally {
    await env.dispose()
  }
})

test('metadata-only edits keep the active runtime and refresh provider labels', async () => {
  const env = await setup({ customAgents: [customAgent()] })
  try {
    env.catalogFiber.entry = { id: 'agent-catalog' }
    const signal = new AbortController().signal
    const runtimeBefore = env.ctx.agentRuntimes.require('custom-1')
    const saved = await env.ctx.agentCatalog.save({
      ...customAgent(),
      name: 'Renamed Custom',
      description: 'Updated description',
    }, signal)
    assert.equal(saved.name, 'Renamed Custom')
    assert.equal(saved.description, 'Updated description')
    assert.equal(env.ctx.agentRuntimes.require('custom-1'), runtimeBefore)
    assert.equal(
      env.ctx.llm.listProviders().find((provider) => provider.id === 'custom-1-default')?.name,
      'Renamed Custom · Default',
    )
    const models = await env.ctx.llm.listModels('custom-1-default')
    assert.equal(
      models.find((model) => model.id === '__custom_1_current__')?.name,
      'Current Renamed Custom model',
    )

    await env.ctx.agentCatalog.save({
      ...customAgent(),
      name: 'Renamed Custom',
      launch: { command: 'custom-agent', args: ['acp', '--updated'] },
    }, signal)
    assert.notEqual(env.ctx.agentRuntimes.require('custom-1'), runtimeBefore)
    assert.equal(env.ctx.llm.listProviders().find((provider) => provider.id === 'custom-1-default')?.name, 'Renamed Custom · Default')
  } finally {
    await env.dispose()
  }
})

test('probe timeout and cancellation are reported as distinct errors', { timeout: 2000 }, async () => {
  const env = await setup({ probeTimeoutMs: 30 })
  try {
    const disposeBackend = env.ctx.agentCatalog.registerBackend({
      protocol: 'slow',
      probe() {
        // Never settles: the catalog timeout/cancellation must not depend on
        // backend cooperation to answer the caller.
        return new Promise(() => {})
      },
      async activate() {
        throw new Error('not used')
      },
    })
    const draft = {
      id: 'slow-agent',
      name: 'Slow Agent',
      protocol: 'slow',
      launch: { command: 'unused' },
      modes: [],
    }
    await assert.rejects(
      env.ctx.agentCatalog.probe(draft, new AbortController().signal),
      (error) => error.code === 'probe-timeout',
    )
    const controller = new AbortController()
    const pending = env.ctx.agentCatalog.probe(draft, controller.signal)
    controller.abort()
    await assert.rejects(pending, (error) => error.code === 'probe-cancelled')
    disposeBackend()
  } finally {
    await env.dispose()
  }
})
