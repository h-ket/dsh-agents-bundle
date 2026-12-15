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
          || name === 'conversation.session.header.actions',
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

  assert.equal(registrations.length, 5)
  const presetSeat = registrations.find((entry) => entry.options.name === 'conversation.input.left')
  const rightSeat = registrations.find((entry) => entry.options.name === 'conversation.input.right')
  const modelSeat = registrations.find((entry) => entry.options.name === 'conversation.input.model')
  const heroSeat = registrations.find((entry) => entry.options.name === 'conversation.hero.agentPreset')
  const headerSeat = registrations.find((entry) => entry.options.name === 'conversation.session.header.actions')
  assert.equal(presetSeat.options.id, 'agent-preset')
  assert.equal(presetSeat.options.priority, -1)
  assert.equal(rightSeat.options.id, 'agent-mode')
  assert.equal(modelSeat.options.priority, -1)
  assert.equal(heroSeat.options.priority, -1)
  assert.equal(headerSeat.options.priority, -1)
  const face = rightSeat.options.inject('session-1').face
  assert.deepEqual((await face.loadPresets()).map((preset) => preset.id), ['standard'])
  assert.equal(await face.currentPreset('session-1'), 'standard')
  assert.equal(face.started('session-1'), true)
  assert.equal(await face.selectPreset('session-1', 'standard'), undefined)
  assert.deepEqual(face.directory('session-1'), { marker: 'directory' })
})
