// src/lib/api.js
// In dev:  calls http://localhost:3001/api/...
// In prod: calls /.netlify/functions/...

const isDev = import.meta.env.DEV
const BASE  = isDev ? 'http://localhost:3001/api' : '/.netlify/functions'

export function apiUrl(name) {
  return `${BASE}/${name}`
}

// Admin sign-in: the server swaps the PIN for a session that lasts 12 hours.
// Only that session is kept in the browser, never the PIN.
const TOKEN_KEY   = 'mama_admin_token'
const EXPIRES_KEY = 'mama_admin_expires'

export function saveAdminSession(token, expiresAt) {
  sessionStorage.setItem(TOKEN_KEY, token)
  sessionStorage.setItem(EXPIRES_KEY, String(expiresAt))
  sessionStorage.removeItem('mama_admin')
  sessionStorage.removeItem('mama_admin_pin')
}

export function clearAdminSession() {
  sessionStorage.removeItem(TOKEN_KEY)
  sessionStorage.removeItem(EXPIRES_KEY)
}

export function hasAdminSession() {
  const token   = sessionStorage.getItem(TOKEN_KEY)
  const expires = Number(sessionStorage.getItem(EXPIRES_KEY))
  return Boolean(token) && expires > Date.now()
}

export function adminHeaders() {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${sessionStorage.getItem(TOKEN_KEY) || ''}`,
  }
}
