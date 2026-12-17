import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { stringify } from 'node:querystring'
import { DatabaseSync } from 'node:sqlite'
import { PRODUCT as product } from '../src/product.js'
const digits = (s) => /^[1-9]\d{0,15}$/.test(s) && Number.isSafeInteger(Number(s))
const equal = (a, b) =>
  typeof b === 'string' &&
  Buffer.byteLength(b) === a.length &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b))
const error = (error_code, error_msg) => ({ error: { error_code, error_msg, critical: true } })

export function createOrders({ appId, secret, price, path, mode = 'test', now = () => Date.now() }) {
  if (
    !digits(appId) ||
    !secret ||
    !Number.isSafeInteger(price) ||
    price < 1 ||
    !path ||
    !['test', 'live'].includes(mode)
  )
    throw new Error('Проверьте параметры VK и путь к БД')
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY, app TEXT NOT NULL, env TEXT NOT NULL,
    external_id TEXT NOT NULL, receiver TEXT NOT NULL, price INTEGER NOT NULL,
    status TEXT NOT NULL, UNIQUE(app,env,external_id)
  )`)
  const select = db.prepare('SELECT * FROM orders WHERE app=? AND env=? AND external_id=?')
  const owned = db.prepare(
    "SELECT 1 FROM orders WHERE app=? AND env=? AND receiver=? AND status='chargeable'"
  )
  const has = (uid) => !!owned.get(appId, mode, uid)

  const pending = db.prepare("SELECT 1 FROM orders WHERE app=? AND env=? AND receiver=? AND status='new'")
  const awaiting = (uid) => !!pending.get(appId, mode, uid)

  function entitlement(data) {
    const { vk_user_id: uid, vk_app_id: app, vk_ts: ts, sign } = data
    const params = Object.keys(data)
      .filter((k) => k.startsWith('vk_'))
      .sort()
      .map((k) => [k, data[k]])
    const expected = createHmac('sha256', secret)
      .update(stringify(Object.fromEntries(params)))
      .digest('base64url')
    if (
      app !== appId ||
      !digits(uid) ||
      !digits(ts) ||
      Math.abs(now() / 1000 - Number(ts)) > 86400 ||
      !equal(expected, sign) ||
      (data.vk_client && data.vk_client !== 'vk')
    )
      return null
    return { owned: has(uid), price }
  }
  function callback(data, { allowNew = true } = {}) {
    const {
      sig,
      app_id,
      notification_type,
      order_id,
      user_id,
      receiver_id,
      item,
      item_id,
      item_price,
      status,
    } = data
    const input = Object.keys(data)
      .filter((k) => k !== 'sig')
      .sort()
      .map((k) => k + '=' + data[k])
      .join('')
    // VK's notification protocol specifies MD5 of sorted pairs plus the app secret.
    const expected = createHash('md5')
      .update(input + secret)
      .digest('hex')
    if (!equal(expected, sig) || app_id !== appId) return error(10, 'Invalid signature or application')
    const suffix = mode === 'test' ? '_test' : ''
    if (
      !digits(order_id) ||
      !digits(user_id) ||
      (receiver_id && receiver_id !== '0' && receiver_id !== user_id)
    )
      return error(100, 'Invalid order or user')
    const key = [appId, mode, order_id]
    if (notification_type === 'get_item' + suffix) {
      if (item !== product || has(user_id)) return error(20, 'Item unavailable')
      if (!allowNew && !select.get(...key)) return error(20, 'Sales paused')
      if (allowNew)
        db.prepare(
          "INSERT OR IGNORE INTO orders(app,env,external_id,receiver,price,status) SELECT ?,?,?,?,?,'new' WHERE NOT EXISTS (SELECT 1 FROM orders WHERE app=? AND env=? AND receiver=? AND status IN ('new','chargeable'))"
        ).run(...key, user_id, price, appId, mode, user_id)
      const row = select.get(...key)
      if (!row || row.receiver !== user_id || row.status !== 'new') return error(100, 'Invalid order')
      return {
        response: {
          item_id: product,
          title: 'Хром',
          price: row.price,
          discount: 0,
          expiration: 600,
        },
      }
    }
    if (notification_type !== 'order_status_change' + suffix) return error(100, 'Unsupported notification')
    const row = select.get(...key)
    if (
      !row ||
      row.receiver !== user_id ||
      item_id !== product ||
      !digits(item_price) ||
      Number(item_price) !== row.price ||
      !['chargeable', 'refunded'].includes(status)
    )
      return error(100, 'Invalid order data')
    if (status === 'chargeable' && row.status === 'new' && has(user_id)) return error(20, 'Already purchased')
    db.prepare("UPDATE orders SET status=? WHERE id=? AND status!='refunded'").run(status, row.id)
    return { response: { order_id: Number(order_id), app_order_id: row.id } }
  }
  return { callback, entitlement, has, awaiting, close: () => db.close() }
}
