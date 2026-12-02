// A master attribute's flat text ("length: 15 centimeters; width: 11 centimeters", "106 grams", "Fork | Spoon",
// "type: count; 1") as Amazon's structured value for the Listings API, so attributes with parts can be sent through
// Doddl HQ (HQ #112: a JSON value is patched as structured; HQ adds marketplace_id and the listing's language_tag).
// Pure. Returns null when the text is not one of the shapes below (then the attribute is not sent).

const UNITS = new Set(['centimeters', 'millimeters', 'meters', 'inches', 'feet', 'grams', 'kilograms', 'milligrams', 'pounds', 'ounces'])
const DIMENSIONS = new Set(['item_dimensions', 'item_package_dimensions', 'item_length_width_height', 'item_depth_width_height'])
const MEASURES = new Set(['item_weight', 'item_package_weight', 'item_display_weight', 'item_display_length', 'item_display_width', 'item_display_height', 'item_net_weight'])
const LISTS = new Set(['included_components', 'material', 'special_feature', 'recommended_uses_for_product', 'care_instructions', 'age_range_description'])

const num = (s) => { const n = Number(String(s).replace(',', '.')); return Number.isFinite(n) ? n : null }

function measure(text) {
  const m = /^\s*([\d.,]+)\s+([a-z_]+)\s*$/i.exec(String(text))
  if (!m) return null
  const value = num(m[1]); const unit = m[2].toLowerCase()
  return value != null && UNITS.has(unit) ? { value, unit } : null
}

/** Flat text → Amazon value array, or null. */
export function toAmazonValue(name, text, lang = 'en_GB') {
  const t = String(text ?? '').trim()
  if (!t) return null
  if (DIMENSIONS.has(name)) {
    const out = {}
    for (const part of t.split(/\s*;\s*/)) {
      const m = /^(length|width|height|depth)\s*:\s*(.+)$/i.exec(part)
      if (!m) return null
      const v = measure(m[2]); if (!v) return null
      out[m[1].toLowerCase()] = v
    }
    return Object.keys(out).length >= 2 ? [out] : null
  }
  if (MEASURES.has(name)) { const v = measure(t); return v ? [v] : null }
  if (name === 'unit_count') {
    const m = /^type:\s*([^;]+);\s*([\d.,]+)$/i.exec(t) || /^([\d.,]+)\s*;\s*type:\s*(.+)$/i.exec(t)
    if (!m) { const n = num(t); return n != null ? [{ value: n, type: { value: 'count', language_tag: lang } }] : null }
    const [type, value] = /^type/i.test(t) ? [m[1], m[2]] : [m[2], m[1]]
    const n = num(value); return n != null ? [{ value: n, type: { value: type.trim(), language_tag: lang } }] : null
  }
  if (LISTS.has(name) && t.includes(' | ')) return t.split(/\s*\|\s*/).filter(Boolean).map((value) => ({ value, language_tag: lang }))
  return null
}

/** Whether a flat value is words that need a person's translation outside English stores (measures and counts do not). */
export const isWordsList = (name, text) => LISTS.has(name) && /\p{L}/u.test(String(text ?? ''))

const CM = { millimeters: 0.1, centimeters: 1, meters: 100, inches: 2.54, feet: 30.48 }
const G = { milligrams: 0.001, grams: 1, kilograms: 1000, ounces: 28.3495, pounds: 453.592 }
const canon = (v) => (v && v.unit in CM ? Math.round(v.value * CM[v.unit] * 10) / 10 : v && v.unit in G ? Math.round(v.value * G[v.unit]) : v && v.value)
const key = (name, text) => {
  const j = typeof text === 'string' && text.trim().startsWith('[') ? (() => { try { return JSON.parse(text) } catch { return null } })() : toAmazonValue(name, text)
  if (!j) return null
  return JSON.stringify(j.map((x) => (x && 'unit' in x && 'value' in x ? { m: canon(x) } : Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'language_tag').sort().map(([k, v]) => [k, typeof v === 'object' && v && 'unit' in v ? canon(v) : typeof v === 'object' && v ? v.value : typeof v === 'string' ? v.toLowerCase() : v])))).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))
}
/** Same value for this attribute, whatever the order of parts or the units ("0.1 kilograms" = "100 grams"); null when either side is not a shape we read. */
export function sameParts(name, a, b) {
  const ka = key(name, a), kb = key(name, b)
  return ka && kb ? ka === kb : null
}

/** The listing language of an English store, for values whose words HQ does not re-tag (unit_count's type). */
export const ENGLISH_TAG = { UK: 'en_GB', IE: 'en_GB', US: 'en_US', CA: 'en_CA', AU: 'en_AU' }
