// netlify/functions/confirm-order.js
// Admin changes an order's status (confirm, undo, accept, decline, delivered).
const { ObjectId } = require('mongodb')
const { checkAdminPin } = require('./_auth')
const { getDB } = require('./_db')

const STATUSES = ['pending_payment', 'confirmed', 'cooking', 'delivered', 'declined']
const ID_RE = /^[a-f0-9]{24}$/i

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method Not Allowed' }

  const auth = checkAdminPin(event.headers)
  if (!auth.allowed) return json(401, { error: auth.reason })

  let orderId, status
  try {
    ;({ orderId, status } = JSON.parse(event.body))
  } catch {
    return json(400, { error: 'Invalid request body' })
  }
  if (typeof orderId !== 'string' || !ID_RE.test(orderId)) return json(400, { error: 'Invalid order id' })
  if (!STATUSES.includes(status)) return json(400, { error: 'Invalid status' })

  try {
    const db  = await getDB()
    const now = new Date()
    const set = { status, updatedAt: now }
    if (status === 'confirmed') set.confirmedAt = now
    const result = await db.collection('orders').updateOne(
      { _id: new ObjectId(orderId) },
      // history keeps every change, so a mistaken click can be traced
      { $set: set, $push: { history: { status, at: now } } }
    )
    if (result.matchedCount === 0) return json(404, { error: 'Order not found' })
    return json(200, { success: true })
  } catch (err) {
    console.error('confirm-order error:', err)
    return json(500, { error: 'Failed to update order' })
  }
}
