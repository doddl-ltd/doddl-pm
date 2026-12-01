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
