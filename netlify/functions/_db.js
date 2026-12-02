// Shared MongoDB connection, reused across calls while a function instance stays warm.
const { MongoClient } = require('mongodb')

let client
let indexesReady

async function getDB() {
  if (!client) {
    client = new MongoClient(process.env.MONGODB_URI)
    await client.connect()
  }
  const db = client.db('mamas_kitchen')
  if (!indexesReady) {
    indexesReady = ensureIndexes(db).catch(err => {
      indexesReady = null
      console.error('index setup failed:', err.message)
    })
  }
  await indexesReady
  return db
}

// Safe to run on every cold start: createIndex does nothing when the index exists.
async function ensureIndexes(db) {
  await Promise.all([
    db.collection('orders').createIndex({ createdAt: -1 }),
    db.collection('orders').createIndex({ cycleId: 1, createdAt: -1 }),
    db.collection('orders').createIndex({ trackingToken: 1 }, { unique: true, sparse: true }),
    db.collection('rate_limits').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ])
}

// The caller's address as Netlify saw it. x-nf-client-connection-ip is set by Netlify
// and cannot be supplied by the caller; x-forwarded-for is the fallback for local dev.
function clientIp(headers = {}) {
  return headers['x-nf-client-connection-ip']
    || (headers['x-forwarded-for'] || '').split(',')[0].trim()
    || 'unknown'
}

module.exports = { getDB, clientIp }
