import test from 'node:test'
import assert from 'node:assert/strict'
import { HARMONYOS_PACK } from '../dist/index.js'

test('keeps the HarmonyOS capability pack as an archived placeholder without runtime features', () => {
  assert.equal(HARMONYOS_PACK.id, 'harmonyos')
  assert.equal(HARMONYOS_PACK.status, 'archived-placeholder')
  assert.match(HARMONYOS_PACK.description, /No HarmonyOS tools/)
  assert.ok(HARMONYOS_PACK.deferredCapabilities.length > 0)
})
