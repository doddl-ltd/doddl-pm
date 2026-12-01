// The options already chosen, from the request's thread (the latest pick per decision wins). Pure.
export function chosenDecisions(thread = []) {
  const out = {}
  for (const m of thread || []) {
    if (!m || m.who === 'HQ' || typeof m.text !== 'string') continue
    const x = /^Decision (\d+): option ([A-E])\b/.exec(m.text.trim())
    if (x) out[Number(x[1])] = x[2]
  }
  return out
}
