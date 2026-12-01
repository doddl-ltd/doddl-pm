import test from 'node:test'
import assert from 'node:assert/strict'
import { nextPickup, progressOf, usualMinutes } from '../lib/pm/requestProgress.js'

const at = (s) => Date.parse(s)
const base = { id: 'r', kind: 'amazon_ads', mode: 'on', created_at: '2026-12-01T09:00:00Z', log: [{ at: '2026-12-01T10:16:00Z', text: 'Plan approved by Jon' }], thread: [] }

test('next pickup: minute 40 between 06:40 and 20:40 UTC', () => {
  assert.equal(nextPickup(at('2026-12-01T10:34:00Z')).toISOString(), '2026-12-01T10:40:00.000Z')
  assert.equal(nextPickup(at('2026-12-01T10:40:00Z')).toISOString(), '2026-12-01T10:40:00.000Z')
  assert.equal(nextPickup(at('2026-12-01T20:41:00Z')).toISOString(), '2026-12-02T06:40:00.000Z')
})

test('waiting, running with progress lines, late, failed, ready', () => {
  const now = at('2026-12-01T10:34:00Z')
  const w = progressOf({ ...base, stage: 'in_progress' }, [], now)
  assert.equal(w.state, 'waiting'); assert.equal(w.at, 2); assert.match(w.line, /hourly run picks it up at 10:40 \(in 6 min\), then it takes about 10 min/)
  assert.match(progressOf({ ...base, stage: 'in_progress' }, [], at('2026-12-01T10:18:00Z')).line, /^HQ starts now \(set going at 10:16\)/)
  const thread = [{ who: 'HQ', at: '2026-12-01T10:40:30Z', text: 'Started: writing your strategy.' }, { who: 'HQ', at: '2026-12-01T10:42:00Z', text: 'Progress: read the hub and the live account.' }]
  const r = progressOf({ ...base, stage: 'in_progress', thread }, [], at('2026-12-01T10:44:00Z'))
  assert.equal(r.state, 'running'); assert.equal(r.at, 3); assert.match(r.line, /Writing your strategy · started 10:40 · usually about 10 min/)
  assert.deepEqual(r.lines.map((l) => l.text), ['read the hub and the live account.'])
  assert.equal(progressOf({ ...base, stage: 'in_progress', thread }, [], at('2026-12-01T11:05:00Z')).state, 'late')
  const f = progressOf({ ...base, stage: 'in_progress', thread: [...thread, { who: 'HQ', at: '2026-12-01T10:50:00Z', text: 'Could not write the strategy: no data. Reply here or send it back.' }] }, [], at('2026-12-01T10:51:00Z'))
  assert.equal(f.state, 'failed'); assert.match(f.line, /^Could not write the strategy: no data\./)
  assert.equal(progressOf({ ...base, stage: 'output_approval' }, [], now).state, 'you')
  assert.equal(progressOf({ ...base, stage: 'running', thread: [{ who: 'HQ', text: '# Tracking report: x' }] }, [], now).at, 6)
})

test('the usual time comes from measured runs once there are two', () => {
  const run = (start, done) => ({ kind: 'amazon_ads', thread: [{ who: 'HQ', at: start, text: 'Started: x' }], log: [{ at: done, text: 'Made: ready for review' }] })
  assert.equal(usualMinutes('amazon_ads', []), 10)
  assert.equal(usualMinutes('amazon_ads', [run('2026-12-01T10:00:00Z', '2026-12-01T10:07:00Z'), run('2026-12-01T11:00:00Z', '2026-12-01T11:09:00Z'), run('2026-12-01T12:00:00Z', '2026-12-01T12:08:00Z')]), 8)
})
