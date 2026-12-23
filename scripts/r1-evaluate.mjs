import { readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const TASK_KINDS = new Set(['spec-consistency', 'compact-code-review', 'dense-code-review', 'general'])
const PRIORITIES = new Set(['quality', 'balanced', 'speed'])
const ARM_ROLES = new Set(['candidate', 'baseline'])
const RUN_STATUSES = new Set(['completed', 'failed', 'refused', 'aborted'])
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const MAX_TASKS = 1000
const MAX_ARMS = 32
const MAX_RUNS = 10_000
const MAX_SEEDS = 200
const MAX_TERMS = 100

export const R1_EVALUATION_LIMITATIONS = Object.freeze([
  'Lab/synthetic evidence only: quality deltas are descriptive, not statistical significance or proof of real-user demand.',
  'Token/cost deltas use only paired completed runs where both arms report numeric values with declared sources; missing values are never imputed.',
  'Findings are scored against the task seed list: unmatched candidates are false positives and missed seeds are false negatives.',
  'Host-validated findings use run.validation.accepted when present; otherwise parsed JSON findings are marked unvalidated.',
  'elapsedMs is the full recorded run time; trace.elapsedMs is route execution only. overheadProxyMs = elapsedMs - trace.elapsedMs is a coarse host/main-Agent overhead proxy, not pure routing cost.',
  'External ACP boundaries remain deployment prerequisites; trace observations do not prove native permission policy.',
  'Manual-scored tasks contribute status/timing/usage observations only and never quality metrics.',
])

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function packError(message) {
  throw new Error(`invalid R1 task pack: ${message}`)
}

function runsError(message) {
  throw new Error(`invalid R1 runs document: ${message}`)
}

function requireId(value, label, error = packError) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    error(`${label} must match ${ID_PATTERN}`)
  }
  return value
}

function optionalString(value, label, error = packError, maxChars = 2000) {
  if (value === undefined) return
  if (typeof value !== 'string' || value.length > maxChars) {
    error(`${label} must be a string of at most ${maxChars} characters`)
  }
}

function normalizeRelativeFile(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 1024 || value.includes('\0')) {
    packError(`${label} must be a non-empty relative path of at most 1024 characters`)
  }
  if (isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value)) {
    packError(`${label} must be relative`)
  }
  const normalized = value.replaceAll('\\', '/').replace(/^\.\//, '')
  if (normalized.split('/').includes('..')) packError(`${label} must not contain '..'`)
  return normalized
}

function validateTerms(value, label) {
  if (value === undefined) return
  if (!Array.isArray(value) || value.length > MAX_TERMS) {
    packError(`${label} must be an array of at most ${MAX_TERMS} strings`)
  }
  for (const [index, term] of value.entries()) {
    if (typeof term !== 'string' || term.trim().length === 0 || term.length > 200) {
      packError(`${label}[${index}] must be a non-empty string of at most 200 characters`)
    }
  }
}

function validateSeeds(scoring, taskId) {
  if (!Array.isArray(scoring.seeds) || scoring.seeds.length < 1 || scoring.seeds.length > MAX_SEEDS) {
    packError(`task ${taskId}: scoring.seeds must contain 1..${MAX_SEEDS} entries`)
  }
  const ids = new Set()
  for (const [index, seed] of scoring.seeds.entries()) {
    if (!isRecord(seed)) packError(`task ${taskId}: seed ${index} must be an object`)
    const label = `task ${taskId} seed ${index}`
    const id = requireId(seed.id, `${label}.id`)
    if (ids.has(id)) packError(`task ${taskId}: duplicate seed id ${id}`)
    ids.add(id)
    if (scoring.kind === 'findings') {
      normalizeRelativeFile(seed.file, `${label}.file`)
      if (!Number.isInteger(seed.lineStart) || seed.lineStart < 1
        || !Number.isInteger(seed.lineEnd) || seed.lineEnd < seed.lineStart) {
        packError(`${label} needs positive integer lineStart/lineEnd with lineEnd >= lineStart`)
      }
    } else {
      if (!Array.isArray(seed.sections) || seed.sections.length === 0 || seed.sections.length > 32) {
        packError(`${label}.sections must contain 1..32 section labels`)
      }
      for (const section of seed.sections) {
        if ((typeof section !== 'string' && typeof section !== 'number')
          || String(section).trim().length === 0 || String(section).length > 64) {
          packError(`${label}.sections entries must be short non-empty strings or numbers`)
        }
      }
    }
    validateTerms(seed.allTerms, `${label}.allTerms`)
    validateTerms(seed.anyTerms, `${label}.anyTerms`)
  }
}

/** Validate and return a task pack. The pack describes protocol only; it is not executable by itself. */
export function validateTaskPack(pack) {
  if (!isRecord(pack)) packError('pack must be a JSON object')
  if (pack.schema !== 1) packError('pack.schema must be 1')
  requireId(pack.packId, 'packId')
  optionalString(pack.title, 'title')
  if (!Array.isArray(pack.arms) || pack.arms.length < 1 || pack.arms.length > MAX_ARMS) {
    packError(`arms must contain 1..${MAX_ARMS} entries`)
  }
  if (!Array.isArray(pack.tasks) || pack.tasks.length < 1 || pack.tasks.length > MAX_TASKS) {
    packError(`tasks must contain 1..${MAX_TASKS} entries`)
  }
  const armIds = new Set()
  for (const [index, arm] of pack.arms.entries()) {
    if (!isRecord(arm)) packError(`arm ${index} must be an object`)
    const id = requireId(arm.id, `arm ${index}.id`)
    if (armIds.has(id)) packError(`duplicate arm id ${id}`)
    armIds.add(id)
    if (!ARM_ROLES.has(arm.role)) packError(`arm ${id}: role must be candidate or baseline`)
    optionalString(arm.label, `arm ${id}.label`, packError, 200)
    optionalString(arm.description, `arm ${id}.description`)
    optionalString(arm.executor, `arm ${id}.executor`, packError, 500)
    optionalString(arm.model, `arm ${id}.model`, packError, 200)
  }
  const taskIds = new Set()
  for (const [index, task] of pack.tasks.entries()) {
    if (!isRecord(task)) packError(`task ${index} must be an object`)
    const id = requireId(task.id, `task ${index}.id`)
    if (taskIds.has(id)) packError(`duplicate task id ${id}`)
    taskIds.add(id)
    if (!TASK_KINDS.has(task.taskKind)) packError(`task ${id}: unknown taskKind ${JSON.stringify(task.taskKind)}`)
    if (task.priority !== undefined && !PRIORITIES.has(task.priority)) {
      packError(`task ${id}: unknown priority ${JSON.stringify(task.priority)}`)
    }
    const hasPrompt = task.prompt !== undefined
    const hasPromptFile = task.promptFile !== undefined
    if (hasPrompt === hasPromptFile) {
      packError(`task ${id}: provide exactly one of prompt or promptFile`)
    }
    if (hasPrompt && (typeof task.prompt !== 'string' || task.prompt.trim().length === 0 || task.prompt.length > 65_536)) {
      packError(`task ${id}.prompt must be a non-empty string of at most 65536 characters`)
    }
    if (hasPromptFile) normalizeRelativeFile(task.promptFile, `task ${id}.promptFile`)
    optionalString(task.title, `task ${id}.title`, packError, 500)
    if (!isRecord(task.scoring)) packError(`task ${id}.scoring must be an object`)
    if (!['findings', 'conflicts', 'manual'].includes(task.scoring.kind)) {
      packError(`task ${id}: scoring.kind must be findings, conflicts, or manual`)
    }
    if (task.scoring.kind !== 'manual') validateSeeds(task.scoring, id)
    else if (task.scoring.seeds !== undefined) packError(`task ${id}: manual scoring must not define seeds`)
  }
  return pack
}

function validateValidationShape(validation, label) {
  if (!isRecord(validation)) runsError(`${label} must be an object`)
  if (!Array.isArray(validation.accepted) || !Array.isArray(validation.rejected)) {
    runsError(`${label} must contain accepted and rejected arrays`)
  }
}

function validateUsage(usage, label) {
  if (usage === undefined || usage === null) return
  if (!isRecord(usage)) runsError(`${label} must be an object or null`)
  if (typeof usage.source !== 'string' || usage.source.trim().length === 0) {
    runsError(`${label}.source must declare where the measurement came from`)
  }
  if (usage.totalTokens !== undefined
    && (!Number.isFinite(usage.totalTokens) || usage.totalTokens < 0)) {
    runsError(`${label}.totalTokens must be a non-negative finite number`)
  }
  if (usage.costUsd !== undefined) {
    if (!Number.isFinite(usage.costUsd) || usage.costUsd < 0) {
      runsError(`${label}.costUsd must be a non-negative finite number`)
    }
    if (typeof usage.costSource !== 'string' || usage.costSource.trim().length === 0) {
      runsError(`${label}.costSource must declare the cost measurement source`)
    }
  }
}

/** Validate run records against the pack and return the document unchanged. */
export function validateRunsDocument(pack, document) {
  validateTaskPack(pack)
  if (!isRecord(document)) runsError('document must be a JSON object')
  if (document.schema !== 1) runsError('document.schema must be 1')
  if (document.packId !== pack.packId) runsError(`packId ${JSON.stringify(document.packId)} does not match ${JSON.stringify(pack.packId)}`)
  if (!Array.isArray(document.runs) || document.runs.length > MAX_RUNS) {
    runsError(`runs must be an array of at most ${MAX_RUNS} entries`)
  }
  const taskIds = new Set(pack.tasks.map((task) => task.id))
  const armIds = new Set(pack.arms.map((arm) => arm.id))
  const seen = new Set()
  for (const [index, run] of document.runs.entries()) {
    if (!isRecord(run)) runsError(`run ${index} must be an object`)
    const label = `run ${index}`
    if (typeof run.taskId !== 'string' || !taskIds.has(run.taskId)) runsError(`${label} references unknown taskId`)
    if (typeof run.armId !== 'string' || !armIds.has(run.armId)) runsError(`${label} references unknown armId`)
    const key = `${run.taskId}\0${run.armId}`
    if (seen.has(key)) runsError(`duplicate run for task ${run.taskId} / arm ${run.armId}`)
    seen.add(key)
    if (!RUN_STATUSES.has(run.status)) runsError(`${label}.status must be completed, failed, refused, or aborted`)
    if (run.status === 'completed' && typeof run.output !== 'string') {
      runsError(`${label}.output must be a string for completed runs`)
    }
    if (run.output !== undefined && typeof run.output !== 'string') runsError(`${label}.output must be a string`)
    if (run.elapsedMs !== undefined && (!Number.isFinite(run.elapsedMs) || run.elapsedMs < 0)) {
      runsError(`${label}.elapsedMs must be a non-negative finite number`)
    }
    if (run.error !== undefined) {
      if (!isRecord(run.error) || typeof run.error.code !== 'string' || run.error.code.length === 0) {
        runsError(`${label}.error must contain a non-empty code`)
      }
      optionalString(run.error.message, `${label}.error.message`, runsError)
    }
    if (run.trace !== undefined) {
      if (!isRecord(run.trace)) runsError(`${label}.trace must be an object`)
      if (run.trace.elapsedMs !== undefined
        && (!Number.isFinite(run.trace.elapsedMs) || run.trace.elapsedMs < 0)) {
        runsError(`${label}.trace.elapsedMs must be a non-negative finite number`)
      }
    }
    if (run.validation !== undefined) validateValidationShape(run.validation, `${label}.validation`)
    validateUsage(run.usage, `${label}.usage`)
  }
  return document
}

function normalizeCandidateFile(value) {
  if (typeof value !== 'string' || value.trim().length === 0) return undefined
  const normalized = value.trim().replaceAll('\\', '/').replace(/^\.\//, '')
  if (normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized) || normalized.split('/').includes('..')) {
    return undefined
  }
  return normalized
}

function parseStructuredOutput(text) {
  const trimmed = text.replace(/^\uFEFF/, '').trim()
  let candidate = trimmed
  const fenced = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmed)
  if (fenced !== null) candidate = (fenced[1] ?? '').trim()
  let parsed
  try {
    parsed = JSON.parse(candidate)
  } catch {
    throw new Error('output is not one strict JSON object')
  }
  if (!isRecord(parsed)) throw new Error('output JSON must be an object')
  return parsed
}

function textMatches(seed, haystack) {
  if (seed.allTerms !== undefined && !seed.allTerms.every((term) => haystack.includes(term.toLowerCase()))) {
    return false
  }
  if (seed.anyTerms !== undefined && seed.anyTerms.length > 0
    && !seed.anyTerms.some((term) => haystack.includes(term.toLowerCase()))) {
    return false
  }
  return true
}

function candidateHaystack(candidate) {
  return JSON.stringify(candidate).toLowerCase()
}

function scoreFindings(task, run) {
  let candidates
  let hostValidated = false
  let rejected = 0
  if (run.validation !== undefined) {
    candidates = run.validation.accepted
    rejected = run.validation.rejected.length
    hostValidated = true
  } else {
    let parsed
    try {
      parsed = parseStructuredOutput(run.output)
    } catch (error) {
      return { kind: 'findings', scored: false, code: 'invalid-output', reason: error.message }
    }
    if (!Array.isArray(parsed.findings)) {
      return { kind: 'findings', scored: false, code: 'invalid-output', reason: 'output JSON has no findings array' }
    }
    candidates = parsed.findings
  }
  const normalized = candidates.map((raw) => {
    if (!isRecord(raw)) return { valid: false }
    const file = normalizeCandidateFile(raw.file)
    const lineStart = raw.lineStart
    const lineEnd = raw.lineEnd
    const valid = file !== undefined
      && Number.isInteger(lineStart) && lineStart >= 1
      && Number.isInteger(lineEnd) && lineEnd >= lineStart
    return valid ? { valid: true, raw, file, lineStart, lineEnd } : { valid: false, raw }
  })
  const used = new Set()
  const matchedSeeds = []
  const missedSeeds = []
  for (const seed of task.scoring.seeds) {
    const expectedFile = seed.file.replaceAll('\\', '/').replace(/^\.\//, '')
    const index = normalized.findIndex((candidate, candidateIndex) => {
      if (used.has(candidateIndex) || !candidate.valid) return false
      if (candidate.file !== expectedFile) return false
      if (candidate.lineStart > seed.lineEnd || candidate.lineEnd < seed.lineStart) return false
      return textMatches(seed, candidateHaystack(candidate.raw))
    })
    if (index < 0) {
      missedSeeds.push(seed.id)
    } else {
      used.add(index)
      matchedSeeds.push(seed.id)
    }
  }
  const falsePositives = normalized.filter((_, index) => !used.has(index)).length
  const invalidCandidates = normalized.filter((candidate) => !candidate.valid).length
  const truePositives = matchedSeeds.length
  const falseNegatives = missedSeeds.length
  const precision = truePositives + falsePositives === 0 ? null : truePositives / (truePositives + falsePositives)
  const recall = recallOrNull(truePositives, task.scoring.seeds.length)
  return {
    kind: 'findings',
    scored: true,
    seeds: task.scoring.seeds.length,
    truePositives,
    falsePositives,
    falseNegatives,
    matchedSeeds,
    missedSeeds,
    invalidCandidates,
    rejectedFindings: rejected,
    hostValidated,
    unvalidated: !hostValidated,
    precision: round(precision),
    recall: round(recall),
  }
}

function scoreConflicts(task, run) {
  let parsed
  try {
    parsed = parseStructuredOutput(run.output)
  } catch (error) {
    return { kind: 'conflicts', scored: false, code: 'invalid-output', reason: error.message }
  }
  if (!Array.isArray(parsed.conflicts)) {
    return { kind: 'conflicts', scored: false, code: 'invalid-output', reason: 'output JSON has no conflicts array' }
  }
  const normalized = parsed.conflicts.map((raw) => {
    if (!isRecord(raw) || !Array.isArray(raw.sections) || raw.sections.length === 0) return { valid: false }
    const sections = raw.sections
      .map((section) => (typeof section === 'string' || typeof section === 'number') ? String(section).trim() : '')
      .filter((section) => section.length > 0)
    if (sections.length !== raw.sections.length) return { valid: false }
    const unique = [...new Set(sections)].sort()
    return { valid: true, raw, key: unique.join('\0') }
  })
  const used = new Set()
  const matchedSeeds = []
  const missedSeeds = []
  for (const seed of task.scoring.seeds) {
    const expectedKey = [...new Set(seed.sections.map((section) => String(section).trim()))].sort().join('\0')
    const index = normalized.findIndex((candidate, candidateIndex) => {
      if (used.has(candidateIndex) || !candidate.valid) return false
      return candidate.key === expectedKey && textMatches(seed, candidateHaystack(candidate.raw))
    })
    if (index < 0) {
      missedSeeds.push(seed.id)
    } else {
      used.add(index)
      matchedSeeds.push(seed.id)
    }
  }
  const falsePositives = normalized.filter((_, index) => !used.has(index)).length
  const invalidCandidates = normalized.filter((candidate) => !candidate.valid).length
  const truePositives = matchedSeeds.length
  const falseNegatives = missedSeeds.length
  const precision = truePositives + falsePositives === 0 ? null : truePositives / (truePositives + falsePositives)
  return {
    kind: 'conflicts',
    scored: true,
    seeds: task.scoring.seeds.length,
    truePositives,
    falsePositives,
    falseNegatives,
    matchedSeeds,
    missedSeeds,
    invalidCandidates,
    precision: round(precision),
    recall: round(recallOrNull(truePositives, task.scoring.seeds.length)),
  }
}

function recallOrNull(tp, seeds) {
  return seeds === 0 ? null : tp / seeds
}

function round(value, digits = 4) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function scoreRun(task, run) {
  if (run === undefined) return { kind: task.scoring.kind, scored: false, code: 'missing-run', reason: 'no run recorded' }
  if (run.status !== 'completed') {
    return {
      kind: task.scoring.kind,
      scored: false,
      code: 'run-not-completed',
      reason: `run status ${run.status}`,
    }
  }
  if (task.scoring.kind === 'manual') {
    return { kind: 'manual', scored: false, code: 'manual', reason: 'manual scoring' }
  }
  if (task.scoring.kind === 'findings') return scoreFindings(task, run)
  return scoreConflicts(task, run)
}

function mean(values) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length
}

function median(values) {
  if (values.length === 0) return null
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

function emptyStatuses() {
  return { completed: 0, failed: 0, refused: 0, aborted: 0, missing: 0 }
}

function qualityAggregate(entries) {
  const scored = entries.filter((entry) => entry.quality.scored)
  const truePositives = scored.reduce((sum, entry) => sum + entry.quality.truePositives, 0)
  const falsePositives = scored.reduce((sum, entry) => sum + entry.quality.falsePositives, 0)
  const falseNegatives = scored.reduce((sum, entry) => sum + entry.quality.falseNegatives, 0)
  const seeds = scored.reduce((sum, entry) => sum + entry.quality.seeds, 0)
  return {
    scoredTasks: scored.length,
    seeds,
    truePositives,
    falsePositives,
    falseNegatives,
    precision: round(truePositives + falsePositives === 0 ? null : truePositives / (truePositives + falsePositives)),
    recall: round(recallOrNull(truePositives, seeds)),
    hostValidatedTasks: scored.filter((entry) => entry.quality.hostValidated === true).length,
    unvalidatedTasks: scored.filter((entry) => entry.quality.unvalidated === true).length,
    invalidCandidates: scored.reduce((sum, entry) => sum + (entry.quality.invalidCandidates ?? 0), 0),
    rejectedFindings: scored.reduce((sum, entry) => sum + (entry.quality.rejectedFindings ?? 0), 0),
  }
}

function summarizeArm(pack, arm, rows) {
  const entries = rows.map((task) => task.arms[arm.id])
  const statuses = emptyStatuses()
  for (const entry of entries) statuses[entry.status] += 1
  const elapsed = entries.flatMap((entry) => entry.run?.elapsedMs === undefined ? [] : [entry.run.elapsedMs])
  const traceElapsed = entries.flatMap((entry) => {
    const value = entry.run?.trace?.elapsedMs
    return Number.isFinite(value) && value >= 0 ? [value] : []
  })
  const overhead = entries.flatMap((entry) => {
    const outer = entry.run?.elapsedMs
    const inner = entry.run?.trace?.elapsedMs
    return Number.isFinite(outer) && Number.isFinite(inner) && outer >= inner ? [outer - inner] : []
  })
  const tokenEntries = entries.filter((entry) => Number.isFinite(entry.run?.usage?.totalTokens))
  const costEntries = entries.filter((entry) => Number.isFinite(entry.run?.usage?.costUsd))
  const sources = new Set()
  for (const entry of entries) {
    if (typeof entry.run?.usage?.source === 'string') sources.add(entry.run.usage.source)
    if (typeof entry.run?.usage?.costSource === 'string') sources.add(entry.run.usage.costSource)
  }
  const traceEntries = entries.filter((entry) => isRecord(entry.run?.trace))
  return {
    id: arm.id,
    role: arm.role,
    ...(arm.label === undefined ? {} : { label: arm.label }),
    ...(arm.description === undefined ? {} : { description: arm.description }),
    ...(arm.executor === undefined ? {} : { executor: arm.executor }),
    ...(arm.model === undefined ? {} : { model: arm.model }),
    tasks: entries.length,
    statuses,
    quality: {
      ...qualityAggregate(entries),
      invalidOutputTasks: entries.filter((entry) => entry.quality.code === 'invalid-output').length,
      manualTasks: entries.filter((entry) => entry.quality.code === 'manual').length,
      incompleteTasks: entries.filter((entry) => entry.quality.code === 'run-not-completed' || entry.quality.code === 'missing-run').length,
    },
    timing: {
      elapsedSamples: elapsed.length,
      meanElapsedMs: round(mean(elapsed), 1),
      medianElapsedMs: round(median(elapsed), 1),
      traceElapsedSamples: traceElapsed.length,
      meanTraceElapsedMs: round(mean(traceElapsed), 1),
      overheadProxySamples: overhead.length,
      meanOverheadProxyMs: round(mean(overhead), 1),
    },
    usage: {
      tokenSamples: tokenEntries.length,
      missingTokenSamples: entries.length - tokenEntries.length,
      totalTokens: tokenEntries.length === 0 ? null : tokenEntries.reduce((sum, entry) => sum + entry.run.usage.totalTokens, 0),
      meanTokens: round(mean(tokenEntries.map((entry) => entry.run.usage.totalTokens)), 2),
      costSamples: costEntries.length,
      totalCostUsd: costEntries.length === 0 ? null : costEntries.reduce((sum, entry) => sum + entry.run.usage.costUsd, 0),
      sources: [...sources].sort(),
    },
    observations: {
      traceRuns: traceEntries.length,
      snapshotChanged: traceEntries.filter((entry) => entry.run.trace.snapshot?.unchanged === false).length,
      externalBoundaryUnverified: traceEntries.filter((entry) => entry.run.trace.boundary?.ownership === 'external-provider'
        || entry.run.trace.target?.kind === 'external-subagent').length,
    },
  }
}

function summarizePairedQuality(rows, candidateId, baselineId) {
  const paired = []
  for (const task of rows) {
    const candidate = task.arms[candidateId]
    const baseline = task.arms[baselineId]
    if (candidate?.quality.scored && baseline?.quality.scored) {
      paired.push({ candidate: candidate.quality, baseline: baseline.quality })
    }
  }
  if (paired.length === 0) return null
  const aggregate = (key) => {
    const tp = paired.reduce((sum, pair) => sum + pair[key].truePositives, 0)
    const fp = paired.reduce((sum, pair) => sum + pair[key].falsePositives, 0)
    const fn = paired.reduce((sum, pair) => sum + pair[key].falseNegatives, 0)
    const seeds = paired.reduce((sum, pair) => sum + pair[key].seeds, 0)
    return {
      truePositives: tp,
      falsePositives: fp,
      falseNegatives: fn,
      precision: round(tp + fp === 0 ? null : tp / (tp + fp)),
      recall: round(recallOrNull(tp, seeds)),
    }
  }
  const candidate = aggregate('candidate')
  const baseline = aggregate('baseline')
  return {
    pairedTasks: paired.length,
    candidate,
    baseline,
    delta: {
      truePositives: candidate.truePositives - baseline.truePositives,
      falsePositives: candidate.falsePositives - baseline.falsePositives,
      falseNegatives: candidate.falseNegatives - baseline.falseNegatives,
      precision: delta(candidate.precision, baseline.precision),
      recall: delta(candidate.recall, baseline.recall),
    },
  }
}

function delta(left, right) {
  return left === null || right === null ? null : round(left - right)
}

function pairedMeasure(rows, candidateId, baselineId, pick) {
  const values = []
  for (const task of rows) {
    const candidate = task.arms[candidateId]
    const baseline = task.arms[baselineId]
    if (candidate?.run?.status === 'completed' && baseline?.run?.status === 'completed') {
      const c = pick(candidate.run)
      const b = pick(baseline.run)
      if (Number.isFinite(c) && Number.isFinite(b)) values.push({ c, b })
    }
  }
  return values
}

function comparePair(rows, candidateArm, baselineArm) {
  const statuses = {}
  for (const status of ['completed', 'failed', 'refused', 'aborted', 'missing']) {
    const candidate = rows.filter((task) => task.arms[candidateArm.id].status === status).length
    const baseline = rows.filter((task) => task.arms[baselineArm.id].status === status).length
    statuses[status] = { candidate, baseline, delta: candidate - baseline }
  }
  const elapsedPairs = pairedMeasure(rows, candidateArm.id, baselineArm.id,
    (run) => run.elapsedMs === undefined ? undefined : run.elapsedMs)
  const elapsed = {
    pairs: elapsedPairs.length,
    candidateMeanMs: round(mean(elapsedPairs.map((pair) => pair.c)), 1),
    baselineMeanMs: round(mean(elapsedPairs.map((pair) => pair.b)), 1),
    deltaMeanMs: round(mean(elapsedPairs.map((pair) => pair.c - pair.b)), 1),
  }
  const tokenPairs = pairedMeasure(rows, candidateArm.id, baselineArm.id,
    (run) => run.usage?.totalTokens)
  const tokens = {
    pairs: tokenPairs.length,
    candidateTotalTokens: tokenPairs.length === 0 ? null : tokenPairs.reduce((sum, pair) => sum + pair.c, 0),
    baselineTotalTokens: tokenPairs.length === 0 ? null : tokenPairs.reduce((sum, pair) => sum + pair.b, 0),
    deltaTotalTokens: tokenPairs.length === 0 ? null : tokenPairs.reduce((sum, pair) => sum + (pair.c - pair.b), 0),
    deltaMeanTokens: round(mean(tokenPairs.map((pair) => pair.c - pair.b)), 2),
  }
  const costPairs = pairedMeasure(rows, candidateArm.id, baselineArm.id,
    (run) => run.usage?.costUsd)
  const cost = {
    pairs: costPairs.length,
    candidateTotalUsd: costPairs.length === 0 ? null : costPairs.reduce((sum, pair) => sum + pair.c, 0),
    baselineTotalUsd: costPairs.length === 0 ? null : costPairs.reduce((sum, pair) => sum + pair.b, 0),
    deltaTotalUsd: costPairs.length === 0 ? null : costPairs.reduce((sum, pair) => sum + (pair.c - pair.b), 0),
  }
  return {
    candidate: candidateArm.id,
    baseline: baselineArm.id,
    scheduledTasks: rows.length,
    unpairedTasks: rows.filter((task) => task.arms[candidateArm.id].status === 'missing' || task.arms[baselineArm.id].status === 'missing').length,
    statusDelta: statuses,
    quality: summarizePairedQuality(rows, candidateArm.id, baselineArm.id),
    elapsed,
    tokens,
    cost,
    deltaConvention: 'candidate - baseline',
  }
}

/** Evaluate run records against a task pack. Inputs are never mutated. */
export function evaluateRuns(pack, document) {
  validateRunsDocument(pack, document)
  const runMap = new Map()
  for (const run of document.runs) runMap.set(`${run.taskId}\0${run.armId}`, run)
  const rows = pack.tasks.map((task) => {
    const arms = {}
    for (const arm of pack.arms) {
      const run = runMap.get(`${task.id}\0${arm.id}`)
      const quality = scoreRun(task, run)
      arms[arm.id] = {
        status: run?.status ?? 'missing',
        run,
        quality,
        ...(run === undefined ? {} : {
          elapsedMs: run.elapsedMs,
          traceElapsedMs: run.trace?.elapsedMs,
          tokens: run.usage?.totalTokens,
          costUsd: run.usage?.costUsd,
          ...(run.error?.code === undefined ? {} : { errorCode: run.error.code }),
        }),
      }
    }
    return {
      id: task.id,
      title: task.title,
      taskKind: task.taskKind,
      priority: task.priority ?? 'balanced',
      scoring: task.scoring.kind,
      arms,
    }
  })
  const armSummaries = pack.arms.map((arm) => summarizeArm(pack, arm, rows))
  const candidates = pack.arms.filter((arm) => arm.role === 'candidate')
  const baselines = pack.arms.filter((arm) => arm.role === 'baseline')
  const comparisons = []
  for (const candidate of candidates) {
    for (const baseline of baselines) {
      comparisons.push(comparePair(rows, candidate, baseline))
    }
  }
  return {
    schema: 1,
    packId: pack.packId,
    ...(pack.title === undefined ? {} : { title: pack.title }),
    arms: armSummaries,
    comparisons,
    tasks: rows.map((task) => ({
      id: task.id,
      ...(task.title === undefined ? {} : { title: task.title }),
      taskKind: task.taskKind,
      priority: task.priority,
      scoring: task.scoring,
      arms: Object.fromEntries(Object.entries(task.arms).map(([armId, entry]) => [armId, {
        status: entry.status,
        quality: entry.quality,
        ...(entry.elapsedMs === undefined ? {} : { elapsedMs: entry.elapsedMs }),
        ...(entry.traceElapsedMs === undefined ? {} : { traceElapsedMs: entry.traceElapsedMs }),
        ...(entry.tokens === undefined ? {} : { tokens: entry.tokens }),
        ...(entry.costUsd === undefined ? {} : { costUsd: entry.costUsd }),
        ...(entry.errorCode === undefined ? {} : { errorCode: entry.errorCode }),
      }])),
    })),
    limitations: [...R1_EVALUATION_LIMITATIONS],
  }
}

function display(value, suffix = '') {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'number') return `${Number.isInteger(value) ? value : value.toFixed(2)}${suffix}`
  return `${value}${suffix}`
}

function percent(value) {
  return value === null || value === undefined ? '—' : `${(value * 100).toFixed(1)}%`
}

function signed(value) {
  if (value === null || value === undefined) return '—'
  return value > 0 ? `+${value}` : String(value)
}

function qualityLabel(quality) {
  if (quality.scored) {
    return `TP ${quality.truePositives} / FP ${quality.falsePositives} / FN ${quality.falseNegatives}${quality.unvalidated ? ' (unvalidated)' : ''}`
  }
  return quality.code === 'manual' ? 'manual' : quality.code
}

/** Render a compact human-readable report. Machine-readable data should use the JSON report. */
export function formatReportMarkdown(report) {
  const lines = [
    `# R1 evaluation report: ${report.packId}`,
    '',
    ...(report.title === undefined ? [] : [report.title, '']),
    'Descriptive lab comparison only; see Limitations below.',
    '',
    '## Arms',
    '',
    '| Arm | Role | Completed | Failed | Refused | Aborted | Missing | TP | FP | FN | Precision | Recall | Mean elapsed ms | Token samples |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ]
  for (const arm of report.arms) {
    const q = arm.quality
    lines.push(`| ${arm.id}${arm.label ? ` (${arm.label})` : ''} | ${arm.role} | ${arm.statuses.completed} | ${arm.statuses.failed} | ${arm.statuses.refused} | ${arm.statuses.aborted} | ${arm.statuses.missing} | ${q.truePositives} | ${q.falsePositives} | ${q.falseNegatives} | ${percent(q.precision)} | ${percent(q.recall)} | ${display(arm.timing.meanElapsedMs)} | ${arm.usage.tokenSamples}/${arm.tasks} |`)
  }
  lines.push('', '## Candidate vs baseline', '')
  if (report.comparisons.length === 0) {
    lines.push('No candidate/baseline arm pair was declared.', '')
  }
  for (const comparison of report.comparisons) {
    lines.push(`### ${comparison.candidate} vs ${comparison.baseline}`, '')
    lines.push('| Measure | Candidate | Baseline | Delta (candidate - baseline) |', '|---|---:|---:|---:|')
    lines.push(`| Completed tasks | ${comparison.statusDelta.completed.candidate} | ${comparison.statusDelta.completed.baseline} | ${signed(comparison.statusDelta.completed.delta)} |`)
    lines.push(`| Failed / refused / aborted / missing | ${comparison.statusDelta.failed.candidate + comparison.statusDelta.refused.candidate + comparison.statusDelta.aborted.candidate + comparison.statusDelta.missing.candidate} | ${comparison.statusDelta.failed.baseline + comparison.statusDelta.refused.baseline + comparison.statusDelta.aborted.baseline + comparison.statusDelta.missing.baseline} | ${signed(comparison.statusDelta.failed.delta + comparison.statusDelta.refused.delta + comparison.statusDelta.aborted.delta + comparison.statusDelta.missing.delta)} |`)
    if (comparison.quality !== null) {
      const q = comparison.quality
      lines.push(`| Paired quality tasks | ${q.pairedTasks} | ${q.pairedTasks} | 0 |`)
      lines.push(`| TP / FP / FN (paired) | ${q.candidate.truePositives}/${q.candidate.falsePositives}/${q.candidate.falseNegatives} | ${q.baseline.truePositives}/${q.baseline.falsePositives}/${q.baseline.falseNegatives} | ${signed(q.delta.truePositives)}/${signed(q.delta.falsePositives)}/${signed(q.delta.falseNegatives)} |`)
      lines.push(`| Precision (paired) | ${percent(q.candidate.precision)} | ${percent(q.baseline.precision)} | ${q.delta.precision === null ? '—' : signed(q.delta.precision)} |`)
      lines.push(`| Recall (paired) | ${percent(q.candidate.recall)} | ${percent(q.baseline.recall)} | ${q.delta.recall === null ? '—' : signed(q.delta.recall)} |`)
    } else {
      lines.push('| Paired quality tasks | 0 | 0 | — |')
    }
    lines.push(`| Elapsed ms (paired) | ${display(comparison.elapsed.candidateMeanMs)} (${comparison.elapsed.pairs} pairs) | ${display(comparison.elapsed.baselineMeanMs)} | ${comparison.elapsed.pairs === 0 ? '—' : `${signed(comparison.elapsed.deltaMeanMs)} ms mean`} |`)
    lines.push(`| Tokens (paired) | ${display(comparison.tokens.candidateTotalTokens)} (${comparison.tokens.pairs} pairs) | ${display(comparison.tokens.baselineTotalTokens)} | ${comparison.tokens.pairs === 0 ? '—' : `${signed(comparison.tokens.deltaTotalTokens)} total`} |`)
    lines.push(`| USD (paired) | ${display(comparison.cost.candidateTotalUsd)} (${comparison.cost.pairs} pairs) | ${display(comparison.cost.baselineTotalUsd)} | ${comparison.cost.pairs === 0 ? '—' : `${signed(comparison.cost.deltaTotalUsd)} total`} |`)
    lines.push('')
  }
  lines.push('## Task results', '', '| Task | Kind | Arm | Status | Quality | Elapsed ms | Tokens |', '|---|---|---|---|---|---:|---:|')
  for (const task of report.tasks) {
    for (const [armId, entry] of Object.entries(task.arms)) {
      lines.push(`| ${task.id} | ${task.taskKind} | ${armId} | ${entry.status} | ${qualityLabel(entry.quality)} | ${display(entry.elapsedMs)} | ${display(entry.tokens)} |`)
    }
  }
  lines.push('', '## Limitations', '')
  for (const limitation of report.limitations) lines.push(`- ${limitation}`)
  lines.push('')
  return lines.join('\n')
}

function readJson(path, label) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    throw new Error(`cannot read ${label} ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`cannot parse ${label} ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function parseCli(argv) {
  const [command, ...rest] = argv
  if (command === 'validate') {
    const options = {}
    for (let index = 0; index < rest.length; index += 1) {
      if (rest[index] === '--pack') {
        options.pack = rest[index + 1]
        index += 1
      } else {
        throw new Error(`unknown argument ${rest[index]}`)
      }
    }
    if (options.pack === undefined) throw new Error('validate requires --pack <file>')
    return { command, ...options }
  }
  if (command === 'report') {
    const options = { runs: [] }
    for (let index = 0; index < rest.length; index += 1) {
      const flag = rest[index]
      if (flag === '--pack' || flag === '--json' || flag === '--markdown') {
        const value = rest[index + 1]
        if (value === undefined) throw new Error(`${flag} requires a value`)
        options[flag.slice(2)] = value
        index += 1
      } else if (flag === '--runs') {
        const value = rest[index + 1]
        if (value === undefined) throw new Error('--runs requires a value')
        options.runs.push(value)
        index += 1
      } else {
        throw new Error(`unknown argument ${flag}`)
      }
    }
    if (options.pack === undefined) throw new Error('report requires --pack <file>')
    if (options.runs.length === 0) throw new Error('report requires at least one --runs <file>')
    return { command, ...options }
  }
  throw new Error('usage: node scripts/r1-evaluate.mjs validate --pack <file> | report --pack <file> --runs <file> [--runs <file>...] [--json <file>] [--markdown <file>]')
}

export async function runCli(argv) {
  const options = parseCli(argv)
  const pack = readJson(resolve(options.pack), 'pack')
  if (options.command === 'validate') {
    validateTaskPack(pack)
    console.log(JSON.stringify({
      valid: true, packId: pack.packId, tasks: pack.tasks.length, arms: pack.arms.length,
    }, null, 2))
    return
  }
  validateTaskPack(pack)
  const runs = { schema: 1, packId: pack.packId, runs: [] }
  for (const file of options.runs) {
    const document = validateRunsDocument(pack, readJson(resolve(file), 'runs'))
    runs.runs.push(...document.runs)
  }
  validateRunsDocument(pack, runs)
  const report = evaluateRuns(pack, runs)
  const markdown = formatReportMarkdown(report)
  if (options.json !== undefined) {
    writeFileSync(resolve(options.json), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  }
  if (options.markdown !== undefined) {
    writeFileSync(resolve(options.markdown), markdown, 'utf8')
  }
  console.log(markdown)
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
