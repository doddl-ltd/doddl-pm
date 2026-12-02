import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTranslateRequest, needsTranslation, hasParts, parseTranslation, planMarket } from '../lib/pm/masterSend.js'

const master = {
  status: 'approved',
  copy: { title: 'doddl Toddler Cutlery Set', bullet_1: 'Short handles', bullet_2: '', bullet_3: '', bullet_4: '', bullet_5: '', description: 'Made for small hands.', search_terms: 'toddler cutlery' },
  attributes: [
    { name: 'color', value: 'Indigo', keep: true },
    { name: 'item_weight', value: '120 grams', keep: true },
    { name: 'is_dishwasher_safe', value: 'true', keep: true },
    { name: 'warranty_description', value: 'None', keep: false },
    { name: 'item_dimensions', value: 'length: 10 centimeters; width: 2 centimeters', keep: true },
    { name: 'recommended_browse_nodes', value: '12345', keep: true },
  ],
  images: { UK: [{ slot: 'MAIN', url: 'https://m.media-amazon.com/images/I/a.jpg' }, { slot: 'PT01', url: 'https://m.media-amazon.com/images/I/b.jpg' }] },
  variants: {},
}
const product = (attrs) => ({ sku: 'DOD002', attributes: attrs.map(([name, value]) => ({ name, value, source: 'page' })) })
const fields = (o) => Object.entries(o).map(([field, live]) => ({ field, live }))

test('translation needed only for words, not numbers, codes or true/false', () => {
  assert.equal(needsTranslation('color', 'Indigo'), true)
  assert.equal(needsTranslation('item_weight', '120 grams'), false)
  assert.equal(needsTranslation('is_dishwasher_safe', 'true'), false)
  assert.equal(needsTranslation('package_level', 'unit'), false) // an Amazon code
  assert.equal(needsTranslation('recommended_browse_nodes', 'Kitchen'), false) // per store
  assert.equal(needsTranslation('externally_assigned_product_identifier', '5060460120002; type: ean'), false)
  assert.equal(hasParts('length: 10 centimeters; width: 2 centimeters'), true)
  assert.equal(hasParts('Indigo'), false)
})

test('English market: copy, attributes, removals and image slots against the master', () => {
  const p = planMarket({
    master, market: 'UK',
    product: { sku: 'DOD002', attributes: [['color', 'Blue'], ['item_weight', '120 grams'], ['is_dishwasher_safe', 'true'], ['warranty_description', 'None'], ['other_product_image_locator_2', 'https://m.media-amazon.com/images/I/y.jpg']].map(([name, value]) => ({ name, value, source: 'ours' })) },
    fields: fields({ Title: 'Old title', 'Bullet 1': 'Short handles', Description: 'Made for small hands.', 'Search terms': 'toddler cutlery', Images: [{ slot: 'MAIN', url: 'https://m.media-amazon.com/images/I/a.jpg' }, { slot: 'PT01', url: 'https://m.media-amazon.com/images/I/x.jpg' }, { slot: 'PT02', url: 'https://m.media-amazon.com/images/I/y.jpg' }] }),
    held: [],
  })
  const by = Object.fromEntries(p.changes.map(c => [c.name, c]))
  assert.equal(by.Title.to, 'doddl Toddler Cutlery Set')
  assert.equal(by.color.to, 'Indigo')
  assert.equal(by.warranty_description, undefined) // removals go to Seller Central
  assert.ok(p.skipped.some(s => s.name === 'warranty_description'))
  assert.equal(by.other_product_image_locator_1.to, 'https://m.media-amazon.com/images/I/b.jpg')
  assert.equal(by.other_product_image_locator_2, undefined)
  assert.equal(by.main_product_image_locator, undefined)
  assert.equal(by.recommended_browse_nodes, undefined) // category IDs are per store, never sent
  assert.equal(by['Bullet 1'], undefined)
  // attributes with parts go as Amazon's structured value (HQ #112, 2026-12-02), or are listed when PM cannot structure them
  assert.ok(by.item_dimensions ? Array.isArray(JSON.parse(by.item_dimensions.to)) : p.skipped.some(s => s.name === 'item_dimensions'))
})

test('non-English market: measures go structured; copy and words wait for an approved translation', () => {
  const p = planMarket({ master, market: 'DE', product: product([['color', 'Blau'], ['item_weight', '100 grams']]), fields: fields({ Title: 'doddl Besteck' }), held: [] })
  // a measure (value + unit) is sent as Amazon's structured value in every store (no words to translate; HQ #112)
  const w = p.changes.find(c => c.name === 'item_weight')
  assert.ok(!w || JSON.parse(w.to)[0].unit)
  assert.ok(!p.changes.some(c => c.name === 'Title' || c.name === 'color'))
  assert.ok(p.skipped.some(s => s.name === 'Title' && /not translated/.test(s.why)))
  const m2 = { ...master, variants: { DE: { status: 'approved', approved_by: 'Jon', copy: { ...master.copy, title: 'doddl Kinderbesteck-Set' }, attributes: { color: 'Indigoblau' } } } }
  const q = planMarket({ master: m2, market: 'DE', product: product([['color', 'Blau']]), fields: fields({ Title: 'doddl Besteck' }), held: [{ kind: 'field', name: 'Description', status: 'in_approval' }] })
  const t = q.changes.find(c => c.name === 'Title')
  assert.equal(t.to, 'doddl Kinderbesteck-Set')
  assert.equal(t.reviewed_by, 'Jon')
  assert.equal(q.changes.find(c => c.name === 'color').to, 'Indigoblau')
  assert.ok(q.skipped.some(s => s.name === 'Description' && /already waiting/.test(s.why)))
  assert.equal(planMarket({ master, market: 'PL', product: null, fields: [], held: [] }).blocked, 'doddl does not sell this product on Amazon PL')
})

test('translate request: structured JSON, low effort, words only; parse refuses refusals and bad stops', () => {
  const r = buildTranslateRequest(master, 'DE')
  assert.equal(r.output_config.effort, 'low')
  assert.equal(r.output_config.format.type, 'json_schema')
  const sent = JSON.parse(r.messages[0].content)
  assert.deepEqual(sent.attributes.map(a => a.name), ['color'])
  assert.match(r.system, /German/)
  assert.match(r.system, /Keywords are local, not translated/)
  assert.match(r.system, /native German-speaking parent types into Amazon DE/)
  assert.throws(() => parseTranslation({ stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [] }), /declined/)
  assert.throws(() => parseTranslation({ stop_reason: 'max_tokens', content: [] }), /stopped early/)
  const ok = parseTranslation({ stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 2000 }, content: [{ type: 'text', text: JSON.stringify({ copy: { title: 'doddl X' }, attributes: [{ name: 'color', value: 'Indigo' }] }) }] })
  assert.equal(ok.copy.title, 'doddl X')
  assert.equal(ok.attributes.color, 'Indigo')
  assert.equal(ok.cost_usd, 0.044)
})

test('english listing language: a non-English store on the list takes the English master, reviewer = master approver', () => {
  const m = { ...master, status: 'approved', approved_by: 'Jon', rollout: { english_listing: ['DE'] } }
  const p = planMarket({ master: m, market: 'DE', product: product([['color', 'Blau']]), fields: fields({ Title: 'doddl Besteck' }), held: [] })
  const t = p.changes.find(c => c.name === 'Title')
  assert.equal(t.to, master.copy.title)
  assert.equal(t.reviewed_by, 'Jon')
})
