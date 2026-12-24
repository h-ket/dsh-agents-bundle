/**
 * Archived placeholder metadata for the HarmonyOS capability pack. No tools,
 * skills, inspectors, CLI bridge, or UI are implemented here; domain capability
 * work belongs to dsh-harmony-assistant if and when it is scoped.
 */
export const HARMONYOS_PACK_ID = 'harmonyos'

export const HARMONYOS_PACK = {
  id: HARMONYOS_PACK_ID,
  displayName: 'HarmonyOS Development Pack',
  description:
    'Archived placeholder metadata only. No HarmonyOS tools, skills, device controls, or ArkTS checks are implemented here.',
  status: 'archived-placeholder',
  deferredCapabilities: [
    'DevEco CLI MCP tools (build, install, launch, sign)',
    'HarmonyOS skills and project rules',
    'ArkTS static checks',
    'ArkUI inspector and HiLog panels',
  ],
} as const
