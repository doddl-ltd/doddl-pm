// Translate once per family, not once per colour (Jon 2026-11-30, "cut the waste"). The colours of a family carry the
// same English copy apart from the colour name, and often the very same pictures (2-piece: 24 picture slots, 9
// pictures). A finished translation on one colour is reused on its sister colours at no cost:
//   pictures  same picture (source URL) in the same language, already made on another colour
//   copy      same English copy once each colour's own name is taken out; the colour name is swapped in the copy
//             (doddl colour names stay in English in every store) and the colour's own identifiers are its own.
// Pure helpers; the listing agent (listingAgent.js) and the cost estimate (rollout.js) both use them.

// a picture translation another colour can reuse as it is
export const SHAREABLE_IMAGE = new Set(['no_text', 'rendered', 'checked', 'approved'])
// values that belong to one colour, never copied between colours
const OWN = ['color', 'color_name', 'model_name', 'model_number', 'part_number', 'externally_assigned_product_identifier', 'merchant_suggested_asin']

export const colourOf = (m) => {
  const a = ((m && m.attributes) || []).find(x => x && x.name === 'color' && x.keep !== false)
  return a && typeof a.value === 'string' ? a.value.trim() : ''
}

/** The master's English copy with its own colour name taken out: equal keys = same words. */
export function englishKey(m) {
  const c = colourOf(m)
  const s = JSON.stringify((m && m.copy) || {})
  return c ? s.split(c).join('{colour}') : s
}

/** A sister colour's finished translation for this store, made from the same English. */
export function siblingWithVariant(master, siblings = [], market) {
  const k = englishKey(master)
  return siblings.find(s => s && s.asin !== master.asin && s.variants && s.variants[market] && s.variants[market].copy && englishKey(s) === k && shareVariant(s, master, market)) || null
}

/** The sister's translation made into this colour's: colour name swapped, own identifiers; null when the sister's
 * translated copy does not carry its English colour name (nothing safe to swap). */
export function shareVariant(from, to, market) {
  const src = from && from.variants && from.variants[market]
  if (!src || !src.copy) return null
  const a = colourOf(from), b = colourOf(to)
  const text = JSON.stringify(src.copy)
  if (a && b && a !== b && !text.includes(a)) return null
  const v = JSON.parse(JSON.stringify(src))
  if (a && b && a !== b) v.copy = JSON.parse(text.split(a).join(b))
  const own = Object.fromEntries(((to && to.attributes) || []).filter(x => x && x.keep !== false && OWN.includes(x.name)).map(x => [x.name, typeof x.value === 'string' ? x.value : JSON.stringify(x.value)]))
  v.attributes = { ...(v.attributes || {}) }
  for (const k of OWN) if (k in v.attributes) { if (k in own) v.attributes[k] = own[k]; else delete v.attributes[k] }
  v.shared_from = from.asin
  v.cost_usd = 0
  v.translated_at = new Date().toISOString()
  return v
}

/** Another colour's finished translation of this picture in this language. */
export function sharedImage(shared = [], asin, market, url) {
  return shared.find(r => r && r.asin !== asin && r.locale === market && r.source_url === url && SHAREABLE_IMAGE.has(r.status)) || null
}

/** A shared translation still waiting while the sister colour it came from has since been approved: the same words
 * (colour swapped) carry that approval, so the store is not reviewed twice. Returns the approved variant, or null. */
export function inheritApproval(master, sister, market) {
  const v = master && master.variants && master.variants[market]
  const sv = sister && sister.variants && sister.variants[market]
  if (!v || v.status === 'approved' || !v.shared_from || !sister || v.shared_from !== sister.asin) return null
  if (!sv || sv.status !== 'approved') return null
  const again = shareVariant(sister, master, market)
  if (!again || JSON.stringify(again.copy) !== JSON.stringify(v.copy) || JSON.stringify(again.keywords ?? null) !== JSON.stringify(v.keywords ?? null)) return null
  return { ...v, status: 'approved', approved_by: sv.approved_by || null, approved_at: sv.approved_at || new Date().toISOString(), approved_via: sister.asin }
}

/** The store reviews still true once the translations are replaced: the English stores' (no translation in them). */
export function englishReviews(rollout) {
  const EN = ['UK', 'IE', 'US', 'CA', 'AU']
  return Object.fromEntries(Object.entries((rollout && rollout.reviews) || {}).filter(([k]) => EN.includes(k)))
}
