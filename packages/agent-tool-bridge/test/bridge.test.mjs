import test from 'node:test'
import assert from 'node:assert/strict'
import { startSkillsMcpServer } from '../dist/index.js'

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

async function rpc(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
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
    assert.equal(unknownTool.value.result.isError, true)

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
  }
  await assert.rejects(() => fetch(running.server.url, { method: 'POST', body: '{}' }))
})

test('turns backend failures into MCP tool errors and truncates oversized text', async () => {
  const running = await start({
    backend: backend({
      async list() { throw new Error('skills registry unavailable') },
    }),
    maxCatalogChars: 24,
    maxSkillChars: 24,
  })
  try {
    const failed = await rpc(running.server.url, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'skills_list', arguments: {} },
    })
    assert.equal(failed.value.result.isError, true)
    assert.match(failed.value.result.content[0].text, /skills registry unavailable/)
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
