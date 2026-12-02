// Works out an order's lines and total from the saved menu.
// The browser only says WHICH dishes and HOW MANY; names and prices always come from the
// menu here, so nobody can change what they pay.
const path = require('path')
const { pathToFileURL } = require('url')

class PricingError extends Error {}

let defaultsPromise
function loadDefaultMenu() {
  if (!defaultsPromise) {
    const file = pathToFileURL(path.join(__dirname, '..', '..', 'src', 'data', 'menu.js')).href
    defaultsPromise = import(file).catch(err => {
      defaultsPromise = null
      throw err
    })
  }
  return defaultsPromise
}

// Same rule as the website: a saved list wins, an empty or missing one falls back to menu.js.
async function loadMenu(db) {
  const doc = await db.collection('menu_config').findOne({ _id: 'current' })
  if (doc?.plateItems?.length && doc?.trayItems?.length) {
    return { plateItems: doc.plateItems, trayItems: doc.trayItems, addOns: doc.addOns || [] }
  }
  const defaults = await loadDefaultMenu()
  return {
    plateItems: doc?.plateItems?.length ? doc.plateItems : defaults.plateItems,
    trayItems:  doc?.trayItems?.length  ? doc.trayItems  : defaults.trayItems,
    addOns:     doc ? (doc.addOns || []) : [],
  }
}

const cents = n => Math.round(n * 100) / 100

function wholeQty(qty, min, max) {
  return Number.isInteger(qty) && qty >= min && qty <= max
}

function validPrice(p) {
  return typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 10000
}

function priceOrder(menu, orderType, items, addOns) {
  if (!['plate', 'tray'].includes(orderType)) throw new PricingError('Invalid order type')
  if (!Array.isArray(items) || items.length === 0 || items.length > 20) throw new PricingError('Invalid items')
  if (addOns !== undefined && (!Array.isArray(addOns) || addOns.length > 20)) throw new PricingError('Invalid add-ons')

  const list = orderType === 'plate' ? menu.plateItems : menu.trayItems
  const counts = {}
  for (const line of items) {
    if (!line || typeof line.id !== 'string' || !wholeQty(line.qty, 1, 50)) throw new PricingError('Invalid items')
    counts[line.id] = (counts[line.id] || 0) + line.qty
  }

  const pricedItems = Object.entries(counts).map(([id, qty]) => {
    const dish = (list || []).find(m => m.id === id)
    if (!dish || dish.available === false || !validPrice(dish.price)) {
      throw new PricingError('One of your dishes is no longer on the menu. Please refresh and try again.')
    }
    if (qty > 50) throw new PricingError('Invalid items')
    return { id, name: String(dish.name || id).slice(0, 150), price: dish.price, qty }
  })

  const addOnCounts = {}
  for (const line of addOns || []) {
    if (!line || typeof line.id !== 'string' || !wholeQty(line.qty, 0, 50)) throw new PricingError('Invalid add-ons')
    if (line.qty > 0) addOnCounts[line.id] = (addOnCounts[line.id] || 0) + line.qty
  }

  const pricedAddOns = Object.entries(addOnCounts).map(([id, qty]) => {
    const extra = (menu.addOns || []).find(a => a.id === id)
    const offered = extra
      && extra.available
      && (extra.orderTypes || ['plate', 'tray']).includes(orderType)
      && (!extra.triggerItems?.length || extra.triggerItems.some(t => counts[t] > 0))
    if (!offered || !validPrice(extra.price) || qty > 50) {
      throw new PricingError('One of your extras is no longer available. Please refresh and try again.')
    }
    return { id, name: String(extra.name || id).slice(0, 150), price: extra.price, qty }
  })

  const total = cents(
    pricedItems.reduce((s, i) => s + i.price * i.qty, 0)
    + pricedAddOns.reduce((s, a) => s + a.price * a.qty, 0)
  )
  return { items: pricedItems, addOns: pricedAddOns, total }
}

module.exports = { priceOrder, loadMenu, PricingError }
