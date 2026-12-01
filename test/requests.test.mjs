import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanRequest, planFor, stepsFor, missingIn, waitingOn, allowedOps, TYPES } from '../lib/pm/requestTypes.js'
import { createRequest, actOnRequest, updateFromHq, suggestFromHq } from '../lib/pm/requests.js'

test('every type has a form ending in Check and send; one-off-only types ignore ongoing', () => {
  for (const k of Object.keys(TYPES)) {
    assert.equal(stepsFor(k, 'one').at(-1)[0], 'Check and send')
    if (TYPES[k].oneOnly) assert.deepEqual(stepsFor(k, 'on'), stepsFor(k, 'one'))
    else if (TYPES[k].onOnly) assert.deepEqual(stepsFor(k, 'one'), stepsFor(k, 'on'))
    else assert.ok(stepsFor(k, 'on').some(([n]) => n === 'How it runs'), k)
  }
})

test('cleanRequest: required answers, choices only from the options, optional fields allowed empty', () => {
  assert.throws(() => cleanRequest({ kind: 'report', mode: 'one', fields: {} }), /required/)
  assert.throws(() => cleanRequest({ kind: 'nope' }), /kind must be/)
  assert.throws(() => cleanRequest({ kind: 'report', mode: 'one', fields: { q: 'x', period: 'Forever', for: 'Me' } }), /choose from the options/)
  const r = cleanRequest({ kind: 'report', mode: 'on', fields: { q: 'Margin by channel', lives: 'Hub dashboard tile, Weekly email', for: 'Me', cad: 'Daily', owner: 'Laura', review: 'Quarter', junk: 'x' } })
  assert.equal(r.mode, 'on')
  assert.equal(r.fields.junk, undefined)
  assert.equal(r.fields.alert, undefined)
  assert.equal(cleanRequest({ kind: 'page', mode: 'on', fields: { q: 'Guide', mkt: 'UK', from: 'Menu' } }).mode, 'one')
  assert.equal(missingIn(stepsFor('amazon', 'on')[0], { kind: 'Buy Box', mkt: 'UK' }).length, 0)
  assert.equal(cleanRequest({ kind: 'amazon', mode: 'on', fields: { kind: 'Buy Box', mkt: 'UK', cad: 'Daily', owner: 'HQ', review: 'Quarter' } }).title, 'Amazon: Buy Box')
})

test('planFor writes the running details for ongoing work', () => {
  const p = Object.fromEntries(planFor({ kind: 'campaign', mode: 'on', fields: { budget: '25', cad: 'Live', owner: 'Jon', review: 'Month' } }))
  assert.equal(p.Spend, '£25 a day until stopped')
  assert.equal(p.Owner, 'Jon')
  assert.equal(p['Review every'], 'Month')
  assert.match(Object.fromEntries(planFor({ kind: 'ip', mode: 'one', fields: {} }))['Filing or letters'], /patent attorney/)
})

test('waitingOn and allowedOps follow the stage', () => {
  assert.deepEqual(waitingOn({ stage: 'plan_approval' }), ['Plan to approve', 'warn'])
  assert.deepEqual(waitingOn({ stage: 'running', paused: true }), ['Paused', 'grey'])
  assert.ok(allowedOps({ stage: 'running' }).includes('change_request'))
  assert.ok(!allowedOps({ stage: 'in_progress' }).includes('approve'))
})

function fakeDb() {
  const rows = []
  let n = 0
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
  return { rows, from() {
    const q = { f: {}, patch: null, ins: null }
    const match = (r) => Object.entries(q.f).every(([k, v]) => (r[k] ?? null) === v)
    const api = {
      select() { return api }, eq(k, v) { q.f[k] = v; return api }, is(k, v) { q.f[k] = v; return api }, order() { return api }, limit() { return api },
      insert(r) { q.ins = r; return api }, update(p) { q.patch = p; return api },
      async maybeSingle() { return { data: rows.find(match) || null } },
      async single() {
        if (q.ins) { const r = { id: id(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), paused: false, ...q.ins }; rows.push(r); return { data: r } }
        const r = rows.find(match); Object.assign(r, q.patch); return { data: r }
      },
      then(res) { const m = rows.filter(match); if (q.patch) for (const r of m) Object.assign(r, q.patch); res({ data: m }) },
    }
    return api
  } }
}

test('the loop: ask → plan → approve → made → approve → running → change request → retire', async () => {
  const db = fakeDb()
  const jon = { name: 'Jon' }
  let r = await createRequest(db, jon, { kind: 'report', mode: 'on', fields: { q: 'Margin by channel', lives: 'Hub dashboard tile', for: 'Me', cad: 'Daily', owner: 'Laura', review: 'Quarter' } })
  assert.equal(r.stage, 'plan_approval')
  assert.equal(r.owner, 'Laura')
  assert.ok(r.plan.length > 3)
  await assert.rejects(actOnRequest(db, jon, { id: r.id, op: 'park' }), /Add a note/)
  r = await actOnRequest(db, jon, { id: r.id, op: 'approve' })
  assert.equal(r.stage, 'in_progress')
  await assert.rejects(actOnRequest(db, jon, { id: r.id, op: 'approve' }), /not possible/)
  await updateFromHq(db, { updates: [{ id: r.id, op: 'made', output: { summary: 'The tile, on a preview link', link: 'https://example.com/x' } }] })
  r = await actOnRequest(db, jon, { id: r.id, op: 'approve' })
  assert.equal(r.stage, 'running')
  assert.match(r.next_review, /^\d{4}-\d{2}-\d{2}$/)
  const c = await actOnRequest(db, jon, { id: r.id, op: 'change_request', note: 'Add Amazon EU' })
  assert.equal(c.stage, 'asked')
  assert.equal(c.parent_id, r.id)
  r = await actOnRequest(db, jon, { id: r.id, op: 'retire', note: 'Replaced' })
  assert.equal(r.stage, 'closed')
  assert.ok(r.log.length >= 5)
})

test('HQ suggestions wait for a person; accept drafts the plan', async () => {
  const db = fakeDb()
  let s = await suggestFromHq(db, { suggest: { kind: 'campaign', mode: 'one', title: 'Cut the toddler UGC ad set by 20%', why: 'CPA over target 3 weeks', from: 'Monday ads review' } })
  assert.equal(s.stage, 'suggested')
  s = await actOnRequest(db, { name: 'Jon' }, { id: s.id, op: 'accept' })
  assert.equal(s.stage, 'plan_approval')
  const res = await updateFromHq(db, { updates: [{ id: s.id, op: 'results', results: 'x' }] })
  assert.equal(res.results[0].skipped, 'not live')
})

test('Amazon ads: always ongoing; the plan says strategy first, the build card by card after sign-off, the cost cap', () => {
  const c = cleanRequest({ kind: 'amazon_ads', mode: 'one', fields: { mkt: 'US', products: '2-piece cutlery: B0779CZ9FD, B07F82N9HY', q: 'Move all ad spend to the 2-piece cutlery and double its sales', goal: 'Double sales', stance: 'Move existing spend (same total)', when: '3 months' } })
  assert.equal(c.mode, 'on')
  assert.equal(c.title, 'Move all ad spend to the 2-piece cutlery and double its sales')
  assert.throws(() => cleanRequest({ kind: 'amazon_ads', fields: { mkt: 'US', q: 'x', goal: 'Double sales', stance: 'Move existing spend (same total)', when: '3 months' } }), /Which products\? \(their ASINs\): required/)
  const plan = Object.fromEntries(planFor(c))
  assert.match(plan.First, /strategy for you to sign off/)
  assert.match(plan.Then, /its own card/)
  assert.match(plan['Claude cost'], /Up to \$3/)
  assert.match(plan['Out of scope now'], /Video and Sponsored Brands/)
  assert.equal(plan.Owner, undefined)
})

test('HQ can hand back the full document behind a summary', async () => {
  const db = fakeDb()
  let r = await createRequest(db, { name: 'Jon' }, { kind: 'amazon_ads', fields: { mkt: 'US', products: 'B0779CZ9FD', q: 'Grow cutlery', goal: 'Double sales', stance: 'Move existing spend (same total)', when: '3 months' } })
  r = await actOnRequest(db, { name: 'Jon' }, { id: r.id, op: 'approve' })
  await updateFromHq(db, { updates: [{ id: r.id, op: 'made', output: { summary: 'Short', checks: 'Strategy 0123456789ab. Checked.', doc: '# Strategy\n- one' } }] })
  const row = db.rows.find((x) => x.id === r.id)
  assert.equal(row.stage, 'output_approval')
  assert.equal(row.output.doc, '# Strategy\n- one')
})

test('HQ may revise its own output while it waits for approval (a corrected strategy), and an ads strategy after a decision', async () => {
  const db = fakeDb()
  let r = await createRequest(db, { name: 'Jon' }, { kind: 'amazon_ads', fields: { mkt: 'US', products: 'B0779CZ9FD', q: 'Grow cutlery', goal: 'Double sales', stance: 'Move existing spend (same total)', when: '3 months' } })
  r = await actOnRequest(db, { name: 'Jon' }, { id: r.id, op: 'approve' })
  await updateFromHq(db, { updates: [{ id: r.id, op: 'made', output: { summary: 'v1', checks: 'Strategy 000000000001.' } }] })
  const res = await updateFromHq(db, { updates: [{ id: r.id, op: 'made', output: { summary: 'v2', checks: 'Strategy 000000000002.', doc: '# v2' }, text: 'Revised from your notes.' }] })
  const row = db.rows.find((x) => x.id === r.id)
  assert.equal(res.results[0].stage, 'output_approval')
  assert.equal(row.output.summary, 'v2')
  assert.equal(row.log.at(-1).text, 'Revised by HQ: ready for review')
  await actOnRequest(db, { name: 'Jon' }, { id: r.id, op: 'approve' })
  assert.equal(db.rows.find((x) => x.id === r.id).stage, 'running')
  const after = await updateFromHq(db, { updates: [{ id: r.id, op: 'made', output: { summary: 'v3', data: { version: 1, campaigns: [{ name: 'X', daily_budget: 70 }] } } }] })
  assert.equal(after.results[0].stage, 'output_approval')
  const row3 = db.rows.find((x) => x.id === r.id)
  assert.equal(row3.log.at(-1).text, 'Revised by HQ after your decision: ready for review')
  assert.deepEqual(row3.output.data, { version: 1, campaigns: [{ name: 'X', daily_budget: 70 }] })
})

test('output.data must be a JSON object under 200 KB', async () => {
  const db = fakeDb()
  let r = await createRequest(db, { name: 'Jon' }, { kind: 'amazon_ads', fields: { mkt: 'US', products: 'B0779CZ9FD', q: 'Grow cutlery', goal: 'Double sales', stance: 'Move existing spend (same total)', when: '3 months' } })
  r = await actOnRequest(db, { name: 'Jon' }, { id: r.id, op: 'approve' })
  await assert.rejects(updateFromHq(db, { updates: [{ id: r.id, op: 'made', output: { summary: 's', data: [1, 2] } }] }), /must be an object/)
  await assert.rejects(updateFromHq(db, { updates: [{ id: r.id, op: 'made', output: { summary: 's', data: { big: 'x'.repeat(200001) } } }] }), /too large/)
})

test('HQ reopens a parked request only with a note saying at whose request, back to being made', async () => {
  const db = fakeDb()
  let r = await createRequest(db, { name: 'Jon' }, { kind: 'amazon_ads', fields: { mkt: 'US', products: 'B0779CZ9FD', q: 'Grow cutlery', goal: 'Double sales', stance: 'Move existing spend (same total)', when: '3 months' } })
  r = await actOnRequest(db, { name: 'Jon' }, { id: r.id, op: 'approve' })
  await updateFromHq(db, { updates: [{ id: r.id, op: 'made', output: { summary: 'v1' } }] })
  await actOnRequest(db, { name: 'Jon' }, { id: r.id, op: 'park', note: 'Baby terms still included' })
  await assert.rejects(updateFromHq(db, { updates: [{ id: r.id, op: 'reopen', text: 'x' }] }), /at whose request/)
  const res = await updateFromHq(db, { updates: [{ id: r.id, op: 'reopen', text: 'Reopened at Jon\'s request ("Yes, re-run it"): HQ re-runs the strategy now.' }] })
  assert.equal(res.results[0].stage, 'in_progress')
})

test('approve signs off only the version on screen; a revision in between asks for a re-check', async () => {
  const db = fakeDb()
  let r = await createRequest(db, { name: 'Jon' }, { kind: 'amazon_ads', fields: { mkt: 'US', products: 'B0779CZ9FD', q: 'Grow cutlery', goal: 'Double sales', stance: 'Move existing spend (same total)', when: '3 months' } })
  r = await actOnRequest(db, { name: 'Jon' }, { id: r.id, op: 'approve' })
  await updateFromHq(db, { updates: [{ id: r.id, op: 'made', output: { summary: 'v1', data: { hash: 'aaa' } } }] })
  await updateFromHq(db, { updates: [{ id: r.id, op: 'made', output: { summary: 'v2', data: { hash: 'bbb' } } }] })
  await assert.rejects(actOnRequest(db, { name: 'Jon' }, { id: r.id, op: 'approve', version: 'aaa' }), /revised this while you were reading/)
  const ok = await actOnRequest(db, { name: 'Jon' }, { id: r.id, op: 'approve', version: 'bbb' })
  assert.equal(ok.stage, 'running')
  assert.equal(ok.signed_output.data.hash, 'bbb')
})

test('a person can delete a request: hidden from the list and from HQ, history kept', async () => {
  const { listRequests, listForHq } = await import('../lib/pm/requests.js')
  const db = fakeDb()
  let r = await createRequest(db, { name: 'Jon' }, { kind: 'amazon_ads', fields: { mkt: 'US', products: 'B0779CZ9FD', q: 'Grow cutlery', goal: 'Double sales', stance: 'Move existing spend (same total)', when: '3 months' } })
  r = await actOnRequest(db, { name: 'Jon' }, { id: r.id, op: 'approve' })
  const d = await actOnRequest(db, { name: 'Jon' }, { id: r.id, op: 'delete' })
  assert.ok(d.deleted_at)
  assert.equal(d.log.at(-1).text, 'Deleted by Jon')
  assert.equal((await listRequests(db)).requests.length, 0)
  assert.equal((await listForHq(db, 'in_progress')).requests.length, 0)
  const hq = await updateFromHq(db, { updates: [{ id: r.id, op: 'made', output: { summary: 'late' } }] })
  assert.match(hq.results[0].skipped, /deleted/)
})

test('an HQ suggestion of an always-ongoing type is ongoing', async () => {
  const db = fakeDb()
  const s = await suggestFromHq(db, { suggest: { kind: 'amazon_ads', title: 'Grow 2-piece', from: 'ads review' } })
  assert.equal(s.mode, 'on')
})
