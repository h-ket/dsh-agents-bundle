import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'
import { validateRunsDocument, validateTaskPack } from './r1-evaluate.mjs'

const ROUTE_TOOL = 'execute_readonly_route'

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function usageTotal(session) {
  let total = 0
  let seen = false
  for (const event of session.events) {
    if (event.type !== 'assistant/message') continue
    const usage = event.data?.usage
    if (usage !== undefined && Number.isFinite(usage.totalTokens)) {
      total += usage.totalTokens
      seen = true
    }
  }
  return seen ? total : undefined
}

function resultCallId(data) {
  return data.toolCallId ?? data.message?.toolCallId ?? data.message?.source?.callId
}

function resultText(data) {
  const content = data.message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

function sanitizeTrace(trace) {
  if (!isRecord(trace)) return undefined
  const fields = [
    'traceId', 'policyVersion', 'taskKind', 'priority', 'target', 'evidence',
    'status', 'phase', 'stopReason', 'elapsedMs', 'startedAt', 'finishedAt',
    'actualProvider', 'boundary', 'snapshot', 'error',
  ]
  const copy = {}
  for (const field of fields) {
    if (trace[field] !== undefined) copy[field] = trace[field]
  }
  return copy
}

function promptOf(task, promptTexts) {
  if (task.prompt !== undefined) return task.prompt
  const text = promptTexts[task.id]
  if (typeof text !== 'string') throw new Error(`missing prompt text for task ${task.id}`)
  return text
}

/** Read one task's promptFile (if any) or inline prompt for matching recorded tool arguments. */
export function loadTaskPrompts(pack, packPath, readFile = readFileSync, variables = {}) {
  const packDir = dirname(resolve(packPath))
  const prompts = {}
  const expand = (text) => {
    let expanded = String(text)
    for (const [name, value] of Object.entries(variables)) {
      expanded = expanded.replaceAll(`\${${name}}`, String(value))
    }
    return expanded
  }
  for (const task of pack.tasks) {
    if (task.prompt !== undefined) prompts[task.id] = expand(task.prompt).trim()
    else prompts[task.id] = expand(readFile(resolve(packDir, task.promptFile), 'utf8')).trim()
  }
  return prompts
}

/** Parse a zstd-compressed DSH session file into JSON events. */
export function readDshSession(file) {
  const text = zstdDecompressSync(readFileSync(file)).toString('utf8')
  const events = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      events.push(JSON.parse(line))
    } catch {
      // Ignore a torn trailing line; completed tool results occur earlier in the log.
    }
  }
  return events
}

/** Load all DSH session files below a sessions directory. */
export function readSessionDirectory(root) {
  const files = []
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.zstd')) files.push(path)
    }
  }
  walk(root)
  return files.map((file) => ({
    id: basename(dirname(file)),
    mtimeMs: statSync(file).mtimeMs,
    events: readDshSession(file),
  }))
}

/**
 * Convert recorded DSH sessions into r1-evaluate runs for one arm.
 * Only execute_readonly_route tool results whose arguments match a pack task
 * (taskKind, priority, exact trimmed prompt) are collected. Missing/unmatched
 * calls are reported in the returned summary, never fabricated as runs.
 */
export function collectRunsFromSessions(pack, sessions, options) {
  validateTaskPack(pack)
  const armId = options?.armId
  const arm = pack.arms.find((entry) => entry.id === armId)
  if (arm === undefined) throw new Error(`arm ${JSON.stringify(armId)} is not declared by the pack`)
  const prompts = options?.promptTexts
  if (!isRecord(prompts)) throw new Error('collector requires promptTexts for every task')
  const timing = isRecord(options?.timing) ? options.timing : {}
  const byId = new Map()
  for (const session of sessions) {
    if (typeof session.id === 'string' && !byId.has(session.id)) byId.set(session.id, session)
  }

  const candidates = []
  let toolResultsSeen = 0
  let unmatchedCalls = 0
  let unparseableResults = 0
  for (const session of [...sessions].sort((left, right) => left.mtimeMs - right.mtimeMs)) {
    const pending = []
    for (const event of session.events) {
      if (event.type === 'tool/call' && event.data?.name === ROUTE_TOOL) {
        let args
        try {
          args = typeof event.data.arguments === 'string'
            ? JSON.parse(event.data.arguments)
            : event.data.arguments
        } catch {
          args = undefined
        }
        pending.push({ callId: event.data.callId, args })
      } else if (event.type === 'tool/result') {
        const callId = resultCallId(event.data ?? {})
        const index = pending.findIndex((entry) => entry.callId === callId && entry.result === undefined)
        if (index >= 0) {
          pending[index].result = resultText(event.data ?? {})
        }
      }
    }
    const mainUsage = usageTotal(session)
    for (const call of pending) {
      if (call.result === undefined) continue // in-flight or cancelled before a tool result
      toolResultsSeen += 1
      const args = call.args
      if (!isRecord(args) || typeof args.taskKind !== 'string' || typeof args.prompt !== 'string') {
        unmatchedCalls += 1
        continue
      }
      const priority = args.priority ?? 'balanced'
      const matching = pack.tasks.filter((task) => task.taskKind === args.taskKind
        && (task.priority ?? 'balanced') === priority
        && promptOf(task, prompts).trim() === args.prompt.trim())
      if (matching.length !== 1) {
        unmatchedCalls += 1
        continue
      }
      const task = matching[0]
      let envelope
      try {
        envelope = JSON.parse(call.result)
      } catch {
        envelope = undefined
      }
      if (!isRecord(envelope)) {
        unparseableResults += 1
        candidates.push({
          taskId: task.id,
          armId,
          status: 'failed',
          error: { code: 'TOOL_RESULT_UNPARSEABLE' },
          ...(Number.isFinite(timing[task.id]) ? { elapsedMs: timing[task.id] } : {}),
          sequence: candidates.length,
        })
        continue
      }
      const trace = sanitizeTrace(envelope.trace)
      const executed = envelope.executed === true
      const output = typeof envelope.output === 'string' ? envelope.output : undefined
      let status = 'failed'
      if (executed && output !== undefined) status = 'completed'
      else if (trace?.status === 'refused' || trace?.phase === 'refused') status = 'refused'
      else if (trace?.status === 'aborted') status = 'aborted'
      const validation = isRecord(envelope.validation)
        && Array.isArray(envelope.validation.accepted)
        && Array.isArray(envelope.validation.rejected)
        ? envelope.validation
        : undefined
      const childId = typeof envelope.trace?.childId === 'string' ? envelope.trace.childId : undefined
      const child = childId === undefined ? undefined : byId.get(childId)
      const childUsage = child === undefined ? undefined : usageTotal(child)
      let usage
      if (childId !== undefined && child !== undefined && mainUsage !== undefined && childUsage !== undefined
        && trace?.actualProvider === 'spawn') {
        // External ACP child usage is not present in DSH session logs; never
        // report main-only tokens as the whole run total.
        usage = { totalTokens: mainUsage + childUsage, source: 'dsh-session-log:main+child' }
      }
      const elapsedMs = timing[task.id]
      candidates.push({
        taskId: task.id,
        armId,
        status,
        ...(output === undefined ? {} : { output }),
        ...(validation === undefined ? {} : { validation }),
        ...(trace === undefined ? {} : { trace }),
        ...(Number.isFinite(elapsedMs) ? { elapsedMs } : {}),
        ...(usage === undefined ? {} : { usage }),
        ...(isRecord(envelope.error) && typeof envelope.error.code === 'string'
          ? { error: envelope.error }
          : status === 'completed' ? {}
            : { error: { code: executed ? 'TOOL_RESULT_MISSING_OUTPUT' : 'READONLY_ROUTE_NOT_COMPLETED' } }),
        sequence: candidates.length,
      })
    }
  }

  const latest = new Map()
  const duplicateCounts = new Map()
  candidates.sort((left, right) => left.sequence - right.sequence)
  for (const candidate of candidates) {
    if (latest.has(candidate.taskId)) {
      duplicateCounts.set(candidate.taskId, (duplicateCounts.get(candidate.taskId) ?? 1) + 1)
    }
    latest.set(candidate.taskId, candidate)
  }
  const runs = []
  for (const task of pack.tasks) {
    const candidate = latest.get(task.id)
    if (candidate === undefined) continue
    const { sequence: _sequence, ...run } = candidate
    runs.push(run)
  }
  const document = validateRunsDocument(pack, { schema: 1, packId: pack.packId, runs })
  return {
    document,
    summary: {
      toolResultsSeen,
      matchedTasks: runs.length,
      tasksInPack: pack.tasks.length,
      unmatchedCalls,
      unparseableResults,
      duplicateTasks: Object.fromEntries([...duplicateCounts.entries()].sort()),
      latestPerTask: true,
    },
  }
}

function finalAssistantText(session) {
  let text
  for (const event of session.events) {
    if (event.type !== 'assistant/message') continue
    const content = event.data?.message?.content
    if (!Array.isArray(content)) continue
    const candidate = content
      .filter((block) => block?.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
      .trim()
    if (candidate.length > 0) text = candidate
  }
  return text
}

/**
 * Build runs for an arm that ran directly as a DSH main session without
 * execute_readonly_route. The manifest must identify the session directory id
 * and measured outer elapsed time for each task; no output or usage is invented.
 */
export function collectDirectRuns(pack, sessions, options) {
  validateTaskPack(pack)
  const armId = options?.armId
  if (!pack.arms.some((arm) => arm.id === armId)) {
    throw new Error(`arm ${JSON.stringify(armId)} is not declared by the pack`)
  }
  const entries = options?.entries
  if (!Array.isArray(entries)) throw new Error('direct collector requires an entries array')
  const taskIds = new Set(pack.tasks.map((task) => task.id))
  const byId = new Map(sessions.map((session) => [session.id, session]))
  const seen = new Set()
  const runs = []
  for (const [index, entry] of entries.entries()) {
    if (!isRecord(entry)) throw new Error(`direct entry ${index} must be an object`)
    if (typeof entry.taskId !== 'string' || !taskIds.has(entry.taskId)) {
      throw new Error(`direct entry ${index} references unknown taskId`)
    }
    if (seen.has(entry.taskId)) throw new Error(`duplicate direct entry for task ${entry.taskId}`)
    seen.add(entry.taskId)
    if (typeof entry.sessionId !== 'string' || entry.sessionId.length === 0) {
      throw new Error(`direct entry ${index}.sessionId must be a non-empty string`)
    }
    if (entry.exitCode !== undefined && !Number.isInteger(entry.exitCode)) {
      throw new Error(`direct entry ${index}.exitCode must be an integer`)
    }
    if (entry.elapsedMs !== undefined && (!Number.isFinite(entry.elapsedMs) || entry.elapsedMs < 0)) {
      throw new Error(`direct entry ${index}.elapsedMs must be a non-negative finite number`)
    }
    const session = byId.get(entry.sessionId)
    if (session === undefined) throw new Error(`direct entry ${entry.taskId} references unknown sessionId ${entry.sessionId}`)
    const output = finalAssistantText(session)
    const usageTotalTokens = usageTotal(session)
    const exitCode = entry.exitCode ?? 0
    const base = {
      taskId: entry.taskId,
      armId,
      ...(entry.elapsedMs === undefined ? {} : { elapsedMs: entry.elapsedMs }),
      ...(usageTotalTokens === undefined ? {} : {
        usage: { totalTokens: usageTotalTokens, source: 'dsh-session-log:main-only' },
      }),
    }
    if (exitCode !== 0 || output === undefined) {
      runs.push({
        ...base,
        status: 'failed',
        ...(output === undefined ? {} : { output }),
        error: { code: exitCode !== 0 ? `DSH_EXIT_${exitCode}` : 'DIRECT_OUTPUT_MISSING' },
      })
    } else {
      runs.push({ ...base, status: 'completed', output })
    }
  }
  const document = validateRunsDocument(pack, { schema: 1, packId: pack.packId, runs })
  return {
    document,
    summary: {
      entries: entries.length,
      matchedTasks: runs.length,
      tasksInPack: pack.tasks.length,
      missingTasks: pack.tasks.filter((task) => !seen.has(task.id)).map((task) => task.id),
    },
  }
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`cannot read ${label} ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function parseCli(argv) {
  const [command, ...rest] = argv
  if (!['collect', 'collect-direct'].includes(command)) {
    throw new Error('usage: node scripts/r1-collect-runs.mjs collect --pack <file> --sessions <dir> --arm <armId> --out <file> [--timing <file>] [--prompt-var name=value]... | collect-direct --pack <file> --sessions <dir> --arm <armId> --manifest <file> --out <file>')
  }
  const options = {}
  const allowed = command === 'collect'
    ? ['--pack', '--sessions', '--arm', '--out', '--timing', '--prompt-var']
    : ['--pack', '--sessions', '--arm', '--manifest', '--out']
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index]
    if (!allowed.includes(flag)) {
      throw new Error(`unknown argument ${flag}`)
    }
    const value = rest[index + 1]
    if (value === undefined) throw new Error(`${flag} requires a value`)
    if (flag === '--prompt-var') {
      const equals = value.indexOf('=')
      if (equals <= 0) throw new Error('--prompt-var requires name=value')
      options.promptVars ??= {}
      options.promptVars[value.slice(0, equals)] = value.slice(equals + 1)
    } else {
      options[flag.slice(2)] = value
    }
    index += 1
  }
  const requiredFlags = command === 'collect'
    ? ['pack', 'sessions', 'arm', 'out']
    : ['pack', 'sessions', 'arm', 'manifest', 'out']
  for (const required of requiredFlags) {
    if (options[required] === undefined) throw new Error(`collect requires --${required}`)
  }
  return { command, ...options }
}

export async function runCli(argv) {
  const options = parseCli(argv)
  const packPath = resolve(options.pack)
  const pack = readJson(packPath, 'pack')
  validateTaskPack(pack)
  if (options.command === 'collect-direct') {
    const manifest = readJson(resolve(options.manifest), 'manifest')
    if (!isRecord(manifest) || !Array.isArray(manifest.entries)) {
      throw new Error('manifest must be an object with an entries array')
    }
    const { document, summary } = collectDirectRuns(pack, readSessionDirectory(resolve(options.sessions)), {
      armId: options.arm,
      entries: manifest.entries,
    })
    writeFileSync(resolve(options.out), `${JSON.stringify(document, null, 2)}\n`, 'utf8')
    console.log(JSON.stringify(summary, null, 2))
    return
  }
  const prompts = loadTaskPrompts(pack, packPath, readFileSync, options.promptVars ?? {})
  const timing = options.timing === undefined ? {} : readJson(resolve(options.timing), 'timing')
  if (!isRecord(timing)) throw new Error('timing file must be a JSON object keyed by task id')
  const { document, summary } = collectRunsFromSessions(pack, readSessionDirectory(resolve(options.sessions)), {
    armId: options.arm,
    promptTexts: prompts,
    timing,
  })
  writeFileSync(resolve(options.out), `${JSON.stringify(document, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify(summary, null, 2))
}

const invokedPath = process.argv[1] === undefined
  ? undefined
  : pathToFileURL(resolve(process.argv[1])).href
if (invokedPath === import.meta.url) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
