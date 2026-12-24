import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const root = new URL('../', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const client = readFileSync(new URL('client.js', root), 'utf8')

test('client bundle is syntactically valid and declares the client platform', () => {
  assert.doesNotThrow(() => new vm.Script(client, { filename: manifest.name + '/client.js' }))
  assert.equal(manifest.name, 'dsh-agent-mode')
  assert.equal(manifest.dsh?.client?.platform, 'web')
  assert.match(client, /__ModuleLoader__\.load\(/)
  assert.match(client, /conversation\.input\.left/)
  assert.match(client, /settings\.section/)
  assert.doesNotMatch(client, /DEVECO_PREFIX/)
  assert.doesNotMatch(client, /DevEco/)
  assert.match(client, /htmlFor: 'dsh-am-secret-env'/)
  assert.match(client, /htmlFor: 'dsh-am-tool-bridge'/)
  assert.match(client, /'aria-describedby': 'dsh-am-secret-env-hint'/)
})

test('all locale dictionaries expose the same message keys', () => {
  const plugin = loadPlugin()
  const dictionaries = plugin.__test.localeDictionaries
  const baseline = Object.keys(dictionaries.en).sort()
  assert.ok(baseline.length > 0)
  for (const [locale, dictionary] of Object.entries(dictionaries)) {
    assert.deepEqual(
      Object.keys(dictionary).sort(),
      baseline,
      `${locale} locale keys differ from en`,
    )
  }
})

test('preserves tool bridge settings in Agent form drafts', () => {
  const plugin = loadPlugin()
  const baseAgent = {
    id: 'bridge-agent',
    name: 'Bridge Agent',
    protocol: 'acp',
    launch: { command: 'agent', args: [] },
    modes: [],
  }
  const enabled = plugin.__test.draftFromAgent({ ...baseAgent, toolBridge: 'skills' })
  assert.equal(enabled.toolBridge, 'skills')
  assert.equal(plugin.__test.draftToPayload(enabled).toolBridge, 'skills')
  const disabled = plugin.__test.draftFromAgent(baseAgent)
  assert.equal(disabled.toolBridge, 'off')
  assert.equal(plugin.__test.draftToPayload(disabled).toolBridge, undefined)
  const context = plugin.__test.draftFromAgent({ ...baseAgent, toolBridge: 'context' })
  assert.equal(context.toolBridge, 'context')
  assert.equal(plugin.__test.draftToPayload(context).toolBridge, 'context')
  const secret = plugin.__test.draftFromAgent({
    ...baseAgent,
    launch: { ...baseAgent.launch, secretEnv: { API_KEY: 'MY_CREDENTIAL_REF' } },
  })
  assert.equal(secret.secretEnvText, 'API_KEY=MY_CREDENTIAL_REF')
  assert.equal(plugin.__test.draftToPayload(secret).launch.secretEnv.API_KEY, 'MY_CREDENTIAL_REF')
  assert.throws(
    () => plugin.__test.draftToPayload({ ...secret, secretEnvText: 'API_KEY=bad-ref' }),
    /secret environment/,
  )
  assert.throws(
    () => plugin.__test.draftToPayload({ ...secret, envText: 'API_KEY=plain', secretEnvText: 'API_KEY=REF' }),
    /overlaps plain environment/,
  )
  assert.equal(plugin.__test.runtimeSettingsChanged(baseAgent, secret), true)
  const contextAgent = { ...baseAgent, toolBridge: 'context' }
  assert.equal(
    plugin.__test.runtimeSettingsChanged(contextAgent, plugin.__test.draftFromAgent({ ...contextAgent, toolBridge: 'skills' })),
    true,
  )
  assert.equal(
    plugin.__test.runtimeSettingsChanged(contextAgent, plugin.__test.draftFromAgent({ ...contextAgent, toolBridge: 'off' })),
    true,
  )
})

test('client factory overlays the preset and model seats and its face delegates to client services', async () => {
  let definition
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(value) {
          definition = value
        },
      },
    },
  }
  vm.runInNewContext(client, sandbox)
  assert.equal(definition.id, 'dsh-agent-mode')

  const fakeReact = {
    createElement: () => undefined,
    useEffect: () => {},
    useRef: (value) => ({ current: value }),
    useState: (value) => [value, () => {}],
  }
  const plugin = definition.factory((name) => {
    if (name === 'react') return fakeReact
    throw new Error(`unexpected client module request ${name}`)
  })
  assert.ok(plugin.inject.includes('modelDirectories'))
  assert.ok(plugin.inject.includes('remote.agentPresets'))
  assert.ok(plugin.inject.includes('connection'))
  assert.ok(plugin.inject.includes('locale'))

  const registrations = []
  const presets = [{ id: 'standard', name: 'Standard', isDefault: true }]
  plugin.apply({
    slots: {
      inject(name, callback) {
        assert.ok(
          name === 'conversation.input.left'
          || name === 'conversation.input.right'
          || name === 'conversation.input.model'
          || name === 'conversation.hero.agentPreset'
          || name === 'conversation.session.header.actions'
          || name === 'settings.section',
        )
        return callback()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
    modelDirectories: {
      directoryFor(sessionId) {
        assert.equal(sessionId, 'session-1')
        return { marker: 'directory' }
      },
    },
    connection: {
      rpc: {
        async call() {
          return { ok: true, value: { agents: [] } }
        },
      },
    },
    locale: {
      register() {
        return () => {}
      },
      bind() {
        return (key) => key
      },
    },
    effect(callback) {
      const dispose = callback()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    remote: {
      agentPresets: {
        async list() {
          return { ok: true, value: { presets } }
        },
        async composed(sessionId) {
          assert.equal(sessionId, 'session-1')
          return { ok: true, value: 'standard' }
        },
        async select(sessionId, presetId) {
          assert.equal(sessionId, 'session-1')
          assert.equal(presetId, 'standard')
          return { ok: true, value: 'standard' }
        },
      },
    },
    sessions: {
      list: {
        getSnapshot() {
          return {
            byId: {
              'session-1': {
                projectionValues: {
                  agentPreset: 'standard',
                  sessionListMetadata: { blank: false },
                },
              },
            },
          }
        },
        subscribe() {
          return () => {}
        },
      },
    },
  })

  assert.equal(registrations.length, 6)
  const presetSeat = registrations.find((entry) => entry.options.name === 'conversation.input.left')
  const rightSeat = registrations.find((entry) => entry.options.name === 'conversation.input.right')
  const modelSeat = registrations.find((entry) => entry.options.name === 'conversation.input.model')
  const heroSeat = registrations.find((entry) => entry.options.name === 'conversation.hero.agentPreset')
  const headerSeat = registrations.find((entry) => entry.options.name === 'conversation.session.header.actions')
  const settingsSeat = registrations.find((entry) => entry.options.name === 'settings.section')
  assert.equal(presetSeat.options.id, 'agent-preset')
  assert.equal(presetSeat.options.priority, -1)
  assert.equal(rightSeat.options.id, 'agent-mode')
  assert.equal(modelSeat.options.priority, -1)
  assert.equal(heroSeat.options.priority, -1)
  assert.equal(headerSeat.options.priority, -1)
  assert.equal(settingsSeat.options.id, 'agents')
  assert.equal(settingsSeat.options.order, 25)
  const face = rightSeat.options.inject('session-1').face
  assert.deepEqual((await face.loadPresets()).map((preset) => preset.id), ['standard'])
  assert.equal(await face.currentPreset('session-1'), 'standard')
  assert.equal(face.started('session-1'), true)
  assert.equal(await face.selectPreset('session-1', 'standard'), undefined)
  assert.deepEqual(face.directory('session-1'), { marker: 'directory' })
  assert.equal(typeof face.catalog.refresh, 'function')
})

function loadPlugin() {
  let definition
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(value) {
          definition = value
        },
      },
    },
  }
  vm.runInNewContext(client, sandbox)
  return definition.factory((name) => {
    if (name === 'react') {
      return {
        createElement: () => undefined,
        useEffect: () => {},
        useRef: (value) => ({ current: value }),
        useState: (value) => [value, () => {}],
      }
    }
    throw new Error(`unexpected client module request ${name}`)
  })
}

const externals = {
  agents: [
    {
      id: 'deveco',
      name: 'DevEco Code',
      modes: [
        { id: 'plan', label: 'Plan', providerId: 'deveco-plan' },
        { id: 'build', label: 'Build', providerId: 'deveco-build' },
      ],
    },
    {
      id: 'custom-1',
      name: 'Custom One',
      modes: [{ id: 'fast', label: 'Fast', providerId: 'custom-1-fast' }],
    },
    {
      id: 'error-agent',
      name: 'Broken',
      error: 'activation failed',
      modes: [{ id: 'off', label: 'Off', providerId: 'disabled-agent-off' }],
    },
  ],
}

test('derives agents and modes from the catalog without provider-name hardcoding', () => {
  const plugin = loadPlugin()
  const view = {
    modelState: {
      current: { provider: 'deveco-plan', model: 'deveco/model' },
      groups: [
        { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] },
        { id: 'deveco-plan', name: 'DevEco Code · Plan', models: [{ id: 'deveco/model', name: 'deveco/model' }] },
      ],
    },
    presets: [
      { id: 'standard', name: 'Standard', isDefault: true },
      { id: 'review', name: 'Review' },
    ],
    sessionPreset: '',
    started: false,
  }
  const external = plugin.__test.deriveView(view, externals)
  assert.equal(external.currentAgent.id, 'deveco')
  assert.equal(external.currentAgentLabel, 'DevEco Code')
  assert.equal(external.currentModeId, 'plan')
  assert.equal(external.currentModeLabel, 'Plan')
  assert.equal(external.currentAgentIsExternal, true)
  assert.deepEqual([...external.nativeGroups].map((group) => group.id), ['deepseek'])
  assert.deepEqual([...external.agents].map((agent) => agent.id), ['dsh-native', 'deveco', 'custom-1'])
  assert.deepEqual([...external.agents[0].modes].map((mode) => mode.id), ['standard', 'review'])
  assert.equal(external.agents[0].defaultModeId, 'standard')

  const native = plugin.__test.deriveView({
    ...view,
    modelState: {
      ...view.modelState,
      current: { provider: 'deepseek', model: 'deepseek-chat' },
    },
  }, externals)
  assert.equal(native.currentAgentId, 'dsh-native')
  assert.equal(native.currentAgentIsExternal, false)
  assert.equal(native.currentModeId, 'standard')
  assert.equal(native.currentModeLabel, 'Standard')

  const custom = plugin.__test.deriveView({
    ...view,
    modelState: {
      current: { provider: 'custom-1-fast', model: 'x' },
      groups: [
        ...view.modelState.groups,
        { id: 'custom-1-fast', name: 'Custom One · Fast', models: [{ id: 'x', name: 'X' }] },
      ],
    },
  }, externals)
  assert.equal(custom.currentAgent.id, 'custom-1')
  assert.equal(custom.currentModeLabel, 'Fast')
  assert.equal(custom.agents.some((agent) => agent.id === 'error-agent'), false)
})

test('provider prefix stripping follows external-agent membership, not a provider name', () => {
  const plugin = loadPlugin()
  const group = { id: 'arbitrary-provider', name: 'Arbitrary · Mode' }
  assert.equal(
    plugin.__test.modelProviderGroup(group, { id: 'acme/model', name: 'acme/model' }, true),
    'acme',
  )
  assert.equal(
    plugin.__test.modelProviderGroup(group, { id: 'acme/model', name: 'acme/model' }, false),
    'Arbitrary · Mode',
  )
  assert.equal(
    plugin.__test.modelDisplayName(group, { id: 'acme/model', name: 'acme/model' }, true),
    'model',
  )
})

test('agent drafts preserve fields hidden from the edit form', () => {
  const plugin = loadPlugin()
  const source = {
    id: 'deveco',
    name: 'DevEco Code',
    description: 'Original description',
    protocol: 'acp',
    launch: {
      command: 'deveco',
      args: ['acp'],
      cwd: 'C:/work',
      env: { FOO: 'bar' },
      shell: true,
    },
    modes: [
      { id: 'Plan Mode', label: 'Plan', providerId: 'deveco-plan' },
      { id: 'build', label: 'Build', providerId: 'deveco-build' },
    ],
    defaultModeId: 'build',
    capabilities: ['session', 'modes'],
    version: '1.2.3',
    metadata: { vendor: 'Acme' },
    contextWindow: 123456,
    discoverModels: false,
  }
  const draft = plugin.__test.draftFromAgent(source)
  assert.equal(draft.kind, 'edit')
  assert.equal(draft.modelContextWindow, 123456)
  assert.equal(draft.command, 'deveco')
  assert.equal(draft.cwd, 'C:/work')

  const payload = plugin.__test.draftToPayload({
    ...draft,
    name: 'Edited name',
  })
  assert.equal(JSON.stringify(payload.launch), JSON.stringify({
    command: 'deveco',
    args: ['acp'],
    cwd: 'C:/work',
    env: { FOO: 'bar' },
    shell: true,
  }))
  assert.deepEqual([...payload.modes.map((mode) => mode.providerId)], ['deveco-plan', 'deveco-build'])
  assert.deepEqual([...payload.modes.map((mode) => mode.label)], ['Plan', 'Build'])
  assert.equal(payload.defaultModeId, 'build')
  assert.deepEqual([...payload.capabilities], ['session', 'modes'])
  assert.equal(payload.version, '1.2.3')
  assert.equal(JSON.stringify(payload.metadata), JSON.stringify({ vendor: 'Acme' }))
  assert.equal(payload.modelContextWindow, 123456)
  assert.equal(payload.discoverModels, false)
})

test('agent drafts edit environment variables and shell mode with validation', () => {
  const plugin = loadPlugin()
  const source = {
    id: 'custom-env',
    name: 'Custom Env',
    protocol: 'acp',
    launch: {
      command: 'custom-agent',
      args: ['acp'],
      env: { FOO: 'bar' },
    },
    modes: [{ id: 'default', label: 'Default', providerId: 'custom-env-default' }],
    defaultModeId: 'default',
  }
  const draft = plugin.__test.draftFromAgent(source)
  assert.equal(draft.envText, 'FOO=bar')
  assert.equal(draft.shellMode, 'auto')

  const edited = plugin.__test.draftToPayload({
    ...draft,
    envText: '# comment\nFOO=bar\nNEW=value=with=equals\n',
    shellMode: 'off',
  })
  assert.deepEqual({ ...edited.launch.env }, { FOO: 'bar', NEW: 'value=with=equals' })
  assert.equal(edited.launch.shell, false)

  const cleared = plugin.__test.draftToPayload({ ...draft, envText: '', shellMode: 'auto' })
  assert.equal('env' in cleared.launch, false)
  assert.equal('shell' in cleared.launch, false)

  assert.throws(
    () => plugin.__test.draftToPayload({ ...draft, envText: 'missing-equals' }),
    /invalid environment/,
  )
  assert.throws(
    () => plugin.__test.draftToPayload({ ...draft, envText: 'A=1\nA=2' }),
    /duplicate environment/,
  )
})

test('maps Host-load and probe errors to initialization-friendly messages', () => {
  const plugin = loadPlugin()
  const t = (key, params) => params === undefined ? key : `${key}:${JSON.stringify(params)}`
  assert.equal(plugin.__test.isHostNotReadyError('transport failure for /dsh-agents/list: HTTP 405'), true)
  assert.equal(plugin.__test.isHostNotReadyError('owner required'), false)
  assert.equal(
    plugin.__test.catalogErrorMessage('transport failure for /dsh-agents/list: HTTP 405', t),
    'hostNotReady',
  )
  assert.equal(plugin.__test.catalogErrorMessage('boom', t), 'errorRequestFailed')
  assert.equal(plugin.__test.catalogErrorMessage('boom', t, 'invalid-agent'), 'errorInvalidAgent')
  assert.equal(plugin.__test.catalogErrorMessage('boom', t, 'unknown-endpoint'), 'errorUnknownEndpoint')
  assert.equal(plugin.__test.catalogErrorMessage('boom', t, 'toString'), 'errorRequestFailed')
  assert.equal(
    plugin.__test.probeErrorMessage(Object.assign(new Error('slow'), { code: 'probe-timeout' }), t),
    'testTimeout',
  )
  assert.equal(
    plugin.__test.probeErrorMessage(Object.assign(new Error('cancelled'), { code: 'probe-cancelled' }), t),
    'testCancelled',
  )
  assert.equal(plugin.__test.probeErrorMessage(new Error('ENOENT'), t), 'errorRequestFailed')
  assert.equal(
    plugin.__test.probeErrorMessage(Object.assign(new Error('owner required'), { code: 'permission-denied' }), t),
    'errorPermissionDenied',
  )
  assert.equal(plugin.__test.localizedErrorMessage({ code: 'internal', message: 'raw detail' }, t), 'errorInternal')
  assert.equal(plugin.__test.localizedErrorMessage({ code: '__proto__', message: 'raw detail' }, t), 'errorRequestFailed')
})

test('distinguishes runtime-affecting edits from metadata-only edits', () => {
  const plugin = loadPlugin()
  const source = {
    id: 'custom-1',
    name: 'Custom One',
    protocol: 'acp',
    launch: { command: 'custom-agent', args: ['acp'] },
    modes: [{ id: 'default', label: 'Default', providerId: 'custom-1-default' }],
    defaultModeId: 'default',
  }
  const draft = plugin.__test.draftFromAgent(source)
  assert.equal(plugin.__test.runtimeSettingsChanged(source, draft), false)
  assert.equal(
    plugin.__test.runtimeSettingsChanged(source, {
      ...draft,
      name: 'Renamed',
      description: 'Only display metadata changed',
      defaultModeId: 'default',
    }),
    false,
  )
  assert.equal(plugin.__test.runtimeSettingsChanged(source, { ...draft, argsText: 'acp\n--new' }), true)
  assert.equal(plugin.__test.runtimeSettingsChanged(source, { ...draft, modes: [] }), true)
})

test('catalog store refreshes, saves, and reports RPC failures', async () => {
  const plugin = loadPlugin()
  const calls = []
  const connection = {
    rpc: {
      async call(channel, endpoint, payload) {
        calls.push({ channel, endpoint, payload })
        if (endpoint === 'list') return { ok: true, value: { agents: externals.agents } }
        if (endpoint === 'save') return { ok: true, value: { agent: externals.agents[1] } }
        return { ok: true, value: { removed: 'custom-1' } }
      },
    },
  }
  const store = plugin.__test.createCatalogStore(connection)
  await store.refresh()
  assert.equal(store.getSnapshot().status, 'ready')
  assert.equal(store.getSnapshot().agents.length, 3)
  await store.save({ id: 'custom-1' })
  assert.deepEqual(calls.map((call) => call.endpoint), ['list', 'save', 'list'])
  assert.ok(calls.every((call) => call.channel === '/dsh-agents'))

  const restoreCalls = []
  const restoreStore = plugin.__test.createCatalogStore({
    rpc: {
      async call(_channel, endpoint) {
        restoreCalls.push(endpoint)
        if (endpoint === 'restoreDefaults') return { ok: true, value: { restored: ['deveco'] } }
        return { ok: true, value: { agents: [] } }
      },
    },
  })
  assert.deepEqual(await restoreStore.restoreDefaults(), ['deveco'])
  assert.deepEqual(restoreCalls, ['restoreDefaults', 'list'])

  const resetCalls = []
  const resetStore = plugin.__test.createCatalogStore({
    rpc: {
      async call(_channel, endpoint) {
        resetCalls.push(endpoint)
        if (endpoint === 'resetDefault') return { ok: true, value: { agent: { id: 'deveco' } } }
        return { ok: true, value: { agents: [] } }
      },
    },
  })
  assert.equal((await resetStore.resetDefault('deveco')).id, 'deveco')
  assert.deepEqual(resetCalls, ['resetDefault', 'list'])

  const failing = plugin.__test.createCatalogStore({
    rpc: {
      async call() {
        return { ok: false, error: { code: 'denied', message: 'owner required' } }
      },
    },
  })
  await failing.refresh()
  assert.equal(failing.getSnapshot().status, 'error')
  assert.match(failing.getSnapshot().error, /owner required/)
  assert.equal(failing.getSnapshot().errorCode, 'denied')
})
