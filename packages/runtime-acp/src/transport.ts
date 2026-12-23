import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import {
  ndJsonStream,
  type AgentApp,
  type ClientApp,
  type ClientConnection,
} from '@agentclientprotocol/sdk'

function quotePosix(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function quoteCmd(value: string): string {
  if (value.length > 0 && !/[\s"&|<>^()%!]/.test(value)) return value
  return `"${value.replace(/"/g, '\\"')}"`
}

const DIAGNOSTIC_SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g,
  /(?:^|[^A-Za-z0-9])(?:sk|rk)-[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\boc_sk_[A-Za-z0-9_-]{16,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b(?:xox[baprs]|xapp)-[A-Za-z0-9-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
]

/** Redact high-confidence secrets and bound the diagnostic tail returned by health/diagnostics. */
export function redactDiagnosticText(text: string, maxChars = 4096): string {
  let redacted = text
  for (const pattern of DIAGNOSTIC_SECRET_PATTERNS) {
    pattern.lastIndex = 0
    redacted = redacted.replace(pattern, '[REDACTED]')
  }
  return redacted.length <= maxChars ? redacted : redacted.slice(-maxChars)
}

/**
 * Terminate the spawned ACP CLI and, on Windows, the cmd.exe child tree.
 * Killing only cmd.exe can leave the real CLI process alive and keep an
 * in-flight handshake pending forever after a cancelled probe.
 */
function terminateProcessTree(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  if (process.platform !== 'win32' || child.pid === undefined) {
    try {
      child.kill()
    } catch {
      // The process may already be gone.
    }
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    let killer
    try {
      killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      })
    } catch {
      try {
        child.kill()
      } catch {
        // The process may already be gone.
      }
      resolve()
      return
    }
    let settled = false
    const settle = () => {
      if (settled) return
      settled = true
      resolve()
    }
    killer.once('error', () => {
      try {
        child.kill()
      } catch {
        // The process may already be gone.
      }
      settle()
    })
    killer.once('exit', settle)
  })
}

/** A connection source for an ACP client. */
export interface AcpTransport {
  connect(client: ClientApp): ClientConnection | Promise<ClientConnection>
  close?(): Promise<void> | void
  diagnostics?(): string
}

/**
 * In-process ACP transport for tests and embedded agents. Production agents
 * normally use StdioAcpTransport.
 */
export class InProcessAcpTransport implements AcpTransport {
  constructor(private readonly agentApp: AgentApp) {}

  connect(client: ClientApp): ClientConnection {
    return client.connect(this.agentApp)
  }
}

export interface StdioAcpTransportOptions {
  readonly command: string
  readonly args?: readonly string[]
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string>>
  /**
   * Optional environment overlay resolved for every process spawn (including
   * reconnects), e.g. DSH credential references. Values are not cached here.
   */
  readonly envProvider?: (signal: AbortSignal) => Promise<Readonly<Record<string, string>> | undefined>
  readonly windowsHide?: boolean
  /** Required on Windows for npm-installed .cmd shims such as deveco.cmd. */
  readonly shell?: boolean
  /** Optional spawn seam for embedded tests; defaults to Node's child_process.spawn. */
  readonly spawnImpl?: typeof spawn
}

/** Spawns an ACP agent CLI and speaks newline-delimited JSON-RPC over stdio. */
export class StdioAcpTransport implements AcpTransport {
  private child: ChildProcessWithoutNullStreams | undefined
  private stderrTail = ''
  /** Incremented by close() so an in-flight connect cannot spawn afterwards. */
  private operation = 0
  private pendingEnvAbort: AbortController | undefined

  constructor(private readonly options: StdioAcpTransportOptions) {}

  async connect(client: ClientApp): Promise<ClientConnection> {
    if (this.child) throw new Error('ACP transport is already connected')
    const ticket = this.operation
    const envAbort = new AbortController()
    this.pendingEnvAbort = envAbort
    let providedEnv: Readonly<Record<string, string>> | undefined
    try {
      if (this.options.envProvider !== undefined) {
        providedEnv = await this.options.envProvider(envAbort.signal)
        if (ticket !== this.operation || envAbort.signal.aborted || this.child) {
          throw new Error('ACP transport was closed while connecting')
        }
      }
    } finally {
      if (this.pendingEnvAbort === envAbort) this.pendingEnvAbort = undefined
    }
    const args = [...(this.options.args ?? [])]
    const useShell = this.options.shell ?? false
    const options = {
      cwd: this.options.cwd,
      env: { ...process.env, ...this.options.env, ...providedEnv },
      stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'],
      windowsHide: this.options.windowsHide ?? true,
    }
    let child: ChildProcessWithoutNullStreams
    const spawnProcess = this.options.spawnImpl ?? spawn
    if (useShell && process.platform === 'win32') {
      // Node deprecated passing an args array together with shell: true. Build
      // the cmd.exe line explicitly and let cmd resolve .cmd shims.
      const line = [this.options.command, ...args].map(quoteCmd).join(' ')
      child = spawnProcess(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', line], options)
    } else if (useShell) {
      const line = [this.options.command, ...args].map(quotePosix).join(' ')
      child = spawnProcess('/bin/sh', ['-c', line], options)
    } else {
      child = spawnProcess(this.options.command, args, options)
    }
    this.child = child
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-8192)
    })
    // EPIPE is expected when the agent exits while a request is in flight; the
    // connection's closed promise carries the actual failure to callers.
    child.stdin.on('error', () => {})

    const input = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>
    const output = Writable.toWeb(child.stdin) as WritableStream<Uint8Array>
    const connection = client.connect(ndJsonStream(output, input))
    void connection.closed.finally(() => {
      if (this.child !== child) return
      try {
        child.stdin.end()
      } catch {}
      void terminateProcessTree(child)
    })
    return connection
  }

  diagnostics(): string {
    return redactDiagnosticText(this.stderrTail)
  }

  async close(): Promise<void> {
    this.operation += 1
    this.pendingEnvAbort?.abort(new Error('ACP transport closed'))
    this.pendingEnvAbort = undefined
    const child = this.child
    this.child = undefined
    if (!child) return
    try {
      child.stdin.end()
    } catch {}
    await terminateProcessTree(child)
  }
}
