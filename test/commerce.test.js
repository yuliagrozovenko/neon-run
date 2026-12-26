import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { once } from 'node:events'
import { application } from '../server/http.js'
import { createService } from '../server/service.js'
import { createOrders } from '../server/orders.js'
import { digest } from '../server/service.js'
import { site } from '../server/web.js'
import { connectYandexStore } from '../src/market.js'
import { host } from '../src/host.js'
import { ids, PRODUCT, EFFECT, BALANCE } from '../src/product.js'
import { fresh, readSave } from '../src/campaign.js'

const now = 1800000000000
const env = {
  VK_DATABASE: ':memory:',
  VK_APP_ID: '123',
  VK_SECRET: 'fixture-local-vk',
  VK_MODE: 'test',
  VK_TESTERS: 'vk:42,ok:42',
  OK_APP_ID: '234',
  OK_APP_SECRET: 'fixture-local-ok',
  OK_APP_KEY: 'public-fixture',
  VK_PRICES_VK: JSON.stringify(Object.fromEntries(ids.map((id, i) => [id, i + 1]))),
  VK_PRICES_OK: JSON.stringify(Object.fromEntries(ids.map((id, i) => [id, 7 * (i + 1)]))),
}
function launch(network = 'vk', uid = '42', ts = network === 'ok' ? now : now / 1000) {
  const p = { vk_app_id: '123', vk_client: network, vk_ts: String(ts), vk_user_id: uid }
  if (network === 'ok') Object.assign(p, { vk_ok_user_id: '91', vk_ok_app_id: '234' })
  const text = new URLSearchParams(Object.entries(p).sort()).toString()
  return text + '&sign=' + createHmac('sha256', env.VK_SECRET).update(text).digest('base64url')
}
function signed(p, ok = false) {
  const text = Object.keys(p)
    .sort()
    .map((k) => k + '=' + p[k])
    .join('')
  return {
    ...p,
    sig: createHash('md5')
      .update(text + (ok ? env.OK_APP_SECRET : env.VK_SECRET))
      .digest('hex'),
  }
}
function setup(t, settings = env, web) {
  let time = now
  const s = createService(settings, { clock: () => time, web })
  t.after(() => s.close())
  const enter = (...args) => s.api('session', { launch: launch(...args) })
  const vk = enter(),
    ok = enter('ok')
  return { s, vk, ok, enter, tick: (n) => (time += n) }
}
function vkNotice(item, extra = {}) {
  return signed({
    app_id: '123',
    user_id: '42',
    receiver_id: '42',
    item,
    order_id: '101',
    notification_type: 'get_item_test',
    ...extra,
  })
}
const okQuote = (item) =>
  signed({ notification_type: 'get_item', site: 'ok', app_id: '234', user_id: '91', receiver_id: '91', item })
const okNotice = (product_code, extra = {}) =>
  signed(
    {
      method: 'callbacks.payment',
      application_key: env.OK_APP_KEY,
      transaction_time: '2026-12-01 10:00:00',
      transaction_id: '9876543212345678910',
      uid: '91',
      product_code,
      amount: '21',
      currency: 'OK',
      ...extra,
    },
    true
  )
test('signed sessions separate networks, refuse stale launches and reject stale save revisions', (t) => {
  const { s, vk, ok, enter, tick } = setup(t)
  assert.throws(() => s.api('session', { launch: launch() + '&vk_user_id=42' }))
  assert.throws(() => enter('vk', '42', now / 1000 - 601))
  assert.throws(() => s.api('session', { launch: launch().replace('42', '43') }))
  assert.deepEqual(enter('vk', '88').state.prices, {})
  assert.throws(() => s.api('save', { revision: 0, profile: {} }, vk.token))
  const data = { profile: fresh(), revision: 0 }
  assert.equal(s.api('save', data, vk.token).revision, 1)
  assert.throws(() => s.api('save', data, vk.token), { status: 409 })
  assert.deepEqual(enter().profile, fresh())
  assert.equal(enter('ok').profile, null)
  assert.throws(() => s.api('checkout', { sku: PRODUCT, price: 7 }, vk.token))
  assert.equal(ok.state.network, 'ok')
  tick(43200001)
  assert.throws(() => s.api('state', {}, vk.token), { status: 401 })
})
test('extended server profiles reject older writes even with a current revision, but allow early replays', (t) => {
  const { s, vk, enter } = setup(t)
  const legacy = { ...fresh(), level: 160, stars: Array(160).fill(3), medals: [160], updated: 100 }
  assert.equal(s.api('save', { revision: 0, profile: legacy }, vk.token).revision, 1)
  const progress = {
    ...legacy,
    cups: true,
    level: 500,
    stars: Array(499).fill(3),
    medals: [160, 499],
    updated: 200,
  }
  assert.equal(s.api('save', { revision: 1, profile: progress }, vk.token).revision, 2)
  const old = enter()
  for (const profile of [
    { ...legacy, updated: 300 },
    { ...progress, stars: Array(499).fill(2) },
    { ...progress, medals: [160] },
  ]) {
    assert.throws(() => s.api('save', { revision: old.revision, profile }, old.token), { status: 409 })
  }
  assert.deepEqual(enter().profile, progress)
  const replay = { ...progress, level: 3, updated: 301 }
  assert.equal(s.api('save', { revision: old.revision, profile: replay }, old.token).revision, 3)
  assert.deepEqual(enter().profile, replay)
})
test('a valid signed profile is not blocked by a damaged unused Bridge snapshot', async (t) => {
  const { s, vk, enter } = setup(t, { ...env, VK_MODE: 'off' })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body)
    const op = String(url).slice('/api/game/'.length)
    return Response.json(s.api(op, body, init.headers.authorization?.slice(7)))
  })
  const stub = { supportsAsync: async () => false }
  const query = new URLSearchParams(launch())
  const platform = () => ({ identity: 'vk_42', progressBlocked: true, remote: fresh() })
  const noServerSnapshot = platform()
  await host(noServerSnapshot, stub, query, readSave)
  assert.equal(noServerSnapshot.progressBlocked, true)
  const progress = { ...fresh(), cups: true, level: 500, stars: Array(499).fill(3), updated: 200 }
  s.api('save', { revision: 0, profile: progress }, vk.token)
  const authoritative = platform()
  await host(authoritative, stub, query, readSave)
  assert.deepEqual(authoritative.remote, progress)
  assert.equal(authoritative.progressBlocked, false)
  await authoritative.write({ ...progress, level: 6, updated: 301 })
  assert.equal(enter().profile.level, 6)
})
test('VK confirmation, repeat delivery, transfer and refund are idempotent', (t) => {
  const { s, vk, enter } = setup(t)
  const { item } = s.api('checkout', { sku: ids[2], price: 3 }, vk.token)
  const status = (extra = {}) =>
    vkNotice(item, {
      notification_type: 'order_status_change_test',
      item_id: ids[2],
      item_price: '3',
      status: 'chargeable',
      ...extra,
    })
  assert.throws(() => s.vkCallback(status()))
  assert.throws(() => s.vkCallback(vkNotice(item, { notification_type: 'get_item' })))
  assert.equal(s.vkCallback(vkNotice(item)).response.price, 3)
  for (const extra of [{ item_price: '2' }, { item_id: EFFECT }, { order_id: '102' }, { receiver_id: '3' }])
    assert.throws(() => s.vkCallback(status(extra)))
  const paid = s.vkCallback(status())
  assert.deepEqual(s.vkCallback(status()), paid)
  assert.equal(enter().state.reserve, 100)
  const body = { profile: fresh(), revision: 0, request: 'one-unique-transfer' }
  const r = s.api('withdraw', body, vk.token)
  assert.equal(r.profile[BALANCE], fresh()[BALANCE] + 100)
  assert.deepEqual(s.api('withdraw', body, vk.token), r)
  assert.equal(enter().state.reserve, 0)
  assert.throws(() => s.api('withdraw', { ...body, request: 'two-unique-transfer', revision: 1 }, vk.token))
  const refund = status({ status: 'refunded' })
  s.vkCallback(refund)
  s.vkCallback(refund)
  assert.throws(() => s.vkCallback(status()))
  assert.equal(enter().state.reserve, -100)
})
test('OK quote cannot grant goods. Only separate callback with the correct payer and amount can', (t) => {
  const { s, ok, enter } = setup(t)
  const create = () => s.api('checkout', { sku: ids[2], price: 21 }, ok.token).item
  const item = create()
  assert.throws(() => s.okCallback(okNotice(item)))
  assert.equal(s.vkCallback(okQuote(item)).response.item_id, item)
  assert.equal(enter('ok').state.reserve, 0)
  assert.throws(() =>
    s.vkCallback(
      vkNotice(item, {
        notification_type: 'order_status_change_test',
        item_price: '21',
        status: 'chargeable',
        item_id: item,
      })
    )
  )
  for (const extra of [{ uid: '42' }, { amount: '20' }, { application_key: 'invalid' }, { currency: 'RUB' }])
    assert.throws(() => s.okCallback(okNotice(item, extra)))
  assert.throws(() => s.okCallback({ ...okNotice(item), sig: 'bad' }), { status: 401 })
  assert.equal(s.okCallback(okNotice(item)), true)
  assert.equal(s.okCallback(okNotice(item)), true)
  assert.throws(() => s.okCallback(okNotice(item, { transaction_id: '1' })))
  const other = create()
  s.vkCallback(okQuote(other))
  assert.throws(() => s.okCallback(okNotice(other)))
  assert.equal(enter('ok').state.reserve, 100)
  assert.equal(enter().state.reserve, 0)
})
test('HTTP and Bridge wait for the signed OK callback and restore the permanent purchase', async (t) => {
  const server = application(env, { clock: () => now })
  t.after(() => server.close())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = 'http://127.0.0.1:' + server.address().port
  const original = global.fetch
  global.fetch = (url, options) => original(address + url, options)
  t.after(() => (global.fetch = original))
  const query = new URLSearchParams(launch('ok'))
  const post = (body) => fetch('/api/vk/callback', { method: 'POST', body: new URLSearchParams(body) })
  const pay = (p) => fetch('/api/ok/callback?' + new URLSearchParams(p))
  let sale
  const p = {}
  await host(
    p,
    {
      supportsAsync: async () => true,
      send: async (method, { item }) => {
        assert.equal(method, 'VKWebAppShowOrderBox')
        sale = item
        assert.equal((await (await post(okQuote(item))).json()).response.price, 14)
        return { status: 'cancel' }
      },
    },
    query,
    readSave
  )
  assert.equal(await p.buy(EFFECT), false)
  assert.equal(p.effect, false)
  const wrong = await pay({ ...okNotice(sale), sig: 'bad' })
  assert.equal(wrong.headers.get('Invocation-error'), '104')
  assert.equal(await (await pay(okNotice(sale, { amount: '14' }))).json(), true)
  assert.equal(await p.restore(), true)
  assert.equal(p.effect, true)
  assert.equal(p.offers[EFFECT], undefined)
  const a = await post(vkNotice('fake'))
  assert.ok((await a.json()).error)
})
test('OK without an order capability keeps profile and old purchases without opening new orders', async (t) => {
  const { s, ok, enter } = setup(t)
  const { item } = s.api('checkout', { sku: EFFECT, price: 14 }, ok.token)
  s.vkCallback(okQuote(item))
  assert.equal(s.okCallback(okNotice(item, { amount: '14' })), true)
  const profile = { ...fresh(), [BALANCE]: 73 }
  s.api('save', { revision: ok.revision, profile }, ok.token)
  let balance = profile[BALANCE]
  const calls = []
  const original = global.fetch
  global.fetch = async (url, options) => {
    const route = url.split('/').at(-1)
    calls.push(route)
    assert.ok(['session', 'save', 'state'].includes(route), 'Only profile operations are allowed')
    return Response.json(s.api(route, JSON.parse(options.body), options.headers.authorization?.slice(7)))
  }
  t.after(() => (global.fetch = original))
  for (const result of ['missing', 'throws', 'invalid']) {
    const client = { identity: 'test-ok' }
    const bridgeCalls = []
    await host(
      client,
      {
        supportsAsync: async (method) => {
          bridgeCalls.push(['supportsAsync', method])
          if (result === 'throws') throw Error('Bridge unavailable')
          return result === 'invalid' ? 'false' : false
        },
        send: async (method) => bridgeCalls.push(['send', method]),
      },
      new URLSearchParams(launch('ok')),
      readSave
    )
    assert.equal(client.remote[BALANCE], balance)
    assert.equal(client.effect, true)
    assert.deepEqual(client.offers, {})
    const before = calls.length
    assert.equal(await client.buy(ids[2]), false)
    assert.equal(calls.length, before)
    assert.equal(await client.restore(), true)
    assert.equal(client.effect, true)
    assert.deepEqual(client.offers, {})
    balance++
    await client.write({ ...profile, [BALANCE]: balance })
    assert.deepEqual(bridgeCalls, [['supportsAsync', 'VKWebAppShowOrderBox']])
  }
  assert.equal(enter('ok').profile[BALANCE], 76)
  assert.deepEqual(calls, Array(3).fill(['session', 'state', 'save']).flat())
})
function yandexFixture() {
  const client = { authorized: true, write() {} },
    data = {},
    calls = [],
    products = ids.map((id) => ({ id, price: '10 ЯН' })),
    receipts = []
  const player = {
    getData: async () => structuredClone(data),
    setData: async (value, flush) => {
      assert.equal(flush, true)
      Object.assign(data, structuredClone(value))
    },
  }
  const pay = {
    getCatalog: async () => products,
    getPurchases: async () => structuredClone(receipts),
    purchase: async ({ id, developerPayload }) => {
      calls.push(id)
      const row = { productID: id, purchaseToken: 'test-' + calls.length, developerPayload }
      receipts.push(row)
      return row
    },
    consumePurchase: async (token) => {
      const i = receipts.findIndex((r) => r.purchaseToken === token)
      assert.notEqual(i, -1)
      receipts.splice(i, 1)
    },
  }
  const connect = (target = client) => connectYandexStore(target, pay, player, 's', (x) => x)
  return { client, data, calls, products, receipts, pay, player, connect }
}

test('Yandex: failed recovery cannot unlock a second order or spend an unsettled reserve', async () => {
  const { client, data, calls, receipts, pay, connect } = yandexFixture()
  receipts.push({ productID: EFFECT, purchaseToken: 'owned' })
  const { consumePurchase, getPurchases } = pay
  const offline = async () => {
    throw Error('offline')
  }
  pay.consumePurchase = offline
  await connect()
  assert.equal(await client.buy(ids[2]), false)
  assert.equal(client.pending, true)
  assert.equal(data.s_reserve.balance, 100)
  pay.getPurchases = offline
  await assert.rejects(client.restore(), /offline/)
  assert.equal(client.pending, true)
  assert.equal(client.effect, true)
  assert.equal(await client.buy(ids[2]), false)
  assert.equal(await client.withdraw(fresh()), false)
  assert.deepEqual(calls, [ids[2]])
  assert.equal(data.s, undefined)
  Object.assign(pay, { consumePurchase, getPurchases })
  assert.equal(await client.restore(), true)
  assert.equal(client.reserve, 100)
  assert.deepEqual(receipts, [{ productID: EFFECT, purchaseToken: 'owned' }])
  const profile = fresh()
  assert.equal(await client.withdraw(profile), true)
  assert.equal(await client.withdraw(profile), false)
  assert.equal(profile[BALANCE], fresh()[BALANCE] + 100)
  assert.equal(data.s_reserve.balance, 0)
})

test('Yandex: price change requires another click, concurrent clicks and known rights never open a second order', async () => {
  const { client, calls, receipts, products, connect } = yandexFixture()
  await connect()
  assert.equal(client.product.price, '10 ЯН')
  products[0].price = '20 ЯН'
  assert.equal(await client.buy(PRODUCT), false)
  assert.equal(client.changed, true)
  assert.equal(client.product.price, '20 ЯН')
  assert.deepEqual(calls, [])
  assert.deepEqual(await Promise.all([client.buy(PRODUCT), client.buy(PRODUCT)]), [true, false])
  assert.equal(client.premium, true)
  assert.equal(client.product, null)
  receipts.push({ productID: EFFECT, purchaseToken: 'another-device' })
  await client.buy(EFFECT)
  assert.equal(client.effect, true)
  assert.equal(client.offers[EFFECT], undefined)
  assert.deepEqual(calls, [PRODUCT])
})

test('Yandex: an interrupted checkout and a wrong receipt require reconciliation before a retry', async () => {
  for (const reason of ['lost', 'mismatch']) {
    const { client, calls, pay, connect } = yandexFixture()
    const { purchase } = pay
    pay.purchase = async (item) => {
      const row = await purchase(item)
      if (reason === 'lost') throw Error('lost')
      return { ...row, productID: EFFECT }
    }
    await connect()
    assert.equal(await client.buy(PRODUCT), false)
    assert.equal(client.pending, true)
    assert.equal(client.premium, false)
    assert.equal(client.effect, false)
    assert.equal(await client.buy(PRODUCT), false)
    assert.equal(await client.restore(), true)
    assert.equal(client.premium, true)
    assert.equal(client.effect, false)
    assert.equal(await client.buy(PRODUCT), false)
    assert.deepEqual(calls, [PRODUCT])
  }
})

test('Yandex: absent capability or invalid price is not a sellable offer', async () => {
  const { client, pay, products, calls, connect } = yandexFixture()
  pay.consumePurchase = null
  products[0].price = '  '
  products[1].price = 20
  await connect()
  assert.deepEqual(client.offers, {})
  products[0].price = '10 ЯН'
  pay.purchase = undefined
  assert.equal(await client.restore(), true)
  assert.equal(await client.buy(PRODUCT), false)
  assert.deepEqual(client.offers, {})
  assert.deepEqual(calls, [])
})

test('Yandex: a cancel-like error is not proof of cancellation; existing rights remain', async () => {
  const { client, calls, receipts, pay, connect } = yandexFixture()
  receipts.push({ productID: EFFECT, purchaseToken: 'owned' })
  const { purchase, getPurchases } = pay
  pay.purchase = async () => {
    throw Error('cancel')
  }
  await connect()
  assert.equal(await client.buy(PRODUCT), false)
  assert.equal(client.pending, true)
  pay.getPurchases = async () => [{}]
  await assert.rejects(client.restore(), /Invalid purchases/)
  assert.equal(client.effect, true)
  assert.equal(client.pending, true)
  assert.deepEqual(calls, [])
  Object.assign(pay, { purchase, getPurchases })
  assert.equal(await client.restore(), false)
  assert.equal(client.pending, true)
  assert.equal(client.premium, false)
  assert.equal(await client.buy(PRODUCT), false)
  assert.equal(client.effect, true)
  assert.deepEqual(calls, [])
})

test('Yandex: empty or unrelated lists never release a lost order, even after restart', async () => {
  const { client, data, pay, calls, receipts, connect } = yandexFixture()
  receipts.push({ productID: EFFECT, purchaseToken: 'owned' })
  const { purchase, getPurchases } = pay
  pay.purchase = async (item) => {
    await purchase(item)
    throw Error('lost response')
  }
  await connect()
  assert.equal(await client.buy(ids[2]), false)
  const receipt = receipts.at(-1)
  pay.getPurchases = async () => []
  assert.equal(await client.restore(), false)
  assert.equal(client.effect, true)
  assert.equal(await client.buy(ids[2]), false)
  const reopened = { authorized: true, write() {} }
  await connect(reopened)
  assert.equal(reopened.pending, true)
  assert.equal(await reopened.buy(ids[2]), false)
  pay.getPurchases = async () => [
    { ...receipt, developerPayload: 'another-order' },
    { ...receipt, productID: ids[3] },
  ]
  assert.equal(await reopened.restore(), false)
  assert.equal(data.s_reserve, undefined)
  assert.deepEqual(calls, [ids[2]])
  assert.equal(data.s_order.request, receipt.developerPayload)
  assert.match(receipt.developerPayload, /^[a-f0-9-]{36}$/)
  pay.getPurchases = getPurchases
  assert.equal(await reopened.restore(), true)
  assert.equal(reopened.reserve, 100)
  assert.equal(reopened.effect, true)
  assert.equal(data.s_order, null)
  assert.equal(await reopened.restore(), true)
  assert.equal(reopened.reserve, 100)
  assert.equal(await reopened.withdraw(fresh()), true)
  assert.equal(await reopened.withdraw(fresh()), false)
  assert.deepEqual(calls, [ids[2]])
})

test('Yandex: failure to save order intent must not open the checkout', async () => {
  const { client, pay, player, calls, connect } = yandexFixture()
  player.setData = async () => {
    throw Error('offline')
  }
  await connect()
  assert.equal(await client.buy(PRODUCT), false)
  assert.deepEqual(calls, [])
  assert.equal(client.premium, false)
  assert.deepEqual(await pay.getPurchases(), [])
})

test('Yandex: a lost consume reply keeps the confirmed reserve spendable once, never auto-reorders', async () => {
  const { client, data, pay, calls, connect } = yandexFixture()
  const { consumePurchase } = pay
  pay.consumePurchase = async (token) => {
    await consumePurchase(token)
    throw Error('lost consume response')
  }
  await connect()
  assert.equal(await client.buy(ids[2]), false)
  assert.equal(data.s_order.credit, data.s_reserve.seen[0])
  assert.equal(data.s_order.credit.length, 64)
  assert.equal(JSON.stringify(data).includes('test-1'), false)
  const reopened = { authorized: true, write() {} }
  await connect(reopened)
  assert.equal(reopened.pending, true)
  assert.equal(reopened.reserve, 100)
  assert.equal(reopened.orderStatus, 'credited')
  assert.equal(await reopened.buy(ids[2]), false)
  const profile = fresh()
  assert.equal(await reopened.withdraw(profile), true)
  assert.equal(await reopened.withdraw(profile), false)
  assert.equal(profile[BALANCE], fresh()[BALANCE] + 100)
  assert.equal(await reopened.restore(), true)
  assert.equal(reopened.pending, false)
  assert.equal(data.s_order, null)
  assert.equal(reopened.reserve, 0)
  assert.deepEqual(calls, [ids[2]])
  assert.equal(data.s_reserve.seen.length, 1)
  assert.equal(await reopened.restore(), true)
  assert.equal(await reopened.withdraw(profile), false)
  assert.deepEqual(calls, [ids[2]])
})

test('Yandex: a stale wallet cannot re-credit a receipt whose grant has already been saved', async () => {
  const { client, data, pay, connect, player } = yandexFixture()
  pay.consumePurchase = async () => {
    throw Error('offline')
  }
  await connect()
  assert.equal(await client.buy(ids[2]), false)
  const confirmed = structuredClone(data)
  const { getData } = player
  player.getData = async () => ({ ...data, s_reserve: { balance: 0, seen: [] } })
  let consumed = 0
  pay.consumePurchase = async () => {
    consumed++
  }
  assert.equal(await client.restore(), false)
  assert.equal(await client.withdraw(fresh()), false)
  assert.deepEqual(data, confirmed)
  assert.equal(consumed, 0)
  player.getData = getData
  assert.equal(await client.restore(), true)
  assert.equal(consumed, 1)
  assert.equal(client.reserve, 100)
})

test('Yandex: a campaign upgrade keeps the old reserve and writes the new progress in the same transfer', async () => {
  const { client, pay } = yandexFixture()
  const seen = ['a'.repeat(64)]
  const data = { v1: { prior: true }, v1_reserve: { balance: 100, seen } }
  const writes = []
  const player = {
    getData: async (keys) => {
      assert.ok(keys.length && keys.every((k) => ['v1_reserve', 'v1_order'].includes(k)))
      return structuredClone(data)
    },
    setData: async (change, flush) => {
      writes.push({ change, flush })
      Object.assign(data, structuredClone(change))
    },
  }
  await connectYandexStore(client, pay, player, 'v2', (x) => x, 'v1')
  assert.equal(client.reserve, 100)
  const profile = fresh()
  assert.equal(await client.withdraw(profile), true)
  assert.equal(await client.withdraw(profile), false)
  assert.equal(profile[BALANCE], fresh()[BALANCE] + 100)
  assert.deepEqual(writes, [{ change: { v1_reserve: { balance: 0, seen }, v2: profile }, flush: true }])
  assert.deepEqual(data.v1, { prior: true })
  assert.equal(data.v2_reserve, undefined)
})

test('Yandex retries consumption only after a durable save and never grants one token twice', async () => {
  const p = { authorized: true, write: () => {} }
  const token = 'test-purchase'
  const data = {},
    receipt = { productID: ids[3], purchaseToken: token }
  let fault = true,
    consumed = 0
  const player = {
    getData: async () => structuredClone(data),
    setData: async (x) => {
      if (fault) throw Error('offline')
      Object.assign(data, structuredClone(x))
    },
  }
  const pay = {
    getCatalog: async () => [],
    getPurchases: async () => [receipt, { productID: EFFECT, purchaseToken: 'permanent' }],
    consumePurchase: async (token) => {
      assert.equal(token, receipt.purchaseToken)
      assert.equal(data.s_reserve.balance, 500)
      consumed++
      if (consumed === 1) throw Error('retry')
    },
  }
  await connectYandexStore(p, pay, player, 's', (x) => x)
  assert.equal(p.pending, true)
  assert.equal(consumed, 0)
  fault = false
  assert.equal(await p.restore(), false)
  assert.equal(await p.restore(), true)
  assert.equal(p.reserve, 500)
  assert.equal(p.effect, true)
  const state = fresh()
  assert.ok(await p.withdraw(state))
  assert.equal(data.s_reserve.balance, 400)
  assert.equal(data.s[BALANCE], fresh()[BALANCE] + 100)
  assert.equal(JSON.stringify(data).includes(token), false)
})
test('website profile and Robokassa require a signed Result, not a return from the browser', (t) => {
  const key = 'a'.repeat(32)
  const settings = {
    ...env,
    WEB_ENABLE: '1',
    RK_MODE: 'test',
    RK_LOGIN: 'example',
    RK_TEST_PASSWORD1: 'fixture-1',
    RK_TEST_PASSWORD2: 'fixture-2',
    RK_PRICES: JSON.stringify({ [PRODUCT]: 99 }),
    RK_TEST_PROFILE: digest(key),
  }
  const web = site(settings)
  const { s, enter } = setup(t, settings, web)
  assert.throws(() => s.api('web-session', { key }))
  const first = s.api('web-session', { create: true })
  settings.RK_TEST_PROFILE = digest(first.key)
  const { token } = s.api('web-session', { key: first.key })
  const details = {
    sku: PRODUCT,
    price: 99,
    email: 'test@example.invalid',
    consent: true,
    recoverySaved: true,
  }
  assert.throws(() => s.api('checkout', { ...details, consent: false }, token))
  const { form } = s.api('checkout', details, token)
  const { InvId, Shp_order } = form
  assert.equal(form.IsTest, '1')
  assert.equal(s.api('checkout', details, token).form.InvId, InvId)
  assert.match(InvId, /^\d{14}$/)
  const p = { InvId, Shp_order, OutSum: '99.0000' }
  assert.throws(() => s.webResult({ ...p, SignatureValue: form.SignatureValue }))
  assert.deepEqual(s.api('state', {}, token).owned, [])
  p.SignatureValue = digest([p.OutSum, InvId, settings.RK_TEST_PASSWORD2, 'Shp_order=' + Shp_order].join(':'))
  assert.equal(s.webResult(p), 'OK' + InvId)
  assert.equal(s.webResult(p), 'OK' + InvId)
  assert.deepEqual(s.api('web-session', { key: first.key }).state.owned, [PRODUCT])
  assert.deepEqual(enter().state.owned, [])
})
test('late confirmations survive a price freeze, OK and VK each grant once; confirmed OK refunds stay final', (t) => {
  const local = { ...env }
  const { s, vk, ok, tick } = setup(t, local)
  const a = s.api('checkout', { sku: ids[2], price: 3 }, vk.token).item
  const b = s.api('checkout', { sku: ids[2], price: 21 }, ok.token).item
  s.vkCallback(vkNotice(a))
  s.vkCallback(okQuote(b))
  local.VK_DISABLE_NEW_ORDERS = 'yes'
  tick(7200000)
  assert.deepEqual(s.api('state', {}, vk.token).prices, {})
  assert.throws(() => s.api('checkout', { sku: ids[2], price: 21 }, ok.token))
  for (let i = 0; i < 2; i++) {
    s.vkCallback(
      vkNotice(a, {
        notification_type: 'order_status_change_test',
        item_id: ids[2],
        item_price: '3',
        status: 'chargeable',
      })
    )
    assert.equal(s.okCallback(okNotice(b)), true)
  }
  for (const u of [vk, ok]) assert.equal(s.api('state', {}, u.token).reserve, 100)
  const row = { order: b, transaction: okNotice(b).transaction_id, price: 21, sku: ids[2] }
  assert.throws(() => s.recordOkRefund({ ...row, price: 3 }))
  s.recordOkRefund(row)
  s.recordOkRefund(row)
  assert.throws(() => s.okCallback(okNotice(b)))
  assert.equal(s.api('state', {}, ok.token).reserve, 0)
  assert.equal(s.api('state', {}, vk.token).reserve, 100)
})
test('Yandex: incomplete receipt cannot grant a permanent product on purchase or on restore', async () => {
  const { client, pay, receipts, connect } = yandexFixture()
  pay.purchase = async ({ id, developerPayload }) => ({ productID: id, developerPayload })
  await connect()
  assert.equal(await client.buy(EFFECT), false)
  assert.ok(client.pending)
  receipts.push({ productID: EFFECT })
  await assert.rejects(client.restore())
  assert.equal(client.effect, false)
  assert.equal(client.pending, true)
})
test('legacy VK entitlements cannot move from a tester to a live profile', (t) => {
  const service = createService(env, { clock: () => now, legacy: { has: () => true } })
  t.after(() => service.close())
  assert.deepEqual(service.api('session', { launch: launch('vk', '42') }).state.owned, [PRODUCT])
  assert.deepEqual(service.api('session', { launch: launch('vk', '89') }).state.owned, [])
  assert.deepEqual(service.api('session', { launch: launch('ok', '42') }).state.owned, [])
})
test('Yandex: manual reconciliation needs a durable credit in BOTH records and no conflicting receipt', async () => {
  const { client: p, pay, player, calls, data, receipts, connect } = yandexFixture()
  const original = pay.consumePurchase
  let prior
  pay.consumePurchase = async (token) => {
    prior = structuredClone(receipts.at(-1))
    await original(token)
    throw Error('lost acknowledgement')
  }
  await connect()
  assert.equal(await p.buy(ids[2]), false)
  const { getData } = player
  player.getData = async () => ({ ...data, s_order: null })
  assert.equal(await p.restore(), false)
  player.getData = async () => ({ ...data, s_reserve: { balance: 0, seen: [] } })
  assert.equal(await p.restore(), false)
  player.getData = getData
  receipts.push({ ...prior, developerPayload: 'different' })
  assert.equal(await p.restore(), false)
  receipts.pop()
  assert.equal(await p.restore(), true)
  assert.equal(p.reserve, 100)
  assert.equal(data.s_order, null)
  assert.equal(calls.length, 1)
  receipts.push(prior)
  pay.consumePurchase = original
  assert.equal(await p.restore(), true)
  assert.equal(p.reserve, 100)
  assert.equal(calls.length, 1)
  assert.equal(await p.buy(ids[2]), true)
  assert.equal(p.reserve, 200)
  assert.equal(calls.length, 2)
})
test('OK: a signed late payment can settle before the first login on the updated service', async (t) => {
  const { DatabaseSync } = await import('node:sqlite')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'neon-ok-test-'))
  let database
  // Windows keeps SQLite files locked until the last connection closes.
  t.after(() => {
    database?.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const local = { ...env, VK_DATABASE: join(dir, 'fixture.sqlite') }
  database = createService(local, { clock: () => now })
  const { token } = database.api('session', { launch: launch('ok') })
  const { item } = database.api('checkout', { sku: ids[2], price: 21 }, token)
  database.vkCallback(okQuote(item))
  database.close()
  database = undefined
  // Имитируем установку 1.3: только в новой одноразовой БД нет таблицы привязок.
  database = new DatabaseSync(local.VK_DATABASE)
  database.exec('DROP TABLE ok_bindings')
  database.close()
  database = undefined
  database = createService({ ...local, VK_DISABLE_NEW_ORDERS: 'yes' }, { clock: () => now })
  assert.equal(database.okCallback(okNotice(item)), true)
  assert.equal(database.okCallback(okNotice(item)), true)
  assert.equal(database.api('session', { launch: launch('ok') }).state.reserve, 100)
})

test('VK and OK: an unanswered permanent quote blocks a second purchase, not a late confirmation', (t) => {
  const local = { ...env }
  const { s, vk, ok, tick, enter } = setup(t, local)
  const buy = (user, price, sku = PRODUCT) => s.api('checkout', { sku, price }, user.token).item
  const a = buy(vk, 1)
  const b = buy(ok, 7)
  assert.equal(buy(enter(), 1), a)
  assert.equal(buy(enter('ok'), 7), b)
  assert.notEqual(a, b)
  assert.equal(s.vkCallback(vkNotice(a)).response.price, 1)
  assert.equal(s.vkCallback(okQuote(b)).response.price, 7)
  assert.throws(() => s.vkCallback(vkNotice(a, { order_id: '102' })))
  tick(900001)
  for (const [user, price] of [
    [vk, 1],
    [ok, 7],
  ]) {
    const state = s.api('state', {}, user.token)
    assert.equal(state.prices[PRODUCT], undefined)
    assert.deepEqual(state.awaiting, [PRODUCT])
    assert.equal(state.reserve, 0)
    assert.deepEqual(state.owned, [])
    assert.equal(state.prices[EFFECT], price * 2)
    assert.throws(() => buy(user, price), { status: 409 })
  }
  const unquoted = buy(vk, 2, EFFECT)
  local.VK_DISABLE_NEW_ORDERS = 'yes'
  assert.throws(() => s.vkCallback(vkNotice(unquoted, { order_id: '103' })))
  for (let i = 0; i < 2; i++) {
    s.vkCallback(
      vkNotice(a, {
        notification_type: 'order_status_change_test',
        item_id: PRODUCT,
        item_price: '1',
        status: 'chargeable',
      })
    )
    assert.deepEqual(s.api('state', {}, ok.token).owned, i ? [PRODUCT] : [])
    assert.equal(s.okCallback(okNotice(b, { amount: '7' })), true)
  }
  for (const user of [vk, ok]) {
    const restored = s.api('state', {}, user.token)
    assert.deepEqual(restored.owned, [PRODUCT])
    assert.deepEqual(restored.awaiting, [])
    assert.equal(restored.reserve, 0)
  }
})

test('ОК: цена, отдельное подтверждение и повторный вход для каждого товара; ВК не затронут', (t) => {
  const { s, ok, enter } = setup(t)
  let reserve = 0
  for (const [index, sku] of ids.entries()) {
    const price = (index + 1) * 7
    const { item } = s.api('checkout', { sku, price }, ok.token)
    const previous = enter('ok').state
    assert.equal(s.vkCallback(okQuote(item)).response.price, price)
    const quoted = enter('ok').state
    assert.equal(quoted.reserve, previous.reserve)
    assert.deepEqual(quoted.owned, previous.owned)
    const paid = okNotice(item, { amount: String(price), transaction_id: String(100 + index) })
    assert.equal(s.okCallback(paid), true)
    assert.equal(s.okCallback(paid), true)
    const next = enter('ok').state
    if (index < 2) assert.ok(next.owned.includes(sku))
    else reserve += index === 2 ? 100 : 500
    assert.equal(next.reserve, reserve)
    assert.equal(enter().state.reserve, 0)
    assert.deepEqual(enter().state.owned, [])
  }
})

test('legacy VK quote survives migration, blocks only Chrome, and late settlement restores the original right', (t) => {
  const ledger = createOrders({
    appId: env.VK_APP_ID,
    secret: env.VK_SECRET,
    price: 15,
    mode: 'test',
    path: ':memory:',
  })
  const s = createService(env, { clock: () => now, legacy: ledger })
  t.after(() => {
    s.close()
    ledger.close()
  })
  const vk = s.api('session', { launch: launch() }),
    ok = s.api('session', { launch: launch('ok') })
  const state = (session) => s.api('state', {}, session.token)
  const checkout = (sku) => s.api('checkout', { sku, price: vk.state.prices[sku] }, vk.token)
  const staged = checkout(PRODUCT)
  const quote = vkNotice(PRODUCT, { order_id: '300' })
  assert.equal(ledger.callback(quote).response.price, 15)
  assert.equal(ledger.callback(quote).response.price, 15)
  assert.ok(ledger.callback(vkNotice(PRODUCT, { order_id: '301' })).error)
  assert.deepEqual(state(vk).awaiting, [PRODUCT])
  assert.equal(state(vk).prices[PRODUCT], undefined)
  assert.equal(state(vk).prices[EFFECT], vk.state.prices[EFFECT])
  assert.deepEqual(state(ok).prices, ok.state.prices)
  assert.deepEqual(state(ok).awaiting, [])
  assert.throws(() => checkout(PRODUCT), { status: 409 })
  assert.throws(() => s.vkCallback(vkNotice(staged.item)))
  const credits = checkout('neon_run_100')
  assert.equal(s.vkCallback(vkNotice(credits.item, { order_id: '302' })).response.price, 3)
  s.vkCallback(
    vkNotice(credits.item, {
      order_id: '302',
      notification_type: 'order_status_change_test',
      item_id: 'neon_run_100',
      item_price: '3',
      status: 'chargeable',
    })
  )
  const paid = vkNotice(PRODUCT, {
    order_id: '300',
    notification_type: 'order_status_change_test',
    item_id: PRODUCT,
    item_price: '15',
    status: 'chargeable',
  })
  const result = ledger.callback(paid).response
  assert.equal(result.order_id, 300)
  assert.deepEqual(ledger.callback(paid).response, result)
  assert.deepEqual(state(vk).awaiting, [])
  assert.deepEqual(state(vk).owned, [PRODUCT])
  assert.equal(state(vk).reserve, 100)
  assert.equal(state(ok).reserve, 0)
  assert.deepEqual(state(ok).owned, [])
  assert.throws(() => checkout(PRODUCT), { status: 409 })
  assert.throws(() => s.vkCallback(vkNotice(staged.item)))
})
