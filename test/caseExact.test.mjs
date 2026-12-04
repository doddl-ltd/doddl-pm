import test from 'node:test'
import assert from 'node:assert/strict'
import { CASE_EXACT } from '../lib/pm/masterSend.js'

test('core identity values compare with capitals', () => {
  for (const n of ['brand', 'manufacturer', 'model_name', 'model_number', 'size']) assert.ok(CASE_EXACT.has(n))
  assert.ok(!CASE_EXACT.has('care_instructions'))
})
