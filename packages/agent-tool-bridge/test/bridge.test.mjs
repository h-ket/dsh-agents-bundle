import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  startSkillsMcpServer,
  startToolBridgeServer,
  ToolBridgeError,
} from '../dist/index.js'

const packageVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

const skills = [
  {
    name: 'alpha-skill',
    description: 'First probe skill',
    whenToUse: 'When testing skill listing',
    source: 'project-dsh',
    provider: 'filesystem',
    content: '# Alpha\n\nFollow the alpha instructions.',
  },
  {
    name: 'beta-skill',
    description: 'Second probe skill',
    content: 'Beta body',
  },
]

function backend(overrides = {}) {
  return {
    async list() { return { skills, complete: true } },
    async load(name) { return skills.find((skill) => skill.name === name) },
    ...overrides,
  }
}

async function start(extra = {}) {
  return startSkillsMcpServer({
    backend: backend(),
    token: 'probe-token',
    ...extra,
  })
}

async function rpc(url, body, headers = {}) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  return { response, text, value: text.length > 0 ? JSON.parse(text) : undefined }
}

test('serves the read-only skills MCP protocol on an authenticated loopback endpoint', async () => {
  const running = await start()
  try {
    assert.match(running.server.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp\/probe-token$/)
    assert.equal(running.server.name, 'dsh')
    assert.equal(running.server.type, 'http')

    const unauthorized = await fetch(running.server.url.replace('probe-token', 'wrong-token'), {
      method: 'POST',
      body: '{}',
    })
    assert.equal(unauthorized.status, 404)

    const get = await fetch(running.server.url)
    assert.equal(get.status, 405)

    const init = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: { roots: {} },
        clientInfo: { name: 'opencode', version: '0.3.0-stable' },
      },
    })
    assert.equal(init.response.status, 200)
    assert.ok(init.response.headers.get('mcp-session-id'))
    assert.equal(init.value.result.protocolVersion, '2025-11-25')
    assert.deepEqual(init.value.result.capabilities, { tools: {} })
    assert.equal(init.value.result.serverInfo.name, 'dsh-agent-tool-bridge')
    assert.equal(init.value.result.serverInfo.version, packageVersion)

    const initialized = await rpc(running.server.url, {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    })
    assert.equal(initialized.response.status, 202)
    assert.equal(initialized.text, '')

    const list = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    })
    assert.deepEqual(list.value.result.tools.map((tool) => tool.name), ['skills_list', 'skills_load'])
    assert.deepEqual(list.value.result.tools[1].inputSchema.required, ['name'])

    const catalog = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'skills_list', arguments: {} },
    })
    const catalogText = catalog.value.result.content[0].text
    assert.match(catalogText, /alpha-skill: First probe skill/)
    assert.match(catalogText, /When to use: When testing skill listing/)
    assert.match(catalogText, /beta-skill: Second probe skill/)
    assert.equal(catalog.value.result.isError, false)

    const loaded = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'skills_load', arguments: { name: 'alpha-skill' } },
    })
    assert.equal(loaded.value.result.isError, false)
    assert.match(loaded.value.result.content[0].text, /# DSH skill: alpha-skill/)
    assert.match(loaded.value.result.content[0].text, /Follow the alpha instructions\./)

    const missing = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'skills_load', arguments: { name: 'missing-skill' } },
    })
    assert.equal(missing.value.result.isError, true)
    assert.match(missing.value.result.content[0].text, /not available/)

    const unknownTool = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'unknown_tool', arguments: {} },
    })
    assert.equal(unknownTool.value.error.code, -32602)

    const unknownMethod = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 6,
      method: 'resources/list',
    })
    assert.equal(unknownMethod.value.error.code, -32601)

    // A resumed ACP session may initialize the same stateless endpoint again.
    const reinit = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 7,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25' },
    })
    assert.equal(reinit.value.result.protocolVersion, '2025-11-25')
  } finally {
    await running.close()
    await running.close()
  }
  await assert.rejects(() => fetch(running.server.url, { method: 'POST', body: '{}' }))
})

test('turns backend failures into MCP tool errors and truncates oversized text', async () => {
  const logged = []
  const running = await start({
    backend: backend({
      async list() { throw new Error('skills registry unavailable') },
    }),
    maxCatalogChars: 24,
    maxSkillChars: 24,
    onError: (error, context) => { logged.push({ error, context }) },
  })
  try {
    const failed = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'skills_list', arguments: {} },
    })
    assert.equal(failed.value.result.isError, true)
    assert.equal(failed.value.result.content[0].text, 'The tool call failed.')
    assert.doesNotMatch(failed.value.result.content[0].text, /registry|skills_list|dsh-/i)
    assert.equal(logged.length, 1)
    assert.equal(logged[0].context.tool, 'skills_list')
  } finally {
    await running.close()
  }

  const truncated = await start({
    backend: backend({ async list() { return { skills, complete: true } } }),
    maxCatalogChars: 24,
    maxSkillChars: 24,
  })
  try {
    const catalog = await rpc(truncated.server.url, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'skills_list', arguments: {} },
    })
    assert.match(catalog.value.result.content[0].text, /truncated\)$/)
    const loaded = await rpc(truncated.server.url, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'skills_load', arguments: { name: 'alpha-skill' } },
    })
    assert.match(loaded.value.result.content[0].text, /truncated\)$/)
  } finally {
    await truncated.close()
  }
})

test('warns when skill discovery is incomplete', async () => {
  const running = await start({
    backend: backend({ async list() { return { skills, complete: false } } }),
  })
  try {
    const catalog = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'skills_list', arguments: {} },
    })
    assert.match(catalog.value.result.content[0].text, /skill discovery was incomplete/)
    assert.equal(catalog.value.result.isError, false)
  } finally {
    await running.close()
  }
})

test('returns supported protocol version and validates JSON-RPC request shapes', async () => {
  const running = await start()
  try {
    const init = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '1999-01-01' },
    })
    assert.equal(init.value.result.protocolVersion, '2025-11-25')

    const ping = await rpc(running.server.url, { jsonrpc: '2.0', id: 2, method: 'ping' })
    assert.deepEqual(ping.value.result, {})

    const invalidJson = await fetch(running.server.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    })
    assert.equal(invalidJson.status, 400)
    assert.equal((await invalidJson.json()).error.code, -32700)

    const batch = await rpc(running.server.url, [])
    assert.equal(batch.response.status, 400)
    assert.equal(batch.value.error.code, -32600)

    const badVersion = await rpc(running.server.url, {
      jsonrpc: '1.0',
      id: 3,
      method: 'ping',
    })
    assert.equal(badVersion.response.status, 400)
    assert.equal(badVersion.value.error.code, -32600)

    const missingMethod = await rpc(running.server.url, { jsonrpc: '2.0', id: 4 })
    assert.equal(missingMethod.response.status, 400)
    assert.equal(missingMethod.value.error.code, -32600)

    const badArgs = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'skills_load', arguments: [] },
    })
    assert.equal(badArgs.value.error.code, -32602)

    for (const name of ['', 'Bad_Name', 'x'.repeat(201)]) {
      const invalidName = await rpc(running.server.url, {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'skills_load', arguments: { name } },
      })
      assert.equal(invalidName.value.result.isError, true)
      assert.match(invalidName.value.result.content[0].text, /kebab-case/)
    }

    const wrongSession = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 7,
      method: 'ping',
    }, { 'mcp-session-id': '0000' })
    assert.equal(wrongSession.response.status, 400)
  } finally {
    await running.close()
  }
})

test('rejects oversized request bodies with 413 before reading them', async () => {
  const running = await start()
  try {
    const response = await fetch(running.server.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(1_048_577),
    })
    assert.equal(response.status, 413)
    const value = await response.json()
    assert.equal(value.error.code, -32600)
  } finally {
    await running.close()
  }
})

test('enforces the concurrent request limit', async () => {
  let enteredResolve
  let release
  const entered = new Promise((resolve) => { enteredResolve = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const running = await start({
    maxConcurrentRequests: 1,
    backend: backend({
      async list() {
        enteredResolve()
        await gate
        return { skills, complete: true }
      },
    }),
  })
  try {
    const first = rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'skills_list', arguments: {} },
    })
    await entered
    const second = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'skills_list', arguments: {} },
    })
    assert.equal(second.response.status, 429)
    assert.equal(second.value.error.code, -32000)
    release()
    const finished = await first
    assert.equal(finished.response.status, 200)
    assert.equal(finished.value.result.isError, false)
  } finally {
    release()
    await running.close()
  }
})

test('times out a tool that ignores its abort signal', async () => {
  const errors = []
  const running = await start({
    toolTimeoutMs: 25,
    onError: (error, context) => errors.push({ error, context }),
    backend: backend({ async list() { return await new Promise(() => {}) } }),
  })
  try {
    const started = Date.now()
    const result = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'skills_list', arguments: {} },
    })
    const elapsed = Date.now() - started
    assert.ok(elapsed < 2_000, `timeout took ${elapsed}ms`)
    assert.equal(result.response.status, 200)
    assert.equal(result.value.result.isError, true)
    assert.match(result.value.result.content[0].text, /timed out/)
    assert.equal(errors.length, 0)
  } finally {
    await running.close()
  }
})

test('cancels an in-flight tool call by JSON-RPC request id', async () => {
  let enteredResolve
  let toolSignal
  const entered = new Promise((resolve) => { enteredResolve = resolve })
  const running = await start({
    backend: backend({
      async list(signal) {
        toolSignal = signal
        enteredResolve()
        return await new Promise(() => {})
      },
    }),
  })
  try {
    const pending = rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 41,
      method: 'tools/call',
      params: { name: 'skills_list', arguments: {} },
    })
    await entered
    const cancelled = await rpc(running.server.url, {
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 41, reason: 'no longer needed' },
    })
    assert.equal(cancelled.response.status, 202)
    const result = await pending
    assert.equal(result.value.error.code, -32800)
    assert.equal(toolSignal.aborted, true)
  } finally {
    await running.close()
  }
})

test('generic read-only tool bridge rejects mutating or duplicate registrations', async () => {
  const running = await startToolBridgeServer({
    token: 'generic-token',
    tools: [{
      name: 'probe_read',
      description: 'Read a probe value',
      inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] },
      readOnly: true,
      invoke: async (args) => {
        if (args.value === 'fail') throw new Error('secret-internal-detail')
        if (args.value === 'controlled') throw new ToolBridgeError('Controlled failure.')
        return { text: `read:${String(args.value)}` }
      },
    }],
    onError: () => {},
  })
  try {
    const listed = await rpc(running.server.url, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
    assert.deepEqual(listed.value.result.tools[0].annotations, { readOnlyHint: true })
    const ok = await rpc(running.server.url, {
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'probe_read', arguments: { value: 'ok' } },
    })
    assert.equal(ok.value.result.content[0].text, 'read:ok')
    const generic = await rpc(running.server.url, {
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'probe_read', arguments: { value: 'fail' } },
    })
    assert.equal(generic.value.result.isError, true)
    assert.equal(generic.value.result.content[0].text, 'The tool call failed.')
    assert.doesNotMatch(generic.value.result.content[0].text, /secret-internal-detail/)
    const controlled = await rpc(running.server.url, {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'probe_read', arguments: { value: 'controlled' } },
    })
    assert.equal(controlled.value.result.isError, true)
    assert.equal(controlled.value.result.content[0].text, 'Controlled failure.')
  } finally {
    await running.close()
  }
  await assert.rejects(() => startToolBridgeServer({
    tools: [{
      name: 'write_probe',
      description: 'not allowed',
      inputSchema: { type: 'object' },
      readOnly: false,
      invoke: () => ({ text: 'no' }),
    }],
  }), /not read-only/)
  await assert.rejects(() => startToolBridgeServer({
    tools: [
      { name: 'dup', description: 'a', inputSchema: {}, readOnly: true, invoke: () => ({ text: 'a' }) },
      { name: 'dup', description: 'b', inputSchema: {}, readOnly: true, invoke: () => ({ text: 'b' }) },
    ],
  }), /duplicate/)
})
