import type { RuntimeCapability, RuntimeDescriptor, RuntimeTier } from './types.js'

/**
 * Minimum advertised capabilities for each tier.
 *
 * A: a full DSH participant, including orchestration and approval mediation.
 * B: a resumable standalone session with DSH-side approvals.
 * C: everything else, including one-shot delegation.
 */
export const TIER_A_CAPABILITIES: readonly RuntimeCapability[] = [
  'session',
  'resume',
  'approvalBridge',
  'toolBridge',
  'subagents',
  'teams',
]

export const TIER_B_CAPABILITIES: readonly RuntimeCapability[] = [
  'session',
  'resume',
  'approvalBridge',
]

export function runtimeTier(descriptor: Pick<RuntimeDescriptor, 'capabilities'>): RuntimeTier {
  const capabilities = new Set(descriptor.capabilities)
  if (TIER_A_CAPABILITIES.every((capability) => capabilities.has(capability))) return 'A'
  if (TIER_B_CAPABILITIES.every((capability) => capabilities.has(capability))) return 'B'
  return 'C'
}
