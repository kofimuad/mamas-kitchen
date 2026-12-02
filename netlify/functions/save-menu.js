// netlify/functions/save-menu.js
// Saves the full menu (plateItems + trayItems) to MongoDB.
// Called by the admin MenuEditor when Mama hits "Save Menu Changes".

const { checkAdminPin } = require('./_auth')
const { MongoClient } = require('mongodb')

let client

async function getClient() {
  if (!client) {
    client = new MongoClient(process.env.MONGODB_URI)
    await client.connect()
  }
  return client
}

function menuProblem(list, kind) {
  if (!Array.isArray(list) || list.length > 300) return `Invalid ${kind} list`
  const seen = new Set()
  for (const item of list) {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 100) return `Every ${kind} needs an id`
    if (seen.has(item.id)) return `Two ${kind}s share the id "${item.id}"`
    seen.add(item.id)
    // A hidden item may stay without a price until it goes back on the menu.
    if (item.price == null && item.available === false) continue
    if (typeof item.price !== 'number' || !Number.isFinite(item.price) || item.price < 0 || item.price > 10000) {
      return `"${item.name || item.id}" needs a price between 0 and 10,000`
    }
  }
  return null
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' }
  }

  const auth = checkAdminPin(event.headers)
  if (!auth.allowed) {
    return { statusCode: 401, body: JSON.stringify({ error: auth.reason }) }
  }

  try {
    const { plateItems, trayItems, addOns } = JSON.parse(event.body)

    if (!plateItems || !trayItems) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Missing plateItems or trayItems' }) }
    }
    // Orders are priced from this menu, so every dish needs an id and a sensible price.
    const problem = menuProblem(plateItems, 'dish') || menuProblem(trayItems, 'tray') || menuProblem(addOns || [], 'extra')
    if (problem) {
      return { statusCode: 400, body: JSON.stringify({ error: problem }) }
    }

    const db = (await getClient()).db('mamas_kitchen')

    await db.collection('menu_config').updateOne(
      { _id: 'current' },
      {
        $set: {
          _id: 'current',
          plateItems,
          trayItems,
          addOns: addOns || [],
          updatedAt: new Date(),
        },
      },
      { upsert: true }
    )

    return {
      statusCode: 200,
      body: JSON.stringify({ success: true, savedAt: new Date().toISOString() }),
    }
  } catch (err) {
    console.error('save-menu error:', err)
    return {
      statusCode: 500,
      body: JSON.stringify({ error: 'Failed to save menu' }),
    }
  }
}
