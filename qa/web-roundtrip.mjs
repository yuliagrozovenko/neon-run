// Проверка только внутри изолированной браузерной вкладки: все навигации и
// формы перехватываются до сети; ни одного запроса к настоящему провайдеру.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { unzipSync } from 'fflate'
import { launchBrowser } from '../scripts/browser.mjs'
import { createService, digest } from '../server/service.js'
import { webAccess } from '../server/browser.js'
import { site, shopPage, infoPage } from '../server/web.js'
import { fresh } from '../src/campaign.js'
import { EFFECT } from '../src/product.js'

const origin = 'https://neon.invalid'
const website = unzipSync(await readFile('release/site.zip'))
const code = 'z'.repeat(32)
const env = {
  WEB_ENABLE: '1',
  WEB_PUBLIC_LOGIN: 'yes',
  WEB_ORIGIN: origin,
  WEB_YANDEX_CLIENT: 'tester',
  WEB_CONSENT_VERSION: '1',
  WEB_SUPPORT: 'Поддержка',
  WEB_PRIVACY: 'Правила',
  VK_DATABASE: ':memory:',
  RK_MODE: 'test',
  RK_LOGIN: 'simulated',
  RK_TEST_PASSWORD1: 'fixture-1',
  RK_TEST_PASSWORD2: 'fixture-2',
  RK_PRICES: JSON.stringify({ [EFFECT]: 99 }),
  RK_TEST_PROFILE: digest(code),
}
// Временный профиль создаётся сервером, а не задаётся браузером.
const web = site(env)
const service = createService(env, { web })
const user = service.api('web-session', { create: true })
env.RK_TEST_PROFILE = digest(user.key)
const cookies = new Map()
let challenge,
  providerCalls = 0,
  checkout = 0,
  receipt
const access = webAccess(env, service, {
  providerFetch: async (url, { body }) => {
    providerCalls++
    if (url.startsWith('https://login.yandex.ru/')) return Response.json({ client_id: 'tester', id: '72' })
    assert.equal(url, 'https://oauth.yandex.ru/token')
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), challenge)
    return Response.json({ access_token: 'synthetic' })
  },
})
const errors = []
const browser = await launchBrowser()
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, serviceWorkers: 'block' })
  await page.context().setOffline(true)
  page.setDefaultTimeout(18000)
  // Каждый переход — новая навигация под перехватом Playwright, а не
  // продолжение цепочки HTTP-редиректов вне обработчика маршрута.
  const forward = (route, target) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<script>location.replace(' + JSON.stringify(target) + ')</script>',
    })
  page.on('pageerror', (err) => errors.push(err.message))
  await page.addInitScript(
    (seed) => {
      if (location.origin === 'https://neon.invalid' && !localStorage.getItem('seeded')) {
        localStorage.setItem('neon_run_v1_cups:browser', JSON.stringify(seed))
        localStorage.setItem('seeded', '1')
      }
    },
    { ...fresh(), sound: false, stars: [2] }
  )
  await page.route('**/*', async (r) => {
    const req = r.request()
    const u = new URL(req.url())
    const path = u.pathname.slice(1)
    try {
      if (u.origin === 'https://oauth.yandex.ru' && path === 'authorize') {
        challenge = u.searchParams.get('code_challenge')
        assert.ok(challenge)
        const nu = new URL(u.searchParams.get('redirect_uri'))
        assert.equal(nu.origin, origin)
        nu.searchParams.set('code', 'test')
        nu.searchParams.set('state', u.searchParams.get('state'))
        return forward(r, nu.href)
      }
      if (u.origin === 'https://auth.robokassa.ru' && path === 'Merchant/Index.aspx') {
        checkout++
        const fields = Object.fromEntries(new URLSearchParams(req.postData()))
        assert.equal(fields.IsTest, '1')
        assert.equal(fields.OutSum, '99.00')
        assert.equal(fields.Email, 'test@example.invalid')
        assert.equal(fields.MerchantLogin, env.RK_LOGIN)
        const { InvId, OutSum, Shp_order, Receipt } = fields
        assert.equal(JSON.parse(decodeURIComponent(Receipt)).items[0].sum, 99)
        assert.equal(
          fields.SignatureValue,
          digest(
            [env.RK_LOGIN, OutSum, InvId, Receipt, env.RK_TEST_PASSWORD1, 'Shp_order=' + Shp_order].join(':')
          )
        )
        receipt = {
          InvId,
          OutSum,
          Shp_order,
          IsTest: '1',
          SignatureValue: digest([OutSum, InvId, env.RK_TEST_PASSWORD2, 'Shp_order=' + Shp_order].join(':')),
        }
        return forward(r, origin + '/#store')
      }
      assert.equal(u.origin, origin)
      const headers = { ...req.headers(), host: u.host, cookie: [...cookies.values()].join('; ') }
      let location
      const response = {
        setHeader(name, value) {
          if (name !== 'Set-Cookie') return
          for (const row of [value].flat()) {
            if (row.endsWith('Max-Age=0')) cookies.delete(row.split('=')[0])
            else cookies.set(row.split('=')[0], row.split(';')[0])
          }
        },
        writeHead(status, headers) {
          assert.equal(status, 303)
          location = headers.Location
        },
        end() {},
      }
      if (path.startsWith('api/game/')) {
        const json = access.api({ headers }, response, path.slice(9), req.postDataJSON())
        return r.fulfill({ json })
      }
      if (path.startsWith('api/web/oauth/')) {
        await access.callback({ headers, method: req.method() }, response, u.pathname, u.search.slice(1))
        return forward(r, origin + location)
      }
      if (path === 'shop')
        return r.fulfill({ contentType: 'text/html; charset=utf-8', body: shopPage(env, web) })
      if (['privacy', 'support', 'terms'].includes(path))
        return r.fulfill({ contentType: 'text/html; charset=utf-8', body: infoPage(env, web, '/' + path) })
      const asset = path || 'index.html'
      assert.ok(website[asset])
      return r.fulfill({
        body: Buffer.from(website[asset]),
        contentType: {
          html: 'text/html; charset=utf-8',
          js: 'text/javascript',
          css: 'text/css',
          woff2: 'font/woff2',
          png: 'image/png',
          webp: 'image/webp',
        }[asset.split('.').at(-1)],
      })
    } catch (e) {
      errors.push([u.hostname, path, e.name])
      return r.abort()
    }
  })
  const click = (name) => page.click('[data-act="' + name + '"]')
  const change = async (name) => Promise.all([page.waitForEvent('load'), click(name)])
  const wait = (text) => page.getByText(text, { exact: true }).waitFor()
  const shop = async () => {
    await page.waitForSelector('#go:enabled')
    await page.click('#menu')
    await click('shop')
  }
  await page.goto(origin + '/shop')
  for (const name of ['privacy', 'support', 'terms', 'shop']) {
    await page.click('nav a[href="/' + name + '"]')
    await page.waitForURL(origin + '/' + name)
    assert.ok(await page.locator('h1').isVisible())
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  }
  await page.click('a[href="/"]')
  await page.waitForURL(origin + '/')
  await shop()
  await page.fill('#enter-code', user.key)
  await change('enter')
  await shop()
  await change('copyGuest')
  await shop()
  assert.deepEqual(service.api('web-current', {}, user.token).profile.stars, [2])
  assert.ok(await page.locator('dialog').evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
  await click('effect')
  await wait('Сначала сохраните личный код или привяжите вход')
  assert.equal(checkout, 0)
  await page.check('#backup-consent')
  await click('effect')
  await wait('Укажите почту для чека и подтвердите отправку')
  assert.equal(checkout, 0)
  await page.check('#login-consent')
  await change('oauth-yandex')
  await wait('Способ входа привязан')
  assert.equal(providerCalls, 2)
  assert.equal(await page.locator('#backup-consent').count(), 0)
  await page.fill('#receipt-mail', 'test@example.invalid')
  await page.check('#receipt-consent')
  await change('effect')
  await wait('Проверьте статус покупки')
  assert.equal(checkout, 1)
  assert.deepEqual(service.api('state', {}, user.token).owned, [])
  await click('history')
  await page.getByText(/Ждём подтверждения/).waitFor()
  for (let n = 0; n < 2; n++) assert.equal(service.webResult(receipt), 'OK' + receipt.InvId)
  await click('restore')
  await wait('Выключить эффект')
  await click('history')
  await page.getByText(/Оплачено/).waitFor()
  assert.equal(await page.locator('#purchases li').count(), 1)
  await change('logout')
  await page.waitForSelector('#enter-code')
  assert.equal(await page.locator('#my-code').count(), 0)
  await page.check('#login-consent')
  await change('oauth-yandex')
  await wait('Профиль загружен')
  await wait('Выключить эффект')
  assert.equal(providerCalls, 4)
  assert.equal(checkout, 1)
  assert.deepEqual(errors, [])
  console.log(
    'site.zip 320×568: public docs, guest copy, backup gate, mail consent, PKCE link, intercepted test form, delayed / duplicate Result, history, logout, linked sign-in, restoration OK'
  )
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
  service.close()
}
