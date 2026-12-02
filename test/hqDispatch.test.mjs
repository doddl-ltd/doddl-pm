import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import { appJwt, dispatchHq, shouldDispatch } from '../lib/server/hqDispatch.js'

test('starts HQ only when a person sets a runnable request going', () => {
  assert.equal(shouldDispatch({ stage: 'plan_approval' }, { kind: 'amazon_ads', stage: 'in_progress' }), 'plan approved')
  assert.equal(shouldDispatch({ stage: 'output_approval' }, { kind: 'report', stage: 'in_progress' }), 'sent back')
  assert.equal(shouldDispatch({ stage: 'parked' }, { kind: 'amazon_ads', stage: 'in_progress' }), 'reopened')
  assert.equal(shouldDispatch({ stage: 'plan_approval' }, { kind: 'campaign', stage: 'in_progress' }), null)
  assert.equal(shouldDispatch({ stage: 'output_approval' }, { kind: 'amazon_ads', stage: 'running' }), 'signed off')
  assert.equal(shouldDispatch({ stage: 'output_approval' }, { kind: 'report', stage: 'running' }), null)
  assert.equal(shouldDispatch({ stage: 'running' }, { kind: 'amazon_ads', stage: 'running' }), null)
  assert.equal(shouldDispatch({ stage: 'in_progress' }, { kind: 'amazon_ads', stage: 'in_progress' }), null)
})

test('signs an app JWT, mints a repo-scoped token and sends hq-requests; never throws', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = privateKey.export({ type: 'pkcs1', format: 'pem' })
  const jwt = appJwt(pem, 1000)
  const [h, p, s] = jwt.split('.')
  assert.ok(crypto.createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')))
  assert.deepEqual(JSON.parse(Buffer.from(p, 'base64').toString()), { iat: 940, exp: 1540, iss: '5464770' })
  const calls = []
  const fetchImpl = async (url, init) => { calls.push([init.method, url, init.body ? JSON.parse(init.body) : null]); const body = url.endsWith('/installation') ? { id: 42 } : url.endsWith('/access_tokens') ? { token: 'ghs_x' } : null; return { ok: true, status: 200, text: async () => (body ? JSON.stringify(body) : '') } }
  assert.deepEqual(await dispatchHq('plan approved', 'r1', { env: { HQ_DISPATCH_APP_KEY: pem }, fetchImpl }), { sent: true })
  assert.deepEqual(calls.map((c) => c[0] + ' ' + c[1].replace('https://api.github.com', '')), ['GET /repos/doddl-ltd/doddl-hq/installation', 'POST /app/installations/42/access_tokens', 'POST /repos/doddl-ltd/doddl-hq/dispatches'])
  assert.deepEqual(calls[1][2], { repositories: ['doddl-hq'], permissions: { contents: 'write' } })
  assert.equal(calls[2][2].event_type, 'hq-requests')
  assert.deepEqual(await dispatchHq('x', 'r', { env: {}, fetchImpl }), { sent: false, reason: 'HQ_DISPATCH_APP_KEY is not set' })
  const bad = await dispatchHq('x', 'r', { env: { HQ_DISPATCH_APP_KEY: pem }, fetchImpl: async () => ({ ok: false, status: 403, text: async () => '' }) })
  assert.equal(bad.sent, false)
})
