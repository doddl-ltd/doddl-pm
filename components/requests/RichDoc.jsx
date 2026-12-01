// HQ's output document (markdown from HQ: an Amazon ads strategy, a report), laid out to read: an "At a glance" card with
// stat tiles, the decisions Jon must make highlighted (each option can be picked into the reply), then every section as a
// collapsible card: campaigns as cards with keyword chips, budget moves as before/after bars, tables that wrap and
// scroll inside their card on phones, and sources in small muted text. Text only: nothing from the document is HTML.
import { C } from '../approvals/renderers/reviewKit'
export { chosenDecisions } from '../../lib/pm/requestDecisions'

const SOURCE = /\((?=[^()]*(?:asin_performance|brand_analytics|amazon_[a-z_]+|sales_rank|targets|build |build:|warehouse-|pack|hub|snapshot|Admin ›|30d|order date))[^()]{2,260}\)/g

// Bold, and sources/citations as small muted text.
function Inline({ text }) {
  const parts = []
  let rest = String(text)
  let k = 0
  const push = (s) => {
    const bits = s.split(/(\*\*[^*]+\*\*)/g)
    for (const b of bits) parts.push(/^\*\*[^*]+\*\*$/.test(b) ? <strong key={k++}>{b.slice(2, -2)}</strong> : b)
  }
  let m
  SOURCE.lastIndex = 0
  let last = 0
  while ((m = SOURCE.exec(rest))) {
    push(rest.slice(last, m.index))
    parts.push(<span key={k++} style={{ fontSize: 11.5, color: C.faint, fontWeight: 600 }}>{m[0]}</span>)
    last = m.index + m[0].length
  }
  push(rest.slice(last))
  return <>{parts}</>
}

function parse(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
  const doc = { title: '', intro: [], sections: [] }
  let cur = null
  for (const l of lines) {
    const h1 = /^# (.*)$/.exec(l)
    const h2 = /^## (.*)$/.exec(l)
    if (h1 && !doc.title) { doc.title = h1[1]; continue }
    if (h2) { cur = { title: h2[1], lines: [] }; doc.sections.push(cur); continue }
    if (cur) cur.lines.push(l)
    else if (l.trim()) doc.intro.push(l)
  }
  return doc
}

// Stat tiles read from the document's own lines (so older documents get them too).
function tiles(doc) {
  const all = [doc.title, ...doc.intro, ...doc.sections.flatMap((s) => s.lines)].join('\n')
  const out = []
  const budget = /Daily budgets now (\$|£)?([\d,.]+)[^→\n]*→ (\$|£)?([\d,.]+)/.exec(all)
  if (budget) out.push(['Daily ad budget', `${budget[1] || ''}${budget[2]} → ${budget[3] || ''}${budget[4]}`, 'now → after the shift'])
  const freed = /Budget freed by turning (?:campaigns|ads) off: (\$|£)?([\d,.]+)\/day/.exec(all)
  if (freed) out.push(['Budget freed', `${freed[1] || ''}${freed[2]}/day`, 'by turning other ads off'])
  const goal = /^([\d.]+)× (units|sales) by (\d{4}-\d{2}-\d{2}): baseline ([\d,.]+)/m.exec(all)
  if (goal) out.push(['Goal', `${goal[1]}× ${goal[2]}`, `by ${goal[3]} · baseline ${goal[4]}`])
  const tacos = /TACOS target ([\d.]+%|n\/a)[^\n]*?TACOS ([\d.]+%)/.exec(all)
  if (tacos) out.push(['TACOS', tacos[2], tacos[1] === 'n/a' ? 'no target set yet' : `target ${tacos[1]}`])
  const cover = [...all.matchAll(/(\d+) days cover/g)].map((m) => Number(m[1]))
  if (cover.length) out.push(['Days of stock', cover.length > 1 ? `${Math.min(...cover)}–${Math.max(...cover)}` : String(cover[0]), 'per product (14 needed to add spend)'])
  const rank = /rank (\d+)(?:[^\n]*?against (\d+))?/.exec(all)
  if (rank) out.push(['Best-seller rank', rank[1], rank[2] ? `was ${rank[2]}` : 'now'])
  return out
}

function Section({ title, open, tone, children }) {
  const [bg, border] = tone === 'warn' ? [C.warnBg, '#E9C79A'] : tone === 'blue' ? [C.blueBg, '#BBD0EA'] : ['#fff', C.line]
  return (
    <details open={open} style={{ background: bg, border: `1px solid ${border}`, borderRadius: 14, padding: '12px 16px', marginTop: 12, minWidth: 0 }}>
      <summary style={{ cursor: 'pointer', fontWeight: 800, fontSize: 15.5, color: C.ink, minHeight: 30, display: 'flex', alignItems: 'center' }}>{title}</summary>
      <div style={{ marginTop: 8, minWidth: 0 }}>{children}</div>
    </details>
  )
}

function Chip({ children, tone }) {
  const [bg, fg] = tone === 'muted' ? [C.grey, C.muted] : tone === 'neg' ? [C.badBg, C.bad] : [C.soft, C.indigo]
  return <span style={{ display: 'inline-flex', gap: 5, alignItems: 'baseline', background: bg, color: fg, borderRadius: 999, padding: '3px 9px', fontSize: 12.5, fontWeight: 700, margin: '3px 4px 0 0', maxWidth: '100%', overflowWrap: 'anywhere' }}>{children}</span>
}

// "Keywords (3): "a" EXACT $0.90; "b" PHRASE $0.60" → chips.
function KeywordChips({ text, neg }) {
  const items = text.split('; ').map((s) => /^"(.+)" ([A-Z_]+)(?: ([$£][\d.]+))?$/.exec(s.trim())).filter(Boolean)
  if (!items.length) return <p style={P}><Inline text={text} /></p>
  return <div>{items.map((m, i) => <Chip key={i} tone={neg ? 'neg' : undefined}>{m[1]}<span style={{ fontSize: 10.5, fontWeight: 800, opacity: 0.75 }}>{m[2].replace('NEGATIVE_', 'NEG ').toLowerCase()}</span>{m[3] ? <span style={{ fontSize: 11, color: C.muted }}>{m[3]}</span> : null}</Chip>)}</div>
}

const P = { margin: '4px 0', fontSize: 13.5, lineHeight: 1.5, color: C.body, overflowWrap: 'anywhere' }

function Lines({ lines }) {
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (/^\|/.test(l)) {
      const rows = []
      while (i < lines.length && /^\|/.test(lines[i])) { if (!/^\|[-| :]+\|$/.test(lines[i])) rows.push(lines[i].replace(/^\||\|$/g, '').split('|').map((c) => c.trim())); i++ }
      i--
      out.push(
        <div key={`t${i}`} style={{ overflowX: 'auto', margin: '6px 0', WebkitOverflowScrolling: 'touch' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%', minWidth: rows[0] && rows[0].length > 4 ? 560 : 0 }}>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => { const Cell = ri === 0 ? 'th' : 'td'; return <Cell key={ci} style={{ textAlign: 'left', verticalAlign: 'top', padding: '6px 8px', borderBottom: `1px solid ${C.line2}`, fontWeight: ri === 0 ? 800 : 600, color: ri === 0 ? C.muted : C.body, fontSize: ri === 0 ? 11.5 : 13, overflowWrap: 'anywhere' }}><Inline text={c} /></Cell> })}</tr>)}</tbody>
          </table>
        </div>,
      )
      continue
    }
    const h3 = /^### (.*)$/.exec(l)
    if (h3) { out.push(<p key={i} style={{ margin: '12px 0 2px', fontWeight: 800, fontSize: 14, color: C.ink }}><Inline text={h3[1]} /></p>); continue }
    const kw = /^\s*- (Keywords|Product targets|Negatives) \((\d+)\): (.*)$/.exec(l)
    if (kw) { out.push(<div key={i} style={{ margin: '6px 0 2px 14px' }}><span style={{ fontSize: 11.5, fontWeight: 800, color: C.muted, textTransform: 'uppercase', letterSpacing: '.05em' }}>{kw[1]} · {kw[2]}</span><KeywordChips text={kw[3]} neg={kw[1] === 'Negatives'} /></div>); continue }
    const move = /^- (.+) \((\d{6,})\): ([$£])([\d.,]+) → ([$£])([\d.,]+)\. ?(.*)$/.exec(l)
    if (move) {
      const from = Number(move[4].replace(/,/g, '')), to = Number(move[6].replace(/,/g, ''))
      const max = Math.max(from, to, 1)
      out.push(
        <div key={i} style={{ margin: '8px 0', minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: 13, fontWeight: 800, color: C.ink, overflowWrap: 'anywhere' }}>{move[1]}</p>
          {[['Now', from, C.border], ['After', to, to < from ? C.warn : C.ok]].map(([k, v, col]) => (
            <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 3 }}>
              <span style={{ width: 40, fontSize: 11.5, color: C.muted, fontWeight: 700 }}>{k}</span>
              <span style={{ flex: 1, height: 10, background: C.grey, borderRadius: 6, overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${(v / max) * 100}%`, background: col, borderRadius: 6 }} /></span>
              <span style={{ width: 62, textAlign: 'right', fontSize: 12.5, fontWeight: 800, color: C.ink }}>{move[3]}{v.toFixed(2)}</span>
            </div>
          ))}
          {move[7] ? <p style={{ ...P, fontSize: 12.5, color: C.muted }}><Inline text={move[7]} /></p> : null}
        </div>,
      )
      continue
    }
    const b = /^(\s*)- (.*)$/.exec(l)
    if (b) { out.push(<p key={i} style={{ ...P, paddingLeft: b[1].length ? 28 : 14, textIndent: -10 }}>• <Inline text={b[2]} /></p>); continue }
    if (l.trim()) out.push(<p key={i} style={P}><Inline text={l} /></p>)
  }
  return <div style={{ minWidth: 0 }}>{out}</div>
}

// "1. **Decision**" / "  - Option A: …" / "  - Recommendation: …"
function Decisions({ lines, onPick, chosen = {}, saving = null }) {
  const items = []
  for (const l of lines) {
    const d = /^\d+\. \*\*(.+)\*\*$/.exec(l.trim())
    if (d) { items.push({ title: d[1], options: [], rec: '' }); continue }
    const o = /^- Option ([A-E]): (.*)$/.exec(l.trim())
    if (o && items.length) { items.at(-1).options.push([o[1], o[2]]); continue }
    const r = /^- Recommendation: (.*)$/.exec(l.trim())
    if (r && items.length) items.at(-1).rec = r[1]
  }
  if (!items.length) return <Lines lines={lines} />
  return (
    <div>
      {items.map((d, i) => (
        <div key={i} style={{ background: '#fff', border: `1px solid ${C.line}`, borderRadius: 12, padding: '10px 12px', marginTop: 8 }}>
          <p style={{ margin: 0, fontWeight: 800, fontSize: 14, color: C.ink }}>{i + 1}. <Inline text={d.title} /></p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
            {d.options.map(([k, text]) => {
              const on = chosen[i + 1] === k
              const busyHere = saving === `${i + 1}${k}`
              return (
                <button key={k} type="button" aria-pressed={on} disabled={!onPick || !!saving} onClick={() => onPick && !on && onPick({ n: i + 1, k, text, msg: `Decision ${i + 1}: option ${k} (${text})` })} style={{ textAlign: 'left', background: on ? C.indigo : C.bg, border: `${on ? 2 : 1}px solid ${on ? C.indigo : C.line}`, borderRadius: 10, padding: '8px 10px', font: 'inherit', fontSize: 13, color: on ? '#fff' : C.ink, cursor: onPick && !on ? 'pointer' : 'default', minHeight: 36, opacity: saving && !busyHere ? 0.7 : 1 }}>
                  <strong style={{ color: on ? '#fff' : C.indigo }}>{on ? '✓ ' : ''}{k}</strong> · <Inline text={text} />
                  {on ? <span style={{ fontWeight: 800, marginLeft: 6 }}>· Chosen, saved</span> : busyHere ? <span style={{ fontWeight: 800, marginLeft: 6 }}>· Saving…</span> : null}
                </button>
              )
            })}
          </div>
          {d.rec ? <p style={{ margin: '8px 0 0', fontSize: 13, color: C.ok, fontWeight: 700 }}>HQ recommends: <span style={{ fontWeight: 600, color: C.body }}><Inline text={d.rec} /></span></p> : null}
        </div>
      ))}
      {onPick ? <p style={{ margin: '8px 0 0', fontSize: 12.5, color: C.muted, fontWeight: 700 }}>{Object.keys(chosen).filter(n => n <= items.length).length} of {items.length} decided. Tap an option to choose it; it saves straight away and HQ sees it. Tap another to change your mind.</p> : null}
    </div>
  )
}

export function RichDoc({ text, onPick, chosen, saving }) {
  const doc = parse(text)
  const t = tiles(doc)
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ background: C.soft, borderRadius: 14, padding: '14px 16px', borderLeft: `5px solid ${C.indigo}` }}>
        <p style={{ margin: 0, fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: C.indigo }}>At a glance</p>
        <p style={{ margin: '4px 0 0', fontSize: 16, fontWeight: 800, lineHeight: 1.35, color: C.ink, overflowWrap: 'anywhere' }}><Inline text={doc.title.replace(/^Amazon ads strategy \([A-Z]{2}\): /, '')} /></p>
        {t.length ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8, marginTop: 12 }}>
            {t.map(([label, value, sub]) => (
              <div key={label} style={{ background: '#fff', borderRadius: 10, padding: '9px 11px', border: `1px solid ${C.line}` }}>
                <p style={{ margin: 0, fontSize: 11, fontWeight: 800, color: C.muted, textTransform: 'uppercase', letterSpacing: '.04em' }}>{label}</p>
                <p style={{ margin: '2px 0 0', fontSize: 18, fontWeight: 800, color: C.ink }}>{value}</p>
                <p style={{ margin: 0, fontSize: 11.5, color: C.faint, fontWeight: 600 }}>{sub}</p>
              </div>
            ))}
          </div>
        ) : null}
        {doc.intro.length ? <p style={{ margin: '10px 0 0', fontSize: 11.5, color: C.faint, lineHeight: 1.45 }}><Inline text={doc.intro.join(' ')} /></p> : null}
      </div>
      {[...doc.sections].sort((a, b) => rank(a.title) - rank(b.title)).map((s, i) => {
        const tone = /^Decisions needed/.test(s.title) ? 'warn' : /^(Your notes|Your requirements)/.test(s.title) ? 'blue' : /^Needs building/.test(s.title) ? 'warn' : null
        const open = !/^(Data gaps|Guardrails)/.test(s.title)
        return (
          <Section key={i} title={s.title} open={open} tone={tone}>
            {/^Decisions needed/.test(s.title) ? <Decisions lines={s.lines} onPick={onPick} chosen={chosen} saving={saving} /> : <Lines lines={s.lines} />}
          </Section>
        )
      })}
    </div>
  )
}
// Decisions and the answers to your notes first; the rest in the document's order.
const rank = (title) => (/^Your requirements/.test(title) ? 0 : /^Decisions needed/.test(title) ? 1 : /^Needs building/.test(title) ? 2 : /^Your notes/.test(title) ? 3 : 4)

