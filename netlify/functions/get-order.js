// netlify/functions/get-order.js
// One order for its tracking page (?t=<tracking token>) or for the admin (?id=<order id>).
const { ObjectId } = require('mongodb')
const { getDB } = require('./_db')
const { checkAdminPin } = require('./_auth')

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/
const ID_RE = /^[a-f0-9]{24}$/i

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method Not Allowed' }

  const { t, id } = event.queryStringParameters || {}
  let filter
  if (t) {
    if (!TOKEN_RE.test(t)) return json(404, { error: 'Order not found' })
    filter = { trackingToken: t }
  } else if (id) {
    if (!ID_RE.test(id)) return json(404, { error: 'Order not found' })
    filter = { _id: new ObjectId(id) }
    // Without an admin session, an order id only opens orders placed before tracking
    // links existed, so their customers' old bookmarks keep working.
    if (!checkAdminPin(event.headers).allowed) filter.trackingToken = { $exists: false }
  } else {
    return json(400, { error: 'Missing order id' })
  }

  try {
    const db    = await getDB()
    const order = await db.collection('orders').findOne(filter)
    if (!order) return json(404, { error: 'Order not found' })

    // Only return safe fields to customer
    return json(200, {
      orderId:       order._id.toString(),
      status:        order.status,
      orderType:     order.orderType,
      items:         order.items,
      addOns:        order.addOns || [],
      total:         order.total,
      customerName:  order.info?.name,
      createdAt:     order.createdAt,
      confirmedAt:   order.confirmedAt || null,
    })
  } catch (err) {
    console.error('get-order error:', err)
    return json(500, { error: 'Could not load order' })
  }
}
