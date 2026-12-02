// Start HQ's requests job the moment a person sets a request going (plan approved, sent back, reopened), instead of
// waiting for its hourly run. Jon 2026-12-01: "Trigger on approval" (and his OK for the one new env var it needs).
//
// How: a repository_dispatch (event "hq-requests") on doddl-ltd/doddl-hq, which .github/workflows/requests-run.yml
// listens for. It uses the existing GitHub App doddl-hq-agents (installed on doddl-hq only): PM signs a 10-minute app JWT
// with the app's private key (env HQ_DISPATCH_APP_KEY, never logged), mints an installation token limited to the one repo
// and contents:write (what repository_dispatch needs), sends the event and drops the token. The hourly run stays as the
// backstop; HQ's workflow concurrency keeps at most one run going and one waiting, so several clicks never start several
// runs. Never blocks or fails the person's click: errors are swallowed after a short timeout.
import crypto from 'crypto'

const APP_ID = '5464770'
const OWNER = 'doddl-ltd'
const REPO = 'doddl-hq'
const TIMEOUT_MS = 4000
// The request kinds HQ can run from PM today (doddl-hq src/hq/requests.ts REQUEST_AGENTS runnable).
export const HQ_RUN_KINDS = ['amazon_ads', 'report']

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')

export function appJwt(privateKey, now = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: APP_ID }))
  const sig = crypto.createSign('RSA-SHA256').update(`${header}.${payload}`).sign(privateKey)
  return `${header}.${payload}.${b64url(sig)}`
}

async function gh(path, { method = 'GET', token, body, auth = 'Bearer' }, fetchImpl) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try {
    const r = await fetchImpl(`https://api.github.com${path}`, {
      method, signal: ctl.signal,
      headers: { Authorization: `${auth} ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'doddl-pm', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await r.text()
    if (!r.ok) throw new Error(`GitHub ${method} ${path}: ${r.status}`)
    return text ? JSON.parse(text) : null
  } finally {
    clearTimeout(t)
  }
}

/** Asks HQ to run now. Resolves { sent: true } or { sent: false, reason }; never throws. */
export async function dispatchHq(reason, requestId, { env = process.env, fetchImpl = fetch } = {}) {
  try {
    const key = (env.HQ_DISPATCH_APP_KEY || '').replace(/\\n/g, '\n')
    if (!key.includes('PRIVATE KEY')) return { sent: false, reason: 'HQ_DISPATCH_APP_KEY is not set' }
    const jwt = appJwt(key)
    const inst = await gh(`/repos/${OWNER}/${REPO}/installation`, { token: jwt }, fetchImpl)
    const tok = await gh(`/app/installations/${inst.id}/access_tokens`, { method: 'POST', token: jwt, body: { repositories: [REPO], permissions: { contents: 'write' } } }, fetchImpl)
    await gh(`/repos/${OWNER}/${REPO}/dispatches`, { method: 'POST', token: tok.token, auth: 'token', body: { event_type: 'hq-requests', client_payload: { reason: String(reason).slice(0, 60), request_id: String(requestId || '').slice(0, 40) } } }, fetchImpl)
    return { sent: true }
  } catch (e) {
    return { sent: false, reason: String((e && e.message) || e).slice(0, 200) }
  }
}

/** Whether a person's action on a request should start HQ now. Pure. */
export function shouldDispatch(before, after) {
  if (!after || !HQ_RUN_KINDS.includes(after.kind)) return null
  // signing off an Amazon ads strategy starts the build straight away (Jon 2026-12-02: approved, nothing happened)
  if (after.kind === 'amazon_ads' && after.stage === 'running' && before && before.stage === 'output_approval') return 'signed off'
  if (after.stage !== 'in_progress' || (before && before.stage === 'in_progress')) return null
  return before && before.stage === 'plan_approval' ? 'plan approved' : before && before.stage === 'output_approval' ? 'sent back' : 'reopened'
}
