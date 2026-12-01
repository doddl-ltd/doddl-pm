// An Amazon ads strategy from HQ, laid out to decide on quickly (Jon 2026-12-01: "wordy, narrow, not concise, not easy
// to read, not useful in process, not detailed in terms of the campaign structure"). Full width. Order: the numbers,
// the decisions (tap = saved), the campaign build as a table you can open per campaign down to every keyword and bid,
// what is switched off, then share of search, success measures and risks; background folded away. Text only.
import { useState } from 'react'
import { C } from '../approvals/renderers/reviewKit'
import { parseAdsStrategy } from '../../lib/pm/adsStrategyDoc'

const SYM = { USD: '$', GBP: '£', EUR: '€' }
let CUR = '$'
const money = (n) => (n == null ? '–' : `${CUR}${Math.round(n).toLocaleString('en-GB')}`)
const bidf = (n) => (n == null ? '–' : `${CUR}${Number(n).toFixed(2)}`)
const card = { background: '#fff', border: `1px solid ${C.line}`, borderRadius: 14, padding: '16px 18px', minWidth: 0 }
const label = { margin: 0, fontSize: 11.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: C.muted }
const h3 = { margin: 0, fontSize: 16, fontWeight: 800, color: C.ink }
const th = { textAlign: 'left', fontSize: 11.5, fontWeight: 800, letterSpacing: '.04em', textTransform: 'uppercase', color: C.muted, padding: '8px 10px', borderBottom: `1px solid ${C.line}`, whiteSpace: 'nowrap', background: C.bg }
const td = { padding: '9px 10px', borderBottom: `1px solid ${C.line2}`, fontSize: 13.5, color: C.ink, verticalAlign: 'top' }
const MATCH = { exact: [C.indigo, '#fff'], phrase: [C.soft, C.indigo], broad: [C.blueBg, C.blue], auto: [C.warnBg, C.warn], target: [C.plumBg, C.plum] }
const TYPE = { SP: 'Sponsored Products', SB: 'Sponsored Brands', SBV: 'Sponsored Brands video', SD: 'Sponsored Display' }
const PAL = [C.indigo, C.plum, C.blue, C.ok, C.warn, C.muted]

function Pill({ children, bg = C.soft, fg = C.indigo, title }) {
  return <span title={title} style={{ display: 'inline-block', background: bg, color: fg, borderRadius: 999, padding: '2px 9px', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap' }}>{children}</span>
}
function Match({ m }) { const [bg, fg] = MATCH[m] || [C.grey, C.muted]; return <Pill bg={bg} fg={fg}>{m}</Pill> }
function Head({ title, right, sub }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
      <div style={{ minWidth: 0 }}><h3 style={h3}>{title}</h3>{sub ? <p style={{ margin: '2px 0 0', fontSize: 13, color: C.muted }}>{sub}</p> : null}</div>
      {right}
    </div>
  )
}
function More({ text, lines = 2 }) {
  const [open, setOpen] = useState(false)
  if (!text) return null
  return (
    <span>
      <span style={open ? {} : { display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{text}</span>
      {text.length > 140 ? <button type="button" onClick={() => setOpen(!open)} style={{ background: 'none', border: 0, padding: 0, color: C.indigo, fontWeight: 800, fontSize: 12.5, cursor: 'pointer' }}>{open ? 'Less' : 'More'}</button> : null}
    </span>
  )
}
function Fold({ title, count, children, open = false }) {
  return (
    <details open={open} style={{ ...card, padding: 0 }}>
      <summary style={{ cursor: 'pointer', padding: '14px 18px', fontWeight: 800, fontSize: 15, color: C.ink, listStyle: 'none', display: 'flex', justifyContent: 'space-between', gap: 10 }}>
        <span>{title}</span>{count != null ? <span style={{ color: C.faint, fontSize: 13 }}>{count}</span> : null}
      </summary>
      <div style={{ padding: '0 18px 16px' }}>{children}</div>
    </details>
  )
}
function Table({ head, rows, widths }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 520 }}>
        <thead><tr>{head.map((h, i) => <th key={i} style={{ ...th, width: widths && widths[i] }}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci} style={td}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

function Tiles({ p }) {
  const t = [
    ['New daily budget', money(p.budget.newBuild || p.budget.after), p.budget.now != null ? `today ${money(p.budget.now)} · total after ${money(p.budget.after)}` : ''],
    ['Freed from old ads', p.budget.freed ? `${money(p.budget.freed)}/day` : '–', `${p.turnedOff.length} campaigns off`],
    ['Build', `${p.campaigns.length} campaigns`, `${p.campaigns.reduce((n, c) => n + c.keywordCount, 0)} keywords · ${p.campaigns.reduce((n, c) => n + c.groups.length, 0)} ad groups`],
    ['Goal', p.goal ? `${p.goal.multiple}× ${p.goal.what}` : '–', p.goal ? `by ${p.goal.by} · from ${p.goal.baseline}` : ''],
    ['TACOS now', p.tacos || '–', p.tacosTarget ? `target ${p.tacosTarget}` : `no ${p.market ? `${p.market} ` : ''}target set yet`],
    ['Stock (lowest)', p.cover != null ? `${p.cover} days` : '–', p.coverMax != null && p.coverMax !== p.cover ? `up to ${p.coverMax} days · 14 needed to add spend` : '14 needed to add spend'],
    ['Best-seller rank', p.rank ? `#${p.rank.now}` : '–', p.rank ? `was #${p.rank.then} a month ago` : ''],
  ]
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
      {t.map(([l, v, s]) => (
        <div key={l} style={{ ...card, padding: '12px 14px' }}>
          <p style={label}>{l}</p>
          <p style={{ margin: '4px 0 0', fontSize: 21, fontWeight: 800, color: C.ink, lineHeight: 1.15 }}>{v}</p>
          <p style={{ margin: '3px 0 0', fontSize: 12, color: C.faint, fontWeight: 700 }}>{s}</p>
        </div>
      ))}
    </div>
  )
}

function Decisions({ items, chosen = {}, saving, busy, onPick }) {
  const done = items.filter((_, i) => chosen[i + 1]).length
  return (
    <section style={{ ...card, borderLeft: `5px solid ${C.warn}` }}>
      <Head title="Your decisions" sub="Tap an option: it saves straight away and HQ sees it. Tap another to change." right={<Pill bg={done === items.length ? C.okBg : C.warnBg} fg={done === items.length ? C.ok : C.warn}>{done} of {items.length} decided</Pill>} />
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {items.map((d, i) => {
          const n = i + 1
          return (
            <div key={n} style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 300px) 1fr', gap: 14, padding: '12px 0', borderTop: i ? `1px solid ${C.line2}` : 0, alignItems: 'start' }} className="ads-dec">
              <div style={{ minWidth: 0 }}>
                <p style={{ margin: 0, fontWeight: 800, fontSize: 14, color: C.ink }}>{n}. {d.title.replace(/^./, (c) => c.toUpperCase())}</p>
                {d.why ? <p style={{ margin: '4px 0 0', fontSize: 12.5, color: C.muted, lineHeight: 1.4 }}><More text={d.why} /></p> : null}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, minWidth: 0 }}>
                {d.options.map((o) => {
                  const on = chosen[n] === o.key
                  const rec = d.recKey === o.key
                  const busy = saving === `${n}${o.key}`
                  return (
                    <button key={o.key} type="button" aria-pressed={on} disabled={!onPick || !!saving || !!busy} onClick={() => onPick && !on && onPick({ n, k: o.key, text: o.text, msg: `Decision ${n}: option ${o.key} (${o.text})` })}
                      style={{ textAlign: 'left', maxWidth: 380, background: on ? C.indigo : '#fff', color: on ? '#fff' : C.ink, border: `${on || rec ? 2 : 1}px solid ${on ? C.indigo : rec ? C.ok : C.line}`, borderRadius: 10, padding: '7px 10px', font: 'inherit', fontSize: 13, cursor: onPick && !on ? 'pointer' : 'default', minHeight: 36, opacity: saving && !busy ? 0.6 : 1 }}>
                      <strong style={{ color: on ? '#fff' : C.indigo }}>{on ? '✓ ' : ''}{o.key}</strong> {o.text}
                      {rec && !on ? <span style={{ display: 'block', fontSize: 11, fontWeight: 800, color: C.ok, marginTop: 2 }}>HQ recommends</span> : null}
                      {busy ? <span style={{ display: 'block', fontSize: 11, fontWeight: 800 }}>Saving…</span> : null}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

function Campaigns({ list }) {
  const [open, setOpen] = useState(null)
  const total = list.reduce((n, c) => n + (c.budget || 0), 0) || 1
  return (
    <section style={card}>
      <Head title="Campaign build" sub="Each campaign, ad group and keyword set becomes its own approval card after sign-off. Open a campaign for every keyword and bid." right={<Pill>{money(total)}/day</Pill>} />
      <div style={{ display: 'flex', height: 26, borderRadius: 8, overflow: 'hidden', marginBottom: 6 }} aria-label="Budget split">
        {list.map((c, i) => <div key={c.name} title={`${c.name}: ${money(c.budget)}/day`} style={{ width: `${((c.budget || 0) / total) * 100}%`, background: PAL[i % PAL.length], color: '#fff', fontSize: 11.5, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', whiteSpace: 'nowrap' }}>{money(c.budget)}</div>)}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', marginBottom: 12 }}>
        {list.map((c, i) => <span key={c.name} style={{ fontSize: 12, color: C.muted, fontWeight: 700 }}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: PAL[i % PAL.length], marginRight: 5 }} />{short(c.name)}</span>)}
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
          <thead><tr>{['Campaign', 'Targeting', 'Budget/day', 'Bidding', 'Ad groups', 'Keywords', 'Negatives', 'Purpose', ''].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>
            {list.map((c, i) => {
              const isOpen = open === i
              return [
                <tr key={c.name} onClick={() => setOpen(isOpen ? null : i)} style={{ cursor: 'pointer', background: isOpen ? C.soft : '#fff' }}>
                  <td style={{ ...td, fontWeight: 800 }}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: PAL[i % PAL.length], marginRight: 6 }} />{short(c.name)}{c.type && c.type !== 'SP' ? <> <Pill bg={C.plumBg} fg={C.plum}>{TYPE[c.type] || c.type}</Pill></> : null}</td>
                  <td style={td}><Match m={c.match.split(' + ')[0] || 'auto'} />{c.match.includes('+') ? <> <Match m={c.match.split(' + ')[1]} /></> : null}</td>
                  <td style={{ ...td, fontWeight: 800 }}>{money(c.budget)}</td>
                  <td style={{ ...td, color: C.muted }}>{c.bidding || '–'}{c.tos ? ` · top of search +${c.tos}%` : ''}</td>
                  <td style={td}>{c.groups.length}</td>
                  <td style={td}>{c.keywordCount || (c.targeting === 'Auto' ? 'auto' : 0)}</td>
                  <td style={td}>{c.negativeCount}</td>
                  <td style={{ ...td, color: C.body, maxWidth: 360 }}><More text={c.purpose} lines={1} /></td>
                  <td style={{ ...td, color: C.indigo, fontWeight: 800, whiteSpace: 'nowrap' }}>{isOpen ? 'Hide ▲' : 'Open ▼'}</td>
                </tr>,
                isOpen ? (
                  <tr key={`${c.name}-d`}><td colSpan={9} style={{ padding: '6px 10px 16px', background: C.bg, borderBottom: `1px solid ${C.line}` }}>
                    <p style={{ margin: '6px 0 10px', fontSize: 12.5, color: C.muted }}>{c.name} · {TYPE[c.type] || 'Sponsored Products'} · {c.targeting} · starts {String(c.state || '').toLowerCase() || '–'}{c.tos ? ` · top of search +${c.tos}%` : ''}</p>
                    {c.creative ? (
                      <div style={{ background: '#fff', border: `1px solid ${C.line}`, borderRadius: 12, padding: '10px 14px', marginBottom: 12 }}>
                        <p style={{ ...label, fontSize: 11 }}>Creative</p>
                        <p style={{ margin: '4px 0 0', fontSize: 14 }}>{c.creative.headline ? <><strong>Headline:</strong> {c.creative.headline} </> : null}{c.creative.brand_name ? <> · <strong>Brand:</strong> {c.creative.brand_name}</> : null}</p>
                        <p style={{ margin: '2px 0 0', fontSize: 12.5, color: C.muted }}>{c.creative.video_asset_id ? `Video asset ${c.creative.video_asset_id}` : ''}{c.creative.logo_asset_id ? ` · logo ${c.creative.logo_asset_id}` : ''}{c.creative.landing_page ? ` · lands on ${typeof c.creative.landing_page === 'string' ? c.creative.landing_page : JSON.stringify(c.creative.landing_page)}` : ''}</p>
                      </div>
                    ) : null}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
                      {c.groups.map((g) => (
                        <div key={g.name} style={{ background: '#fff', border: `1px solid ${C.line}`, borderRadius: 12, padding: '12px 14px', minWidth: 0 }}>
                          <p style={{ margin: 0, fontWeight: 800, fontSize: 14 }}>{g.name}</p>
                          <p style={{ margin: '2px 0 8px', fontSize: 12.5, color: C.muted }}>Default bid {bidf(g.bid)} · advertises {g.asins || '–'}</p>
                          {g.keywords.length ? (
                            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                              <thead><tr><th style={{ ...th, background: 'none' }}>Keyword</th><th style={{ ...th, background: 'none' }}>Match</th><th style={{ ...th, background: 'none', textAlign: 'right' }}>Bid</th></tr></thead>
                              <tbody>{g.keywords.map((k) => <tr key={k.text + k.match}><td style={{ ...td, padding: '6px 10px' }}>{k.text}</td><td style={{ ...td, padding: '6px 10px' }}><Match m={k.match} /></td><td style={{ ...td, padding: '6px 10px', textAlign: 'right', fontWeight: 800 }}>{bidf(k.bid)}</td></tr>)}</tbody>
                            </table>
                          ) : <p style={{ margin: 0, fontSize: 13, color: C.muted }}>{c.targeting === 'Auto' ? 'Automatic targeting: Amazon finds the searches; negatives below keep it off other terms.' : 'No keywords.'}</p>}
                          {g.targets.length ? <p style={{ margin: '8px 0 0', fontSize: 12.5 }}><strong>Product targets:</strong> {g.targets.map((t) => t.text).join(', ')}</p> : null}
                          {g.negatives.length ? (
                            <div style={{ marginTop: 10 }}>
                              <p style={{ ...label, fontSize: 11 }}>Negatives ({g.negatives.length})</p>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 5 }}>{g.negatives.map((n) => <Pill key={n.text + n.match} bg={C.badBg} fg={C.bad} title={`negative ${n.match}`}>−{n.text}</Pill>)}</div>
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </td></tr>
                ) : null,
              ]
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
// "HQ US | 2 Piece DOD004 | SP Exact | Core Winners" → "SP Exact · Core Winners"
const short = (n) => { const p = String(n).split('|').map((x) => x.trim()).filter(Boolean); return p.length >= 3 ? p.slice(-2).join(' · ') : n }

function TurnedOff({ list, freed }) {
  if (!list.length) return null
  return (
    <section style={card}>
      <Head title="Switched off" sub="Each is its own approval card. Nothing changes until you approve it." right={<Pill bg={C.okBg} fg={C.ok}>{money(freed)}/day freed</Pill>} />
      <Table head={['Campaign', 'Budget/day', 'Advertises']} widths={['55%', '12%', '33%']} rows={list.map((o) => [<span key="n" style={{ fontWeight: 700 }}>{o.name}<span style={{ display: 'block', fontSize: 11.5, color: C.faint }}>{o.id}</span></span>, <strong key="b">{money(o.budget)}</strong>, <span key="a" style={{ fontSize: 12.5, color: C.muted }}>{o.asins || '–'}</span>])} />
    </section>
  )
}

function Share({ t }) {
  if (!t) return null
  const pct = (s) => Number(String(s).replace('%', '')) || 0
  const max = Math.max(1, ...t.rows.map((r) => pct(r[3])))
  const bar = (v, col) => <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 64, height: 7, background: C.line2, borderRadius: 4, overflow: 'hidden' }}><span style={{ display: 'block', width: `${Math.min(100, (pct(v) / max) * 100)}%`, height: '100%', background: col }} /></span>{v}</span>
  return (
    <Fold title="Share of search (Brand Analytics)" count={`${t.rows.length} terms`} open>
      <Table head={t.head.slice(0, 5)} rows={t.rows.map((r) => [<strong key="t">{r[0]}</strong>, r[1], r[2], bar(r[3], C.indigo), bar(r[4], C.ok)])} />
    </Fold>
  )
}

export default function AdsStrategy({ doc, data, chosen, saving, busy, onPick }) {
  const p = parseAdsStrategy(doc, data)
  CUR = SYM[p.currency] || '$'
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
      <style>{'@media (max-width: 760px){.ads-dec{grid-template-columns:1fr!important}}'}</style>
      <section style={{ ...card, background: C.soft, borderLeft: `5px solid ${C.indigo}` }}>
        <p style={{ ...label, color: C.indigo }}>Amazon ads strategy {p.market ? `· ${p.market}` : ''}</p>
        <p style={{ margin: '4px 0 0', fontSize: 18, fontWeight: 800, lineHeight: 1.35, color: C.ink }}>{p.headline}</p>
      </section>
      <Tiles p={p} />
      {p.decisions.length ? <Decisions items={p.decisions} chosen={chosen} saving={saving} busy={busy} onPick={onPick} /> : null}
      {p.campaigns.length ? <Campaigns list={p.campaigns} /> : null}
      <TurnedOff list={p.turnedOff} freed={p.budget.freed} />
      {p.pace ? <section style={{ ...card, padding: '12px 18px' }}><p style={label}>Pace after launch</p><p style={{ margin: '4px 0 0', fontSize: 14 }}>{p.pace}</p></section> : null}
      {p.notes.length ? (
        <Fold title="Your notes, answered" count={p.notes.length}>
          <Table head={['You said', 'HQ did']} widths={['35%', '65%']} rows={p.notes.map((n) => [<strong key="n">{n.note}</strong>, <More key="a" text={n.answer} />])} />
        </Fold>
      ) : null}
      {p.success ? <Fold title="What success looks like" count={`${p.success.rows.length} measures`} open><Table head={p.success.head} rows={p.success.rows.map((r) => r.map((c, i) => (i === 0 ? <strong key={i}>{c}</strong> : <More key={i} text={c.replace(/\s*\((?:asin_performance|amazon_advertising)[^)]*\)/g, '')} />)))} /></Fold> : null}
      <Share t={p.share} />
      {p.tracking.length ? <section style={{ ...card, padding: '12px 18px' }}><p style={label}>Tracked weekly</p><div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 }}>{p.tracking.map((t) => <Pill key={t}>{t}</Pill>)}</div></section> : null}
      {p.risks.length ? <Fold title="Risks and what HQ does about them" count={p.risks.length}><Table head={['Risk', 'What HQ does']} widths={['45%', '55%']} rows={p.risks.map((r) => [<More key="r" text={r.risk} />, <More key="m" text={r.mitigation} />])} /></Fold> : null}
      {p.needsBuilding.length ? <Fold title="Needs building in HQ" count={p.needsBuilding.length}><ul style={{ margin: 0, paddingLeft: 18 }}>{p.needsBuilding.map((x, i) => <li key={i} style={{ fontSize: 13.5, margin: '4px 0' }}>{x}</li>)}</ul></Fold> : null}
      {p.where.length ? <Fold title="Where we are now (the evidence)" count={p.where.length}><ul style={{ margin: 0, paddingLeft: 18 }}>{p.where.map((x, i) => <li key={i} style={{ fontSize: 13.5, margin: '4px 0', color: C.body }}>{x}</li>)}</ul></Fold> : null}
      {p.gaps.length ? <Fold title="Data gaps" count={p.gaps.length}><ul style={{ margin: 0, paddingLeft: 18 }}>{p.gaps.map((x, i) => <li key={i} style={{ fontSize: 13, margin: '4px 0', color: C.muted }}>{x}</li>)}</ul></Fold> : null}
      {p.guardrails.length ? <Fold title="Guardrails after sign-off" count={p.guardrails.length}><ul style={{ margin: 0, paddingLeft: 18 }}>{p.guardrails.map((x, i) => <li key={i} style={{ fontSize: 13, margin: '4px 0', color: C.muted }}>{x}</li>)}</ul></Fold> : null}
    </div>
  )
}
