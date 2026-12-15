/**
 * Reserved metadata for the HarmonyOS capability pack. Tools, skills, and UI
 * panels land here in a later milestone; they will be independent of any
 * specific external agent runtime.
 */
export const HARMONYOS_PACK_ID = 'harmonyos'

export const HARMONYOS_PACK = {
  id: HARMONYOS_PACK_ID,
  displayName: 'HarmonyOS Development Pack',
  description:
    'DevEco CLI toolchain, HarmonyOS skills, device controls, and ArkTS checks that can serve both native DSH presets and external runtimes.',
  status: 'planned',
  plannedCapabilities: [
    'DevEco CLI MCP tools (build, install, launch, sign)',
    'HarmonyOS skills and project rules',
    'ArkTS static checks',
    'ArkUI inspector and HiLog panels',
  ],
} as const
