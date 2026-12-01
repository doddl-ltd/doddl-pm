// An HQ Amazon ads strategy, turned into data to lay out as tables and compact rows (Jon 2026-12-01: "wordy, narrow,
// not concise, not easy to read ... not detailed in terms of the campaign structure"). Reads output.data when HQ sends
// it; otherwise parses HQ's markdown, whose sections follow a fixed pattern. Pure: no React, no network.

const num = (s) => (s == null ? null : Number(String(s).replace(/[^0-9.]/g, '')) || 0)
// Sources and long asides in brackets come out of the short text (kept for a tooltip).
const SRC = /\s*\((?=[^()]*(?:asin_performance|brand_analytics|amazon_advertising|amazon-ads-read|sales_rank|warehouse-|snapshot ads-|build warehouse|30 days to \d|order date, ex VAT|click date))[^()]*\)/g
export const clean = (s) => String(s || '').replace(SRC, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
export const firstSentence = (s, max = 160) => {
  const t = clean(s)
  const m = /^(.+?[.!?])(\s|$)/.exec(t)
  const one = m ? m[1] : t
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one
}

function sections(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
  const out = { title: '', intro: [], by: {} }
  let cur = null
  for (const l of lines) {
    const h1 = /^# (.*)$/.exec(l)
    const h2 = /^## (.*)$/.exec(l)
    if (h1 && !out.title) { out.title = h1[1]; continue }
    if (h2) { cur = h2[1]; out.by[cur] = []; continue }
    if (cur) out.by[cur].push(l)
    else if (l.trim()) out.intro.push(l)
  }
  return out
}
const find = (s, re) => { const k = Object.keys(s.by).find((t) => re.test(t)); return k ? s.by[k] : [] }

function table(lines) {
  const rows = lines.filter((l) => /^\s*\|/.test(l) && !/^\s*\|[\s|:-]+\|\s*$/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
  return rows.length ? { head: rows[0], rows: rows.slice(1) } : null
}
const bullets = (lines) => lines.filter((l) => /^- /.test(l.trim())).map((l) => l.trim().slice(2))

function campaigns(lines) {
  const out = []
  let c = null
  let g = null
  for (const raw of lines) {
    const l = raw.replace(/\s+$/, '')
    const h = /^### (.*)$/.exec(l)
    if (h) {
      if (/^Turned off/i.test(h[1])) break
      c = { name: h[1].trim(), purpose: '', targeting: '', budget: null, state: '', bidding: '', tos: null, groups: [] }
      out.push(c); g = null; continue
    }
    if (!c) continue
    const t = l.trim()
    const setup = /^- (Manual|Automatic|Auto)[^,]*targeting,\s*[$£€]?([\d,.]+)\/day(?:,\s*starts (\w+))?(?:,\s*bidding ([A-Z_]+))?(?:.*?top of search (?:\+)?(\d+)%)?/i.exec(t)
    if (setup) { c.targeting = /man/i.test(setup[1]) ? 'Manual' : 'Auto'; c.budget = num(setup[2]); c.state = setup[3] || ''; c.bidding = (setup[4] || '').replace(/_/g, ' ').toLowerCase(); c.tos = setup[5] ? Number(setup[5]) : null; continue }
    const ag = /^- Ad group \*\*(.+?)\*\*(?: \(default bid [$£€]?([\d.]+)\))?(?:: advertises (.+?))?\.?$/.exec(t)
    if (ag) { g = { name: ag[1], bid: ag[2] ? Number(ag[2]) : null, asins: ag[3] ? ag[3].replace(/\.$/, '') : '', keywords: [], negatives: [], targets: [] }; c.groups.push(g); continue }
    const kw = /^- (Keywords|Negatives|Targets|Product targets)[^:]*:\s*(.*)$/.exec(t)
    if (kw && g) {
      const items = [...kw[2].matchAll(/"([^"]+)"\s+([A-Z_]+)(?:\s+[$£€]([\d.]+))?/g)].map((m) => ({ text: m[1], match: m[2].replace(/^NEGATIVE_/, '').toLowerCase(), bid: m[3] ? Number(m[3]) : null }))
      if (/^Neg/.test(kw[1])) g.negatives.push(...items)
      else if (/Target/.test(kw[1])) g.targets.push(...(items.length ? items : kw[2].split(/;\s*/).map((x) => ({ text: x.trim(), match: 'target', bid: null }))))
      else g.keywords.push(...items)
      continue
    }
    if (t && !t.startsWith('-') && !c.purpose) c.purpose = clean(t)
  }
  for (const x of out) {
    const ms = new Set(x.groups.flatMap((gg) => gg.keywords.map((k) => k.match)))
    x.match = x.targeting === 'Auto' ? 'auto' : [...ms].join(' + ') || (x.groups.some((gg) => gg.targets.length) ? 'product targets' : '')
    x.keywordCount = x.groups.reduce((n, gg) => n + gg.keywords.length, 0)
    x.negativeCount = x.groups.reduce((n, gg) => n + gg.negatives.length, 0)
  }
  return out
}

function turnedOff(lines) {
  const i = lines.findIndex((l) => /^### Turned off/i.test(l))
  if (i < 0) return []
  return lines.slice(i + 1).filter((l) => /^- /.test(l.trim())).map((l) => {
    const t = l.trim().slice(2)
    const m = /^Campaign (.+?) \((\d+)\): off, its [$£€]?([\d,.]+)\/day freed\.?\s*(.*)$/.exec(t)
    if (!m) return { name: clean(t), id: '', budget: null, asins: '' }
    const adv = /it advertises ([^)]+)\)/.exec(m[4])
    return { name: m[1].trim(), id: m[2], budget: num(m[3]), asins: adv ? adv[1] : '' }
  })
}

function decisions(lines) {
  const items = []
  for (const l of lines) {
    const t = l.trim()
    const d = /^\d+\. \*\*(.+)\*\*$/.exec(t)
    if (d) { const full = clean(d[1].replace(/^Decision \d+:\s*/i, '')); const short = full.split(/\s\(|\.\s/)[0].replace(/\.$/, ''); items.push({ title: short.length > 90 ? `${short.slice(0, 89)}…` : short, detail: full !== short ? full : '', options: [], rec: '', why: '' }); continue }
    const o = /^- Option ([A-E]): (.*)$/.exec(t)
    if (o && items.length) { items.at(-1).options.push({ key: o[1], text: clean(o[2]) }); continue }
    const r = /^- Recommendation: (.*)$/.exec(t)
    if (r && items.length) {
      const why = /^(.*?)\s*\((.*)\)\s*$/.exec(r[1])
      items.at(-1).rec = clean(why ? why[1] : r[1]); items.at(-1).why = why ? clean(why[2]) : ''
    }
  }
  // which option HQ recommends: "option A …" when HQ names it, else the one whose words the recommendation repeats most
  for (const d of items) {
    const named = /^option ([A-E])\b/i.exec(d.rec)
    if (named) { d.recKey = named[1].toUpperCase(); continue }
    const STOP = new Set(['set', 'the', 'and', 'with', 'for', 'its', 'this', 'that', 'then', 'only', 'after', 'into', 'from', 'are', 'not', 'any', 'all', 'now', 'day', 'days'])
    const words = new Set(d.rec.toLowerCase().match(/[a-z0-9%]+(?:\.\d+)?/g) || [])
    let best = null
    let score = 0
    for (const o of d.options) {
      const s = (o.text.toLowerCase().match(/[a-z0-9%]+(?:\.\d+)?/g) || []).filter((w) => !STOP.has(w) && (w.length > 2 || /\d/.test(w)) && words.has(w)).reduce((n, w) => n + (/\d/.test(w) ? 3 : 1), 0)
      if (s > score) { score = s; best = o.key }
    }
    d.recKey = score >= 2 ? best : null
  }
  return items
}

function notes(lines) {
  return bullets(lines).map((b) => {
    const m = /^\*\*"?(.+?)"?\*\*:\s*(.*)$/.exec(b)
    return m ? { note: clean(m[1]).replace(/^Note \d+:\s*/i, ''), answer: clean(m[2]) } : { note: '', answer: clean(b) }
  })
}

function risks(lines) {
  return bullets(lines).map((b) => { const [r, m] = b.split(/\s*→\s*/); return { risk: clean(r), mitigation: clean(m || '') } })
}

export function parseAdsStrategy(doc, data) {
  return fromData(data, parseDoc(doc, data))
}
function parseDoc(doc, data) {
  const s = sections(doc)
  const all = [s.title, ...s.intro, ...Object.values(s.by).flat()].join('\n')
  const budgetLines = find(s, /^Budget shift/)
  const b = /Daily budgets now [$£€]?([\d,.]+)[^→\n]*→ [$£€]?([\d,.]+)/.exec(all)
  const camps = campaigns(find(s, /^Campaign structure/))
  const off = turnedOff([...find(s, /^Campaign structure/), ...budgetLines])
  const goal = /^([\d.]+)× (units|sales) by (\d{4}-\d{2}-\d{2}): baseline ([\d,.]+)/m.exec(all)
  const tacos = /TACOS (?:last 30 days )?(?:is )?([\d.]+%)/.exec(all)
  const covers = [...all.matchAll(/cover (?:of |is )?([\d.]+) days|([\d.]+) days (?:of )?cover/g)].map((m) => Number(m[1] || m[2])).filter((x) => !Number.isNaN(x))
  const tTarget = /TACOS target ([\d.]+%|n\/a)/.exec(all)
  const rank = /rank[^\n]*?(\d+) (?:today|on \d{4}-\d{2}-\d{2})[^\n]*?(?:against|\()(\d+)/i.exec(all)
  const pace = budgetLines.find((l) => /^Pace:/.test(l.trim())) || ''
  return {
    data: data || null,
    headline: firstSentence(s.title.replace(/^Amazon ads strategy \([A-Z]{2}\):\s*/, ''), 140),
    market: (/^Amazon ads strategy \(([A-Z]{2})\)/.exec(s.title) || [])[1] || '',
    budget: { now: b ? num(b[1]) : null, after: b ? num(b[2]) : null, freed: off.reduce((n, o) => n + (o.budget || 0), 0) || null, newBuild: camps.reduce((n, c) => n + (c.budget || 0), 0) || null },
    goal: goal ? { multiple: goal[1], what: goal[2], by: goal[3], baseline: goal[4] } : null,
    tacos: tacos ? tacos[1] : null,
    cover: covers.length ? Math.min(...covers) : null,
    coverMax: covers.length ? Math.max(...covers) : null,
    tacosTarget: tTarget && tTarget[1] !== 'n/a' ? tTarget[1] : null,
    currency: /£\d/.test(all) ? 'GBP' : /€\d/.test(all) ? 'EUR' : 'USD',
    rank: rank ? { now: Number(rank[1]), then: Number(rank[2]) } : null,
    notes: notes(find(s, /^Your notes/)),
    requirements: table(find(s, /^Your requirements/)) || bullets(find(s, /^Your requirements/)).map(clean),
    decisions: decisions(find(s, /^Decisions needed/)),
    needsBuilding: bullets(find(s, /^Needs building/)).map(clean),
    campaigns: camps,
    turnedOff: off,
    pace: clean(pace.replace(/^Pace:\s*/, '')),
    share: table(find(s, /^Share of search/)),
    success: table(find(s, /^What success/)),
    tracking: (/Weekly tracking follows: (.*)$/m.exec(all) || [])[1]?.replace(/\.$/, '').split(/,\s*/) || [],
    risks: risks(find(s, /^Risks/)),
    where: bullets(find(s, /^Where we are/)).map((x) => firstSentence(x, 180)),
    gaps: bullets(find(s, /^Data gaps/)).map(clean),
    guardrails: bullets(find(s, /^Guardrails/)).map(clean),
  }
}

// HQ's structured payload (output.data, version 1) in the same shape as the parsed document; the text fills any gap.
const pct = (v) => (typeof v === 'number' ? `${(v <= 1 ? v * 100 : v).toFixed(1).replace(/\.0$/, '')}%` : String(v))
export function fromData(d, fallback) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.campaigns)) return fallback
  const f = fallback || {}
  const n = (x) => (x == null || x === '' ? null : Number(x))
  const camps = d.campaigns.map((c) => {
    const groups = (c.ad_groups || []).map((g) => ({
      name: g.name || '', bid: n(g.default_bid), asins: Array.isArray(g.asins) ? g.asins.join(', ') : (g.asins || ''),
      keywords: (g.keywords || []).map((k) => ({ text: k.text, match: String(k.match || '').toLowerCase(), bid: n(k.bid) })),
      negatives: (g.negatives || []).map((k) => ({ text: k.text, match: String(k.match || '').replace(/^NEGATIVE_/i, '').toLowerCase(), bid: null })),
      targets: (g.targets || []).map((t) => ({ text: typeof t === 'string' ? t : t.audience ? `${String(t.audience).replace(/_/g, ' ')}${t.lookback_days ? `, last ${t.lookback_days} days` : ''}` : (t.text || t.asin || t.expression || 'target'), match: 'target', bid: n(t && t.bid) })),
    }))
    const ms = [...new Set(groups.flatMap((g) => g.keywords.map((k) => k.match)))]
    const auto = /auto/i.test(c.targeting || '')
    return {
      name: c.name, type: c.type || 'SP', purpose: c.purpose || '', targeting: auto ? 'Auto' : 'Manual', budget: n(c.daily_budget),
      state: c.start_state || '', bidding: String(c.bidding || '').replace(/_/g, ' ').toLowerCase(), tos: n(c.placement_tos_pct), creative: c.creative || null, status: c.status || '',
      groups, match: auto ? 'auto' : (c.match ? String(c.match).toLowerCase() : ms.join(' + ')) || (groups.some((g) => g.targets.length) ? 'product targets' : ''),
      keywordCount: groups.reduce((a, g) => a + g.keywords.length, 0), negativeCount: groups.reduce((a, g) => a + g.negatives.length, 0),
    }
  })
  const decisions = Array.isArray(d.decisions) ? d.decisions.map((x) => ({ title: x.title || '', detail: '', options: (x.options || []).map((o) => ({ key: o.key, text: o.text })), rec: '', why: x.why || '', recKey: x.recommendation || null })) : f.decisions
  const off = Array.isArray(d.turned_off) ? d.turned_off.map((o) => ({ name: o.name, id: String(o.id || ''), budget: n(o.daily_budget), asins: Array.isArray(o.asins) ? o.asins.join(', ') : (o.asins || '') })) : f.turnedOff
  const b = d.budget || {}
  const tbl = (rows, cols, head) => (Array.isArray(rows) && rows.length ? { head, rows: rows.map((r) => cols.map((c) => (r[c] == null ? '' : String(r[c])))) } : null)
  return {
    ...f,
    data: d,
    headline: d.headline || f.headline,
    market: typeof d.country === 'string' ? d.country : typeof d.market === 'string' ? d.market : f.market,
    currency: typeof d.currency === 'string' ? d.currency : f.currency,
    cover: Array.isArray(d.products) && d.products.some((x) => x && x.days_cover != null) ? Math.min(...d.products.filter((x) => x && x.days_cover != null).map((x) => Number(x.days_cover))) : f.cover,
    coverMax: Array.isArray(d.products) && d.products.some((x) => x && x.days_cover != null) ? Math.max(...d.products.filter((x) => x && x.days_cover != null).map((x) => Number(x.days_cover))) : f.coverMax,
    tacos: d.market && d.market.tacos_30d != null ? pct(d.market.tacos_30d) : f.tacos,
    tacosTarget: d.market && d.market.tacos_target != null ? pct(d.market.tacos_target) : f.tacosTarget,
    budget: { now: n(b.now) ?? f.budget?.now, after: n(b.after) ?? f.budget?.after, freed: n(b.freed) ?? f.budget?.freed, newBuild: n(b.new_build) ?? camps.reduce((a, c) => a + (c.budget || 0), 0) },
    campaigns: camps,
    decisions,
    turnedOff: off,
    pace: typeof d.pace === 'string' ? d.pace : (d.pace && d.pace.text) || f.pace,
    success: tbl(d.success, ['measure', 'baseline', 'target', 'by'], ['Measure', 'Baseline', 'Target', 'By']) || f.success,
    risks: Array.isArray(d.risks) ? d.risks.map((r) => ({ risk: r.risk || '', mitigation: r.mitigation || '' })) : f.risks,
    tracking: Array.isArray(d.tracking_terms) ? d.tracking_terms : f.tracking,
    needsBuilding: Array.isArray(d.needs_building) ? d.needs_building.map((x) => (typeof x === 'string' ? x : x.what ? `${x.what}${x.why ? `: ${x.why}` : ''}${x.unblocked_by ? ` (needs ${x.unblocked_by})` : ''}${x.when ? `, ${x.when}` : ''}` : x.text || x.item || '')).filter(Boolean) : f.needsBuilding,
    gaps: Array.isArray(d.data_gaps) ? d.data_gaps.map(String) : f.gaps,
  }
}
