import test from 'node:test'
import assert from 'node:assert/strict'
import { AgentSessionBindingStore } from '../dist/session-bindings.js'

const binding = {
  runtimeId: 'deveco',
  runtimeSessionId: 'acp-session-1',
  cwd: '/workspace/project',
  fingerprint: 'launch-fp-1',
}

test('persists session bindings through storageDomain and validates records', async () => {
  const records = new Map()
  let openedSpec
  let closes = 0
  const ctx = {
    get(name) {
      if (name !== 'storageDomain') return undefined
      return {
        async open(spec) {
          openedSpec = spec
          return {
            table(tableName) {
              assert.equal(tableName, 'sessions')
              return {
                get: (key) => records.get(key),
                put: async (key, value) => { records.set(key, value) },
                delete: async (key) => records.delete(key),
              }
            },
            async close() { closes += 1 },
          }
        },
      }
    },
  }
  const store = new AgentSessionBindingStore(ctx)

  assert.equal(await store.load('dsh-1'), undefined)
  await store.save('dsh-1', binding)
  assert.equal(openedSpec.name, 'dsh_agents_sessions')
  assert.equal(openedSpec.version, 1)
  assert.equal(records.get('dsh-1').runtimeSessionId, 'acp-session-1')
  assert.equal(typeof records.get('dsh-1').updatedAt, 'string')
  assert.deepEqual(await store.load('dsh-1'), binding)

  const schema = openedSpec.tables.sessions.valueSchema
  assert.equal(schema.parse(records.get('dsh-1')).runtimeId, 'deveco')
  assert.throws(() => schema.parse({ runtimeId: 'deveco' }), TypeError)

  const withInstructions = { ...binding, instructionIds: ['id:ctx-1', 'content:abc'] }
  await store.save('dsh-ctx', withInstructions)
  assert.deepEqual(await store.load('dsh-ctx'), withInstructions)
  const storedCtx = records.get('dsh-ctx')
  assert.throws(() => schema.parse({ ...storedCtx, instructionIds: [''] }), TypeError)
  assert.throws(() => schema.parse({ ...storedCtx, instructionIds: Array(129).fill('id:x') }), TypeError)

  await store.remove('dsh-1')
  assert.equal(await store.load('dsh-1'), undefined)
  await store.dispose()
  assert.equal(closes, 1)
  await store.save('dsh-2', binding)
  assert.equal(records.has('dsh-2'), false)
})

test('degrades to a no-op store when storageDomain is absent', async () => {
  const store = new AgentSessionBindingStore({ get: () => undefined })
  const warnings = []
  const originalWarn = console.warn
  console.warn = (...args) => { warnings.push(args.join(' ')) }
  try {
    assert.equal(await store.load('dsh-missing'), undefined)
    await store.save('dsh-missing', binding)
    await store.save('dsh-missing-2', binding)
    await store.remove('dsh-missing')
    await store.dispose()
  } finally {
    console.warn = originalWarn
  }
  assert.equal(warnings.filter((line) => /storageDomain is unavailable/.test(line)).length, 1)
})

test('removes stale bindings when the DSH session no longer exists', async () => {
  const records = new Map([['dsh-gone', binding]])
  const ctx = {
    get(name) {
      if (name === 'storageDomain') {
        return {
          async open() {
            return {
              table() {
                return {
                  get: (key) => records.get(key),
                  put: async (key, value) => { records.set(key, value) },
                  delete: async (key) => records.delete(key),
                }
              },
              async close() {},
            }
          },
        }
      }
      if (name === 'agents') return { get: () => undefined }
      return undefined
    },
  }
  const store = new AgentSessionBindingStore(ctx)
  assert.equal(await store.load('dsh-gone'), undefined)
  assert.equal(records.has('dsh-gone'), false)
  await store.dispose()
})
