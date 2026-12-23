import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'

export const REVIEW_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const
export type ReviewSeverity = (typeof REVIEW_SEVERITIES)[number]

export const REVIEW_CONFIDENCES = ['high', 'medium', 'low'] as const
export type ReviewConfidence = (typeof REVIEW_CONFIDENCES)[number]

/** Bounds that keep host-side fingerprinting and output parsing predictable. */
export const MAX_SCOPE_PATH_ENTRIES = 64
export const MAX_RELATIVE_PATH_CHARS = 1024
export const MAX_SCOPE_FILES = 2000
export const MAX_SCOPE_TOTAL_BYTES = 32 * 1024 * 1024
export const MAX_REVIEW_OUTPUT_CHARS = 256 * 1024
export const MAX_FINDING_FIELD_CHARS = 4000

export interface ReviewFinding {
  readonly id: string
  readonly title: string
  readonly severity: ReviewSeverity
  readonly confidence: ReviewConfidence
  readonly file: string
  readonly lineStart: number
  readonly lineEnd: number
  readonly trigger: string
  readonly impact: string
  readonly evidence: string
  readonly minimalFix: string
  readonly verification: string
}

export interface VerifiedReviewFinding extends ReviewFinding {
  readonly verified: true
}

export interface RejectedReviewFinding {
  readonly index: number
  readonly reason: string
  readonly title?: string
  readonly file?: string
}

export interface ReviewValidation {
  readonly accepted: readonly VerifiedReviewFinding[]
  readonly rejected: readonly RejectedReviewFinding[]
}

export interface ReviewScopeEntry {
  /** Repository-relative POSIX path; "." identifies the snapshot root. */
  readonly path: string
  /** Canonical path after resolving symlinks. */
  readonly absolutePath: string
  readonly kind: 'file' | 'directory'
}

export interface ReviewScope {
  readonly root: string
  readonly entries: readonly ReviewScopeEntry[]
}

export class ReviewError extends Error {
  readonly code: string

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ReviewError'
    this.code = code
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function displayPath(root: string, absolutePath: string): string {
  const rel = relative(root, absolutePath)
  if (rel.length === 0) return '.'
  return rel.split(sep).join('/')
}

function isWithin(base: string, candidate: string): boolean {
  const rel = relative(base, candidate)
  return rel.length === 0 || (!isAbsolute(rel) && rel.split(sep)[0] !== '..')
}

function requireRelativePath(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `${label} must be a non-empty relative path`)
  }
  if (value.length > MAX_RELATIVE_PATH_CHARS) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `${label} must not exceed ${MAX_RELATIVE_PATH_CHARS} characters`)
  }
  if (value.includes('\0')) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `${label} contains a NUL byte`)
  }
  if (isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value)) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `${label} must be relative to the snapshot root`)
  }
  return value
}

function resolveExistingInside(root: string, inputPath: string, label: string): ReviewScopeEntry {
  const requested = resolve(root, inputPath)
  if (!isWithin(root, requested)) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `${label} escapes the snapshot root`)
  }
  let real: string
  try {
    real = realpathSync.native(requested)
  } catch (error) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `${label} does not exist`, { cause: error })
  }
  if (!isWithin(root, real)) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `${label} resolves outside the snapshot root`)
  }
  let stat
  try {
    stat = lstatSync(real)
  } catch (error) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `${label} could not be inspected`, { cause: error })
  }
  if (!stat.isFile() && !stat.isDirectory()) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `${label} must be a regular file or directory`)
  }
  if (stat.isSymbolicLink()) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `${label} must not be a symbolic link`)
  }
  return {
    path: displayPath(root, real),
    absolutePath: real,
    kind: stat.isDirectory() ? 'directory' : 'file',
  }
}

function scopeCovers(entry: ReviewScopeEntry, candidate: string): boolean {
  return entry.kind === 'file'
    ? entry.absolutePath === candidate
    : isWithin(entry.absolutePath, candidate)
}

/** Build a canonical, symlink-checked review scope from the configured roots. */
export function createReviewScope(snapshotRoot: string, allowedPaths: readonly string[]): ReviewScope {
  if (typeof snapshotRoot !== 'string' || snapshotRoot.trim().length === 0) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', 'snapshotRoot must be a non-empty path')
  }
  if (snapshotRoot.includes('\0')) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', 'snapshotRoot contains a NUL byte')
  }
  let root: string
  try {
    root = realpathSync.native(resolve(snapshotRoot))
  } catch (error) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', 'snapshotRoot does not exist', { cause: error })
  }
  let rootStat
  try {
    rootStat = lstatSync(root)
  } catch (error) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', 'snapshotRoot could not be inspected', { cause: error })
  }
  if (!rootStat.isDirectory()) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', 'snapshotRoot must be a directory')
  }
  if (!Array.isArray(allowedPaths) || allowedPaths.length === 0) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', 'allowedPaths must contain at least one relative path')
  }
  if (allowedPaths.length > MAX_SCOPE_PATH_ENTRIES) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `allowedPaths must contain at most ${MAX_SCOPE_PATH_ENTRIES} entries`)
  }

  const entries: ReviewScopeEntry[] = []
  const seen = new Set<string>()
  for (const raw of allowedPaths) {
    const rel = requireRelativePath(raw, 'allowedPaths entry')
    const entry = resolveExistingInside(root, rel, `allowedPaths entry ${JSON.stringify(raw)}`)
    const key = `${entry.kind}\0${entry.absolutePath}`
    if (!seen.has(key)) {
      seen.add(key)
      entries.push(entry)
    }
  }
  return { root, entries }
}

/** Narrow the configured scope without ever widening it. */
export function narrowReviewScope(base: ReviewScope, requestedPaths: readonly string[]): ReviewScope {
  if (!Array.isArray(requestedPaths) || requestedPaths.length === 0) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', 'paths must contain at least one relative path')
  }
  if (requestedPaths.length > MAX_SCOPE_PATH_ENTRIES) {
    throw new ReviewError('REVIEW_SCOPE_INVALID', `paths must contain at most ${MAX_SCOPE_PATH_ENTRIES} entries`)
  }
  const entries: ReviewScopeEntry[] = []
  const seen = new Set<string>()
  for (const raw of requestedPaths) {
    const rel = requireRelativePath(raw, 'paths entry')
    const entry = resolveExistingInside(base.root, rel, `paths entry ${JSON.stringify(raw)}`)
    if (!base.entries.some((allowed) => scopeCovers(allowed, entry.absolutePath))) {
      throw new ReviewError('REVIEW_SCOPE_INVALID', `paths entry ${JSON.stringify(raw)} is outside the configured allowedPaths`)
    }
    const key = `${entry.kind}\0${entry.absolutePath}`
    if (!seen.has(key)) {
      seen.add(key)
      entries.push(entry)
    }
  }
  return { root: base.root, entries }
}

/** Describe the allowed scope for the external reviewer prompt. */
export function describeReviewScope(scope: ReviewScope): string {
  return scope.entries
    .map((entry) => entry.kind === 'directory'
      ? (entry.path === '.' ? '** (the whole snapshot)' : `${entry.path}/**`)
      : entry.path)
    .join('\n')
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function checkSnapshotDirectory(scope: ReviewScope, directory: string): void {
  let stat
  try {
    stat = lstatSync(directory)
  } catch (error) {
    throw new ReviewError('REVIEW_SNAPSHOT_CHANGED', 'an in-scope directory disappeared during fingerprinting', { cause: error })
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new ReviewError('REVIEW_SNAPSHOT_UNSAFE', 'an in-scope directory was replaced by a symlink or non-directory')
  }
  let real: string
  try {
    real = realpathSync.native(directory)
  } catch (error) {
    throw new ReviewError('REVIEW_SNAPSHOT_CHANGED', 'an in-scope directory could not be resolved', { cause: error })
  }
  if (real !== directory || !isWithin(scope.root, real)) {
    throw new ReviewError('REVIEW_SNAPSHOT_UNSAFE', 'an in-scope directory resolves outside the snapshot root')
  }
}

function collectScopeFiles(scope: ReviewScope): string[] {
  const files = new Set<string>()
  const walk = (directory: string): void => {
    checkSnapshotDirectory(scope, directory)
    let entries
    try {
      entries = readdirSync(directory, { withFileTypes: true })
    } catch (error) {
      throw new ReviewError('REVIEW_SNAPSHOT_CHANGED', 'an in-scope directory could not be listed safely', { cause: error })
    }
    entries.sort((left, right) => compareCodeUnits(left.name, right.name))
    for (const entry of entries) {
      // Windows junctions are reported by readdir Dirent as symlinks even when
      // lstat classifies them as directories; never traverse or hash them.
      if (entry.isSymbolicLink()) continue
      const path = resolve(directory, entry.name)
      let stat
      try {
        stat = lstatSync(path)
      } catch {
        // The directory changed after readdir; skipping it still changes the hash,
        // and the fingerprint never follows a raced entry.
        continue
      }
      if (stat.isSymbolicLink()) continue
      if (stat.isDirectory()) {
        walk(path)
      } else if (stat.isFile()) {
        files.add(path)
      }
      // Symlinks, FIFOs, devices, sockets, and raced entries are never opened.
    }
  }
  for (const entry of scope.entries) {
    if (entry.kind === 'file') {
      let stat
      try {
        stat = lstatSync(entry.absolutePath)
      } catch {
        continue
      }
      if (stat.isFile()) files.add(entry.absolutePath)
    } else {
      walk(entry.absolutePath)
    }
  }
  return [...files].sort(compareCodeUnits)
}

/**
 * Hash the current in-scope tree before and after the external run. Revalidate
 * every path with lstat/realpath instead of trusting cached traversal state;
 * never open symlinks or non-regular files, bound total work, and include
 * mode bits so permission changes also alter the fingerprint.
 */
export function fingerprintScope(scope: ReviewScope): string {
  let root
  try {
    root = lstatSync(scope.root)
  } catch (error) {
    throw new ReviewError('REVIEW_SNAPSHOT_CHANGED', 'the snapshot root disappeared during fingerprinting', { cause: error })
  }
  if (root.isSymbolicLink() || !root.isDirectory()) {
    throw new ReviewError('REVIEW_SNAPSHOT_UNSAFE', 'the snapshot root was replaced by a symlink or non-directory')
  }
  let rootReal: string
  try {
    rootReal = realpathSync.native(scope.root)
  } catch (error) {
    throw new ReviewError('REVIEW_SNAPSHOT_CHANGED', 'the snapshot root could not be resolved', { cause: error })
  }
  if (rootReal !== scope.root) {
    throw new ReviewError('REVIEW_SNAPSHOT_UNSAFE', 'the snapshot root no longer resolves to its canonical path')
  }

  const files = collectScopeFiles(scope)
  if (files.length > MAX_SCOPE_FILES) {
    throw new ReviewError('REVIEW_SCOPE_LIMIT', `snapshot contains more than ${MAX_SCOPE_FILES} fingerprintable files`)
  }
  const hash = createHash('sha256')
  let totalBytes = 0
  for (const file of files) {
    let before
    try {
      before = lstatSync(file)
    } catch (error) {
      throw new ReviewError('REVIEW_SNAPSHOT_CHANGED', 'an in-scope file disappeared during fingerprinting', { cause: error })
    }
    if (before.isSymbolicLink() || !before.isFile()) {
      throw new ReviewError('REVIEW_SNAPSHOT_UNSAFE', 'an in-scope file was replaced by a symlink or non-regular file')
    }
    let real: string
    try {
      real = realpathSync.native(file)
    } catch (error) {
      throw new ReviewError('REVIEW_SNAPSHOT_CHANGED', 'an in-scope file could not be resolved', { cause: error })
    }
    if (real !== file || !isWithin(scope.root, real)) {
      throw new ReviewError('REVIEW_SNAPSHOT_UNSAFE', 'an in-scope file resolves outside its snapshot path')
    }
    if (before.size > MAX_SCOPE_TOTAL_BYTES - totalBytes) {
      throw new ReviewError('REVIEW_SCOPE_LIMIT', `snapshot exceeds the ${MAX_SCOPE_TOTAL_BYTES}-byte fingerprint budget`)
    }
    let content: Buffer
    try {
      content = readFileSync(file)
    } catch (error) {
      throw new ReviewError('REVIEW_SNAPSHOT_CHANGED', 'an in-scope file could not be read safely', { cause: error })
    }
    totalBytes += content.length
    if (totalBytes > MAX_SCOPE_TOTAL_BYTES) {
      throw new ReviewError('REVIEW_SCOPE_LIMIT', `snapshot exceeds the ${MAX_SCOPE_TOTAL_BYTES}-byte fingerprint budget`)
    }
    let after
    try {
      after = lstatSync(file)
    } catch (error) {
      throw new ReviewError('REVIEW_SNAPSHOT_CHANGED', 'an in-scope file changed during fingerprinting', { cause: error })
    }
    if (after.isSymbolicLink() || !after.isFile()
      || after.size !== before.size || after.mtimeMs !== before.mtimeMs
      || (before.ino !== 0 && after.ino !== before.ino)) {
      throw new ReviewError('REVIEW_SNAPSHOT_CHANGED', 'an in-scope file changed during fingerprinting')
    }
    hash.update(displayPath(scope.root, file), 'utf8')
    hash.update('\0')
    hash.update(String(before.mode & 0o777))
    hash.update('\0')
    hash.update(content)
    hash.update('\0')
  }
  return hash.digest('hex')
}

export interface ReviewPromptOptions {
  readonly focus: string
  readonly maxFindings: number
}

/** Build the standalone task prompt sent to an external read-only reviewer. */
export function buildReviewPrompt(scope: ReviewScope, options: ReviewPromptOptions): string {
  return [
    'You are an independent, read-only code reviewer.',
    '',
    'Working directory: the snapshot root. Paths in your findings MUST be relative to that root and use forward slashes.',
    '',
    'Allowed review scope (do not inspect or modify anything outside it):',
    describeReviewScope(scope),
    '',
    'Review focus:',
    options.focus.trim(),
    '',
    'Hard rules:',
    '- Do not create, edit, delete, move, format, build, install, or run commands that can change any file.',
    '- Do not seek credentials, signing material, environment variables, or unrelated files.',
    '- Base every finding on evidence visible in the in-scope source. Do not report style preferences.',
    '- A finding counts only when you state a concrete trigger/sequence and its real impact.',
    '- Report each root cause once. If you are unsure, use confidence "low".',
    `- Return at most ${options.maxFindings} of the strongest findings. Returning no findings is allowed.`,
    '',
    'Return ONLY one JSON object with this shape (no Markdown fences, no prose before or after):',
    '{',
    '  "findings": [',
    '    {',
    '      "id": "F1",',
    '      "title": "short title",',
    '      "severity": "critical | high | medium | low",',
    '      "confidence": "high | medium | low",',
    '      "file": "relative/path.ext",',
    '      "lineStart": 1,',
    '      "lineEnd": 1,',
    '      "trigger": "concrete trigger or call sequence",',
    '      "impact": "actual user or system impact",',
    '      "evidence": "specific code evidence",',
    '      "minimalFix": "smallest fix suggestion; do not apply it",',
    '      "verification": "how to verify the fix"',
    '    }',
    '  ]',
    '}',
  ].join('\n')
}

function parseJsonCandidate(candidate: string): unknown | undefined {
  try {
    return JSON.parse(candidate)
  } catch {
    return undefined
  }
}

function hasFindingsArray(value: unknown): value is { findings: unknown[] } {
  return isRecord(value) && Array.isArray(value.findings)
}

function extractFindingsObject(text: string): { findings: readonly unknown[] } {
  const trimmed = text.replace(/^\uFEFF/, '').trim()
  let candidate = trimmed
  const fenced = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmed)
  if (fenced !== null) candidate = (fenced[1] ?? '').trim()
  const parsed = parseJsonCandidate(candidate)
  if (hasFindingsArray(parsed)) return parsed
  throw new ReviewError(
    'REVIEW_OUTPUT_INVALID',
    'reviewer output must be exactly one JSON object with a findings array (optionally in a single fenced block, with no surrounding prose)',
  )
}

function readRequiredString(
  value: Record<string, unknown>,
  field: string,
  problems: string[],
  maxChars = MAX_FINDING_FIELD_CHARS,
): string | undefined {
  const raw = value[field]
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    problems.push(`${field} must be a non-empty string`)
    return undefined
  }
  if (raw.length > maxChars) {
    problems.push(`${field} must not exceed ${maxChars} characters`)
    return undefined
  }
  return raw.trim()
}

function validateEvidence(
  scope: ReviewScope,
  file: string,
  lineStart: number,
  lineEnd: number,
): { readonly ok: true; readonly file: string } | { readonly ok: false; readonly reason: string } {
  if (isAbsolute(file) || /^[A-Za-z]:[\\/]/.test(file)) {
    return { ok: false, reason: 'file must be relative to the snapshot root' }
  }
  const candidate = resolve(scope.root, file)
  if (!isWithin(scope.root, candidate)) {
    return { ok: false, reason: 'file escapes the snapshot root' }
  }
  let real: string
  try {
    real = realpathSync.native(candidate)
  } catch {
    return { ok: false, reason: 'file does not exist' }
  }
  if (!isWithin(scope.root, real)) {
    return { ok: false, reason: 'file resolves outside the snapshot root' }
  }
  if (!scope.entries.some((entry) => scopeCovers(entry, real))) {
    return { ok: false, reason: 'file is outside the allowed review scope' }
  }
  let fileStat
  try {
    fileStat = lstatSync(real)
  } catch {
    return { ok: false, reason: 'file could not be inspected' }
  }
  if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
    return { ok: false, reason: 'file must be a regular non-symlink file' }
  }
  if (fileStat.size > MAX_SCOPE_TOTAL_BYTES) {
    return { ok: false, reason: 'file exceeds the review size limit' }
  }
  let lineCount: number
  try {
    const content = readFileSync(real, 'utf8')
    lineCount = content.length === 0 ? 0 : content.split(/\r\n|\r|\n/).length
  } catch {
    return { ok: false, reason: 'file cannot be read as UTF-8 text' }
  }
  if (lineStart < 1 || lineEnd < lineStart || lineEnd > lineCount) {
    return { ok: false, reason: `line range ${lineStart}-${lineEnd} is outside the file's ${lineCount} lines` }
  }
  return { ok: true, file: displayPath(scope.root, real) }
}

/**
 * Parse the reviewer's final text and mechanically verify its citation shape.
 * This validates paths, scope, and line ranges; it does not judge whether a claim is true.
 */
export function parseReviewFindings(
  text: string,
  scope: ReviewScope,
  maxFindings: number,
): ReviewValidation {
  if (!Number.isInteger(maxFindings) || maxFindings < 1) {
    throw new ReviewError('REVIEW_LIMIT_INVALID', 'maxFindings must be a positive integer')
  }
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new ReviewError('REVIEW_OUTPUT_INVALID', 'reviewer returned no final text')
  }
  if (text.length > MAX_REVIEW_OUTPUT_CHARS) {
    throw new ReviewError('REVIEW_OUTPUT_TOO_LARGE', `reviewer output exceeds ${MAX_REVIEW_OUTPUT_CHARS} characters`)
  }
  const output = extractFindingsObject(text)
  const rawFindings = output.findings
  const accepted: VerifiedReviewFinding[] = []
  const rejected: RejectedReviewFinding[] = []

  const considered = rawFindings.slice(0, maxFindings)

  for (let index = 0; index < considered.length; index++) {
    const raw = considered[index]
    if (!isRecord(raw)) {
      rejected.push({ index, reason: 'finding must be an object' })
      continue
    }
    const problems: string[] = []
    const title = readRequiredString(raw, 'title', problems)
    const trigger = readRequiredString(raw, 'trigger', problems)
    const impact = readRequiredString(raw, 'impact', problems)
    const evidence = readRequiredString(raw, 'evidence', problems)
    const minimalFix = readRequiredString(raw, 'minimalFix', problems)
    const verification = readRequiredString(raw, 'verification', problems)
    const file = readRequiredString(raw, 'file', problems, MAX_RELATIVE_PATH_CHARS)

    const severity = raw.severity
    if (typeof severity !== 'string' || !(REVIEW_SEVERITIES as readonly string[]).includes(severity)) {
      problems.push(`severity must be one of ${REVIEW_SEVERITIES.join(', ')}`)
    }
    const confidence = raw.confidence
    if (typeof confidence !== 'string' || !(REVIEW_CONFIDENCES as readonly string[]).includes(confidence)) {
      problems.push(`confidence must be one of ${REVIEW_CONFIDENCES.join(', ')}`)
    }
    const lineStart = raw.lineStart
    const lineEnd = raw.lineEnd
    if (typeof lineStart !== 'number' || !Number.isInteger(lineStart) || lineStart < 1) {
      problems.push('lineStart must be a positive integer')
    }
    if (typeof lineEnd !== 'number' || !Number.isInteger(lineEnd) || lineEnd < 1) {
      problems.push('lineEnd must be a positive integer')
    }

    if (problems.length > 0 || title === undefined || trigger === undefined || impact === undefined
      || evidence === undefined || minimalFix === undefined || verification === undefined
      || file === undefined || typeof severity !== 'string' || typeof confidence !== 'string'
      || typeof lineStart !== 'number' || typeof lineEnd !== 'number') {
      rejected.push({
        index,
        reason: problems.length > 0 ? problems.join('; ') : 'finding is missing required fields',
        ...(typeof title === 'string' ? { title } : {}),
        ...(typeof raw.file === 'string' ? { file: raw.file } : {}),
      })
      continue
    }

    const checked = validateEvidence(scope, file, lineStart, lineEnd)
    if (!checked.ok) {
      rejected.push({ index, reason: checked.reason, title, file })
      continue
    }

    accepted.push({
      id: typeof raw.id === 'string' && raw.id.trim().length > 0 ? raw.id.trim() : `F${index + 1}`,
      title,
      severity: severity as ReviewSeverity,
      confidence: confidence as ReviewConfidence,
      file: checked.file,
      lineStart,
      lineEnd,
      trigger,
      impact,
      evidence,
      minimalFix,
      verification,
      verified: true,
    })
  }

  if (rawFindings.length > considered.length) {
    rejected.push({
      index: maxFindings,
      reason: `reviewer returned ${rawFindings.length} findings, exceeding max_findings=${maxFindings}; ${rawFindings.length - considered.length} extra finding(s) were ignored`,
    })
  }

  return { accepted, rejected }
}
