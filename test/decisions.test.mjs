import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chosenDecisions } from '../lib/pm/requestDecisions.js'

test('chosen decisions come from the thread, latest pick wins, HQ lines ignored', () => {
  const t = [
    { who: 'Jon', text: 'Decision 1: option A (Keep brand defence)' },
    { who: 'HQ', text: 'Decision 2: option B (something)' },
    { who: 'Jon', text: 'Decision 3: option C (x)' },
    { who: 'Jon', text: 'Decision 1: option B (Pause it)' },
    { who: 'Jon', text: 'Decision 10: optionally later' },
  ]
  assert.deepEqual(chosenDecisions(t), { 1: 'B', 3: 'C' })
  assert.deepEqual(chosenDecisions(null), {})
})
