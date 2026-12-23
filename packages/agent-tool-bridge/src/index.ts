import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import type { RuntimeMcpServer } from 'dsh-agent-runtime'

function ownPackageVersion(): string {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: unknown }
  if (typeof manifest.version !== 'string' || manifest.version.length === 0) {
    throw new Error('dsh-agent-tool-bridge package.json has no version')
  }
  return manifest.version
}

const PACKAGE_VERSION = ownPackageVersion()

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
  readonly maxConcurrentRequests?: number
  readonly version?: string
  readonly onError?: (error: unknown, context?: { readonly tool?: string }) => void
  /** Additional read-only tools registered alongside the skills adapter. */
  readonly extraTools?: readonly ToolBridgeTool[]
}

export interface RunningSkillsMcpServer {
  readonly server: RuntimeMcpServer
  readonly port: number
  readonly close: () => Promise<void>
}

/** A tool offered by the read-only DSH capability bridge. */
export interface ToolBridgeTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: Readonly<Record<string, unknown>>
  readonly readOnly: true
  invoke(
    args: Record<string, unknown>,
    context: { readonly signal: AbortSignal },
  ): Promise<ToolBridgeToolResult> | ToolBridgeToolResult
}

export interface ToolBridgeToolResult {
  readonly text: string
  readonly isError?: boolean
}

export interface ToolBridgeServerOptions {
  readonly tools: readonly ToolBridgeTool[]
  readonly serverName?: string
  readonly token?: string
  readonly toolTimeoutMs?: number
  readonly maxConcurrentRequests?: number
  readonly version?: string
  readonly onError?: (error: unknown, context?: { readonly tool?: string }) => void
}

export interface RunningToolBridgeServer {
  readonly server: RuntimeMcpServer
  readonly port: number
  readonly close: () => Promise<void>
}

/**
 * A controlled, user-readable failure. Any other thrown error is logged
 * locally and reported to the external agent only as a generic failure.
 */
export class ToolBridgeError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options)
    this.name = 'ToolBridgeError'
  }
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

class ToolBridgeTimeoutError extends Error {}
class ToolBridgeCancelledError extends Error {}

const DEFAULT_MAX_CATALOG_CHARS = 16_000
const DEFAULT_MAX_SKILL_CHARS = 48_000
const DEFAULT_TOOL_TIMEOUT_MS = 30_000
const DEFAULT_MAX_CONCURRENT_REQUESTS = 8
const MAX_REQUEST_BODY_BYTES = 1_048_576
const MCP_PROTOCOL_VERSION = '2025-11-25'
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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

function rpcError(id: unknown, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } }
}

function requestKey(id: unknown): string {
  return `${typeof id}:${String(id)}`
}

function readRequestBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = req.headers['content-length']
    if (typeof declared === 'string') {
      const length = Number(declared)
      if (Number.isFinite(length) && length > maxBytes) {
        req.resume()
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }))
        return
      }
    }
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk: Buffer | string) => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      size += buffer.length
      if (size > maxBytes) {
        tooLarge = true
        chunks.length = 0
        return
      }
      if (!tooLarge) chunks.push(buffer)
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

function waitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new ToolBridgeCancelledError('cancelled'))
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const onAbort = (): void => {
      if (settled) return
      settled = true
      reject(signal.reason ?? new ToolBridgeCancelledError('cancelled'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

/**
 * Start a loopback-only, read-only MCP endpoint for one DSH session.
 * All requests are stateless across initialize/tools calls, and every
 * registered tool is explicitly read-only. Mutating tools belong to a later
 * approval-enforced bridge version.
 */
export async function startToolBridgeServer(
  options: ToolBridgeServerOptions,
): Promise<RunningToolBridgeServer> {
  const tools = [...options.tools]
  const toolsByName = new Map<string, ToolBridgeTool>()
  for (const tool of tools) {
    if (tool.name.length === 0 || !/^[a-zA-Z0-9_-]+$/.test(tool.name)) {
      throw new TypeError('bridge tool names must be non-empty identifiers')
    }
    if (toolsByName.has(tool.name)) throw new TypeError(`duplicate bridge tool name "${tool.name}"`)
    if (tool.readOnly !== true) {
      throw new TypeError(`bridge tool "${tool.name}" is not read-only`)
    }
    toolsByName.set(tool.name, tool)
  }

  const token = options.token ?? randomBytes(24).toString('base64url')
  const endpointPath = `/mcp/${token}`
  const mcpSessionId = randomBytes(16).toString('hex')
  const serverName = options.serverName ?? 'dsh'
  const version = options.version ?? PACKAGE_VERSION
  const toolTimeoutMs = options.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS
  const maxConcurrentRequests = options.maxConcurrentRequests ?? DEFAULT_MAX_CONCURRENT_REQUESTS
  const expectedPath = Buffer.from(endpointPath)
  const logError = options.onError ?? ((error: unknown, context?: { readonly tool?: string }): void => {
    console.error(
      `dsh-agent-tool-bridge: ${context?.tool === undefined ? 'request' : `tool ${context.tool}`} failed`,
      error,
    )
  })
  const activeControllers = new Map<string, AbortController>()
  let activeRequests = 0
  let closing = false

  const sessionHeaders = (): Record<string, string> => ({ 'mcp-session-id': mcpSessionId })

  async function handleRpc(
    message: JsonRpcRequest & Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<JsonRpcResponse> {
    const id = message.id
    const method = message.method as string
    const params = isRecord(message.params) ? message.params : {}
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'dsh-agent-tool-bridge', version },
          instructions: 'Read-only DeepSeek Harness capabilities for this DSH session.',
        },
      }
    }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }
    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            annotations: { readOnlyHint: true },
          })),
        },
      }
    }
    if (method === 'tools/call') {
      const name = typeof params.name === 'string' ? params.name : ''
      const tool = toolsByName.get(name)
      if (tool === undefined) return rpcError(id, -32602, 'Unknown tool')
      if (params.arguments !== undefined && !isRecord(params.arguments)) {
        return rpcError(id, -32602, 'Tool arguments must be an object')
      }
      const args = isRecord(params.arguments) ? params.arguments : {}
      try {
        const result = await waitWithSignal(
          Promise.resolve().then(() => tool.invoke(args, { signal })),
          signal,
        )
        return {
          jsonrpc: '2.0',
          id,
          result: toolResult(result.text, result.isError === true),
        }
      } catch (error) {
        if (error instanceof ToolBridgeTimeoutError) {
          return { jsonrpc: '2.0', id, result: toolResult('The tool call timed out.', true) }
        }
        if (error instanceof ToolBridgeCancelledError) {
          return rpcError(id, -32800, 'Request cancelled')
        }
        logError(error, { tool: name })
        if (error instanceof ToolBridgeError) {
          return { jsonrpc: '2.0', id, result: toolResult(error.message, true) }
        }
        return { jsonrpc: '2.0', id, result: toolResult('The tool call failed.', true) }
      }
    }
    return rpcError(id, -32601, 'Method not found')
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
    const suppliedSession = req.headers['mcp-session-id']
    if (suppliedSession !== undefined && suppliedSession !== mcpSessionId) {
      writeJson(res, 400, rpcError(null, -32600, 'Invalid MCP session'))
      return
    }
    let raw: string
    try {
      raw = await readRequestBody(req, MAX_REQUEST_BODY_BYTES)
    } catch (error) {
      const status = (error as { statusCode?: unknown }).statusCode === 413 ? 413 : 400
      writeJson(
        res,
        status,
        rpcError(null, status === 413 ? -32600 : -32700, status === 413 ? 'Request body too large' : 'Unable to read request'),
      )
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
    const hasId = Object.prototype.hasOwnProperty.call(parsed, 'id')
    const id = hasId ? (parsed as Record<string, unknown>).id : undefined
    const validId = id === null || typeof id === 'string' || typeof id === 'number'
    if (parsed.jsonrpc !== '2.0' || typeof parsed.method !== 'string'
      || (hasId && !validId)) {
      writeJson(res, 400, rpcError(validId ? id : null, -32600, 'Invalid Request'))
      return
    }
    if (!hasId) {
      // Cancellation is a notification. Abort the matching in-flight call so a
      // slow backend does not keep working after the external agent gave up.
      if (parsed.method === 'notifications/cancelled' && isRecord(parsed.params)) {
        const requestId = parsed.params.requestId
        if (requestId !== undefined && requestId !== null) {
          const controller = activeControllers.get(requestKey(requestId))
          if (controller !== undefined && !controller.signal.aborted) {
            controller.abort(new ToolBridgeCancelledError('cancelled'))
          }
        }
      }
      res.writeHead(202, sessionHeaders()).end()
      return
    }
    const message = parsed as JsonRpcRequest & Record<string, unknown>
    const controller = new AbortController()
    const timer = setTimeout(() => {
      if (!controller.signal.aborted) controller.abort(new ToolBridgeTimeoutError('timeout'))
    }, toolTimeoutMs)
    const key = requestKey(id)
    activeControllers.set(key, controller)
    try {
      const response = await handleRpc(message, controller.signal)
      writeJson(res, 200, response, sessionHeaders())
    } finally {
      clearTimeout(timer)
      if (activeControllers.get(key) === controller) activeControllers.delete(key)
    }
  }

  const logServerError = (error: Error): void => {
    console.error('dsh-agent-tool-bridge: MCP server error:', error)
  }
  const server: Server = createServer((req, res) => {
    if (closing) {
      res.writeHead(503).end()
      return
    }
    if (activeRequests >= maxConcurrentRequests) {
      writeJson(res, 429, rpcError(null, -32000, 'Too many concurrent requests'))
      return
    }
    activeRequests += 1
    void handleRequest(req, res)
      .catch((error) => {
        logError(error)
        if (!res.headersSent) {
          writeJson(res, 500, rpcError(null, -32603, 'Internal error'))
        } else {
          res.destroy()
        }
      })
      .finally(() => {
        activeRequests -= 1
      })
  })
  // net.Server emits `error` for accept-time failures (for example EMFILE);
  // without a listener Node would terminate the whole DSH host process.
  server.on('error', logServerError)

  let closePromise: Promise<void> | undefined
  const close = (): Promise<void> => {
    if (closePromise !== undefined) return closePromise
    closing = true
    for (const controller of activeControllers.values()) {
      if (!controller.signal.aborted) controller.abort(new ToolBridgeCancelledError('closing'))
    }
    closePromise = (async () => {
      if (server.listening) {
        const done = new Promise<void>((resolve) => {
          server.close(() => resolve())
        })
        server.closeAllConnections()
        await done
      }
      server.off('error', logServerError)
    })()
    return closePromise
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

/** Start the read-only skills adapter on the generic capability bridge. */
export async function startSkillsMcpServer(
  options: SkillsMcpServerOptions,
): Promise<RunningSkillsMcpServer> {
  const maxCatalogChars = options.maxCatalogChars ?? DEFAULT_MAX_CATALOG_CHARS
  const maxSkillChars = options.maxSkillChars ?? DEFAULT_MAX_SKILL_CHARS
  const tools: ToolBridgeTool[] = [
    {
      name: 'skills_list',
      description: 'List the DeepSeek Harness (DSH) skills available to this session: names, descriptions, sources. Read-only.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      readOnly: true,
      async invoke(_args, { signal }) {
        return { text: formatCatalog(await options.backend.list(signal), maxCatalogChars) }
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
      readOnly: true,
      async invoke(args, { signal }) {
        const skillName = typeof args.name === 'string' ? args.name.trim() : ''
        if (skillName.length === 0 || skillName.length > 200
          || !SKILL_NAME_PATTERN.test(skillName)) {
          return {
            text: 'skills_load requires a kebab-case skill name of at most 200 characters.',
            isError: true,
          }
        }
        const skill = await options.backend.load(skillName, signal)
        if (skill === undefined) {
          return {
            text: `DSH skill "${skillName}" is not available for this session.`,
            isError: true,
          }
        }
        return { text: formatSkill(skill, maxSkillChars) }
      },
    },
  ]
  return startToolBridgeServer({
    tools: [...tools, ...(options.extraTools ?? [])],
    serverName: options.serverName ?? 'dsh',
    ...(options.token === undefined ? {} : { token: options.token }),
    ...(options.toolTimeoutMs === undefined ? {} : { toolTimeoutMs: options.toolTimeoutMs }),
    ...(options.maxConcurrentRequests === undefined
      ? {}
      : { maxConcurrentRequests: options.maxConcurrentRequests }),
    ...(options.version === undefined ? {} : { version: options.version }),
    ...(options.onError === undefined ? {} : { onError: options.onError }),
  })
}
