import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { createHash, createHmac } from 'node:crypto'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { application } from '../server/http.js'
import { webAccess } from '../server/browser.js'
import { createService, digest } from '../server/service.js'
import { shopPage, site } from '../server/web.js'
import { fresh } from '../src/campaign.js'
import { PRODUCT, EFFECT } from '../src/product.js'

const settings = {
  VK_DATABASE: ':memory:',
  WEB_ENABLE: '1',
  WEB_ORIGIN: 'https://test.invalid',
  WEB_PUBLIC_LOGIN: 'yes',
  WEB_CONSENT_VERSION: '1',
  WEB_PRIVACY: 'Правила',
  WEB_SUPPORT: 'help@example.invalid',
  WEB_SELLER: 'Локальный тест',
  WEB_YANDEX_CLIENT: 'tester',
  WEB_VK_CLIENT: '333',
  WEB_OK_LOGIN: 'yes',
}
const intent = { provider: 'yandex', mode: 'login', version: '1', consent: true }
async function fixture(t) {
  let now = Date.now(),
    user = '91',
    challenge
  const calls = []
  const server = application(settings, {
    clock: () => now,
    providerFetch: async (url, { body, headers }) => {
      calls.push(url)
      if (url === 'https://login.yandex.ru/info?format=json') {
        assert.equal(headers.authorization, 'OAuth synthetic')
        return Response.json({ id: user, client_id: 'tester' })
      }
      assert.equal(body.get('code'), 'test')
      assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), challenge)
      if (url === 'https://id.vk.ru/oauth2/auth') {
        assert.equal(body.get('device_id'), 'simulated')
        assert.equal(body.get('client_id'), '333')
        return Response.json({ state: body.get('state'), user_id: user, access_token: 'synthetic' })
      }
      assert.equal(url, 'https://oauth.yandex.ru/token')
      return Response.json({ access_token: 'synthetic' })
    },
  })
  t.after(() => server.close())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  function browser() {
    const cookies = new Map()
    let stamp
    async function http(path, body, headers = {}) {
      const req = request({
        host: '127.0.0.1',
        port: server.address().port,
        path,
        method: body ? 'POST' : 'GET',
        headers: {
          Host: 'test.invalid',
          Origin: settings.WEB_ORIGIN,
          'Content-Type': 'application/json',
          cookie: [...cookies.values()].join('; '),
          ...(stamp ? { 'X-Neon-Session': stamp } : {}),
          ...headers,
        },
      })
      const response = once(req, 'response')
      req.end(body ? JSON.stringify(body) : undefined)
      const [r] = await response
      let raw = ''
      for await (const chunk of r) raw += chunk
      for (const value of r.headers['set-cookie'] || []) {
        assert.match(value, /Path=\/; Secure; HttpOnly; SameSite=Lax;/)
        const key = value.split('=')[0]
        if (value.endsWith('Max-Age=0')) cookies.delete(key)
        else cookies.set(key, value.split(';')[0])
      }
      return { raw, status: r.statusCode, location: r.headers.location }
    }
    async function post(name, data = {}, status = 200, headers = {}) {
      const r = await http('/api/game/' + name, data, headers)
      assert.equal(r.status, status, name)
      const json = JSON.parse(r.raw)
      if (name === 'web-current' && status === 200) stamp = json.session?.stamp
      if (name === 'web-logout' && status === 200) stamp = null
      assert.equal('token' in json, false)
      return json
    }
    async function start(extra = {}) {
      const { url } = await post('web-start', { ...intent, ...extra })
      const q = new URL(url)
      challenge = q.searchParams.get('code_challenge')
      assert.equal(q.searchParams.get('code_challenge_method'), 'S256')
      assert.equal(q.searchParams.has('code_verifier'), false)
      const issuer = extra.provider && extra.provider !== 'yandex' ? 'vk' : 'yandex'
      if (extra.provider === 'ok') assert.equal(q.searchParams.get('provider'), 'ok_ru')
      const target = '/api/web/oauth/' + issuer
      assert.equal(q.searchParams.get('redirect_uri'), settings.WEB_ORIGIN + target)
      return target + '?code=test&device_id=simulated&state=' + q.searchParams.get('state')
    }
    const finish = async (path, expect) => {
      const r = await http(path)
      assert.equal(r.status, 303)
      assert.equal(r.location, '/#account-' + expect)
    }
    return { start, finish, post, http }
  }
  return { browser, calls, tick: () => (now += 600001), another: () => (user = '92') }
}
test('code → Yandex ID + VK ID → second device via OK: same web profile, no account merging', async (t) => {
  const { browser, another } = await fixture(t)
  const a = browser(),
    b = browser()
  const key = (await a.post('web-session', { create: true })).key
  const session = (await a.post('web-current')).session
  assert.equal(session.identity, digest(key))
  const profile = { ...fresh(), sound: false, stars: [2] }
  await a.post('save', { revision: 0, profile })
  await a.finish(await a.start({ mode: 'link' }), 'linked')
  await a.finish(await a.start({ mode: 'link', provider: 'vk' }), 'linked')
  await b.finish(await b.start({ provider: 'ok' }), 'login')
  const s = (await b.post('web-current')).session
  assert.deepEqual(s.profile, profile)
  assert.deepEqual(s.linked.sort(), ['vk', 'yandex'])
  assert.notEqual(s.stamp, session.stamp)
  await b.post('save', { revision: 1, profile }, 409, { 'X-Neon-Session': session.stamp })
  await b.post('web-logout')
  await b.post('history', {}, 401)
  await b.finish(await b.start(), 'login')
  assert.equal((await b.post('web-current')).session.identity, s.identity)
  await b.post('web-logout')
  another()
  await b.finish(await b.start(), 'new')
  assert.notEqual((await b.post('web-current')).session.identity, s.identity)
  await a.finish(await a.start({ mode: 'link' }), 'conflict')
  assert.deepEqual((await a.post('web-current')).session.profile, profile)
})
test('web authentication requires origin, consent, same browser, live one-shot state', async (t) => {
  const { browser, tick, calls } = await fixture(t)
  const a = browser(),
    b = browser()
  await a.post('web-current', {}, 403, { Origin: 'https://other.invalid' })
  await a.post('web-start', { ...intent, consent: false }, 403)
  await a.post('web-start', { ...intent, version: '0' }, 403)
  const old = await a.start()
  await b.finish(old, 'cancel')
  tick()
  await a.finish(old, 'cancel')
  const cancel = await a.start()
  await a.finish(cancel + '&error=cancelled', 'cancel')
  assert.equal(calls.length, 0)
  const ok = await a.start()
  await a.finish(ok, 'new')
  await a.finish(ok, 'cancel')
  assert.equal(calls.length, 2)
  assert.match((await b.http('/shop')).raw, /Не продаётся/)
})
test('shop disabled by default; live shop requires confirmed documents and safe public fields', () => {
  const base = { ...settings, WEB_PUBLIC_LOGIN: 'no' }
  const api = webAccess(base, {})
  const opts = api.api(
    { headers: { origin: settings.WEB_ORIGIN, host: 'test.invalid' } },
    {},
    'web-current',
    {}
  )
  assert.deepEqual(opts.providers, [])
  const env = {
    ...base,
    RK_MODE: 'live',
    RK_LOGIN: 'sandbox-fixture',
    RK_LIVE_PASSWORD1: 'fixture-a',
    RK_LIVE_PASSWORD2: 'fixture-b',
    RK_PRICES: JSON.stringify({ [PRODUCT]: 99 }),
  }
  assert.throws(() => site(env))
  const shop = { ...env, WEB_TERMS: 'Возврат <пример>', RK_RECEIPTS_CONFIRMED: 'yes' }
  const html = shopPage(shop, site(shop))
  assert.match(html, /99 ₽/)
  assert.match(html, /&lt;пример&gt;/)
  assert.doesNotMatch(html, /fixture-a|fixture-b/)
})
test('receipt amount remains the original amount after price change, drain, replay and confirmed refund', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'neon-payment-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const env = {
    ...settings,
    WEB_TERMS: 'Тест',
    RK_RECEIPTS_CONFIRMED: 'yes',
    VK_DATABASE: join(dir, 'test.sqlite'),
    RK_MODE: 'live',
    RK_LOGIN: 'simulated',
    RK_LIVE_PASSWORD1: 'fixture-a',
    RK_LIVE_PASSWORD2: 'fixture-b',
    RK_PRICES: JSON.stringify({ [PRODUCT]: 99 }),
  }
  const create = () => createService(env, { web: site(env) })
  const s = create()
  const { token, key } = s.api('web-session', { create: true })
  const details = {
    sku: PRODUCT,
    price: 99,
    email: 'test@example.invalid',
    consent: true,
    recoverySaved: true,
  }
  const { form } = s.api('checkout', details, token)
  const answer = (price) => ({
    Shp_order: form.Shp_order,
    OutSum: price,
    InvId: form.InvId,
    SignatureValue: digest([price, form.InvId, 'fixture-b', 'Shp_order=' + form.Shp_order].join(':')),
  })
  s.close()
  env.RK_MODE = 'drain'
  const drain = create()
  assert.throws(() => drain.api('checkout', details, token))
  assert.throws(() => drain.webResult(answer('99.000001')))
  assert.equal(drain.webResult(answer('99.000000')), 'OK' + form.InvId)
  drain.close()
  env.RK_MODE = 'live'
  env.RK_PRICES = JSON.stringify({ [PRODUCT]: 129 })
  const next = create()
  try {
    assert.deepEqual(next.api('web-session', { key }).state.owned, [PRODUCT])
    assert.equal(next.webResult(answer('99.00')), 'OK' + form.InvId)
    assert.throws(() => next.api('checkout', { ...details, price: 129 }, token))
    const record = { invoice: form.InvId, price: 99, sku: PRODUCT }
    assert.throws(() => next.recordWebRefund({ ...record, price: 129 }))
    next.recordWebRefund(record)
    next.recordWebRefund(record)
    assert.throws(() => next.webResult(answer('99.00')))
    assert.deepEqual(next.api('state', {}, token).owned, [])
    const { items } = next.api('history', {}, token)
    assert.equal(items.length, 1)
    assert.equal(items[0].price, 99)
    assert.equal(items[0].status, 'refunded')
    assert.equal(JSON.stringify(items).includes('example.invalid'), false)
  } finally {
    next.close()
  }
})
test('OK session is bound to the same signed OK identity; changing players cannot reuse a save', (t) => {
  const env = {
    VK_DATABASE: ':memory:',
    VK_APP_ID: '1',
    VK_SECRET: 'fixture-1',
    OK_APP_ID: '2',
    OK_APP_SECRET: 'fixture-2',
  }
  const s = createService(env)
  t.after(() => s.close())
  function open(id, app = '2') {
    const p = {
      vk_app_id: '1',
      vk_client: 'ok',
      vk_user_id: '7',
      vk_ts: String(Date.now()),
      vk_ok_user_id: id,
      vk_ok_app_id: app,
    }
    const q = new URLSearchParams(Object.entries(p).sort()).toString()
    return s.api('session', {
      launch: q + '&sign=' + createHmac('sha256', env.VK_SECRET).update(q).digest('base64url'),
    })
  }
  const who = open('8')
  s.api('save', { profile: fresh(), revision: 0 }, who.token)
  assert.deepEqual(open('8').profile, fresh())
  assert.throws(() => open('9'))
  assert.throws(() => open('8', '3'))
  assert.throws(() => open(''))
})
test('web checkout: recovery acknowledgement or an existing identity on this profile is compulsory', (t) => {
  const env = {
    ...settings,
    WEB_TERMS: 'Стенд',
    RK_MODE: 'live',
    RK_RECEIPTS_CONFIRMED: 'yes',
    RK_LOGIN: 'local-simulation',
    RK_LIVE_PASSWORD1: 'fixture-a',
    RK_LIVE_PASSWORD2: 'fixture-b',
    RK_PRICES: JSON.stringify({ [PRODUCT]: 49, [EFFECT]: 99 }),
  }
  const service = createService(env, { web: site(env) })
  t.after(() => service.close())
  const { token } = service.api('web-session', { create: true })
  const other = service.api('web-session', { create: true })
  const details = { sku: PRODUCT, price: 49, email: 'test@example.invalid', consent: true }
  const checkout = (data, session = token) => service.api('checkout', data, session)
  for (const name of [undefined, false, 1, 'true'])
    assert.throws(() => checkout({ ...details, recoverySaved: name, linked: ['vk'] }), { status: 403 })
  assert.deepEqual(service.api('history', {}, token).items, [])
  assert.throws(() => checkout({ ...details, recoverySaved: true, consent: false }))
  assert.equal(checkout({ ...details, recoverySaved: true }).form.OutSum, '49.00')
  const link = { issuer: 'vk', subject: digest('simulated:subject'), consent: '1' }
  assert.equal(service.acceptLogin(link, other.token).linked, true)
  const next = { ...details, sku: EFFECT, price: 99 }
  assert.throws(() => checkout(next), { status: 403 })
  assert.equal(checkout(next, other.token).form.OutSum, '99.00')
  assert.equal(service.api('history', {}, token).items.length, 1)
})

test('public information: direct links, HEAD without session, no HTML injection or provider details', async (t) => {
  for (const enabled of [true, false]) {
    const app = application({
      ...settings,
      WEB_ENABLE: enabled ? '1' : '0',
      WEB_PUBLIC_LOGIN: enabled ? 'yes' : 'no',
      WEB_PRIVACY: 'A & B <script>',
      RK_TEST_PASSWORD2: 'not-a-public-field',
    })
    app.listen(0, '127.0.0.1')
    t.after(() => app.close())
    await once(app, 'listening')
    const origin = 'http://127.0.0.1:' + app.address().port
    for (const path of ['/shop', '/support', '/privacy', '/terms']) {
      for (const method of ['GET', 'HEAD', 'POST']) {
        const r = await fetch(origin + path + '?payload=arbitrary', { method })
        assert.equal(r.status, method === 'POST' ? 405 : enabled ? 200 : 404)
        assert.equal(r.headers.get('set-cookie'), null)
        const page = await r.text()
        if (method === 'HEAD') assert.equal(page, '')
        if (!r.ok || method === 'HEAD') continue
        assert.equal(r.headers.get('cache-control'), 'no-store')
        assert.match(r.headers.get('content-security-policy'), /default-src 'none'/)
        assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
        assert.match(page, /help@example.invalid/)
        assert.doesNotMatch(page, /not-a-public-field|<script>|arbitrary/)
        if (path === '/privacy' || path === '/shop') assert.match(page, /A &amp; B &lt;script&gt;/)
        for (const target of ['/support', '/privacy', '/terms'])
          assert.ok(page.includes('href="' + target + '"'))
      }
    }
  }
})

test('Legacy VK: a new quote is refused when the new catalogue is active; old confirmation still settles', async (t) => {
  const local = {
    ...settings,
    VK_DATABASE: ':memory:',
    VK_LEGACY: '1',
    VK_APP_ID: '123',
    VK_SECRET: 'local-fixture-legacy',
    VK_PRICE: '15',
    VK_MODE: 'test',
    VK_TESTERS: 'vk:42',
    VK_PRICES_OK: JSON.stringify({ [PRODUCT]: 7 }),
    OK_APP_ID: '234',
    OK_APP_SECRET: 'local-fixture-ok',
    OK_APP_KEY: 'demo-key1',
  }
  const app = application(local)
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  t.after(() => app.close())
  async function notify(fields) {
    const data = { app_id: '123', user_id: '42', receiver_id: '42', order_id: '101', ...fields }
    const canonical = Object.keys(data)
      .sort()
      .map((k) => k + '=' + data[k])
      .join('')
    data.sig = createHash('md5')
      .update(canonical + local.VK_SECRET)
      .digest('hex')
    const response = await fetch('http://127.0.0.1:' + app.address().port + '/api/vk/order', {
      method: 'POST',
      body: new URLSearchParams(data),
    })
    return response.json()
  }
  assert.equal((await notify({ notification_type: 'get_item_test', item: PRODUCT })).response.price, 15)
  local.VK_PRICES_VK = JSON.stringify({ [PRODUCT]: 1 })
  assert.equal((await notify({ notification_type: 'get_item_test', item: PRODUCT })).response.price, 15)
  local.VK_DISABLE_NEW_ORDERS = 'yes'
  assert.equal((await notify({ notification_type: 'get_item_test', item: PRODUCT })).response.price, 15)
  assert.equal(
    (await notify({ notification_type: 'get_item_test', item: PRODUCT, order_id: '102' })).error.error_code,
    20
  )
  const paid = {
    notification_type: 'order_status_change_test',
    item_id: PRODUCT,
    item_price: '15',
    status: 'chargeable',
  }
  const first = (await notify(paid)).response
  assert.equal(first.order_id, 101)
  assert.deepEqual((await notify(paid)).response, first)
})
