// Admin sign-in.
// The PIN is checked once, by admin-login. It answers with a signed session token that
// expires after 12 hours; every admin function checks that token, never the PIN itself,
// so the PIN is not stored in the browser or sent with every request.
const crypto = require('crypto')

const SESSION_MS = 12 * 60 * 60 * 1000

// ADMIN_SESSION_SECRET is best. Without it the key is derived from two server-only
// secrets, so changing the PIN also signs everyone out.
function signingKey() {
  if (process.env.ADMIN_SESSION_SECRET) return process.env.ADMIN_SESSION_SECRET
  return crypto.createHash('sha256')
    .update(`admin-session:${process.env.ADMIN_PIN || ''}:${process.env.MONGODB_URI || ''}`)
    .digest()
}

function sign(payload) {
  return crypto.createHmac('sha256', signingKey()).update(payload).digest('base64url')
}

function sameText(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest()
  const hb = crypto.createHash('sha256').update(String(b)).digest()
  return crypto.timingSafeEqual(ha, hb)
}

function pinMatches(pin) {
  const expected = process.env.ADMIN_PIN
  if (!expected || typeof pin !== 'string' || pin.length === 0) return false
  return sameText(pin, expected)
}

function issueSession(now = Date.now()) {
  const expiresAt = now + SESSION_MS
  const payload = Buffer.from(JSON.stringify({
    exp: expiresAt,
    n: crypto.randomBytes(9).toString('base64url'),
  })).toString('base64url')
  return { token: `${payload}.${sign(payload)}`, expiresAt }
}

function verifySession(token, now = Date.now()) {
  if (typeof token !== 'string') return false
  const [payload, sig, extra] = token.split('.')
  if (!payload || !sig || extra !== undefined) return false
  if (!sameText(sig, sign(payload))) return false
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return typeof exp === 'number' && exp > now
  } catch {
    return false
  }
}

function bearerToken(headers = {}) {
  const value = headers.authorization || headers.Authorization || ''
  const match = /^Bearer\s+(\S+)$/.exec(value)
  return match ? match[1] : null
}

// Kept under its old name so every admin function stays unchanged.
function checkAdminPin(headers) {
  if (verifySession(bearerToken(headers))) return { allowed: true }
  return { allowed: false, reason: 'Unauthorized' }
}

module.exports = { checkAdminPin, pinMatches, issueSession, verifySession, bearerToken, SESSION_MS }
