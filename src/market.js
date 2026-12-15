import { PRODUCT, EFFECT, BALANCE, catalog, ids } from './product.js'
export function applyStore(p, owned, products) {
  p.offers = Object.fromEntries(
    products.filter((x) => ids.includes(x.id) && x.price && !owned.includes(x.id)).map((x) => [x.id, x])
  )
  p.effect = owned.includes(EFFECT)
  p.premium = owned.includes(PRODUCT)
  p.golden = p.premium
  p.product = p.offers[PRODUCT] || null
}
export function lockMarket(p) {
  let pending = false
  for (const name of ['buy', 'restore', 'withdraw']) {
    const fn = p[name]
    if (!fn) continue
    p[name] = async (...args) => {
      if (pending || p.conflict) return false
      pending = true
      try {
        return await fn(...args)
      } finally {
        pending = false
      }
    }
  }
}

async function receiptKey(purchaseToken) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(purchaseToken))
  return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('')
}
export async function connectYandexStore(p, payments, player, key, limit) {
  const walletKey = key + '_reserve'
  async function wallet() {
    const data = await limit(player.getData([walletKey]))
    const w = data[walletKey] ?? { balance: 0, seen: [] }
    if (
      !Number.isSafeInteger(w.balance) ||
      w.balance < 0 ||
      !Array.isArray(w.seen) ||
      w.seen.some((v) => typeof v !== 'string' || v.length !== 64)
    )
      throw Error('Invalid wallet')
    return structuredClone(w)
  }
  async function collect(receipt) {
    const { purchaseToken, productID } = receipt
    if (!p.authorized || !purchaseToken || !player || !catalog[productID]?.amount)
      throw Error('Missing receipt')
    const fingerprint = await receiptKey(purchaseToken)
    const w = await wallet()
    if (!w.seen.includes(fingerprint)) {
      w.seen.push(fingerprint)
      w.balance += catalog[productID].amount
    }
    if (w.seen.length > 1800 || !Number.isSafeInteger(w.balance)) throw Error('Wallet limit')
    // The platform may return a cached wallet after a failed network write.
    // Always confirm the save before consuming, even on a retry.
    await limit(player.setData({ [walletKey]: w }, true))
    p.reserve = w.balance
    await limit(payments.consumePurchase(purchaseToken))
    if (w.seen.length > 256) {
      const unsettled = await limit(payments.getPurchases())
      const keep = new Set(
        await Promise.all(unsettled.filter((p) => p.purchaseToken).map((p) => receiptKey(p.purchaseToken)))
      )
      w.seen = w.seen.filter((v, i) => keep.has(v) || i >= w.seen.length - 128)
      await limit(player.setData({ [walletKey]: w }, true))
    }
  }
  p.restore = async () => {
    p.pending = false
    const list = await limit(payments.getPurchases())
    const owned = list.map((x) => x.productID)
    applyStore(p, owned, [])
    if (p.authorized && player) {
      for (const row of list)
        if (ids.includes(row.productID) && catalog[row.productID].amount) {
          try {
            await collect(row)
          } catch {
            p.pending = true
          }
        }
      p.reserve = (await wallet()).balance
    }
    const products = await limit(payments.getCatalog())
    applyStore(
      p,
      owned,
      products.filter(
        (x) => p.authorized && player && (!catalog[x.id]?.amount || (player && payments.consumePurchase))
      )
    )
    return !p.pending
  }
  p.buy = async (id = PRODUCT) => {
    if (!ids.includes(id) || !p.authorized || !p.offers?.[id] || p.pending) return false
    const receipt = await payments.purchase({ id })
    if (receipt?.productID !== id) return false
    if (catalog[id].amount) {
      p.pending = true
      await collect(receipt)
      p.pending = false
    } else {
      if (id === PRODUCT) {
        p.premium = p.golden = true
        p.product = null
      }
      if (id === EFFECT) p.effect = true
      delete p.offers[id]
    }
    return true
  }
  p.withdraw = async (state) => {
    if (!p.authorized || !player || !p.write) return false
    const w = await wallet()
    if (w.balance < 100) return false
    w.balance -= 100
    const next = {
      ...state,
      [BALANCE]: state[BALANCE] + 100,
      updated: Math.max(state.updated + 1, Date.now()),
    }
    try {
      await limit(player.setData({ [walletKey]: w, [key]: next }, true))
    } catch (err) {
      p.conflict = true
      p.reread?.()
      throw err
    }
    p.reserve = w.balance
    Object.assign(state, next)
    return true
  }
  lockMarket(p)
  await p.restore()
}
