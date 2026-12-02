// Run with: npm test
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ADMIN_PIN = '4821'
process.env.MONGODB_URI = 'mongodb://example.invalid/test'
const auth = require('../netlify/functions/_auth')
const { priceOrder, PricingError } = require('../netlify/functions/_pricing')

const menu = {
  plateItems: [
    { id: 'jollof', name: 'Jollof', price: 25, available: true },
    { id: 'waakye', name: 'Waakye', price: 20, available: false },
  ],
  trayItems: [{ id: 'tray-jollof', name: 'Jollof tray', price: 90, available: true }],
  addOns: [
    { id: 'egg', name: 'Egg', price: 2, available: true, orderTypes: ['plate'] },
    { id: 'shito', name: 'Shito', price: 3, available: true, triggerItems: ['waakye'] },
    { id: 'drink', name: 'Drink', price: 4, available: false },
  ],
}

test('prices come from the menu, not the browser', () => {
  const r = priceOrder(menu, 'plate', [{ id: 'jollof', qty: 2, price: 0, name: 'free' }], [{ id: 'egg', qty: 3, price: 0 }])
  assert.equal(r.total, 56)
  assert.deepEqual(r.items, [{ id: 'jollof', name: 'Jollof', price: 25, qty: 2 }])
  assert.deepEqual(r.addOns, [{ id: 'egg', name: 'Egg', price: 2, qty: 3 }])
})

test('repeated lines of one dish are added together', () => {
  const r = priceOrder(menu, 'plate', [{ id: 'jollof', qty: 1 }, { id: 'jollof', qty: 1 }], [])
  assert.equal(r.items[0].qty, 2)
  assert.equal(r.total, 50)
})

test('unknown, hidden or wrong-type dishes are refused', () => {
  assert.throws(() => priceOrder(menu, 'plate', [{ id: 'nope', qty: 1 }]), PricingError)
  assert.throws(() => priceOrder(menu, 'plate', [{ id: 'waakye', qty: 1 }]), PricingError)
  assert.throws(() => priceOrder(menu, 'tray', [{ id: 'jollof', qty: 1 }]), PricingError)
})

test('extras must be offered for this order', () => {
  assert.throws(() => priceOrder(menu, 'tray', [{ id: 'tray-jollof', qty: 1 }], [{ id: 'egg', qty: 1 }]), PricingError)
  assert.throws(() => priceOrder(menu, 'plate', [{ id: 'jollof', qty: 1 }], [{ id: 'shito', qty: 1 }]), PricingError)
  assert.throws(() => priceOrder(menu, 'plate', [{ id: 'jollof', qty: 1 }], [{ id: 'drink', qty: 1 }]), PricingError)
})

test('bad quantities are refused', () => {
  for (const qty of [0, -1, 1.5, 51, '2', null]) {
    assert.throws(() => priceOrder(menu, 'plate', [{ id: 'jollof', qty }]), PricingError, `qty ${qty}`)
  }
  assert.throws(() => priceOrder(menu, 'plate', [{ id: 'jollof', qty: 30 }, { id: 'jollof', qty: 30 }]), PricingError)
  assert.throws(() => priceOrder(menu, 'plate', []), PricingError)
})

test('the right PIN signs in, a wrong one does not', () => {
  assert.equal(auth.pinMatches('4821'), true)
  assert.equal(auth.pinMatches('4822'), false)
  assert.equal(auth.pinMatches(''), false)
})

test('admin functions accept a session token, not the PIN', () => {
  const { token } = auth.issueSession()
  assert.equal(auth.checkAdminPin({ authorization: `Bearer ${token}` }).allowed, true)
  assert.equal(auth.checkAdminPin({ 'x-admin-pin': '4821' }).allowed, false)
  assert.equal(auth.checkAdminPin({ authorization: 'Bearer 4821' }).allowed, false)
  assert.equal(auth.checkAdminPin({}).allowed, false)
})

test('expired or altered sessions are refused', () => {
  const old = auth.issueSession(Date.now() - auth.SESSION_MS - 1000)
  assert.equal(auth.verifySession(old.token), false)
  const { token } = auth.issueSession()
  const [payload, sig] = token.split('.')
  const longer = Buffer.from(JSON.stringify({ exp: Date.now() + 1e10, n: 'x' })).toString('base64url')
  assert.equal(auth.verifySession(`${longer}.${sig}`), false)
  assert.equal(auth.verifySession(`${payload}.${sig.slice(0, -2)}AA`), false)
})

test('changing the PIN signs everyone out', () => {
  const { token } = auth.issueSession()
  process.env.ADMIN_PIN = '9999'
  assert.equal(auth.verifySession(token), false)
  process.env.ADMIN_PIN = '4821'
  assert.equal(auth.verifySession(token), true)
})
