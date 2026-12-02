const { getDB, clientIp } = require('./_db')
const { overLimit } = require('./_rateLimit')
const { pinMatches, issueSession } = require('./_auth')

// 10 sign-in attempts per address per 15 minutes, counted in the database so the
// limit holds on every function instance.
const LOGIN_LIMIT = 10
const LOGIN_WINDOW_MS = 15 * 60 * 1000

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' }
  }

  let pin
  try {
    ;({ pin } = JSON.parse(event.body))
  } catch {
    return json(400, { error: 'Invalid request body' })
  }
  if (!pin || typeof pin !== 'string' || pin.length > 64) {
    return json(400, { error: 'Missing pin' })
  }

  try {
    const db = await getDB()
    if (await overLimit(db, `login:${clientIp(event.headers)}`, LOGIN_LIMIT, LOGIN_WINDOW_MS)) {
      return json(429, { error: 'Too many attempts. Try again in 15 minutes.' })
    }
  } catch (err) {
    console.error('admin-login rate limit error:', err)
    return json(500, { error: 'Sign-in is unavailable. Please try again.' })
  }

  if (!pinMatches(pin)) {
    return json(401, { error: 'Unauthorized' })
  }

  const { token, expiresAt } = issueSession()
  return json(200, { success: true, token, expiresAt })
}
