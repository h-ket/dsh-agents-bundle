import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {
  RuntimeLlmSessionBinding,
  RuntimeLlmSessionBindingStore,
} from 'dsh-runtime-llm'

const DOMAIN_NAME = 'dsh_agents_sessions'
const TABLE_NAME = 'sessions'

interface StoredSessionBinding extends RuntimeLlmSessionBinding {
  readonly updatedAt?: string
}

interface DomainTable {
  get(key: string): StoredSessionBinding | undefined
  put(key: string, value: StoredSessionBinding): Promise<void>
  delete(key: string): Promise<boolean>
}

interface DomainHandle {
  table(name: string): DomainTable
  close(): Promise<void>
}

interface StorageDomainFacility {
  open(spec: unknown): Promise<DomainHandle>
}

function parseSessionBinding(raw: unknown): StoredSessionBinding {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError('session binding must be an object')
  }
  const record = raw as Record<string, unknown>
  for (const field of ['runtimeId', 'runtimeSessionId', 'cwd', 'fingerprint'] as const) {
    if (typeof record[field] !== 'string' || record[field].length === 0) {
      throw new TypeError(`session binding ${field} must be a non-empty string`)
    }
  }
  if (record.updatedAt !== undefined && typeof record.updatedAt !== 'string') {
    throw new TypeError('session binding updatedAt must be a string')
  }
  let instructionIds: string[] | undefined
  if (record.instructionIds !== undefined) {
    if (!Array.isArray(record.instructionIds)
      || record.instructionIds.length > 128
      || record.instructionIds.some((id) => typeof id !== 'string' || id.length === 0 || id.length > 512)) {
      throw new TypeError('session binding instructionIds must be an array of bounded non-empty strings')
    }
    instructionIds = [...record.instructionIds] as string[]
  }
  return {
    runtimeId: record.runtimeId as string,
    runtimeSessionId: record.runtimeSessionId as string,
    cwd: record.cwd as string,
    fingerprint: record.fingerprint as string,
    ...(instructionIds === undefined ? {} : { instructionIds }),
    ...(record.updatedAt === undefined ? {} : { updatedAt: record.updatedAt as string }),
  }
}

// The storage domain facility only calls `parse` on each record's valueSchema;
// this local schema avoids adding a runtime dependency on zod or a DSH package.
const SESSION_DOMAIN_SPEC = {
  name: DOMAIN_NAME,
  version: 1,
  layout: 'single',
  tables: {
    [TABLE_NAME]: {
      valueSchema: { parse: parseSessionBinding },
    },
  },
}

/**
 * Durable DSH session → external runtime session binding store backed by the
 * optional Host storage domain facility. Absence of the facility degrades to
 * a no-op store so Agents remain usable without persistence.
 */
export class AgentSessionBindingStore implements RuntimeLlmSessionBindingStore {
  private domain: DomainHandle | undefined
  private opening: Promise<DomainHandle | undefined> | undefined
  private closed = false
  private warnedMissingStorage = false

  constructor(private readonly ctx: Context) {}

  async load(dshSessionId: string): Promise<RuntimeLlmSessionBinding | undefined> {
    const domain = await this.openDomain()
    if (domain === undefined) return undefined
    try {
      const table = domain.table(TABLE_NAME)
      const agents = (this.ctx as unknown as {
        get(name: string, required?: boolean): unknown
      }).get('agents', false) as { get?(sessionId: unknown): unknown } | undefined
      if (agents !== undefined && typeof agents.get === 'function'
        && agents.get(SessionId(dshSessionId)) === undefined) {
        // DSH removed the owning session; drop its stale runtime binding lazily.
        await table.delete(dshSessionId)
        return undefined
      }
      const record = table.get(dshSessionId)
      if (record === undefined) return undefined
      return {
        runtimeId: record.runtimeId,
        runtimeSessionId: record.runtimeSessionId,
        cwd: record.cwd,
        fingerprint: record.fingerprint,
        ...(record.instructionIds === undefined ? {} : { instructionIds: [...record.instructionIds] }),
      }
    } catch {
      return undefined
    }
  }

  async save(dshSessionId: string, binding: RuntimeLlmSessionBinding): Promise<void> {
    const domain = await this.openDomain()
    if (domain === undefined) {
      if (!this.warnedMissingStorage && !this.closed) {
        this.warnedMissingStorage = true
        console.warn('dsh-agent-catalog: storageDomain is unavailable; DSH session bindings are not persisted')
      }
      return
    }
    await domain.table(TABLE_NAME).put(dshSessionId, {
      runtimeId: binding.runtimeId,
      runtimeSessionId: binding.runtimeSessionId,
      cwd: binding.cwd,
      fingerprint: binding.fingerprint,
      ...(binding.instructionIds === undefined ? {} : { instructionIds: [...binding.instructionIds] }),
      updatedAt: new Date().toISOString(),
    })
  }

  async remove(dshSessionId: string): Promise<void> {
    const domain = await this.openDomain()
    if (domain === undefined) return
    await domain.table(TABLE_NAME).delete(dshSessionId)
  }

  async dispose(): Promise<void> {
    this.closed = true
    const domain = this.domain
    this.domain = undefined
    this.opening = undefined
    if (domain !== undefined) await domain.close().catch(() => {})
  }

  private async openDomain(): Promise<DomainHandle | undefined> {
    if (this.closed) return undefined
    if (this.domain !== undefined) return this.domain
    let opening = this.opening
    if (opening === undefined) {
      opening = this.openNewDomain()
      this.opening = opening
    }
    try {
      const domain = await opening
      if (domain === undefined) return undefined
      if (this.closed) {
        await domain.close().catch(() => {})
        return undefined
      }
      this.domain = domain
      return domain
    } finally {
      if (this.opening === opening) this.opening = undefined
    }
  }

  private async openNewDomain(): Promise<DomainHandle | undefined> {
    const facility = (this.ctx as unknown as {
      get(name: string, required?: boolean): unknown
    }).get('storageDomain', false)
    if (facility === null || typeof facility !== 'object'
      || typeof (facility as { open?: unknown }).open !== 'function') {
      return undefined
    }
    try {
      return await (facility as StorageDomainFacility).open(SESSION_DOMAIN_SPEC)
    } catch {
      return undefined
    }
  }
}
