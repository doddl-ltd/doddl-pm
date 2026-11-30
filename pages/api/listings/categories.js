import { uiRoute } from '../../../lib/server/uiRoute'
import { productCategories, suggestCategories, decideCategory } from '../../../lib/pm/categories'

// Per-store categories (migration 41, lib/pm/categories.js).
// GET  /api/listings/categories?asin=                       each store: current browse nodes named, Amazon's ranked categories, the chosen one
// POST { op: 'suggest', asin }                              each store's category = the one Amazon files the product under there (free)
// POST { op: 'approve' | 'reject', asin, market }           a person's decision; an approved category is sent like any other piece
// POST { op: 'set', asin, market, node, title? }           a person picks the node (a colour follows its family's node)
export const config = { maxDuration: 120 }

export default uiRoute({
  GET: async ({ req, db }) => ({ stores: await productCategories(db, req.query.asin) }),
  POST: async ({ req, db, user }) => {
    const b = req.body || {}
    return b.op === 'suggest' ? suggestCategories(db, user, b) : decideCategory(db, user, b)
  },
})
