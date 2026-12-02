// Rate limits kept in MongoDB, so they hold across every function instance.
// (Counters kept in memory reset whenever Netlify starts a new instance.)
// Old windows are removed by the TTL index on rate_limits.expiresAt.

async function overLimit(db, key, limit, windowMs, now = Date.now()) {
  const bucket = Math.floor(now / windowMs)
  const doc = await db.collection('rate_limits').findOneAndUpdate(
    { _id: `${key}:${bucket}` },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 1) * windowMs) } },
    { upsert: true, returnDocument: 'after' }
  )
  return (doc?.count || 0) > limit
}

module.exports = { overLimit }
