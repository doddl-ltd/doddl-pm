import test from 'node:test'
import assert from 'node:assert/strict'
import { shareVariant, inheritApproval } from '../lib/pm/translationShare.js'

const sister = { asin: 'S', attributes: [{ name: 'color', value: 'Fresh Green' }], copy: { title: 'Set Fresh Green' },
  variants: { FR: { status: 'draft', copy: { title: 'Ensemble Fresh Green' }, keywords: 'couverts' } } }
const me = { asin: 'M', attributes: [{ name: 'color', value: 'Indigo' }], copy: { title: 'Set Indigo' }, variants: {} }

test('a copy shared before the sister was approved picks up the approval once she is', () => {
  me.variants.FR = shareVariant(sister, me, 'FR')
  assert.equal(me.variants.FR.status, 'draft')
  assert.equal(inheritApproval(me, sister, 'FR'), null)   // sister still draft
  const approved = { ...sister, variants: { FR: { ...sister.variants.FR, status: 'approved', approved_by: 'Jon', approved_at: '2026-11-30T15:59:00Z' } } }
  const v = inheritApproval(me, approved, 'FR')
  assert.equal(v.status, 'approved'); assert.equal(v.approved_by, 'Jon'); assert.equal(v.approved_via, 'S')
  assert.equal(v.copy.title, 'Ensemble Indigo')
})

test('changed words, or a different sister, do not inherit', () => {
  const approved = { ...sister, variants: { FR: { ...sister.variants.FR, status: 'approved', approved_by: 'Jon' } } }
  const edited = { ...me, variants: { FR: { ...me.variants.FR, copy: { title: 'Autre chose' } } } }
  assert.equal(inheritApproval(edited, approved, 'FR'), null)
  assert.equal(inheritApproval(me, { ...approved, asin: 'X' }, 'FR'), null)
})

test('replacing translations keeps only the English stores reviews', async () => {
  const { englishReviews } = await import('../lib/pm/translationShare.js')
  assert.deepEqual(Object.keys(englishReviews({ reviews: { UK: { status: 'approved' }, DE: { status: 'approved' }, US: {} } })).sort(), ['UK', 'US'])
  assert.deepEqual(englishReviews(null), {})
})
