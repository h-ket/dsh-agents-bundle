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
})
