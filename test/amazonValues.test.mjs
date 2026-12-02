import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toAmazonValue, sameParts, isWordsList } from '../lib/pm/amazonValues.js'
import { planMarket } from '../lib/pm/masterSend.js'

test('flat master text becomes Amazon structured values', () => {
  assert.deepEqual(toAmazonValue('item_dimensions', 'length: 15 centimeters; width: 11 centimeters; height: 3.8 centimeters'), [{ length: { value: 15, unit: 'centimeters' }, width: { value: 11, unit: 'centimeters' }, height: { value: 3.8, unit: 'centimeters' } }])
  assert.deepEqual(toAmazonValue('item_weight', '106 grams'), [{ value: 106, unit: 'grams' }])
  assert.deepEqual(toAmazonValue('unit_count', 'type: count; 1', 'en_US'), [{ value: 1, type: { value: 'count', language_tag: 'en_US' } }])
  assert.deepEqual(toAmazonValue('included_components', 'Fork | Spoon'), [{ value: 'Fork', language_tag: 'en_GB' }, { value: 'Spoon', language_tag: 'en_GB' }])
  assert.equal(toAmazonValue('item_weight', 'heavy'), null)
  assert.equal(isWordsList('material', 'Plastic | Stainless Steel'), true)
  assert.equal(isWordsList('item_weight', '106 grams'), false)
})

test('the same parts in another order or unit count as the same', () => {
  assert.equal(sameParts('item_dimensions', 'width: 11 centimeters; length: 15 centimeters; height: 3.8 centimeters', 'length: 15 centimeters; width: 11 centimeters; height: 3.8 centimeters'), true)
  assert.equal(sameParts('item_weight', '0.106 kilograms', '106 grams'), true)
  assert.equal(sameParts('item_weight', '33 grams', '106 grams'), false)
  assert.equal(sameParts('item_weight', JSON.stringify([{ value: 106, unit: 'grams' }]), '106 grams'), true)
})

test('the plan sends identity fields from an approved master and structured parts', () => {
  const master = { status: 'approved', approved_by: 'Jon', copy: {}, attributes: [
    { name: 'brand', value: 'doddl', keep: true }, { name: 'manufacturer', value: 'doddl ltd', keep: true },
    { name: 'item_weight', value: '106 grams', keep: true }, { name: 'item_dimensions', value: 'length: 15 centimeters; width: 11 centimeters; height: 3.8 centimeters', keep: true },
    { name: 'included_components', value: 'Fork | Spoon', keep: true },
  ] }
  const product = { sku: 'X', attributes: [
    { name: 'brand', source: 'our listing', value: 'Doddl' }, { name: 'manufacturer', source: 'page', value: 'Smart Tech' }, { name: 'manufacturer', source: 'our listing', value: 'doddl ltd' },
    { name: 'item_weight', source: 'page', value: '33 grams' },
    { name: 'item_dimensions', source: 'page', value: 'width: 11 centimeters; length: 15 centimeters; height: 3.8 centimeters' },
    { name: 'included_components', source: 'page', value: 'Spoon and Fork' },
  ] }
  const uk = planMarket({ master, market: 'UK', product, fields: [], held: [] })
  const by = Object.fromEntries(uk.changes.map((c) => [c.name, c]))
  assert.equal(by.brand.to, 'doddl')
  assert.ok(by.manufacturer, 'manufacturer is sent when the page shows another seller value')
  assert.deepEqual(JSON.parse(by.item_weight.to), [{ value: 106, unit: 'grams' }])
  assert.ok(by.item_dimensions, 'our listing lacks dimensions, so they are sent even though the page agrees')
  assert.deepEqual(JSON.parse(by.included_components.to).map((x) => x.value), ['Fork', 'Spoon'])
  const de = planMarket({ master, market: 'DE', product, fields: [], held: [] })
  assert.ok(de.skipped.some((s) => s.name === 'included_components'), 'words need the store translation')
  assert.ok(de.changes.some((c) => c.name === 'item_weight'), 'measures go everywhere')
  const draft = planMarket({ master: { ...master, status: 'draft' }, market: 'UK', product, fields: [], held: [] })
  assert.ok(!draft.changes.some((c) => c.name === 'brand'))
})

test('brand / manufacturer / model from the approved master go out on the master approval (no separate card)', async () => {
  const { preApproval } = await import('../lib/pm/hq.js')
  const masters = [{ asin: 'A', status: 'approved', variants: {} }]
  assert.ok(preApproval([{ asin: 'A', marketplace: 'UK', source: 'master', name: 'item_weight' }], masters))
  assert.ok(preApproval([{ asin: 'A', marketplace: 'UK', source: 'master', name: 'brand' }], masters))
})

test('language tags do not make the same value look different', () => {
  assert.equal(sameParts('material', JSON.stringify([{ value: 'Plastic', language_tag: 'en_US' }, { value: 'Stainless Steel', language_tag: 'en_US' }]), 'Plastic | Stainless Steel'), true)
})

test('every master attribute: size plain, unit count in the store word, lists from the glossary, colour in parts held', async () => {
  const { glossaryList } = await import('../lib/pm/amazonValues.js')
  assert.equal(glossaryList('Knife | Fork | Spoon', 'DE'), 'Messer | Gabel | Löffel')
  assert.equal(glossaryList('Plastic | Stainless Steel', 'SE'), 'Plast | Rostfritt stål')
  assert.equal(glossaryList('Knife | Bowl', 'DE'), null)
  const master = { status: 'approved', approved_by: 'Jon', copy: {}, variants: { DE: { status: 'approved', approved_by: 'Jon', copy: {}, attributes: { size: '3 Stück' } } }, attributes: [
    { name: 'size', value: '3 Piece', keep: true }, { name: 'unit_count', value: 'type: count; 1', keep: true },
    { name: 'included_components', value: 'Knife | Fork | Spoon', keep: true }, { name: 'color', value: 'Indigo', keep: true },
  ] }
  const product = { sku: 'X', attributes: [{ name: 'size', source: 'page', value: '3 Count (Pack of 1)' }, { name: 'unit_count', source: 'page', value: 'type: stück; 10' }, { name: 'color', source: 'page', value: 'Blue | Indigo' }] }
  const de = planMarket({ master, market: 'DE', product, fields: [], held: [] })
  const by = Object.fromEntries(de.changes.map((c) => [c.name, c]))
  assert.equal(by.size.to, '3 Stück')
  assert.deepEqual(JSON.parse(by.unit_count.to), [{ value: 1, type: { value: 'stück', language_tag: 'de_DE' } }])
  assert.deepEqual(JSON.parse(by.included_components.to).map((x) => x.value), ['Messer', 'Gabel', 'Löffel'])
  assert.equal(by.color, undefined)
  assert.ok(de.changes.every((c) => c.reviewed_by === 'Jon'))
  const fr = planMarket({ master, market: 'FR', product, fields: [], held: [] })
  assert.ok(!fr.changes.some((c) => ['unit_count', 'included_components', 'size'].includes(c.name)), 'no approved FR translation: words wait')
})

test('unit count type words compare without case', async () => {
  const { sameParts } = await import('../lib/pm/amazonValues.js')
  assert.equal(sameParts('unit_count', 'type: Count; 3', '[{"value":3,"type":{"value":"count","language_tag":"en_US"}}]'), true)
})
