import assert from 'node:assert/strict'
import { agent, methods } from '@agentclientprotocol/sdk'
import { startDshReadOnlyBridge } from 'dsh-agent-catalog'
import { AcpAgentRuntime, InProcessAcpTransport } from 'dsh-runtime-acp'
import { apply as applyDelegation, chooseWorkflowRoute } from 'dsh-agent-delegation'

const cwd = process.cwd()
const smokeSkill = {
  name: 'smoke-skill',
  description: 'Smoke capability skill',
  whenToUse: 'When the persistent capability smoke runs',
  source: 'project-dsh',
  provider: 'filesystem',
  invocation: { modelInvocable: true, userInvocable: true },
  content: 'SMOKE-SKILL-CONTENT',
}

const context = {
  get(name) {
    if (name === 'agents') return { get: () => ({ session: {} }) }
    if (name === 'workingDirectory') {
      return { host: () => ({ cwd, id: 'local' }) }
    }
    if (name === 'skills') {
      return {
        async snapshot() { return { skills: [smokeSkill], complete: true } },
        async list() { return [smokeSkill] },
        async get(name) { return name === smokeSkill.name ? smokeSkill : undefined },
      }
    }
    if (name === 'loader') return { *entries() {} }
    if (name === 'toolExecHosts') return { allowHostSwitch: false }
    if (name === 'goals') {
      return {
        get: () => ({
          id: 'smoke-goal',
          revision: 2,
          objective: 'Verify the single-Agent context bridge',
          phase: 'active',
          activation: 'armed',
          roundsStarted: 1,
          maxGoalRounds: 8,
          updatedAt: 1_700_000_000_000,
        }),
      }
    }
    return undefined
  },
}

async function mcpCall(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  assert.equal(response.status, 200, `MCP HTTP status was ${response.status}: ${text}`)
  return JSON.parse(text)
}

async function assertR1DelegationSmoke() {
  const route = chooseWorkflowRoute({ taskKind: 'spec-consistency' })
  assert.equal(route.target.kind, 'dsh-subagent')
  assert.equal(route.target.preset, 'agents-spec-consistency')
  const restricted = []
  const presetRegistered = []
  applyDelegation({
    effect(fn) { return fn() },
    tools: {
      register(tool) { presetRegistered.push(tool); return () => {} },
      restrict(filter) { restricted.push(filter); return () => {} },
    },
    get() { return undefined },
  }, { presetToolFilter: { allow: [] } })
  assert.deepEqual(restricted, [{ allow: [] }])
  assert.equal(presetRegistered.length, 0)

  const registered = []
  let observedSpec
  let disposed = 0
  const provider = {
    name: 'spawn',
    continuable: true,
    inheritsParentContext: false,
    capabilities: { agentOptions: true, agentPreset: true, outputSchema: false, depthLimit: true },
  }
  applyDelegation({
    effect(fn) { return fn() },
    tools: { register(tool) { registered.push(tool); return () => {} } },
    get(name) {
      if (name !== 'subagents') return undefined
      return {
        getProvider(providerName) { return providerName === 'spawn' ? provider : undefined },
        async startActivation(spec) {
          observedSpec = spec
          return {
            childId: 'smoke-delegation-child',
            name: 'smoke-worker',
            result: Promise.resolve({
              output: [{ type: 'text', text: 'R1-DELEGATION-SMOKE-OK' }],
              stopReason: 'completed',
            }),
            dispose: async () => { disposed += 1 },
          }
        },
      }
    },
  }, { enableReadonlyExecution: true })
  const tool = registered.find((entry) => entry.name === 'execute_readonly_route')
  assert.ok(tool, 'execute_readonly_route must register only when opted in')
  const result = await tool.execute(
    { taskKind: 'spec-consistency', prompt: 'Smoke-check the delegation path.' },
    { agent: { id: 'smoke-parent' }, signal: new AbortController().signal },
  )
  assert.equal(result.executed, true)
  assert.equal(result.output, 'R1-DELEGATION-SMOKE-OK')
  assert.equal(observedSpec.agentPreset, 'agents-spec-consistency')
  assert.deepEqual(observedSpec.agentOptions, { provider: 'opencode-go', model: 'hy4-flash' })
  assert.equal(result.trace.childId, 'smoke-delegation-child')
  assert.equal(result.trace.status, 'completed')
  assert.equal(result.trace.snapshot, undefined)
  assert.equal(disposed, 1)
}

const state = {
  currentServers: undefined,
  resumeCount: 0,
  prompts: [],
}
const app = agent({ name: 'smoke-acp' })
  .onRequest(methods.agent.initialize, () => ({
    protocolVersion: 1,
    agentCapabilities: {
      loadSession: true,
      promptCapabilities: { image: true },
      mcpCapabilities: { http: true, sse: false },
      sessionCapabilities: { resume: {} },
    },
    agentInfo: { name: 'Smoke ACP Agent', version: '1.0.0' },
    authMethods: [],
  }))
  .onRequest(methods.agent.session.new, (request) => {
    state.currentServers = request.params.mcpServers
    return {
      sessionId: 'smoke-session',
      modes: {
        currentModeId: 'default',
        availableModes: [{ id: 'default', name: 'Default' }],
      },
      configOptions: [],
    }
  })
  .onRequest(methods.agent.session.resume, (request) => {
    state.resumeCount += 1
    state.currentServers = request.params.mcpServers
    return {
      modes: {
        currentModeId: 'default',
        availableModes: [{ id: 'default', name: 'Default' }],
      },
      configOptions: [],
    }
  })
  .onRequest(methods.agent.session.prompt, async (request) => {
    const blocks = request.params.prompt
    const text = blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('')
    state.prompts.push(text)
    let reply
    if (text.includes('image')) {
      assert.ok(blocks.some((block) => block.type === 'image' && block.data === 'aW1hZ2U='))
      reply = 'IMAGE-SMOKE-OK'
    } else {
      const server = state.currentServers?.find((entry) => entry.name === 'dsh')
      assert.ok(server?.url, 'session/new or resume did not carry the DSH MCP bridge')
      const initialize = await mcpCall(server.url, {
        jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' },
      })
      assert.equal(initialize.result.protocolVersion, '2025-11-25')
      const list = await mcpCall(server.url, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
      assert.deepEqual(list.result.tools.map((tool) => tool.name), ['skills_list', 'skills_load', 'goal_get'])
      const catalog = await mcpCall(server.url, {
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: { name: 'skills_list', arguments: {} },
      })
      assert.match(catalog.result.content[0].text, /smoke-skill/)
      const loaded = await mcpCall(server.url, {
        jsonrpc: '2.0', id: 4, method: 'tools/call',
        params: { name: 'skills_load', arguments: { name: 'smoke-skill' } },
      })
      assert.match(loaded.result.content[0].text, /SMOKE-SKILL-CONTENT/)
      const goal = await mcpCall(server.url, {
        jsonrpc: '2.0', id: 5, method: 'tools/call',
        params: { name: 'goal_get', arguments: {} },
      })
      assert.match(goal.result.content[0].text, /Verify the single-Agent context bridge/)
      assert.match(goal.result.content[0].text, /phase: active/)
      reply = text.includes('reconnect') ? 'RECONNECT-SKILL-SMOKE-OK' : 'SKILL-SMOKE-OK'
    }
    await request.client.notify(methods.client.session.update, {
      sessionId: request.params.sessionId,
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: reply },
      },
    })
    return { stopReason: 'end_turn' }
  })
  .onRequest(methods.agent.session.close, () => ({}))
  .onNotification(methods.agent.session.cancel, () => {})

const bridge = await startDshReadOnlyBridge(context, 'smoke-session', {
  token: 'smoke-bridge-token',
  includeGoal: true,
})
const runtime = new AcpAgentRuntime({
  id: 'smoke-acp',
  displayName: 'Smoke ACP Agent',
  transport: new InProcessAcpTransport(app),
})

async function collect(input) {
  const events = []
  for await (const event of runtime.prompt('smoke-session', input)) events.push(event)
  return events
}

try {
  await assertR1DelegationSmoke()
  const session = await runtime.createSession({ cwd, mcpServers: bridge.mcpServers })
  assert.equal(session.id, 'smoke-session')
  const skillEvents = await collect({ text: 'check bridge' })
  assert.ok(skillEvents.some((event) => event.type === 'text/delta' && event.text === 'SKILL-SMOKE-OK'))
  const imageEvents = await collect({
    text: 'check image',
    parts: [
      { type: 'text', text: 'check image' },
      { type: 'image', data: 'aW1hZ2U=', mediaType: 'image/png', name: 'smoke.png' },
    ],
  })
  assert.ok(imageEvents.some((event) => event.type === 'text/delta' && event.text === 'IMAGE-SMOKE-OK'))

  runtime.connection.close()
  assert.equal((await runtime.health()).status, 'unavailable')
  const reconnectEvents = await collect({ text: 'check bridge after reconnect' })
  assert.ok(reconnectEvents.some((event) => event.type === 'text/delta'
    && event.text === 'RECONNECT-SKILL-SMOKE-OK'))
  assert.ok(state.resumeCount >= 1)
  assert.ok(state.currentServers?.some((entry) => entry.name === 'dsh' && entry.type === 'http'))

  console.log('Capability smoke: OK')
  console.log(JSON.stringify({
    checks: [
      'DSH skills bridge exposes read-only tools through ACP session-scoped HTTP MCP',
      'skills_list and skills_load return session skills and content',
      'goal_get returns the current DSH goal read-only',
      'image parts reach an image-capable ACP agent',
      'connection loss reconnects, resumes and re-attaches the MCP bridge',
      'R1 delegation tool is opt-in, validates a continuable preset provider, returns a unified trace and restricts scoped preset tools',
    ],
    prompts: state.prompts.length,
    resumes: state.resumeCount,
  }, null, 2))
} finally {
  await runtime.dispose().catch(() => {})
  await bridge.close().catch(() => {})
}
