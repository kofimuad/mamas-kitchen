const { ObjectId } = require('mongodb')
const { checkAdminPin } = require('./_auth')
const { getDB } = require('./_db')

// The dashboard used to see only the newest 100 orders. Now it gets up to 5,000,
// or every order of one cycle with ?cycleId=.
const DEFAULT_LIMIT = 5000
const MAX_LIMIT = 5000

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: 'Method Not Allowed' }
  }

  const auth = checkAdminPin(event.headers)
  if (!auth.allowed) {
    return { statusCode: 401, body: JSON.stringify({ error: auth.reason }) }
  }

  const q = event.queryStringParameters || {}
  const filter = {}
  if (q.cycleId) {
    if (!/^[a-f0-9]{24}$/i.test(q.cycleId)) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Invalid cycleId' }) }
    }
    filter.cycleId = new ObjectId(q.cycleId)
  }
  const asked = parseInt(q.limit, 10)
  const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, MAX_LIMIT) : DEFAULT_LIMIT

  try {
    const db     = await getDB()
    const orders = await db.collection('orders')
      .find(filter, { projection: { trackingToken: 0 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray()

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orders, truncated: orders.length === limit }),
    }
  } catch (err) {
    console.error('get-orders error:', err)
    return { statusCode: 500, body: JSON.stringify({ error: 'Failed to load orders' }) }
  }
}
