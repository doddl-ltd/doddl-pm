// The listing agent (cron /api/cron/listing-agent, every 10 minutes). Jon 2026-11-16: "Master images should defined, then
// the agent should pull to the UK, US, CA for english, and then the agent should take the images and create translated
// versions for each other market"; "local keywords should be found by the agent using the brand analytics tool".
// For every APPROVED master whose rollout a person started (rollout panel, with a budget), in each non-English store
// where doddl sells the product, it makes what is missing, cheapest first:
//   1. the listing translation with local keywords from Brand Analytics (masterSend.translateVariant)
//   2. each master image (main left out) translated and repainted on the server (imageTranslate.agentTranslateImage)
//   3. the A+ page translation, once the A+ page is approved (aplus 'translate'; a house-design page is drawn again in
//      the store's language, aplus 'house_translate')
//   4. once a store has everything made, one review card for Jon and Laura (lib/pm/contentReview.js); approving it
//      approves the pieces and pushes the store to Doddl HQ. English stores get their card too, once the A+ page (if
//      any) is approved.
// English stores need nothing made: they take the master as it is. Everything the agent makes waits for a person's
// approval; pushing to Amazon is a person's click; nothing here writes to Amazon. It stops at the rollout's budget,
// gives up on one item after 3 failures (and says so), and leaves a minute of the run spare.
import { approvalError as fail } from './approvals'
import { ENGLISH, LANGUAGE, masterImages, translateVariant, sendMaster } from './masterSend'
import { agentTranslateImage } from './imageTranslate'
import { aplusOp } from './aplus'
import { PER_IMAGE_USD, PER_TRANSLATION_USD, getRollout } from './rollout'
import { storeReady, submitStoreReview } from './contentReview'
import { siblingWithVariant, shareVariant, sharedImage, inheritApproval } from './translationShare'

function must(r, what) { if (r.error) throw fail(500, `${what}: ${r.error.message}`); return r.data }
const AGENT = { name: 'Doddl HQ listing agent' }
const MAX_FAILS = 3

/** What is still to make for one master, in order. Pure. */
// shared: picture translations of the same pictures on any colour; siblings: other masters (their store translations).
// A translation a sister colour already has is reused at no cost (translationShare.js).
export function agentQueue({ master, sold, translations = [], shared = [], siblings = [], aplus = null, fails = {} }) {
  const out = []
  const langs = sold.filter(mk => LANGUAGE[mk])
  const imgs = masterImages(master).slice(1).filter(x => x && x.url)
  for (const mk of langs) if (!(master.variants || {})[mk]) {
    const sib = siblingWithVariant(master, siblings, mk)
    out.push(sib ? { kind: 'copy_share', market: mk, key: `copy:${mk}`, cost: 0, from: sib } : { kind: 'copy', market: mk, key: `copy:${mk}`, cost: PER_TRANSLATION_USD })
  }
  for (const mk of langs) {
    imgs.forEach((x, k) => {
      const t = translations.find(r => r.locale === mk && r.source_url === x.url)
      if (!t || ['read', 'over_photo'].includes(t.status)) {
        const slot = `PT${String(k + 1).padStart(2, '0')}`
        const s = sharedImage(shared, master.asin, mk, x.url)
        out.push(s ? { kind: 'image_share', market: mk, url: x.url, slot, key: `image:${mk}:${x.url}`, cost: 0, from: s } : { kind: 'image', market: mk, url: x.url, slot, key: `image:${mk}:${x.url}`, cost: t ? 0.01 : PER_IMAGE_USD })
      }
    })
  }
  if (aplus && aplus.status === 'approved') for (const mk of langs) if (!(aplus.variants || {})[mk]) out.push({ kind: 'aplus', market: mk, key: `aplus:${mk}`, cost: PER_TRANSLATION_USD })
  return out.filter(x => (fails[x.key] || 0) < MAX_FAILS)
}

export async function runListingAgent(db, { deadline = Date.now() + 240_000, claude, paint } = {}) {
  const masters = must(await db.from('listing_masters').select('*').eq('status', 'approved').not('rollout', 'is', null), 'listing masters')
  const active = masters.filter(m => m.rollout && m.rollout.started_at && !m.rollout.paused)
  const report = { masters: active.length, made: 0, spent: 0, stopped: null, items: [] }
  for (const m of active) {
    const r = { ...m.rollout, fails: { ...((m.rollout && m.rollout.fails) || {}) } }
    const urls = masterImages(m).slice(1).filter(x => x && x.url).map(x => x.url)
    // read fresh for each master: a sister colour earlier in this run may have just made what this one needs
    const [products, trans, aplus, sharedRows, siblings] = await Promise.all([
      db.from('listing_products').select('marketplace').eq('asin', m.asin),
      db.from('image_translations').select('locale, source_url, status').eq('asin', m.asin),
      db.from('listing_aplus').select('*').eq('asin', m.asin).maybeSingle(),
      urls.length ? db.from('image_translations').select('*').in('source_url', urls).neq('asin', m.asin) : Promise.resolve({ data: [] }),
      db.from('listing_masters').select('asin, copy, attributes, variants').eq('status', 'approved').neq('asin', m.asin),
    ])
    const sold = [...new Set(must(products, 'listings').map(p => p.marketplace))]
    // A copy shared from a sister colour that has since been approved carries that approval, and goes out like it.
    try {
      const sis = must(siblings, 'sister colours')
      const fresh = must(await db.from('listing_masters').select('asin, copy, attributes, variants').eq('asin', m.asin).single(), 'listing master')
      const won = Object.keys(fresh.variants || {}).map(k => [k, inheritApproval(fresh, sis.find(s => s.asin === (fresh.variants[k] || {}).shared_from), k)]).filter(([, v]) => v)
      if (won.length) {
        const variants = { ...(fresh.variants || {}), ...Object.fromEntries(won) }
        must(await db.from('listing_masters').update({ variants, updated_by: AGENT.name }).eq('asin', m.asin), 'listing master')
        m.variants = variants
        for (const [market, v] of won) {
          const reviews = { ...((r.reviews) || {}) }
          reviews[market] = { status: 'approved', decided_at: new Date().toISOString(), via: v.approved_via }
          r.reviews = reviews
          await sendMaster(db, { name: v.approved_by || AGENT.name }, { asin: m.asin, markets: [market] })
          report.items.push({ asin: m.asin, kind: 'approval_carried', market, from: v.approved_via, ok: true })
        }
      }
    } catch (e) { r.last_error = `carry approvals: ${String((e && e.message) || e).slice(0, 200)}` }
    const aplusRow = must(aplus, 'A+ page')
    const queue = agentQueue({ master: m, sold, translations: must(trans, 'image translations'), shared: must(sharedRows, 'shared pictures'), siblings: must(siblings, 'sister colours'), aplus: aplusRow, fails: r.fails })
    let note = queue.length ? null : 'Nothing left to make: everything waits for a person or for Amazon'
    for (const item of queue) {
      const spent = Number(r.spent_usd || 0)
      if (spent + item.cost > Number(r.budget_usd || 0)) { note = `Stopped at the budget ($${spent.toFixed(2)} of $${Number(r.budget_usd || 0).toFixed(2)}): raise it to carry on`; break }
      if (Date.now() > deadline - (item.kind === 'image' ? 70_000 : 40_000)) { note = 'Carries on in the next run'; report.stopped = 'time'; break }
      try {
        let cost = 0
        if (item.kind === 'copy_share') {
          const fresh = must(await db.from('listing_masters').select('variants').eq('asin', m.asin).single(), 'listing master')
          const v = shareVariant(item.from, m, item.market)
          if (!v) throw new Error('the sister colour translation could not be reused')
          must(await db.from('listing_masters').update({ variants: { ...(fresh.variants || {}), [item.market]: v }, updated_by: AGENT.name }).eq('asin', m.asin), 'listing master')
        } else if (item.kind === 'image_share') {
          const src = item.from
          must(await db.from('image_translations').upsert({ asin: m.asin, locale: item.market, slot: item.slot, source_url: item.url, status: src.status, layout: src.layout || {}, url: src.url || null, check_result: src.check_result || null, note: `Same picture as ${src.asin}: shared, no cost`, cost_usd: 0, created_by: AGENT.name, decided_by: src.decided_by || null, decided_at: src.decided_at || null, updated_at: new Date().toISOString() }, { onConflict: 'asin,locale,source_url' }), 'image translation')
        } else if (item.kind === 'copy') cost = Number(((await translateVariant(db, AGENT, { asin: m.asin, locale: item.market }, { client: claude })).variants || {})[item.market]?.cost_usd || 0)
        else if (item.kind === 'image') cost = (await agentTranslateImage(db, { asin: m.asin, locale: item.market, url: item.url, slot: item.slot }, { claude, paint })).cost
        else cost = Number(((await aplusOp(db, AGENT, { op: aplusRow && aplusRow.house && aplusRow.house.words ? 'house_translate' : 'translate', asin: m.asin, locale: item.market }, { client: claude })).variants || {})[item.market]?.cost_usd || 0)
        r.spent_usd = Math.round((spent + cost) * 10000) / 10000
        report.made++; report.spent += cost
        report.items.push({ asin: m.asin, ...item, ok: true, cost })
      } catch (e) {
        r.fails[item.key] = (r.fails[item.key] || 0) + 1
        const msg = String((e && e.message) || e).slice(0, 200)
        r.last_error = `${item.kind} ${item.market}: ${msg}${r.fails[item.key] >= MAX_FAILS ? ' (given up after 3 tries)' : ''}`
        report.items.push({ asin: m.asin, ...item, ok: false, error: msg })
        if (e && e.status === 503) { note = msg; break }   // no Anthropic key: nothing else will work either
      }
    }
    // 4. Review cards for the stores that have everything made.
    try {
      const fresh = must(await db.from('listing_masters').select('*').eq('asin', m.asin).single(), 'listing master')
      const reviews = { ...((fresh.rollout && fresh.rollout.reviews) || {}), ...(r.reviews || {}) }
      const page = must(await db.from('listing_aplus').select('*').eq('asin', m.asin).maybeSingle(), 'A+ page')
      {
        const { product } = await getRollout(db, { asin: m.asin })
        const allTrans = must(await db.from('image_translations').select('*').eq('asin', m.asin), 'image translations')
        for (const st of product.markets) {
          // English stores go live from the approved master (Approve sends them): no review card (Jon 2026-11-30)
          if (ENGLISH.includes(st.market)) continue
          const rv = reviews[st.market], v = (fresh.variants || {})[st.market] || {}
          // a store whose translation is already approved gets no second card (Jon 2026-12-02, "no more cards")
          if (v.status === 'approved') continue
          if (rv && rv.status === 'waiting') continue
          // an approval of words since replaced (new English, retranslated) does not cover the new words: they get a card
          if (rv && rv.status === 'approved' && !(v.translated_at && rv.decided_at && v.translated_at > rv.decided_at)) continue
          // a copy of a sister colour's translation waits for her card and carries its approval: no second card
          if (v.shared_from && must(siblings, 'sister colours').some(x => x.asin === v.shared_from)) continue
          if (!storeReady(st) || !(st.pieces.you + st.pieces.approved)) continue
          const t = await submitStoreReview(db, { master: { ...fresh, rollout: { ...fresh.rollout, ...r, reviews: { ...reviews } } }, market: st.market, translations: allTrans, aplus: page && page.status === 'approved' ? page : null })
          if (t) { reviews[st.market] = { task_id: t.id, status: 'waiting', at: new Date().toISOString() }; report.items.push({ asin: m.asin, kind: 'review', market: st.market, ok: true, task_id: t.id }) }
        }
        r.reviews = reviews
      }
    } catch (e) { r.last_error = `review cards: ${String((e && e.message) || e).slice(0, 200)}` }
    r.last_run_at = new Date().toISOString()
    r.last_note = note || `Made ${report.items.filter(x => x.asin === m.asin && x.ok).length} this run`
    must(await db.from('listing_masters').update({ rollout: r }).eq('asin', m.asin), 'listing master')
  }
  report.spent = Math.round(report.spent * 10000) / 10000
  return report
}
