const crypto = require('crypto')
const { getDB, clientIp } = require('./_db')
const { overLimit } = require('./_rateLimit')
const { priceOrder, loadMenu, PricingError } = require('./_pricing')

// Up to 20 orders per address per 10 minutes. Generous on purpose: people on the same
// base or office network share one address.
const ORDER_LIMIT = 20
const ORDER_WINDOW_MS = 10 * 60 * 1000

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

// Sanitise a string — strip HTML tags, limit length
function sanitise(str, maxLen = 200) {
  if (typeof str !== 'string') return ''
  return str.replace(/<[^>]*>/g, '').replace(/[<>"'`]/g, '').trim().slice(0, maxLen)
}

// ── TEMPLATE VERSION (active — approved template, works 24/7) ──
async function sendWhatsAppTemplate(order, adminLink) {
  const items     = order.items || []
  const info      = order.info  || {}
  const itemsText = items.map(p => `${p.name}${p.qty > 1 ? ` x${p.qty}` : ''}`).join(', ')
  const payLabel  = info.paymentMethod === 'cashapp' ? 'Cash App' : 'Zelle'

  const res = await fetch(
    `https://graph.facebook.com/v22.0/${process.env.META_PHONE_NUMBER_ID}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.META_WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to:   process.env.MAMA_WHATSAPP_NUMBER,
        type: 'template',
        template: {
          name:     'new_order_notification',
          language: { code: 'en' },
          components: [{
            type:       'body',
            parameters: [
              { type: 'text', text: info.name          || '—' },
              { type: 'text', text: `${info.branch || '—'}${info.battalion ? ' · ' + info.battalion : ''}` },
              { type: 'text', text: itemsText           || '—' },
              { type: 'text', text: String(order.total || 0) },
              { type: 'text', text: payLabel },
              { type: 'text', text: info.paymentHandle  || '—' },
              { type: 'text', text: adminLink },
            ],
          }],
        },
      }),
    }
  )
  const data = await res.json()
  if (!res.ok) throw new Error(`WhatsApp error: ${JSON.stringify(data)}`)
  return data
}

// ── FREE-FORM VERSION (commented out — only works within 24hr window) ──
// async function sendWhatsApp(message) {
//   const res = await fetch(
//     `https://graph.facebook.com/v22.0/${process.env.META_PHONE_NUMBER_ID}/messages`,
//     {
//       method: 'POST',
//       headers: {
//         Authorization: `Bearer ${process.env.META_WHATSAPP_TOKEN}`,
//         'Content-Type': 'application/json',
//       },
//       body: JSON.stringify({
//         messaging_product: 'whatsapp',
//         to:   process.env.MAMA_WHATSAPP_NUMBER,
//         type: 'text',
//         text: { body: message },
//       }),
//     }
//   )
//   const data = await res.json()
//   if (!res.ok) throw new Error(`WhatsApp error: ${JSON.stringify(data)}`)
//   return data
// }

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' }
  }

  let body
  try {
    body = JSON.parse(event.body)
  } catch {
    return json(400, { error: 'Invalid request body' })
  }

  const { orderType, items, info, total, addOns } = body || {}

  if (!['plate', 'tray'].includes(orderType)) return json(400, { error: 'Invalid order type' })
  if (!info?.name || !info?.branch) return json(400, { error: 'Missing required fields' })

  const cleanInfo = {
    name:          sanitise(info.name, 100),
    phone:         sanitise(info.phone, 20),
    branch:        sanitise(info.branch, 50),
    battalion:     sanitise(info.battalion, 100),
    paymentMethod: ['zelle', 'cashapp'].includes(info.paymentMethod) ? info.paymentMethod : 'zelle',
    paymentHandle: sanitise(info.paymentHandle, 100),
  }
  if (!cleanInfo.name || !cleanInfo.branch) return json(400, { error: 'Missing required fields' })

  try {
    const db = await getDB()

    if (await overLimit(db, `order:${clientIp(event.headers)}`, ORDER_LIMIT, ORDER_WINDOW_MS)) {
      return json(429, { error: 'Too many orders from this network. Please wait a few minutes and try again.' })
    }

    // Cycle gate: reject if no cycle is open, or if type doesn't match
    const activeCycle = await db.collection('cycles').findOne({ status: 'open' })
    if (!activeCycle) return json(400, { error: 'Ordering is currently closed' })
    if (activeCycle.type !== orderType) {
      return json(400, { error: `Only ${activeCycle.type === 'plate' ? 'Saturday Plate' : 'Wednesday Tray'} orders are open right now` })
    }

    // Names and prices come from the saved menu, never from the browser.
    let priced
    try {
      priced = priceOrder(await loadMenu(db), orderType, items, addOns)
    } catch (err) {
      if (err instanceof PricingError) return json(400, { error: err.message })
      throw err
    }

    // The customer saw a total before pressing Place order. If the menu changed since,
    // stop rather than charge an amount they did not see.
    if (typeof total === 'number' && Math.abs(total - priced.total) > 0.005) {
      return json(409, { error: 'Prices changed since you opened the page. Please refresh and check your order.' })
    }

    const order = {
      orderType,
      items:         priced.items,
      addOns:        priced.addOns,
      total:         priced.total,
      info:          cleanInfo,
      status:        'pending_payment',
      createdAt:     new Date(),
      cycleId:       activeCycle._id,
      cycleLabel:    activeCycle.label,
      // The customer's private order link. Long and random, so it cannot be guessed.
      trackingToken: crypto.randomBytes(18).toString('base64url'),
    }

    const result  = await db.collection('orders').insertOne(order)
    const orderId = result.insertedId.toString()

    const baseUrl   = process.env.SITE_URL || 'https://obaayaakitchen.netlify.app'
    const adminLink = `${baseUrl}/admin/orders/${orderId}`

    try {
      await sendWhatsAppTemplate({ ...order, _id: result.insertedId }, adminLink)
    } catch (waErr) {
      console.error('WhatsApp send failed:', waErr.message)
      // Don't fail the order if WhatsApp fails
    }

    return json(200, { success: true, orderId, trackingToken: order.trackingToken, total: order.total })
  } catch (err) {
    console.error('submit-order error:', err)
    return json(500, { error: 'Failed to place order' })
  }
}
