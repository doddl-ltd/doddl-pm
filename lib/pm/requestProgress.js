// Where a request is, what is happening and how long it should take: read from the request's stage, log and HQ's own
// thread notes ("Started: …", "Progress: …", "Could not …"). Pure: shared by the Requests screen and its tests.
// Jon 2026-12-01: "how do we show the user a time to get a response … make this look like something is happening and how
// long to complete. Otherwise people are just sat around not knowing if anything is happening or not".

// When HQ's requests job runs (doddl-hq .github/workflows/requests-run.yml: minute 40, 06:40–20:40 UTC). Keep in step.
export const PICKUP = { minutes: [40], fromUtc: 6, toUtc: 20 }
// How long a run usually takes, in minutes, until there is history to measure (then the median of the last runs).
export const USUAL_MIN = { amazon_ads: 10, report: 4 }
export const DEFAULT_USUAL = 10
// A run should have started within this many minutes of a person setting the request going; after it the hourly backstop applies.
export const START_WINDOW_MIN = 10

const t = (v) => (v ? Date.parse(v) : NaN)
const hq = (m) => m && m.who === 'HQ' && typeof m.text === 'string'
export const ukTime = (d) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })

/** The next time HQ's job runs at or after `now`. */
export function nextPickup(now, s = PICKUP) {
  const d = new Date(now)
  for (let i = 0; i < 60 * 48; i++) {
    const c = new Date(Math.floor(d.getTime() / 60000) * 60000 + i * 60000)
    if (c.getTime() < d.getTime()) continue
    if (s.minutes.includes(c.getUTCMinutes()) && c.getUTCHours() >= s.fromUtc && c.getUTCHours() <= s.toUtc) return c
  }
  return null
}

/** The last time a person set this request going: plan approved, or sent back with a note. */
function lastKick(r) {
  const log = Array.isArray(r.log) ? r.log : []
  const k = [...log].reverse().find((l) => typeof l.text === 'string' && /^(Plan approved by|Sent back by|Reopened by)/.test(l.text))
  return k ? t(k.at) : t(r.created_at)
}

/** Each finished run of a kind: from HQ's "Started" note to the output it made (minutes). */
export function runMinutes(r) {
  const thread = Array.isArray(r.thread) ? r.thread : []
  const log = Array.isArray(r.log) ? r.log : []
  const out = []
  for (const m of thread) {
    if (!hq(m) || !m.text.startsWith('Started: ') || !m.at) continue
    const done = log.find((l) => typeof l.text === 'string' && /^(Made: ready for review|Revised by HQ)/.test(l.text) && t(l.at) > t(m.at))
    if (done) out.push((t(done.at) - t(m.at)) / 60000)
  }
  return out
}

export function usualMinutes(kind, reqs = []) {
  const all = reqs.filter((x) => x.kind === kind).flatMap(runMinutes).filter((n) => n > 0 && n < 240).sort((a, b) => a - b)
  if (all.length >= 2) return Math.max(1, Math.round(all[Math.floor(all.length / 2)]))
  return USUAL_MIN[kind] || DEFAULT_USUAL
}

export function stepsFor(r) {
  if (r.kind === 'amazon_ads') return ['Asked', 'Plan approved', 'Picked up by HQ', 'Writing', 'Ready for you', 'Building', 'Tracking']
  return ['Asked', 'Plan approved', 'Picked up by HQ', 'Writing', 'Ready for you', r.mode === 'on' ? 'Running' : 'Live']
}

const mins = (n) => (n < 1 ? 'under a minute' : n === 1 ? '1 min' : `${Math.round(n)} min`)

/**
 * { steps, at, state, line, lines }. state: you (waiting on a person), waiting (for HQ to pick it up), running, late,
 * failed, done, paused. `at` is the current step's index; `lines` are HQ's progress notes for the current run.
 */
export function progressOf(r, reqs = [], now = Date.now()) {
  const steps = stepsFor(r)
  const thread = Array.isArray(r.thread) ? r.thread : []
  const usual = usualMinutes(r.kind, reqs)
  const base = { steps, at: 0, state: 'waiting', line: '', lines: [], usual }
  switch (r.stage) {
    case 'suggested': return { ...base, state: 'you', line: 'Suggested by HQ: accept it to get a plan, or dismiss it.' }
    case 'asked': return { ...base, state: 'waiting', line: 'HQ is scoping it: the plan appears here.' }
    case 'plan_approval': return { ...base, at: 1, state: 'you', line: `Plan ready for you. Once you approve it, HQ starts straight away and it usually takes about ${mins(usual)}.` }
    case 'parked': return { ...base, state: 'paused', line: `Parked${r.parked_note ? `: ${r.parked_note}` : ''}.` }
    case 'declined': return { ...base, state: 'paused', line: 'Declined.' }
    case 'output_approval': return { ...base, at: 4, state: 'you', line: 'Ready for you to review: approve it, or send it back with a note.' }
    case 'live': return { ...base, at: steps.length - 1, state: 'done', line: 'Live.' }
    case 'closed': return { ...base, at: steps.length - 1, state: 'done', line: r.results ? `Closed: ${r.results}` : 'Closed.' }
    case 'running': {
      const tracking = thread.some((m) => hq(m) && /^# Tracking report|^Tracking report/.test(m.text))
      if (r.kind === 'amazon_ads') return { ...base, at: tracking ? 6 : 5, state: r.paused ? 'paused' : 'done', line: tracking ? 'Built card by card; a tracking report is posted here every week.' : 'Signed off: HQ is sending each change to Approvals as its own card.' }
      return { ...base, at: 5, state: r.paused ? 'paused' : 'done', line: r.paused ? 'Paused.' : 'Running.' }
    }
    case 'in_progress': {
      const kick = lastKick(r)
      const after = thread.filter((m) => hq(m) && (!m.at || t(m.at) >= kick))
      const started = [...after].reverse().find((m) => m.text.startsWith('Started: '))
      const failed = [...after].reverse().find((m) => /^Could not /.test(m.text))
      if (failed && (!started || t(failed.at) >= t(started.at))) return { ...base, at: started ? 3 : 2, state: 'failed', line: `${failed.text.replace(/ Reply here.*$/, '')} Reply here or send it back with more detail.` }
      const queued = [...after].reverse().find((m) => m.text.startsWith('Queued for '))
      if (queued && !started) return { ...base, at: 2, state: 'paused', line: queued.text }
      if (started) {
        const s = t(started.at)
        const elapsed = (now - s) / 60000
        const lines = after.filter((m) => m.text.startsWith('Progress: ') && t(m.at) >= s).map((m) => ({ at: m.at, text: m.text.replace(/^Progress: /, '') }))
        const what = r.kind === 'amazon_ads' ? 'Writing your strategy' : 'Working on it'
        const late = elapsed > 2 * usual
        return { ...base, at: 3, state: late ? 'late' : 'running', lines, line: late ? `Taking longer than usual: started ${ukTime(s)}, usually about ${mins(usual)}. HQ is still on it; if it fails it says so here.` : `${what} · started ${ukTime(s)} · usually about ${mins(usual)} (${mins(Math.max(0, usual - elapsed))} to go)` }
      }
      // Approving, sending back or reopening starts HQ at once (lib/server/hqDispatch.js); the hourly run is the backstop.
      const since = (now - kick) / 60000
      if (Number.isFinite(since) && since < START_WINDOW_MIN) return { ...base, at: 2, state: 'waiting', line: `HQ starts now (set going at ${ukTime(kick)}); it usually takes about ${mins(usual)} once it has started.` }
      const next = nextPickup(now)
      const wait = next ? (next.getTime() - now) / 60000 : null
      return { ...base, at: 2, state: 'waiting', line: next ? `Not started yet: HQ's hourly run picks it up at ${ukTime(next)} (in ${mins(wait)}), then it takes about ${mins(usual)}.` : 'HQ picks this up at its next run.' }
    }
    default: return { ...base, line: r.stage }
  }
}
