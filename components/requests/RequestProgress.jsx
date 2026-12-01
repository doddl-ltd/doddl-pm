// The "something is happening" strip for a request: its steps, the current one animated while HQ works on it, and a
// line saying what is happening and how long it should take (lib/pm/requestProgress.js). Brand tokens only.
import { C } from '../approvals/renderers/reviewKit'
import { progressOf, ukTime } from '../../lib/pm/requestProgress'

const TONES = {
  you: [C.warnBg, C.warn], waiting: [C.soft, C.indigo], running: [C.soft, C.indigo], late: [C.warnBg, C.warn],
  failed: [C.badBg, C.bad], done: [C.okBg, C.ok], paused: [C.grey, C.muted],
}
const KEYFRAMES = '@keyframes rqPulse{0%{box-shadow:0 0 0 0 rgba(61,21,125,.45)}70%{box-shadow:0 0 0 8px rgba(61,21,125,0)}100%{box-shadow:0 0 0 0 rgba(61,21,125,0)}}@keyframes rqBar{0%{background-position:0 0}100%{background-position:40px 0}}'

export function RequestProgress({ r, reqs, now, compact }) {
  const p = progressOf(r, reqs, now)
  const [bg, fg] = TONES[p.state] || TONES.waiting
  const busy = p.state === 'running' || p.state === 'late' || p.state === 'waiting'
  if (compact) {
    const pct = Math.round(((p.at + (p.state === 'done' ? 1 : 0.5)) / p.steps.length) * 100)
    return (
      <span style={{ display: 'block', marginTop: 8 }}>
        <style>{KEYFRAMES}</style>
        <span aria-hidden="true" style={{ display: 'block', height: 4, borderRadius: 4, background: C.grey, overflow: 'hidden' }}>
          <span style={{ display: 'block', height: '100%', width: `${pct}%`, borderRadius: 4, background: p.state === 'failed' ? C.bad : p.state === 'you' || p.state === 'late' ? C.warn : p.state === 'done' ? C.ok : C.indigo, ...(busy ? { backgroundImage: `repeating-linear-gradient(135deg, rgba(255,255,255,.35) 0 10px, transparent 10px 20px)`, backgroundSize: '40px 4px', animation: 'rqBar 1.2s linear infinite' } : {}) }} />
        </span>
        <span style={{ display: 'block', fontSize: 12, color: fg, fontWeight: 700, marginTop: 5, lineHeight: 1.35 }}>{p.line}</span>
      </span>
    )
  }
  return (
    <div style={{ marginTop: 16 }}>
      <style>{KEYFRAMES}</style>
      <ol aria-label="Progress" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', gap: '8px 4px', alignItems: 'center' }}>
        {p.steps.map((label, i) => {
          const done = i < p.at || (i === p.at && p.state === 'done')
          const cur = i === p.at && p.state !== 'done'
          const dot = done ? C.ok : cur ? (p.state === 'failed' ? C.bad : p.state === 'you' || p.state === 'late' ? C.warn : C.indigo) : C.border
          return (
            <li key={label} aria-current={cur ? 'step' : undefined} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 12, height: 12, borderRadius: '50%', background: dot, flex: 'none', ...(cur && (p.state === 'running' || p.state === 'waiting') ? { animation: 'rqPulse 1.6s infinite' } : {}) }} />
              <span style={{ fontSize: 12.5, fontWeight: cur ? 800 : 700, color: cur ? C.ink : done ? C.ok : C.faint }}>{label}</span>
              {i < p.steps.length - 1 ? <span aria-hidden="true" style={{ width: 14, height: 2, background: done ? C.ok : C.line, margin: '0 2px' }} /> : null}
            </li>
          )
        })}
      </ol>
      <div role="status" aria-live="polite" style={{ marginTop: 12, background: bg, color: fg, borderRadius: 10, padding: '10px 12px', fontSize: 13.5, fontWeight: 700, lineHeight: 1.45 }}>
        {p.line}
        {p.lines.length ? (
          <ul style={{ margin: '8px 0 0', padding: 0, listStyle: 'none', fontWeight: 600, color: C.body }}>
            {p.lines.slice(-5).map((l, i) => <li key={i} style={{ fontSize: 12.5, marginTop: 3 }}><span style={{ color: C.faint, marginRight: 6 }}>{l.at ? ukTime(l.at) : ''}</span>{l.text}</li>)}
          </ul>
        ) : null}
      </div>
    </div>
  )
}
