import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOrders } from '../server/orders.js'
import { createHash, createHmac } from 'node:crypto'
import { connectOrders } from '../src/vk-store.js'

test('VK проверяет подпись, среду, цену, повторные уведомления и возврат', (t) => {
  assert.throws(() => createOrders({ appId: '12345', secret: 'fixture', price: 2 ** 53, path: ':memory:' }))
  const secret = 'fixture',
    appId = '12345'
  const server = createOrders({ appId, secret, price: 15, path: ':memory:', now: () => 1800000000000 })
  t.after(() => server.close())
  const launch = { vk_app_id: appId, vk_ts: '1800000000', vk_user_id: '56' }
  launch.sign = createHmac('sha256', secret)
    .update(new URLSearchParams(launch).toString())
    .digest('base64url')
  const check = () => server.entitlement(launch).owned
  assert.equal(check(), false)
  assert.equal(server.entitlement({ ...launch, vk_user_id: '99' }), null)
  const send = (type, fields) => {
    const data = {
      user_id: '56',
      receiver_id: '56',
      app_id: appId,
      order_id: '5748',
      notification_type: type,
      ...fields,
    }
    const text = Object.entries(data)
      .sort()
      .map((pair) => pair.join('='))
      .join('')
    data.sig = createHash('md5')
      .update(text + secret)
      .digest('hex')
    return server.callback(data)
  }
  const item = { item: 'prism_paint' }
  assert.ok(server.callback({ ...item, sig: 'bad' }).error)
  assert.ok(send('get_item', item).error)
  assert.equal(send('get_item_test', item).response.price, 15)
  const order = { item_id: item.item, item_price: '15', status: 'chargeable' }
  const status = (data) => send('order_status_change_test', data)
  assert.ok(status({ ...order, item_price: 1 }).error)
  assert.ok(status({ ...order, item_price: '15e0' }).error)
  assert.ok(status({ ...order, receiver_id: '88' }).error)
  assert.equal(check(), false)
  const first = status(order)
  assert.equal(check(), true)
  assert.deepEqual(status(order), first)
  status({ ...order, status: 'refunded' })
  status(order)
  assert.equal(check(), false)
})
test('VK Bridge не выдаёт товар без серверного подтверждения', async (t) => {
  const previous = global.fetch
  t.after(() => {
    global.fetch = previous
  })
  let owned = false
  global.fetch = async () => Response.json({ price: 15, owned })
  const platform = {}
  const bridge = { supportsAsync: async () => true, send: async () => ({ status: 'cancel' }) }
  await connectOrders(platform, bridge, new URLSearchParams('sign=test'), 'prism_paint')
  assert.equal(await platform.buy(), false)
  assert.equal(platform.premium, false)
  bridge.send = async () => {
    owned = true
    return { status: 'success' }
  }
  assert.equal(await platform.buy(), true)
  assert.equal(platform.premium, true)
})
