import test from 'node:test'
import assert from 'node:assert/strict'
import { HARMONYOS_PACK } from '../dist/index.js'

test('reserves the HarmonyOS capability pack metadata', () => {
  assert.equal(HARMONYOS_PACK.id, 'harmonyos')
  assert.equal(HARMONYOS_PACK.status, 'planned')
  assert.ok(HARMONYOS_PACK.plannedCapabilities.length > 0)
})
