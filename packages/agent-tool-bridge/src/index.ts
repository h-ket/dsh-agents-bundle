import { randomBytes, timingSafeEqual } from 'node:crypto'
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import type { RuntimeMcpServer } from 'dsh-agent-runtime'

/** Read-only skill summary exposed to an external agent. */
export interface SkillBridgeSummary {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly source?: string
  readonly provider?: string
  readonly path?: string
}

/** Full skill body loaded on demand by the bridge. */
export interface SkillBridgeDefinition extends SkillBridgeSummary {
  readonly content: string
}

export interface SkillBridgeCatalog {
  readonly skills: readonly SkillBridgeSummary[]
  readonly complete: boolean
}

/** Source of model-invocable skills for one DSH session. */
export interface SkillBridgeBackend {
  list(signal: AbortSignal): Promise<SkillBridgeCatalog>
  load(name: string, signal: AbortSignal): Promise<SkillBridgeDefinition | undefined>
}

export interface SkillsMcpServerOptions {
  readonly backend: SkillBridgeBackend
  /** ACP server name; external agents prefix visible tool names with it. */
  readonly serverName?: string
  /** Override the generated bearer path token (primarily for tests). */
  readonly token?: string
  readonly maxCatalogChars?: number
  readonly maxSkillChars?: number
  readonly toolTimeoutMs?: number
  readonly version?: string
}

export interface RunningSkillsMcpServer {
  readonly server: RuntimeMcpServer
  readonly port: number
  readonly close: () => Promise<void>
}

interface JsonRpcRequest {
  readonly jsonrpc?: unknown
  readonly id?: unknown
  readonly method?: unknown
  readonly params?: unknown
}

interface JsonRpcResponse {
  readonly jsonrpc: '2.0'
  readonly id: unknown
  readonly result?: unknown
  readonly error?: { readonly code: number; readonly message: string }
}

const DEFAULT_MAX_CATALOG_CHARS = 16_000
const DEFAULT_MAX_SKILL_CHARS = 48_000
const DEFAULT_TOOL_TIMEOUT_MS = 30_000
const MAX_REQUEST_BODY_BYTES = 1_048_576
const MCP_PROTOCOL_VERSION = '2025-11-25'

const TOOL_DEFINITIONS = [
  {
    name: 'skills_list',
    description: 'List the DeepSeek Harness (DSH) skills available to this session: names, descriptions, sources. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'skills_load',
    description: 'Load the full instructions of one DeepSeek Harness (DSH) skill by exact name. Read-only; call skills_list first.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Exact skill name from skills_list' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function truncate(text: string, maxChars: number, label: string): string {
  if (text.length <= maxChars) return text
  let end = Math.max(0, maxChars)
  if (end > 0 && end < text.length) {
    const last = text.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff) end -= 1
  }
  return `${text.slice(0, end)}\n… (${label} truncated)`
}

function formatCatalog(catalog: SkillBridgeCatalog, maxChars: number): string {
  const skills = catalog.skills
  if (skills.length === 0) {
    return catalog.complete
      ? 'No DSH skills are available for this session.'
      : 'No DSH skills were discovered, but skill discovery was incomplete; retry later.'
  }
  const lines = skills.map((skill) => {
    const source = skill.source === undefined ? '' : ` [source: ${skill.source}]`
    const when = skill.whenToUse === undefined || skill.whenToUse.length === 0
      ? ''
      : `\n  When to use: ${skill.whenToUse}`
    return `- ${skill.name}: ${skill.description}${source}${when}`
  })
  const body = truncate(`Available DSH skills:\n${lines.join('\n')}`, maxChars, 'skill catalog')
  return catalog.complete
    ? body
    : `${body}\n\nWarning: skill discovery was incomplete; some available skills may be missing. Retry later.`
}

function formatSkill(skill: SkillBridgeDefinition, maxChars: number): string {
  const header = [
    `# DSH skill: ${skill.name}`,
    skill.description,
    ...(skill.whenToUse === undefined || skill.whenToUse.length === 0
      ? []
      : [`When to use: ${skill.whenToUse}`]),
    ...(skill.source === undefined ? [] : [`Source: ${skill.source}`]),
  ].join('\n')
  return truncate(`${header}\n\n---\n\n${skill.content}`, maxChars, 'skill content')
}

function toolResult(text: string, isError = false): Record<string, unknown> {
  return {
    content: [{ type: 'text', text }],
    isError,
  }
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk: Buffer | string) => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      size += buffer.length
      if (size > MAX_REQUEST_BODY_BYTES) {
        tooLarge = true
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (tooLarge) {
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }))
        return
      }
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', reject)
  })
}

function writeJson(
  res: ServerResponse,
  status: number,
  value: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    ...extraHeaders,
  })
  res.end(body)
}

function rpcError(id: unknown, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } }
}

/**
 * Start a loopback-only Streamable HTTP MCP endpoint for one DSH session.
 * The endpoint is stateless across initialize/tools calls, so a resumed ACP
 * session can initialize the same URL again without losing tools.
 */
export async function startSkillsMcpServer(
  options: SkillsMcpServerOptions,
): Promise<RunningSkillsMcpServer> {
  const token = options.token ?? randomBytes(24).toString('base64url')
  const endpointPath = `/mcp/${token}`
  const mcpSessionId = randomBytes(16).toString('hex')
  const serverName = options.serverName ?? 'dsh'
  const version = options.version ?? '0.1.5'
  const maxCatalogChars = options.maxCatalogChars ?? DEFAULT_MAX_CATALOG_CHARS
  const maxSkillChars = options.maxSkillChars ?? DEFAULT_MAX_SKILL_CHARS
  const toolTimeoutMs = options.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS
  const expectedPath = Buffer.from(endpointPath)

  async function invokeTool(params: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>> {
    const name = typeof params.name === 'string' ? params.name : ''
    const args = isRecord(params.arguments) ? params.arguments : {}
    try {
      if (name === 'skills_list') {
        const catalog = await options.backend.list(signal)
        return toolResult(formatCatalog(catalog, maxCatalogChars))
      }
      if (name === 'skills_load') {
        const skillName = typeof args.name === 'string' ? args.name.trim() : ''
        if (skillName.length === 0 || skillName.length > 200) {
          return toolResult('skills_load requires a non-empty skill name of at most 200 characters.', true)
        }
        const skill = await options.backend.load(skillName, signal)
        if (skill === undefined) {
          return toolResult(`DSH skill "${skillName}" is not available for this session.`, true)
        }
        return toolResult(formatSkill(skill, maxSkillChars))
      }
      return toolResult(`Unknown DSH bridge tool: ${name || '(missing name)'}`, true)
    } catch (error) {
      return toolResult(`DSH skill lookup failed: ${errorMessage(error)}`, true)
    }
  }

  async function handleRpc(
    message: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<JsonRpcResponse | undefined> {
    const id = message.id
    if (message.method === undefined) {
      return rpcError(id, -32600, 'Invalid Request')
    }
    if (typeof message.method !== 'string') {
      return rpcError(id, -32600, 'Invalid Request')
    }
    const method = message.method
    const params = isRecord(message.params) ? message.params : {}
    if (method === 'initialize') {
      const requested = typeof params.protocolVersion === 'string'
        ? params.protocolVersion
        : MCP_PROTOCOL_VERSION
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requested,
          capabilities: { tools: {} },
          serverInfo: { name: 'dsh-agent-tool-bridge', version },
          instructions: 'Read-only access to DeepSeek Harness skills for this DSH session.',
        },
      }
    }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOL_DEFINITIONS } }
    if (method === 'tools/call') {
      return { jsonrpc: '2.0', id, result: await invokeTool(params, signal) }
    }
    return rpcError(id, -32601, `Method not found: ${method}`)
  }

  async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const suppliedPath = Buffer.from(url.pathname)
    const authorized = suppliedPath.length === expectedPath.length
      && timingSafeEqual(suppliedPath, expectedPath)
    if (!authorized) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not Found')
      return
    }
    if (req.method === 'GET') {
      res.writeHead(405, { allow: 'POST' }).end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' }).end()
      return
    }
    let raw: string
    try {
      raw = await readRequestBody(req)
    } catch (error) {
      const status = (error as { statusCode?: unknown }).statusCode === 413 ? 413 : 400
      writeJson(res, status, rpcError(null, -32700, `Unable to read request: ${errorMessage(error)}`))
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      writeJson(res, 400, rpcError(null, -32700, 'Parse error'))
      return
    }
    if (!isRecord(parsed)) {
      writeJson(res, 400, rpcError(null, -32600, 'Invalid Request'))
      return
    }
    const message = parsed as JsonRpcRequest & Record<string, unknown>
    const hasId = Object.prototype.hasOwnProperty.call(parsed, 'id')
    if (!hasId) {
      // Notifications such as notifications/initialized and
      // notifications/cancelled do not receive a JSON-RPC result.
      res.writeHead(202, { 'mcp-session-id': mcpSessionId }).end()
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), toolTimeoutMs)
    try {
      const response = await handleRpc(message, controller.signal)
      if (response === undefined) {
        res.writeHead(202, { 'mcp-session-id': mcpSessionId }).end()
        return
      }
      writeJson(res, 200, response, { 'mcp-session-id': mcpSessionId })
    } finally {
      clearTimeout(timer)
    }
  }

  let closing = false
  const server: Server = createServer((req, res) => {
    if (closing) {
      res.writeHead(503).end()
      return
    }
    void handleRequest(req, res).catch((error) => {
      if (!res.headersSent) {
        writeJson(res, 500, rpcError(null, -32603, `Internal error: ${errorMessage(error)}`))
      } else {
        res.destroy()
      }
    })
  })
  const logServerError = (error: Error): void => {
    console.error('dsh-agent-tool-bridge: MCP server error:', error)
  }
  // net.Server emits `error` for accept-time failures (for example EMFILE);
  // without a listener Node would terminate the whole DSH host process.
  server.on('error', logServerError)

  const close = async (): Promise<void> => {
    if (closing) return
    closing = true
    if (!server.listening) return
    const done = new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
    server.closeAllConnections()
    await done
    server.off('error', logServerError)
  }

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error)
      server.once('error', onError)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', onError)
        resolve()
      })
    })
  } catch (error) {
    await close().catch(() => {})
    throw error
  }
  const address = server.address()
  if (address === null || typeof address === 'string') {
    await close()
    throw new Error('MCP bridge failed to obtain a loopback TCP port')
  }
  const url = `http://127.0.0.1:${address.port}${endpointPath}`
  const runtimeServer: RuntimeMcpServer = {
    type: 'http',
    name: serverName,
    url,
  }
  return {
    server: runtimeServer,
    port: address.port,
    close,
  }
}
