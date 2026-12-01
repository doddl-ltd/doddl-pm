import { uiRoute } from '../../lib/server/uiRoute'
import { actOnRequest, createRequest, listRequests } from '../../lib/pm/requests'
import { dispatchHq, shouldDispatch } from '../../lib/server/hqDispatch'

// GET  /api/requests                         every request (the hub, Standing work, Waiting on me)
// POST /api/requests { kind, mode, fields }  a new request, its plan drafted from the answers
// POST /api/requests { id, op, note?, text? } approve | change | park | reopen | accept | decline | pause | retire | close | change_request | reply
// When a person's action sets a request HQ can run going (plan approved, sent back, reopened), HQ's requests job is
// started at once (lib/server/hqDispatch.js); that never fails or holds up the action.
export default uiRoute({
  GET: ({ db }) => listRequests(db),
  POST: async ({ req, db, user }) => {
    const b = req.body || {}
    if (!b.id) return createRequest(db, user, b)
    const before = (await db.from('requests').select('id,kind,stage').eq('id', b.id).maybeSingle()).data
    const after = await actOnRequest(db, user, b)
    const reason = shouldDispatch(before, after)
    if (reason) {
      const d = await dispatchHq(reason, after.id)
      return { ...after, hq_started: d.sent }
    }
    return after
  },
}, { status: { POST: 200 } })
