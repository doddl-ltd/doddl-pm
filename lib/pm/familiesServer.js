// Server side of Amazon listings by family (migration 43): derive + store the families from the live listings, the
// overview, one family's page, and the small edits (slot map, own keywords, clean-up status, sign-off).
// Nothing here writes to Amazon.
import { approvalError as fail } from './approvals'
import { signShots } from './pageCapture'
import { structurePlan, structureSend } from './familyStructure'
import { deriveFamilies, keywordFocus, keywordKey, keywordBulk, KEYWORD_CHOICES, seoScore, slotsOf, composeImages, covers, gapMap, COMPETITORS, SLOTS, STORES, DEFAULT_SLOT_MAP } from './families'
import { loadMaster, masterOp, writeSeoCopy, STANDARD_COLOURS } from './familyMaster'
import { englishReviews } from './translationShare'

function must(r, what) { if (r.error) throw fail(500, `${what}: ${r.error.message}`); return r.data }
// PostgREST stops at 1000 rows: page through.
async function all(make, what) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const rows = must(await make().range(from, from + 999), what)
    out.push(...rows)
    if (rows.length < 1000) return out
  }
}
const chunks = (a, n = 200) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o }
async function inChunks(ids, make, what) { const out = []; for (const c of chunks([...new Set(ids)])) out.push(...await all(() => make(c), what)); return out }
const PRODUCT_COLS = 'asin, marketplace, sku, product, colour, parent_asin, listing_status, variations, buy_box'
const BRAND_COLOURS = new Set(['Fresh Green', 'Dusky Rose', 'Aqua', 'Mellow Aqua', 'Magenta', 'Indigo', 'Blueberry', 'Pop Pink', 'Soft Lavender', 'Royal Purple', 'Sunshine Yellow'])
const COPY_FIELDS = { Title: 'title', 'Bullet 1': 'bullet_1', 'Bullet 2': 'bullet_2', 'Bullet 3': 'bullet_3', 'Bullet 4': 'bullet_4', 'Bullet 5': 'bullet_5', Description: 'description', 'Search terms': 'search_terms' }

/** Re-derive every family from the live listings and store it. Keeps sign-off, slot maps, own keywords and clean-up
 * decisions; a clean-up item that is no longer found is marked fixed. */
// values that belong to one colour, never to the family's shared attributes
const COLOUR_OWN = new Set(['color', 'color_name', 'externally_assigned_product_identifier', 'merchant_suggested_asin', 'model_name', 'model_number', 'part_number', 'product_site_launch_date', 'supplier_declared_has_product_identifier_exemption', 'item_type_name', '__probe__'])
const GONE = 'Deleted in Seller Central'
export const isGone = (status) => String(status || '').startsWith(GONE)
/** Listings the HQ watch still sees. Its daily sweep re-checks every listing in a store, so a row older than that
 * store's latest sweep by more than a day and a half was deleted or replaced in Seller Central (30 Nov 2026: ~75 old
 * parents and packs last seen 24–27 Nov showed as duplicate families). Relative to each store's own latest sweep, so a
 * stopped watch hides nothing. Pure. */
export function currentListings(products, graceMs = 36 * 3600_000) {
  const latest = new Map()
  for (const p of products) { const t = Date.parse(p.checked_at || ''); if (t > (latest.get(p.marketplace) || 0)) latest.set(p.marketplace, t) }
  return products.filter(p => !isGone(p.listing_status) && !(Date.parse(p.checked_at || '') < (latest.get(p.marketplace) || 0) - graceMs))
}
export async function syncFamilies(db, by = 'system') {
  // listings deleted in Seller Central stay in listing_products (the HQ watch never sees them again): leave them out
  const products = currentListings(await all(() => db.from('listing_products').select(`${PRODUCT_COLS}, checked_at`).order('asin').order('marketplace'), 'listing products'))
  const d = deriveFamilies(products)
  const at = new Date().toISOString()
  if (d.families.length) must(await db.from('listing_families').upsert(d.families.map(f => ({ ...f, derived_at: at, updated_at: at })), { onConflict: 'family_code' }), 'families')
  const oldM = await all(() => db.from('listing_family_members').select('asin, marketplace'), 'family members')
  const keepM = new Set(d.members.map(m => `${m.asin}|${m.marketplace}`))
  for (const c of chunks(d.members, 500)) must(await db.from('listing_family_members').upsert(c.map(m => ({ ...m, derived_at: at })), { onConflict: 'asin,marketplace' }), 'family members')
  for (const m of oldM.filter(m => !keepM.has(`${m.asin}|${m.marketplace}`))) must(await db.from('listing_family_members').delete().eq('asin', m.asin).eq('marketplace', m.marketplace), 'family members')
  const oldP = await all(() => db.from('listing_family_parents').select('family_code, marketplace, parent_asin'), 'family parents')
  const keepP = new Set(d.parents.map(p => `${p.family_code}|${p.marketplace}|${p.parent_asin}`))
  if (d.parents.length) must(await db.from('listing_family_parents').upsert(d.parents.map(p => ({ ...p, derived_at: at })), { onConflict: 'family_code,marketplace,parent_asin' }), 'family parents')
  for (const p of oldP.filter(p => !keepP.has(`${p.family_code}|${p.marketplace}|${p.parent_asin}`))) must(await db.from('listing_family_parents').delete().eq('family_code', p.family_code).eq('marketplace', p.marketplace).eq('parent_asin', p.parent_asin), 'family parents')
  const oldC = await all(() => db.from('listing_cleanup').select('family_code, marketplace, problem_key, status'), 'clean-up')
  const keepC = new Set(d.cleanup.map(c => `${c.family_code}|${c.marketplace}|${c.problem_key}`))
  if (d.cleanup.length) must(await db.from('listing_cleanup').upsert(d.cleanup.map(c => ({ ...c, derived_at: at })), { onConflict: 'family_code,marketplace,problem_key' }), 'clean-up')
  // gone from the live listings = fixed on Amazon; reopened if it ever comes back (status stays as set otherwise)
  for (const c of oldC.filter(c => !keepC.has(`${c.family_code}|${c.marketplace}|${c.problem_key}`) && c.status !== 'fixed')) must(await db.from('listing_cleanup').update({ status: 'fixed', updated_at: at, updated_by: 'refresh' }).eq('family_code', c.family_code).eq('marketplace', c.marketplace).eq('problem_key', c.problem_key), 'clean-up')
  for (const c of oldC.filter(c => keepC.has(`${c.family_code}|${c.marketplace}|${c.problem_key}`) && c.status === 'fixed')) must(await db.from('listing_cleanup').update({ status: 'open', updated_at: at, updated_by: 'refresh' }).eq('family_code', c.family_code).eq('marketplace', c.marketplace).eq('problem_key', c.problem_key), 'clean-up')
  return { families: d.families.length, members: d.members.length, parents: d.parents.length, cleanup: d.cleanup.length, by, at }
}

function copyFrom(master, liveFields) {
  const m = master && master.copy && master.copy.title ? master.copy : null
  if (m) return { copy: m, source: 'master' }
  const copy = {}
  for (const f of liveFields || []) if (COPY_FIELDS[f.field] && typeof f.live === 'string') copy[COPY_FIELDS[f.field]] = f.live
  return { copy, source: 'live' }
}
const isLive = (s) => /active|buyable/i.test(String(s || '')) || /buyable/i.test(String(s || ''))
const SHORT = { split: 'Split parents', empty_parent: 'Empty parent', one_child: '1-colour parent', outside: 'Outside family', no_family: 'No family', packs: 'Packs mixed in', colour_names: 'Colour names', same_colour: 'Same colour name' }
const DECISIONS = (rows) => [...new Set(rows.filter(c => c.decision_needed && c.status === 'open').map(c => c.decision_needed))]

/** The listings overview: one row per family with each store's state, master, SEO (UK) and what needs you. */
export async function listFamilies(db) {
  let families = must(await db.from('listing_families').select('*').order('name'), 'families')
  if (!families.length) { await syncFamilies(db, 'first view'); families = must(await db.from('listing_families').select('*').order('name'), 'families') }
  const members = await all(() => db.from('listing_family_members').select('*'), 'family members')
  const cleanup = await all(() => db.from('listing_cleanup').select('*'), 'clean-up')
  const products = await all(() => db.from('listing_products').select('asin, marketplace, listing_status'), 'listing products')
  const status = new Map(products.map(p => [`${p.asin}|${p.marketplace}`, p.listing_status]))
  const leads = families.map(f => f.lead_asin).filter(Boolean)
  const masters = leads.length ? must(await db.from('listing_masters').select('asin, status, copy').in('asin', leads), 'masters') : []
  const fms = must(await db.from('listing_family_master').select('family_code, copy, status'), 'family masters')
  const fields = await inChunks(leads, (c) => db.from('listing_fields').select('asin, field, live').eq('marketplace', 'UK').in('asin', c).in('field', [...Object.keys(COPY_FIELDS), 'Images', 'A+ content']), 'listing fields')
  const kw = await inChunks(members.filter(m => m.marketplace === 'UK').map(m => m.asin), (c) => db.from('listing_keywords').select('asin, search_query, query_volume, asin_impressions, asin_clicks, asin_purchases, is_brand_term').eq('marketplace', 'UK').in('asin', c), 'keywords')
  // a family whose every listing is gone (deleted in Seller Central) is not shown
  const live = new Set(members.map(m => m.family_code))
  const rows = families.filter(f => live.has(f.family_code)).map(f => {
    const mine = members.filter(m => m.family_code === f.family_code)
    const probs = cleanup.filter(c => c.family_code === f.family_code && c.status === 'open')
    const stores = {}
    for (const s of STORES) {
      const here = mine.filter(m => m.marketplace === s && m.role !== 'parent')
      if (!here.length) { stores[s] = { state: 'none' }; continue }
      const p = probs.filter(c => c.marketplace === s).sort((a, b) => b.wave - a.wave)[0]
      stores[s] = p ? { state: 'problem', label: SHORT[p.problem_key] || 'To fix', title: p.problem, wave: p.wave } : { state: here.some(m => isLive(status.get(`${m.asin}|${s}`))) ? 'live' : 'listed' }
    }
    const master = masters.find(m => m.asin === f.lead_asin)
    const lf = fields.filter(x => x.asin === f.lead_asin)
    const fmRow = fms.find(x => x.family_code === f.family_code)
    const { copy } = fmRow && fmRow.copy && fmRow.copy.title ? { copy: fmRow.copy } : copyFrom(master, lf)
    const ukAsins = new Set(mine.filter(m => m.marketplace === 'UK').map(m => m.asin))
    const focus = keywordFocus(kw.filter(k => ukAsins.has(k.asin)), copy, f.own_keywords, f.keyword_choices)
    const img = lf.find(x => x.field === 'Images')
    const ap = lf.find(x => x.field === 'A+ content')
    const seo = ukAsins.size ? seoScore({ copy, keywords: focus, images: Array.isArray(img && img.live) ? img.live.filter(x => x.slot !== 'SWCH').length : 0, aplusLive: !!(ap && ap.live && (!Array.isArray(ap.live) || ap.live.length)), familyOk: !probs.some(c => c.marketplace === 'UK' && c.fix_kind === 'relink') }) : null
    // colour names as the English stores show them (UK first), so translations don't count as extra colours
    const named = (m) => m.role !== 'parent' && !m.is_pack && m.colour
    const pick = ['UK', 'US', 'CA', 'IE'].map(s => mine.filter(m => m.marketplace === s && named(m))).find(l => l.length) || mine.filter(named)
    const colours = [...new Set(pick.map(m => m.colour.trim()))]
    return {
      family_code: f.family_code, name: f.name, lead_asin: f.lead_asin,
      colours: colours.length, colour_names: colours.slice(0, 4),
      products: new Set(mine.filter(m => m.role !== 'parent').map(m => m.asin)).size,
      master: master ? master.status : null, signoff: f.signoff || {},
      stores, seo: seo ? seo.score : null, problems: probs.length, decisions: DECISIONS(probs),
    }
  })
  const open = cleanup.filter(c => c.status === 'open')
  return { families: rows, stores: STORES, counts: { all: rows.length, problems: rows.filter(r => r.problems).length, decisions: rows.filter(r => r.decisions.length).length, cleanup_open: open.length, cleanup_fixed: cleanup.filter(c => c.status === 'fixed').length } }
}

const NOUNS = /plate|bowl|cutlery|spoon|fork|knife|kit|case|utensil|weaning|suction/g
// other brands' names: never suggested (a listing must not use another brand's name)
const OTHER_BRAND = COMPETITORS
/** One family's page: members per store, parents, clean-up, master copy, keyword focus + SEO, images, A+, rank,
 * reviews and evidence. */
async function translationStatus(db, asins) {
  if (!asins.length) return []
  const rows = must(await db.from('listing_masters').select('asin, master_sku, images, rollout, variants').in('asin', asins), 'listing masters')
  return rows.map(m => { const r = m.rollout || {}; const pics = ((m.images || {}).MASTER || []).filter(x => x && x.url).length
    return { asin: m.asin, sku: m.master_sku, pictures: pics, started: !!(r.started_at && !r.paused), spent: Number(r.spent_usd || 0), budget: Number(r.budget_usd || 0), stores: Object.keys(m.variants || {}).length, note: r.last_note || null, error: r.last_error || null } })
}

/** A family master made from what the family page shows today (draft; Approve approves it). */
async function startFamilyMaster(db, user, code) {
  const d = await getFamily(db, code)
  const asins = familyColourAsins(d)
  if (!asins.length) throw fail(409, 'This family has no colours to approve')
  const ms = must(await db.from('listing_masters').select('asin, attributes').in('asin', asins), 'listing masters')
  const colourName = (m) => { const a = ((m && m.attributes) || []).find(x => x && x.name === 'color' && x.keep !== false); return a && typeof a.value === 'string' ? a.value.trim().slice(0, 40) : '' }
  const colours = asins.filter(a => ms.some(m => m.asin === a)).map(a => ({ asin: a, name: colourName(ms.find(m => m.asin === a)) }))
  if (!colours.length) throw fail(409, 'No colour in this family has a master yet')
  const row = { family_code: code, copy: d.copy || {}, attributes: (d.attributes || []).map(a => ({ name: a.name, value: a.value })), colours, images: {}, approvals: {}, status: 'draft', updated_by: user.name, updated_at: new Date().toISOString() }
  return must(await db.from('listing_family_master').insert(row).select('*').single(), 'family master')
}
/** The colours of a family: the family master's list, else the target's, else every listed colour (no parents). */
function familyColourAsins(d) {
  if (d.family_master && (d.family_master.colours || []).length) return d.family_master.colours.map(c => c.asin)
  if (d.target && (d.target.children || []).length) return d.target.children
  return [...new Set((d.members || []).filter(m => m.role !== 'parent').map(m => m.asin))]
}

/** What the listing agent would spend translating these colours (copy, pictures, A+ per non-English store they sell in),
 * and what to start each one with. */
async function translatePlan(db, asins) {
  const { estimate } = await import('./rollout')
  const { masterImages } = await import('./masterSend')
  const out = []
  // each picture and each copy translation counted once per family, nothing a sister colour already has (Jon 2026-11-30)
  const seen = new Set()
  const siblings = must(await db.from('listing_masters').select('asin, copy, attributes, variants').eq('status', 'approved'), 'masters')
  for (const asin of asins) {
    const m = must(await db.from('listing_masters').select('*').eq('asin', asin).maybeSingle(), 'listing master')
    if (!m) continue
    const urls = masterImages(m).slice(1).filter(x => x && x.url).map(x => x.url)
    const [prods, trans, aplus, shared] = await Promise.all([
      db.from('listing_products').select('marketplace').eq('asin', asin).then(r => must(r, 'listings')),
      db.from('image_translations').select('locale, source_url, status').eq('asin', asin).then(r => must(r, 'image translations')),
      db.from('listing_aplus').select('status, variants').eq('asin', asin).maybeSingle().then(r => must(r, 'A+ page')),
      urls.length ? db.from('image_translations').select('asin, locale, source_url, status').in('source_url', urls).neq('asin', asin).then(r => must(r, 'shared pictures')) : [],
    ])
    const sold = [...new Set(prods.map(p => p.marketplace))]
    const e = estimate(m, sold, trans, aplus, { shared, siblings, seen })
    // the budget a colour starts with is what it would cost alone: the agent runs colours in its own order, so the
    // colour that makes a shared picture first pays for it; total spend stays near the family figure
    out.push({ asin, ...e, budget: estimate(m, sold, trans, aplus).budget })
  }
  return { colours: out, usd: Math.round(out.reduce((s, x) => s + x.usd, 0) * 100) / 100 }
}

export async function getFamily(db, code) {
  const f = must(await db.from('listing_families').select('*').eq('family_code', code).maybeSingle(), 'family')
  if (!f) throw fail(404, `No family ${code}`)
  const members = must(await db.from('listing_family_members').select('*').eq('family_code', code), 'family members')
  const asins = [...new Set(members.map(m => m.asin))]
  const [parents, cleanup, products, masters] = await Promise.all([
    db.from('listing_family_parents').select('*').eq('family_code', code).then(r => must(r, 'family parents')),
    db.from('listing_cleanup').select('*').eq('family_code', code).order('wave').then(r => must(r, 'clean-up')),
    inChunks(asins, (c) => db.from('listing_products').select(PRODUCT_COLS).in('asin', c), 'listing products'),
    inChunks(asins, (c) => db.from('listing_masters').select('asin, master_sku, product, status, copy, images, variants, attributes').in('asin', c), 'masters'),
  ])
  const lead = masters.find(m => m.asin === f.lead_asin) || null
  const leadFields = must(await db.from('listing_fields').select('field, live, status').eq('asin', f.lead_asin).eq('marketplace', 'UK'), 'listing fields')
  const { fm, target } = await loadMaster(db, code)
  const { copy, source } = fm && Object.values(fm.copy || {}).some(Boolean) ? { copy: { ...fm.copy }, source: 'family' } : copyFrom(lead, leadFields)
  const ukAsins = members.filter(m => m.marketplace === 'UK' && m.role !== 'parent').map(m => m.asin)
  const kw = ukAsins.length ? await inChunks([...ukAsins, '*'], (c) => db.from('listing_keywords').select('asin, search_query, query_volume, asin_impressions, asin_clicks, asin_purchases, is_brand_term, period_from, period_to').eq('marketplace', 'UK').in('asin', c), 'keywords') : []
  const own = kw.filter(k => k.asin !== '*')
  const focus = keywordFocus(own, copy, f.own_keywords, f.keyword_choices)
  const outKeys = new Set(Object.entries(f.keyword_choices || {}).filter(([, v]) => v === 'out').map(([k]) => k))
  const nouns = new Set((`${f.name} ${copy.title || ''}`.toLowerCase().match(NOUNS) || []))
  const have = new Set(focus.map(k => k.search_query.toLowerCase()))
  const suggested = [
    ...focus.filter(k => k.where === 'Missing' && k.query_volume && k.choice === 'auto'),
    ...kw.filter(k => k.asin === '*' && !k.is_brand_term && !have.has(k.search_query.toLowerCase()) && [...nouns].some(n => k.search_query.toLowerCase().includes(n)))
      .map(k => ({ search_query: k.search_query, query_volume: k.query_volume, store_wide: true })),
  ].filter(k => !OTHER_BRAND.test(k.search_query) && !outKeys.has(keywordKey(k.search_query))).sort((a, b) => (b.query_volume || 0) - (a.query_volume || 0)).slice(0, 12)
  const img = leadFields.find(x => x.field === 'Images')
  const ap = leadFields.find(x => x.field === 'A+ content')
  const aplusLive = ap && ap.live && (!Array.isArray(ap.live) || ap.live.length) ? ap.live : null
  const probs = cleanup.filter(c => c.status === 'open')

  // images: the family master's sets once edited there; until then the lead master's MASTER set (else the live UK set)
  // and each colour's own set (the target's colours, else the UK children that are not packs)
  const fmIm = (fm && fm.images) || {}
  const edited = Object.keys(fmIm.master || {}).length || Object.keys(fmIm.colours || {}).length
  const masterSet = edited ? { ...(fmIm.master || {}) } : slotsOf((lead && lead.images && (lead.images.MASTER || lead.images.UK)) || (img && img.live) || [])
  const nameOf = new Map(((fm && fm.colours) || []).map(c => [c.asin, c.name]))
  const kidAsins = target && (target.children || []).length ? target.children : [...new Set(members.filter(m => m.marketplace === 'UK' && m.role === 'child' && !m.is_pack).map(m => m.asin))]
  const kidFields = kidAsins.length ? must(await db.from('listing_fields').select('asin, live').eq('marketplace', 'UK').eq('field', 'Images').in('asin', kidAsins), 'images') : []
  const colourSets = kidAsins.map(a => {
    const k = members.find(m => m.asin === a && m.marketplace === 'UK') || members.find(m => m.asin === a) || { asin: a }
    const mm = masters.find(m => m.asin === a)
    const own = edited ? { ...((fmIm.colours || {})[a] || {}) } : slotsOf((mm && mm.images && (mm.images.MASTER || mm.images.UK)) || (kidFields.find(x => x.asin === a) || {}).live || [])
    return { asin: a, colour: nameOf.get(a) || k.colour || k.sku || a, sku: k.sku, images: own }
  })
  const composed = composeImages(f.slot_map, masterSet, colourSets)
  const images = { slot_map: { ...DEFAULT_SLOT_MAP, ...(f.slot_map || {}) }, master: masterSet, colours: composed, sets: colourSets, edited: !!edited }
  const imagesMissing = composed.reduce((s, c) => s + c.slots.filter(x => x.missing).length, 0)
  // a new family master starts from the lead colour's agreed master, without that colour's own values (Jon 2026-11-30:
  // Baby's shared attributes showed Fresh Green, its EAN and model)
  const attributes = fm ? (fm.attributes || []) : ((lead && Array.isArray(lead.attributes)) ? lead.attributes.filter(a => a && a.name && a.keep !== false && !COLOUR_OWN.has(a.name)).map(a => ({ name: a.name, value: a.value })) : [])
  const scoreInputs = {
    images: composed.length ? Math.min(...composed.map(c => c.slots.filter(x => !x.missing).length)) : (Array.isArray(img && img.live) ? img.live.filter(x => x.slot !== 'SWCH').length : 0),
    aplusLive: !!aplusLive, familyOk: !probs.some(c => c.marketplace === 'UK' && c.fix_kind === 'relink'), attributesOk: attributes.length >= 5,
  }
  const seo = seoScore({ copy, keywords: focus, ...scoreInputs })
  const ukFields = {}
  for (const x of leadFields) if (COPY_FIELDS[x.field] && typeof x.live === 'string') ukFields[COPY_FIELDS[x.field]] = x.live
  const gaps = target ? gapMap({ target, master: { copy, colours: (fm && fm.colours) || [], attributes, images_missing: imagesMissing }, members, parents, products, ukFields, aplusLive: !!aplusLive }) : null

  const [aplus, ranks, reviews, evidence, rankHistory] = await Promise.all([
    db.from('listing_aplus').select('asin, status, brief, modules, house, imported, updated_at').eq('asin', f.lead_asin).maybeSingle().then(r => must(r, 'A+')),
    inChunks(asins, (c) => db.from('listing_categories').select('marketplace, asin, node, title, sales_rank, read_on').in('asin', c), 'ranks'),
    inChunks(asins, (c) => db.from('listing_reviews_daily').select('*').in('asin', c).gte('date', new Date(Date.now() - 35 * 864e5).toISOString().slice(0, 10)).order('date', { ascending: false }), 'reviews'),
    inChunks(asins, (c) => db.from('listing_evidence').select('*').in('asin', c).order('taken_at', { ascending: false }).limit(200), 'evidence'),
    // rank per day (migration 47), same 35 days as the reviews
    inChunks(asins, (c) => db.from('listing_rank_daily').select('marketplace, asin, node, date, title, sales_rank').in('asin', c).gte('date', new Date(Date.now() - 35 * 864e5).toISOString().slice(0, 10)).order('date', { ascending: false }).order('node'), 'rank history'),
  ])
  // stage 3: each store against the target structure (migration 48 parent edits + parent-link edits)
  const structEdits = target ? await inChunks(asins, (c) => db.from('listing_edits').select('asin, marketplace, kind, name, value, status, hq_note, approval_task_id, proposal_id, submitted_at').in('asin', c).in('kind', ['parent', 'attribute']).neq('status', 'withdrawn'), 'structure edits') : []
  const structure = structurePlan({ target, members, products, edits: structEdits.filter(e => e.kind === 'parent' || e.name === 'child_parent_sku_relationship'), stores: STORES })
  const shots = await signShots(db, [...evidence.map(e => e.screenshot_key), ...reviews.map(r => r.screenshot_key)])
  for (const e of evidence) e.screenshot_url = shots[e.screenshot_key] || null
  for (const r of reviews) r.screenshot_url = shots[r.screenshot_key] || null
  const pmap = new Map(products.map(p => [`${p.asin}|${p.marketplace}`, p]))
  return {
    family: f,
    members: members.map(m => ({ ...m, product: (pmap.get(`${m.asin}|${m.marketplace}`) || {}).product || null, listing_status: (pmap.get(`${m.asin}|${m.marketplace}`) || {}).listing_status || null })),
    parents, cleanup,
    master: lead ? {
      asin: lead.asin, master_sku: lead.master_sku, status: lead.status, languages: Object.keys(lead.variants || {}),
      attributes: attrSummary(lead.attributes),
      translations: Object.entries(lead.variants || {}).map(([locale, v]) => ({ locale, status: (v && v.status) || 'draft', reviewed_by: (v && (v.reviewed_by || v.language_reviewed_by)) || null, copy: { title: v && v.copy && v.copy.title, bullet_1: v && v.copy && v.copy.bullet_1, search_terms: v && v.copy && v.copy.search_terms } })),
    } : null,
    copy, copy_source: source,
    family_master: fm ? { status: fm.status, approvals: fm.approvals || {}, colours: fm.colours || [], attributes, updated_by: fm.updated_by, updated_at: fm.updated_at } : null,
    // shown on the Approve bar before the click: what approving will spend on translations
    translate_estimate: await translatePlan(db, fm && (fm.colours || []).length ? fm.colours.map(c => c.asin) : (target && (target.children || []).length ? target.children : [...new Set(members.filter(m => m.role !== 'parent').map(m => m.asin))])).then(p => p.usd).catch(() => null),
    // each colour's translations: started, spent, the agent's last word, and what blocks it (no master pictures)
    translation: await translationStatus(db, fm && (fm.colours || []).length ? fm.colours.map(c => c.asin) : [...new Set(members.filter(m => m.role !== 'parent').map(m => m.asin))]).catch(() => []),
    target, gaps, score_inputs: scoreInputs, standard_colours: STANDARD_COLOURS, attributes,
    keywords: { focus: focus.filter(k => k.choice !== 'out').slice(0, 60), removed: focus.filter(k => k.choice === 'out'), suggested, period_from: own[0] && own[0].period_from, period_to: own[0] && own[0].period_to, basis: own.length ? 'family' : kw.length ? 'store' : 'none' },
    seo, images, aplus: { draft: aplus || null, live: aplusLive }, ranks, rank_history: rankHistory, reviews, evidence, structure, products_all: products,
  }
}

// A short, readable list of the master's shared attributes (Amazon's JSON shape: name -> [{ value | ... }]).
const ATTR_SKIP = /item_name|bullet_point|product_description|generic_keyword|identifier|merchant|image|offer|fulfillment|list_price|purchasable|child_parent|parentage|variation_theme|gpsr|compliance|dsa_|skip_offer/
function attrValue(v) {
  if (v == null) return null
  if (typeof v !== 'object') return String(v)
  if (Array.isArray(v)) return v.map(attrValue).filter(Boolean).join(', ')
  if ('value' in v) return attrValue(v.value) + (v.unit ? ` ${String(v.unit).replace(/_/g, ' ')}` : '')
  const first = Object.values(v).map(attrValue).find(Boolean)
  return first || null
}
// Masters store attributes as [{ name, value, keep }]; older rows may hold Amazon's object shape.
function attrSummary(attrs) {
  if (!attrs || typeof attrs !== 'object') return []
  const pairs = Array.isArray(attrs) ? attrs.filter(a => a && a.name && a.keep !== false).map(a => [a.name, a.value]) : Object.entries(attrs)
  const nice = (v) => (v === 'true' ? 'Yes' : v === 'false' ? 'No' : v)
  return pairs.filter(([k]) => !ATTR_SKIP.test(k) && !/^(color|colour|batteries_required|externally_assigned)/.test(k))
    .map(([k, v]) => [k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()), nice(attrValue(v))])
    .filter(([, v]) => v && v.length <= 80).slice(0, 12)
}

/** Every child ASIN in the four review stores: best rank, stars, reviews, change on a week, status and alerts. */
const REVIEW_STORES = ['UK', 'DE', 'FR', 'US']
export async function listRankAll(db) {
  const since = new Date(Date.now() - 35 * 864e5).toISOString().slice(0, 10)
  const [members, fams, ranks, reviews] = await Promise.all([
    all(() => db.from('listing_family_members').select('family_code, asin, marketplace, sku, colour, role, is_pack').in('marketplace', REVIEW_STORES).neq('role', 'parent'), 'family members'),
    db.from('listing_families').select('family_code, name').then(r => must(r, 'families')),
    all(() => db.from('listing_categories').select('marketplace, asin, title, sales_rank, read_on').in('marketplace', REVIEW_STORES), 'ranks'),
    all(() => db.from('listing_reviews_daily').select('asin, marketplace, date, rating, reviews, status, screenshot_key').in('marketplace', REVIEW_STORES).gte('date', since).order('date', { ascending: false }), 'reviews'),
  ])
  const name = new Map(fams.map(f => [f.family_code, f.name]))
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)
  const rows = members.map(m => {
    const rv = reviews.filter(r => r.asin === m.asin && r.marketplace === m.marketplace)
    const ok = rv.filter(r => r.reviews != null)
    const now = rv[0] || null
    const prev = ok[1] || null
    const week = ok.find(r => r.date <= weekAgo) || null
    const best = ranks.filter(r => r.asin === m.asin && r.marketplace === m.marketplace && r.sales_rank).sort((a, b) => a.sales_rank - b.sales_rank)[0] || null
    return {
      family_code: m.family_code, family: name.get(m.family_code) || m.family_code, asin: m.asin, marketplace: m.marketplace, sku: m.sku, colour: m.colour, is_pack: m.is_pack,
      rank: best ? { sales_rank: best.sales_rank, title: best.title, read_on: best.read_on } : null,
      rating: ok[0] ? ok[0].rating : null, reviews: ok[0] ? ok[0].reviews : null, date: now ? now.date : null, status: now ? now.status : null,
      week_change: ok[0] && week ? ok[0].reviews - week.reviews : null,
      alerts: [
        ok[0] && prev && ok[0].reviews < prev.reviews ? `Reviews fell ${prev.reviews} → ${ok[0].reviews}` : null,
        ok[0] && week && ok[0].rating != null && week.rating != null && week.rating - ok[0].rating >= 0.1 ? `Stars fell ${week.rating} → ${ok[0].rating}` : null,
      ].filter(Boolean),
      screenshot_key: now ? now.screenshot_key : null,
    }
  })
  // A colour whose count differs from the rest of its family in the same store: the first sign of a split.
  for (const r of rows) {
    if (r.reviews == null || r.is_pack) continue
    const sibs = rows.filter(x => x.family_code === r.family_code && x.marketplace === r.marketplace && x !== r && x.reviews != null && !x.is_pack)
    if (sibs.length && sibs.every(x => x.reviews !== r.reviews) && sibs.some(x => x.reviews > r.reviews)) r.alerts.push('Fewer reviews than its family: split?')
  }
  const shots = await signShots(db, rows.map(r => r.screenshot_key))
  for (const r of rows) r.screenshot_url = shots[r.screenshot_key] || null
  rows.sort((a, b) => REVIEW_STORES.indexOf(a.marketplace) - REVIEW_STORES.indexOf(b.marketplace) || a.family.localeCompare(b.family) || String(a.colour || a.sku).localeCompare(String(b.colour || b.sku)))
  return { rows, stores: REVIEW_STORES, families: fams.filter(f => rows.some(r => r.family_code === f.family_code)), latest: reviews[0] ? reviews[0].date : null }
}

/** Every evidence snapshot, newest first, filtered; screenshots as short-lived links. */
export async function listEvidenceAll(db, { store, asin, reason, from, to } = {}) {
  let qy = db.from('listing_evidence').select('*').order('taken_at', { ascending: false }).limit(400)
  if (store) qy = qy.eq('marketplace', store)
  if (asin) qy = qy.eq('asin', String(asin).toUpperCase())
  if (reason) qy = qy.eq('reason', reason)
  if (from) qy = qy.gte('taken_at', from)
  if (to) qy = qy.lte('taken_at', `${to}T23:59:59Z`)
  const [rows, members, fams] = await Promise.all([
    qy.then(r => must(r, 'evidence')),
    all(() => db.from('listing_family_members').select('family_code, asin, marketplace, colour').neq('role', 'parent'), 'family members'),
    db.from('listing_families').select('family_code, name').then(r => must(r, 'families')),
  ])
  const name = new Map(fams.map(f => [f.family_code, f.name]))
  const mem = new Map(members.map(m => [`${m.asin}|${m.marketplace}`, m]))
  const shots = await signShots(db, rows.map(r => r.screenshot_key), 6 * 3600)
  return {
    rows: rows.map(r => { const m = mem.get(`${r.asin}|${r.marketplace}`); return { ...r, family: m ? name.get(m.family_code) || m.family_code : null, colour: m ? m.colour : null, screenshot_url: shots[r.screenshot_key] || null } }),
  }
}

const ACTORS = ['Jon', 'Laura']
/** Small edits from the family page. */
export async function familyOp(db, user, body = {}) {
  const op = String(body.op || '')
  if (op === 'sync') return syncFamilies(db, user.name)
  const code = String(body.family_code || '')
  const f = must(await db.from('listing_families').select('*').eq('family_code', code).maybeSingle(), 'family')
  if (!f) throw fail(404, `No family ${code}`)
  const at = new Date().toISOString()
  const save = async (patch) => { must(await db.from('listing_families').update({ ...patch, updated_at: at }).eq('family_code', code), 'family'); return { ok: true } }
  if (op === 'slot') {
    if (!SLOTS.includes(body.slot) || !['master', 'colour'].includes(body.from)) throw fail(400, 'slot must be MAIN or PT01–PT06 and from master or colour')
    return save({ slot_map: { ...(f.slot_map || {}), [body.slot]: body.from } })
  }
  if (op === 'keyword_bulk') {
    // Several searches at once (Jon, 23 Nov 2026: multi-select). items: [{ query, choice }], choice one of
    // focus | watch | out | auto, or add (becomes one of your own keywords) / remove (drops one of your own).
    const items = Array.isArray(body.items) ? body.items.slice(0, 300) : []
    if (!items.length) throw fail(400, 'Tick at least one keyword')
    if (items.some(it => ![...KEYWORD_CHOICES, 'auto', 'add', 'remove'].includes(it && it.choice))) throw fail(400, 'choice must be focus, watch, out, auto, add or remove')
    const { choices, own } = keywordBulk(f.keyword_choices, f.own_keywords, items)
    if (own.length > 50) throw fail(400, 'Up to 50 own keywords per family')
    return save({ keyword_choices: choices, own_keywords: own })
  }
  if (op === 'keyword_choice') {
    const q = String(body.query || '').replace(/\s+/g, ' ').trim().slice(0, 120)
    if (!q) throw fail(400, 'Which keyword?')
    if (body.choice !== 'auto' && !KEYWORD_CHOICES.includes(body.choice)) throw fail(400, 'choice must be focus, watch, out or auto')
    const choices = { ...(f.keyword_choices || {}) }
    if (body.choice === 'auto') delete choices[keywordKey(q)]; else choices[keywordKey(q)] = body.choice
    const patch = { keyword_choices: choices }
    if (body.choice === 'out') patch.own_keywords = (f.own_keywords || []).filter(x => x.toLowerCase() !== q.toLowerCase())
    return save(patch)
  }
  if (op === 'keyword_add' || op === 'keyword_remove') {
    const q = String(body.query || '').replace(/\s+/g, ' ').trim().slice(0, 120)
    if (!q) throw fail(400, 'Type a keyword')
    const list = (f.own_keywords || []).filter(x => x.toLowerCase() !== q.toLowerCase())
    if (op === 'keyword_add') { if (list.length >= 50) throw fail(400, 'Up to 50 own keywords per family'); list.push(q) }
    return save({ own_keywords: list })
  }
  if (['master_save', 'master_approve', 'image_set', 'target_pack'].includes(op)) return masterOp(db, user, code, body)
  if (op === 'master_apply') { const { applyToColours } = await import('./familyMaster'); return applyToColours(db, user, code, await getFamily(db, code)) }
  if (op === 'translate_start') {
    // the listing agent on each colour: copy (with Brand Analytics keywords), pictures with words and the A+ page per language
    const { target } = await loadMaster(db, code)
    if (!target) throw fail(404, 'No target structure for this family')
    const budget = Number(body.budget)
    if (!(budget > 0 && budget <= 25)) throw fail(400, 'budget must be between $0.01 and $25')
    const { rolloutOp } = await import('./rollout')
    const each = Math.round((budget / (target.children || []).length) * 100) / 100
    const out = []
    for (const asin of target.children || []) out.push({ asin, ...(await rolloutOp(db, user, { op: 'start', asin, budget: each })) })
    return { ok: true, budget_each: each, started: out }
  }
  if (op === 'rejoin') {
    // after an old parent is deleted (wait 15 min): send every child of this store to its parent again, whatever PM recorded
    const market = String(body.market || '').toUpperCase()
    if (!STORES.includes(market)) throw fail(400, 'market must be a store code')
    const { target } = await loadMaster(db, code)
    if (!target) throw fail(404, 'No target structure for this family')
    // keep_existing families join each store's own parent (familyStructure effectiveParent), not target.parent_sku
    if (target.keep_existing) throw fail(409, 'This family keeps each store\'s existing parent: send the next step (structure_send) instead of rejoin')
    const members = must(await db.from('listing_family_members').select('asin, marketplace').eq('family_code', code).eq('marketplace', market), 'family members')
    const groups = [[target.parent_sku, target.children || []], ...[...new Set((target.moved_out || []).map(m => m.to_family))].map(sku => [sku, target.moved_out.filter(m => m.to_family === sku).map(m => m.asin)])]
    const only = Array.isArray(body.asins) ? body.asins : null
    const now = new Date().toISOString(), who = user.name
    const sent = []
    for (const [parentSku, kids] of groups) for (const asin of kids) {
      if (!members.some(m => m.asin === asin) || (only && !only.includes(asin))) continue
      const held = must(await db.from('listing_edits').select('id, status').eq('asin', asin).eq('marketplace', market).eq('kind', 'attribute').eq('name', 'child_parent_sku_relationship').maybeSingle(), 'listing edit')
      if (held && ['submitted', 'in_approval'].includes(held.status)) continue
      const row = { asin, marketplace: market, kind: 'attribute', name: 'child_parent_sku_relationship', value: parentSku, status: 'submitted', source: 'family', submitted_by: who, submitted_at: now, updated_by: who, approval_task_id: null, proposal_id: null, hq_note: null, hq_at: null, note: 'Re-join after the old parent was deleted' }
      if (held) must(await db.from('listing_edits').update(row).eq('id', held.id), 'listing edit')
      else must(await db.from('listing_edits').insert({ ...row, created_by: who }), 'listing edit')
      sent.push({ asin, parent: parentSku })
    }
    return { ok: true, market, sent }
  }
  if (op === 'english_listing') {
    // stores whose Amazon listing language is English: the colours send the English master there (lib/pm/masterSend.js)
    const markets = (Array.isArray(body.markets) ? body.markets : []).map(m => String(m).toUpperCase()).filter(m => STORES.includes(m))
    const { target } = await loadMaster(db, code)
    if (!target) throw fail(404, 'No target structure for this family')
    const only = Array.isArray(body.asins) ? body.asins.map(a => String(a).toUpperCase()) : null
    for (const asin of (target.children || []).filter(a => !only || only.includes(a))) {
      const m = must(await db.from('listing_masters').select('rollout').eq('asin', asin).maybeSingle(), 'listing master')
      if (!m) continue
      must(await db.from('listing_masters').update({ rollout: { ...(m.rollout || {}), english_listing: markets } }).eq('asin', asin), 'listing master')
    }
    return { ok: true, english_listing: markets, asins: only }
  }
  if (op === 'english_listing_set') {
    // one colour, one store: English copy on or off there
    const asin = String(body.asin || '').toUpperCase(), market = String(body.market || '').toUpperCase()
    const m = must(await db.from('listing_masters').select('rollout').eq('asin', asin).maybeSingle(), 'listing master')
    if (!m) throw fail(404, 'No master for that colour')
    const list = new Set(((m.rollout || {}).english_listing) || [])
    if (body.on) list.add(market); else list.delete(market)
    must(await db.from('listing_masters').update({ rollout: { ...(m.rollout || {}), english_listing: [...list] } }).eq('asin', asin), 'listing master')
    return { ok: true, asin, english_listing: [...list] }
  }
  if (op === 'withdraw_submitted') {
    // take back edits sent to HQ that HQ has not checked yet (status submitted), for one colour in one store
    const asin = String(body.asin || '').toUpperCase(), market = String(body.market || '').toUpperCase()
    const rows = must(await db.from('listing_edits').update({ status: 'withdrawn', updated_by: user.name }).eq('asin', asin).eq('marketplace', market).eq('status', 'submitted').select('id'), 'listing edits')
    return { ok: true, withdrawn: rows.length }
  }
  if (op === 'gone') {
    // one listing deleted in Seller Central (checked by a person): marked gone so families drop it; the HQ watch
    // overwrites the status if Amazon ever reports the listing again
    const asin = String(body.asin || '').toUpperCase(), market = String(body.market || '').toUpperCase()
    const members = must(await db.from('listing_family_members').select('asin, marketplace').eq('family_code', code), 'family members')
    if (!members.some(m => m.asin === asin && m.marketplace === market)) throw fail(400, 'That listing is not in this family in that store')
    must(await db.from('listing_products').update({ listing_status: `${GONE} (${user.name || 'unknown'}, ${at.slice(0, 10)})` }).eq('asin', asin).eq('marketplace', market), 'listing product')
    return { ok: true, asin, market, sync: await syncFamilies(db, user.name) }
  }
  if (op === 'store_edit') {
    // one attribute on one colour in one store (e.g. CA manufacturer_contact_information), saved and sent to HQ like a hand edit
    const { saveListingEdit, submitListingEdits } = await import('./hq')
    const members = must(await db.from('listing_family_members').select('asin, marketplace').eq('family_code', code), 'family members')
    const asin = String(body.asin || '').toUpperCase(), market = String(body.market || '').toUpperCase()
    if (!members.some(m => m.asin === asin && m.marketplace === market)) throw fail(400, 'That colour is not sold in that store in this family')
    const saved = await saveListingEdit(db, user, { asin, marketplace: market, kind: 'attribute', name: String(body.name || ''), value: String(body.value ?? ''), live: body.live ?? null })
    // A colour that is word for word the store's approved translation carries that translation's language review
    // (Baby Cutlery 2026-11-25: Amazon had no colour on NL/BE/PL/ES although PM's copy did, so the content send skipped it).
    if (saved && saved.name === 'color') {
      const m = must(await db.from('listing_masters').select('variants').eq('asin', asin).maybeSingle(), 'listing master')
      const v = ((m && m.variants) || {})[market]
      const a = v && v.status === 'approved' ? v.attributes : null
      const colour = Array.isArray(a) ? ((a.find(x => x.name === 'color') || {}).value) : (a && (a.color || a.color_name))
      const reviewer = v && (v.reviewed_by || v.language_reviewed_by || v.approved_by)
      if (colour && reviewer && String(colour).trim() === saved.value.trim()) must(await db.from('listing_edits').update({ language_reviewed_by: reviewer }).eq('id', saved.id), 'listing edit')
      // doddl's own colour names are brand names kept in English in every store (Fresh Green, Dusky Rose, …): the person
      // sending one reviews it (grouping before content, Jon 26 Nov 2026)
      else if (body.reviewed && BRAND_COLOURS.has(saved.value.trim())) must(await db.from('listing_edits').update({ language_reviewed_by: user.name || 'unknown' }).eq('id', saved.id), 'listing edit')
    }
    return submitListingEdits(db, user, { action: 'submit', asin, marketplace: market })
  }
  if (op === 'aplus_send') {
    // the family's approved A+ page (kept on the lead colour, sent to every colour) to every store that sells it
    const { aplusOp } = await import('./aplus')
    const members = must(await db.from('listing_family_members').select('marketplace').eq('family_code', code), 'family members')
    const markets = STORES.filter(m => members.some(x => x.marketplace === m))
    return aplusOp(db, user, { op: 'send', asin: f.lead_asin, markets })
  }
  if (op === 'cards' || op === 'cards_approve') {
    const { familyCards, approveCards } = await import('./familyApprovals')
    const members = must(await db.from('listing_family_members').select('asin').eq('family_code', code), 'family members')
    const asins = [...new Set(members.map(m => m.asin))]
    if (op === 'cards') return { cards: await familyCards(db, asins) }
    return approveCards(db, user, asins, Array.isArray(body.ids) ? body.ids : null)
  }
  if (op === 'translate_resume') {
    // carry on the listing agent on each colour: English pictures in every store (no picture translation), extra budget
    const { target } = await loadMaster(db, code)
    if (!target) throw fail(404, 'No target structure for this family')
    const extra = Number(body.extra)
    if (!(extra > 0 && extra <= 10)) throw fail(400, 'extra must be between $0.01 and $10')
    const each = Math.round((extra / (target.children || []).length) * 100) / 100
    const out = []
    for (const asin of target.children || []) {
      const m = must(await db.from('listing_masters').select('rollout').eq('asin', asin).maybeSingle(), 'listing master')
      if (!m || !m.rollout) { out.push({ asin, skipped: 'not started' }); continue }
      const spent = Number(m.rollout.spent_usd || 0)
      const r = { ...m.rollout, english_images: body.english_images !== false, paused: false, budget_usd: Math.round((spent + each) * 100) / 100, last_note: `Carrying on (${user.name}): English pictures in every store, budget +${each}` }
      must(await db.from('listing_masters').update({ rollout: r }).eq('asin', asin), 'listing master')
      out.push({ asin, budget: r.budget_usd, spent })
    }
    return { ok: true, resumed: out }
  }
  if (op === 'content_send') {
    // the colours' approved per-ASIN masters (Apply to the colours) to one store, through the normal send path
    const market = String(body.market || '').toUpperCase()
    if (!STORES.includes(market)) throw fail(400, 'market must be a store code')
    const { target } = await loadMaster(db, code)
    if (!target) throw fail(404, 'No target structure for this family')
    const { sendMaster } = await import('./masterSend')
    const out = []
    for (const asin of target.children || []) {
      try { const r = await sendMaster(db, user, { asin, markets: [market] }); out.push({ asin, sent: r.sent, markets: r.markets }) } catch (e) { out.push({ asin, error: e.message }) }
    }
    return { ok: true, market, results: out }
  }
  if (op === 'structure_send') {
    const market = String(body.market || '').toUpperCase()
    if (!STORES.includes(market)) throw fail(400, 'market must be a store code')
    const { fm: fmRow, target: tRow } = await loadMaster(db, code)
    // keep_existing families group before content (migration 50): their parents take a colour's live title, no master needed
    if (!(tRow && tRow.keep_existing) && (!fmRow || fmRow.status !== 'approved')) throw fail(409, 'Approve the family master first')
    return structureSend(db, user, code, market, await getFamily(db, code))
  }
  if (op === 'write_seo') {
    // one draft from the weighted words; nothing saved
    const d = await getFamily(db, code)
    // product facts: the lead colour's master (the agreed attribute set, Jon 2026-11-30) first, then any family master value
    // a pack family borrows its single-item family's keywords for search terms and, when its own lead has no agreed
    // master, that family's product facts (ages, material, care); the copy still says Twin Pack from the pack's name
    const { baseFamilyCode, mergeKeywords } = await import('./familyMaster')
    const baseCode = baseFamilyCode(code)
    const base = baseCode !== code && must(await db.from('listing_families').select('family_code, lead_asin').eq('family_code', baseCode).maybeSingle(), 'family') ? await getFamily(db, baseCode) : null
    const PER = new Set(['color', 'color_name', 'model_name', 'model_number', 'part_number', 'externally_assigned_product_identifier', 'merchant_suggested_asin'])
    // borrowed from the single item: never its counts, weights or sizes (a twin pack has two bowls)
    const SINGLE = new Set(['number_of_items', 'item_package_quantity', 'unit_count', 'item_weight', 'item_package_weight', 'item_package_dimensions', 'item_dimensions', 'item_length_width_height', 'item_display_dimensions'])
    const agreed = async (asin) => (((asin && must(await db.from('listing_masters').select('attributes').eq('asin', asin).maybeSingle(), 'listing master')) || {}).attributes || []).filter(a => a && a.keep !== false && a.name !== '__probe__' && !PER.has(a.name))
    let leadAttrs = await agreed(f.lead_asin)
    if (base && !leadAttrs.some(a => a.name === 'age_range_description')) leadAttrs = [...leadAttrs, ...(await agreed(base.lead_asin || (base.family && base.family.lead_asin))).filter(a => !SINGLE.has(a.name) && !leadAttrs.some(o => o.name === a.name))]
    const have = new Set(leadAttrs.map(a => a.name))
    const attributes = [...leadAttrs, ...(((d.family_master && d.family_master.attributes) || []).filter(a => a && !have.has(a.name)))]
    return writeSeoCopy({ name: f.name, copy: d.copy, attributes, colours: (d.family_master && d.family_master.colours) || [], keywords: d.keywords.focus, searchKeywords: base ? mergeKeywords(d.keywords.focus, base.keywords.focus) : null, scoreInputs: d.score_inputs })
  }
  if (op === 'retranslate') {
    // the colours' store translations are of old English copy: set them aside so the listing agent makes them again
    const { fm } = await loadMaster(db, code)
    const asins = ((fm && fm.colours) || []).map(c => c.asin)
    const out = []
    for (const asin of asins) {
      const m = must(await db.from('listing_masters').select('variants, rollout').eq('asin', asin).maybeSingle(), 'listing master')
      if (!m || !Object.keys(m.variants || {}).length) { out.push({ asin, cleared: 0 }); continue }
      must(await db.from('listing_masters').update({ variants: {}, rollout: { ...(m.rollout || {}), reviews: englishReviews(m.rollout), replaced_variants: { at, by: user.name, variants: m.variants } } }).eq('asin', asin), 'listing master')
      out.push({ asin, cleared: Object.keys(m.variants).length })
    }
    return { ok: true, colours: out }
  }
  if (op === 'approve' || op === 'unapprove') {
    // One click (Jon 2026-11-30: "When I click approve, it should just approve"): Jon's approval needs no second name;
    // the approved family master is written straight into every colour's master. Unapprove takes it back to draft.
    const who = ACTORS.find(a => String(user.name || '').toLowerCase().startsWith(a.toLowerCase()))
    if (!who) throw fail(403, 'Only Jon and Laura approve a family master')
    let { fm } = await loadMaster(db, code)
    if (!fm && op === 'unapprove') return save({ signoff: {} })
    // a family without a family master yet (plate, Mealtime Kit, knife, …): start one from what the page shows (the
    // lead colour's copy, the shared attributes, each colour's own colour name), so Approve works the same everywhere
    if (!fm) fm = await startFamilyMaster(db, user, code)
    else if (!(fm.colours || []).length) {
      // a family master with no colours listed (bowl twin packs): take the family's colours, each with its own name
      const d = await getFamily(db, code)
      const asins = familyColourAsins(d)
      const ms = asins.length ? must(await db.from('listing_masters').select('asin, attributes').in('asin', asins), 'listing masters') : []
      const colours = ms.map(m => { const a = (m.attributes || []).find(x => x && x.name === 'color' && x.keep !== false); return { asin: m.asin, name: a && typeof a.value === 'string' ? a.value.trim().slice(0, 40) : '' } })
      if (colours.length) must(await db.from('listing_family_master').update({ colours }).eq('family_code', code), 'family master')
    }
    if (op === 'unapprove') {
      must(await db.from('listing_family_master').update({ approvals: {}, status: 'draft', updated_by: user.name, updated_at: at }).eq('family_code', code), 'family master')
      must(await db.from('listing_families').update({ signoff: {}, updated_at: at }).eq('family_code', code), 'family')
      return { ok: true, status: 'draft' }
    }
    const r = await masterOp(db, user, code, { op: 'master_approve', solo: who === 'Jon' })
    if (r.status !== 'approved') return r
    const { applyToColours } = await import('./familyMaster')
    let applied
    try { applied = await applyToColours(db, user, code, await getFamily(db, code)) } catch (e) { return { ...r, applied: [], note: e.message } }
    // ...and starts the listing agent on every colour (Jon 2026-11-30: "the approval should give you the starting process
    // to translation copy & images & A+ content. Then it should be pushed to approval for me to sign off"). The agent
    // makes each store's copy, pictures and A+ (cron every 10 minutes), then raises one review card per store; approving
    // that card sends the store to Doddl HQ. The cost was shown on the Approve bar before the click.
    const { rolloutOp } = await import('./rollout')
    const plan = await translatePlan(db, (applied.applied || []).filter(a => !a.skipped).map(a => a.asin))
    const started = []
    for (const c of plan.colours) {
      // the rollout budget is a running total (spent so far + this round), so a colour translated before keeps going
      const prev = must(await db.from('listing_masters').select('rollout').eq('asin', c.asin).maybeSingle(), 'listing master')
      const spent = Number(((prev && prev.rollout) || {}).spent_usd || 0)
      try { await rolloutOp(db, user, { op: 'start', asin: c.asin, budget: Math.min(25, Math.round((spent + Math.max(1, c.budget)) * 100) / 100) }); started.push({ asin: c.asin, usd: c.usd, markets: c.markets }) } catch (e) { started.push({ asin: c.asin, error: e.message }) }
    }
    // English stores go live straight from the approved master (Jon 2026-11-30: "all English language SKUs can go live");
    // other stores wait for the translation review card
    const { sendMaster, ENGLISH } = await import('./masterSend')
    const english = []
    for (const a of (applied.applied || []).filter(x => !x.skipped)) {
      const sold = must(await db.from('listing_products').select('marketplace').eq('asin', a.asin), 'listings').map(p => p.marketplace).filter(m => ENGLISH.includes(m))
      if (!sold.length) continue
      try { const s = await sendMaster(db, user, { asin: a.asin, markets: [...new Set(sold)] }); english.push({ asin: a.asin, markets: s.markets || sold, sent: s.sent }) } catch (e) { english.push({ asin: a.asin, error: e.message }) }
    }
    return { ...r, ...applied, translation: { started, usd: plan.usd }, english }
  }
  if (op === 'signoff' && (await loadMaster(db, code)).fm) return masterOp(db, user, code, { ...body, op: 'master_approve' })
  if (op === 'signoff') {
    const who = ACTORS.find(a => String(user.name || '').toLowerCase().startsWith(a.toLowerCase()))
    if (!who) throw fail(403, 'Only Jon and Laura sign off a family master')
    return save({ signoff: { ...(f.signoff || {}), [who]: body.undo ? null : at } })
  }
  if (op === 'cleanup') {
    const status = String(body.status || '')
    if (!['open', 'agreed', 'in_progress', 'fixed', 'wont_fix'].includes(status)) throw fail(400, 'status must be open, agreed, in_progress, fixed or wont_fix')
    must(await db.from('listing_cleanup').update({ status, note: body.note == null ? undefined : String(body.note).slice(0, 500), updated_at: at, updated_by: user.name }).eq('family_code', code).eq('marketplace', String(body.marketplace || '')).eq('problem_key', String(body.problem_key || '')), 'clean-up')
    return { ok: true }
  }
  throw fail(400, 'op must be sync, slot, keyword_add, keyword_remove, keyword_choice, keyword_bulk, master_save, master_approve, image_set, target_pack, write_seo, signoff or cleanup')
}

/** The clean-up list across every family. */
export async function listCleanup(db) {
  const [rows, fams] = await Promise.all([all(() => db.from('listing_cleanup').select('*').order('wave').order('family_code'), 'clean-up'), db.from('listing_families').select('family_code, name').then(r => must(r, 'families'))])
  const name = new Map(fams.map(f => [f.family_code, f.name]))
  return { items: rows.map(r => ({ ...r, family: name.get(r.family_code) || r.family_code })) }
}
export { covers }
