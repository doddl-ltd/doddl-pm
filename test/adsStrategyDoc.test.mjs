import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseAdsStrategy } from '../lib/pm/adsStrategyDoc.js'

const DOC = `# Amazon ads strategy (US): Build five campaigns for B0779CZ9FD at 300 a day. More text here.

## Decisions needed from Jon
1. **Decision 1: set a US TACOS target in Admin > Targets (required first).**
  - Option A: Set the US target at 15% (your cap)
  - Option B: Set it at 12%, the figure used in other markets
  - Option D: Set a different figure, with a stop condition
  - Recommendation: Set 15%, with the stop condition in the plan. (It is your stated cap.)
2. **Decision 3: daily budget level: start at 300 or go to 350.**
  - Option A: Start at 300 and lift towards 350 only after 14 days
  - Option B: Start at 350
  - Recommendation: Start at 300. (Bottom of your range.)

## Campaign structure (each line is an approval card after sign-off)
### HQ US | 2 Piece DOD004 | SP Exact | Core Winners
Defend and scale the winners.
- Manual targeting, $70.00/day, starts ENABLED, bidding LEGACY_FOR_SALES.
- Ad group **Winners exact** (default bid $1.00): advertises B0779CZ9FD.
  - Keywords (2): "toddler spoon" EXACT $1.10; "toddler spoons" EXACT $1.10
### HQ US | 2 Piece DOD004 | SP Auto | Research
Find new searches.
- Automatic targeting, $45.00/day, starts ENABLED, bidding LEGACY_FOR_SALES.
- Ad group **Auto** (default bid $0.60): advertises B0779CZ9FD.
  - Negatives (2): "baby" NEGATIVE_PHRASE; "cup" NEGATIVE_PHRASE

## Budget shift and pace
Daily budgets now $184.00 (enabled campaigns) → $325.00 after the shift.
Pace: 3 step(s), each at most 20% of a budget.

### Turned off (each its own approval card)
- Campaign US | SP Auto | Toddler 2 Piece (303390442198339): off, its $10.00/day freed. Your note: pause (it advertises B0779CZ9FD, B0FN8DY3Q9).
`

test('ads strategy markdown becomes campaigns, decisions, switch-offs and budget', () => {
  const p = parseAdsStrategy(DOC)
  assert.equal(p.headline, 'Build five campaigns for B0779CZ9FD at 300 a day.')
  assert.equal(p.campaigns.length, 2)
  assert.deepEqual([p.campaigns[0].budget, p.campaigns[0].match, p.campaigns[0].keywordCount], [70, 'exact', 2])
  assert.deepEqual(p.campaigns[0].groups[0].keywords[0], { text: 'toddler spoon', match: 'exact', bid: 1.1 })
  assert.equal(p.campaigns[1].match, 'auto')
  assert.equal(p.campaigns[1].negativeCount, 2)
  assert.deepEqual(p.decisions.map((d) => d.recKey), ['A', 'A'])
  assert.equal(p.decisions[0].title, 'set a US TACOS target in Admin > Targets')
  assert.deepEqual(p.turnedOff[0], { name: 'US | SP Auto | Toddler 2 Piece', id: '303390442198339', budget: 10, asins: 'B0779CZ9FD, B0FN8DY3Q9' })
  assert.deepEqual(p.budget, { now: 184, after: 325, freed: 10, newBuild: 115 })
  assert.match(p.pace, /^3 step/)
})

test('structured output.data wins over the text', () => {
  const p = parseAdsStrategy(DOC, { version: 1, headline: 'Short headline.', campaigns: [{ name: 'SB Video', type: 'SBV', targeting: 'manual', daily_budget: 40, bidding: 'AUTO_FOR_SALES', placement_tos_pct: 50, creative: { headline: 'Self-feeding made easy', video_asset_id: 'v1' }, ad_groups: [{ name: 'G', default_bid: 1, asins: ['B0779CZ9FD'], keywords: [{ text: 'toddler fork', match: 'EXACT', bid: 1.2 }], negatives: [{ text: 'baby', match: 'NEGATIVE_PHRASE' }] }] }], decisions: [{ n: 1, title: 'TACOS target', options: [{ key: 'A', text: '15%' }, { key: 'B', text: '12%' }], recommendation: 'B', why: 'x' }], turned_off: [{ id: 1, name: 'Old', daily_budget: 10, asins: ['B1'] }] })
  assert.equal(p.headline, 'Short headline.')
  assert.deepEqual([p.campaigns[0].type, p.campaigns[0].tos, p.campaigns[0].match, p.campaigns[0].creative.headline], ['SBV', 50, 'exact', 'Self-feeding made easy'])
  assert.equal(p.campaigns[0].groups[0].negatives[0].match, 'phrase')
  assert.equal(p.decisions[0].recKey, 'B')
  assert.deepEqual(p.turnedOff[0], { name: 'Old', id: '1', budget: 10, asins: 'B1' })
  assert.equal(p.budget.newBuild, 40)
})

test('a UK strategy in pounds parses, stock is the lowest cover, a named recommendation is marked', () => {
  const uk = DOC.replace(/\$/g, '£').replace('Recommendation: Set 15%', 'Recommendation: option B').replace('Build five', 'Cover 60 days for one product and 5 days cover for another. Build five')
  const p = parseAdsStrategy(uk)
  assert.equal(p.currency, 'GBP')
  assert.equal(p.campaigns[0].budget, 70)
  assert.equal(p.campaigns[0].groups[0].keywords[0].bid, 1.1)
  assert.equal(p.budget.now, 184)
  assert.equal(p.decisions[0].recKey, 'B')
  assert.equal(p.cover, 5)
})

test('structured data: country, currency, stock range, TACOS target, readable needs-building and audiences', () => {
  const p = parseAdsStrategy(DOC, { campaigns: [{ name: 'SD', type: 'SD', targeting: 'manual', ad_groups: [{ name: 'g', targets: [{ audience: 'views_remarketing', lookback_days: 30, bid: 0.5 }] }] }], country: 'UK', currency: 'GBP', market: { tacos_target: 0.12, tacos_30d: 0.209 }, products: [{ days_cover: 60 }, { days_cover: 5 }], needs_building: [{ what: 'Video', why: 'no asset', unblocked_by: 'brand voice sign-off', when: 'phase 2' }] })
  assert.deepEqual([p.market, p.currency, p.cover, p.coverMax, p.tacosTarget, p.tacos], ['UK', 'GBP', 5, 60, '12%', '20.9%'])
  assert.equal(p.needsBuilding[0], 'Video: no asset (needs brand voice sign-off), phase 2')
  assert.equal(p.campaigns[0].groups[0].targets[0].text, 'views remarketing, last 30 days')
})
