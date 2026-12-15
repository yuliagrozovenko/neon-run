import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { once } from 'node:events'
import { application } from '../server/http.js'
import { createService } from '../server/service.js'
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
    getPurchases: async () => [receipt, { productID: EFFECT }],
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
  const details = { sku: PRODUCT, price: 99, email: 'test@example.invalid', consent: true }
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
