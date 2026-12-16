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
export async function connectYandexStore(
  p,
  payments,
  player,
  progressKey,
  limit,
  walletPrefix = progressKey
) {
  // При смене версии прогресса сохраняем прежний резерв и историю чеков.
  const walletKey = walletPrefix + '_reserve'
  const orderKey = walletPrefix + '_order'
  let order = null
  async function readOrder() {
    const saved = (await limit(player.getData([orderKey])))[orderKey]
    // Пустой снимок SDK не опровергает уже открытый в этом сеансе заказ.
    if (saved == null) return
    if (
      !ids.includes(saved.id) ||
      typeof saved.request !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(saved.request) ||
      (saved.credit !== undefined &&
        (typeof saved.credit !== 'string' || !/^[a-f0-9]{64}$/.test(saved.credit))) ||
      (order?.credit && saved.credit && order.credit !== saved.credit) ||
      (order && (order.request !== saved.request || order.id !== saved.id))
    )
      throw Error('Unresolved order')
    if (!order || saved.credit) order = structuredClone(saved)
    return saved.credit
  }
  async function clearOrder() {
    await limit(player.setData({ [orderKey]: null }, true))
    order = null
    p.orderStatus = null
  }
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
  async function collect(receipt, match) {
    const { purchaseToken, productID } = receipt
    if (
      !p.authorized ||
      typeof purchaseToken !== 'string' ||
      !purchaseToken ||
      !player ||
      !catalog[productID]?.amount ||
      typeof payments.consumePurchase !== 'function'
    )
      throw Error('Missing receipt')
    const fingerprint = await receiptKey(purchaseToken)
    const w = await wallet()
    if (match && order.credit && !w.seen.includes(order.credit)) throw Error('Unconfirmed wallet')
    if (!w.seen.includes(fingerprint)) {
      w.seen.push(fingerprint)
      w.balance += catalog[productID].amount
    }
    if (w.seen.length > 1800 || !Number.isSafeInteger(w.balance)) throw Error('Wallet limit')
    // The platform may return a cached wallet after a failed network write.
    // Always confirm the save before consuming, even on a retry.
    const update = { [walletKey]: w }
    // Сохраняем связь именно этого заказа с начислением до необратимого погашения.
    if (match) update[orderKey] = { ...order, credit: fingerprint }
    await limit(player.setData(update, true))
    if (match) {
      order = update[orderKey]
      p.orderStatus = 'credited'
    }
    p.reserve = w.balance
    await limit(payments.consumePurchase(purchaseToken))
    if (w.seen.length > 256) {
      const unsettled = await limit(payments.getPurchases())
      const keep = new Set(
        await Promise.all(unsettled.filter((p) => p.purchaseToken).map((p) => receiptKey(p.purchaseToken)))
      )
      w.seen = w.seen.filter((v, i) => keep.has(v) || order?.credit === v || i >= w.seen.length - 128)
      await limit(player.setData({ [walletKey]: w }, true))
    }
  }
  async function restore(manual = false) {
    // Пока права и резерв не сверены, сбой сети не должен разрешать повторную оплату.
    p.pending = true
    p.reserveVerified = false
    const list = await limit(payments.getPurchases())
    if (
      !Array.isArray(list) ||
      list.some(
        (x) =>
          typeof x?.productID !== 'string' ||
          !x.productID ||
          (ids.includes(x.productID) && (typeof x.purchaseToken !== 'string' || !x.purchaseToken.trim()))
      )
    )
      throw Error('Invalid purchases')
    const signedIn = p.authorized && !!player
    const storedCredit = signedIn && (await readOrder())
    // Пустой список, чужой заказ и строка с другим товаром не доказывают отмену.
    const owned = []
    if (order && p.premium) owned.push(PRODUCT)
    if (order && p.effect) owned.push(EFFECT)
    let settled = false,
      unsettled = false
    for (const row of list) {
      const match = order && row.productID === order.id && row.developerPayload === order.request
      if (order && (row.productID === order.id || row.developerPayload === order.request)) {
        if (!match || settled || typeof row.purchaseToken !== 'string' || !row.purchaseToken) continue
        if (order.credit && order.credit !== (await receiptKey(row.purchaseToken))) continue
      }
      if (ids.includes(row.productID) && !catalog[row.productID].amount) owned.push(row.productID)
      if (signedIn && ids.includes(row.productID) && catalog[row.productID].amount) {
        try {
          await collect(row, match)
        } catch {
          unsettled = true
          continue
        }
      }
      if (match) settled = true
    }
    applyStore(p, owned, [])
    if (signedIn) {
      if (settled) await clearOrder()
      const w = await wallet()
      p.reserve = w.balance
      const credited = order?.credit && w.seen.includes(order.credit)
      // Площадка уже погасила чек, но ответ consume мог не дойти.
      // При явной сверке отпечаток должен быть прочитан и из заказа,
      // и из кошелька. Один лишь пустой ответ SDK ничего не доказывает.
      if (
        manual &&
        !unsettled &&
        credited &&
        storedCredit === order.credit &&
        catalog[order.id].amount &&
        !list.some((row) => row.productID === order.id || row.developerPayload === order.request)
      )
        await clearOrder()
      p.orderStatus = !order ? null : credited ? 'credited' : 'waiting'
      p.reserveVerified = !unsettled && (!order?.credit || !!credited)
    }
    p.pending = unsettled || !!order
    if (
      import.meta.env?.MODE === 'yandex-restore' ||
      !p.authorized ||
      !player ||
      typeof payments.purchase !== 'function'
    )
      return !p.pending
    const products = await limit(payments.getCatalog())
    // Снимок цены не должен меняться вместе с объектом каталога SDK.
    const offers = products
      .filter(
        (x) =>
          ids.includes(x?.id) &&
          typeof x.price === 'string' &&
          x.price.trim() &&
          (!catalog[x.id].amount || typeof payments.consumePurchase === 'function')
      )
      .map((x) => ({
        id: x.id,
        price: x.price,
        priceValue: x.priceValue,
        priceCurrencyCode: x.priceCurrencyCode,
        getPriceCurrencyImage:
          typeof x.getPriceCurrencyImage === 'function' ? x.getPriceCurrencyImage.bind(x) : undefined,
      }))
    applyStore(p, owned, offers)
    return !p.pending
  }
  p.restore = () => restore(true)
  // Во время приостановки продаж каталог и создание заказа не попадают в архив.
  if (import.meta.env?.MODE !== 'yandex-restore')
    p.buy = async (id = PRODUCT) => {
      const offer = p.offers?.[id]
      if (!ids.includes(id) || !p.authorized || !offer || p.pending) return false
      p.changed = false
      // За время показа витрины товар могли купить на другом устройстве или переоценить.
      if (!(await restore())) return false
      const current = p.offers[id]
      if (!current) return (id === PRODUCT && p.premium) || (id === EFFECT && p.effect)
      if (['price', 'priceCurrencyCode', 'priceValue'].some((key) => offer[key] !== current[key])) {
        p.changed = true
        return false
      }
      p.pending = true
      p.reserveVerified = false
      try {
        const request = crypto.randomUUID()
        const intent = { id, request }
        // До ответа setData окно не открываем. Не храним в профиле платёжный токен.
        await limit(player.setData({ [orderKey]: intent }, true))
        order = intent
        p.orderStatus = 'waiting'
        const receipt = await payments.purchase({ id, developerPayload: request })
        if (
          receipt?.productID !== id ||
          typeof receipt.purchaseToken !== 'string' ||
          !receipt.purchaseToken ||
          (receipt.developerPayload != null && receipt.developerPayload !== request)
        )
          return false
        if (catalog[id].amount) await collect(receipt, true)
        else {
          if (id === PRODUCT) {
            p.premium = p.golden = true
            p.product = null
          }
          if (id === EFFECT) p.effect = true
          delete p.offers[id]
        }
        await clearOrder()
      } catch {
        // Отмена и потерянный ответ могут выглядеть одинаково. Нужна явная сверка, не новый заказ.
        return false
      }
      p.pending = false
      return true
    }
  p.withdraw = async (state) => {
    if (!p.authorized || !player || !p.write || (p.pending && !p.reserveVerified)) return false
    const w = await wallet()
    if (w.balance < 100 || (order?.credit && !w.seen.includes(order.credit))) return false
    w.balance -= 100
    const next = {
      ...state,
      [BALANCE]: state[BALANCE] + 100,
      updated: Math.max(state.updated + 1, Date.now()),
    }
    try {
      await limit(player.setData({ [walletKey]: w, [progressKey]: next }, true))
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
  await restore()
}
