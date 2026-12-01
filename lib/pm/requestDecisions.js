// Decisions on an HQ output, tied to the revision they were made against. Pure (used by the page and the server).

// When the output on screen was posted: the latest "Made" / "Revised" line in the request's history.
export function revisionAt(r) {
  const log = (r && r.log) || []
  for (let i = log.length - 1; i >= 0; i--) if (/^(Made|Revised by HQ)/.test(String(log[i].text || ''))) return log[i].at || null
  return null
}

// The options chosen on the current revision, from the thread (the latest pick per decision wins). Picks made before
// `since` (an earlier revision, whose decisions may differ) do not count: HQ reads them the same way.
export function chosenDecisions(thread = [], since = null) {
  const out = {}
  for (const m of thread || []) {
    if (!m || m.who === 'HQ' || typeof m.text !== 'string') continue
    if (since && m.at && m.at <= since) continue
    const x = /^Decision (\d+): option ([A-E])\b/.exec(m.text.trim())
    if (x) out[Number(x[1])] = x[2]
  }
  return out
}

// A short fingerprint of an output, so approving signs off exactly the version on screen.
export function outputVersion(o) {
  if (!o) return ''
  if (o.data && typeof o.data.hash === 'string' && o.data.hash) return o.data.hash
  const id = /Strategy ([0-9a-f]{8,})/.exec(String(o.checks || ''))
  if (id) return id[1]
  const s = `${o.summary || ''}|${(o.doc || '').length}|${o.checks || ''}`
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return `v${(h >>> 0).toString(16)}`
}
