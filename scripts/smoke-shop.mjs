import { launchBrowser } from './browser.mjs'
import { createHmac, createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import assert from 'node:assert/strict'
import { webAccess } from '../server/browser.js'
import { createService } from '../server/service.js'
import { site } from '../server/web.js'
import { GAME, ids, EFFECT, UNIT } from '../src/product.js'

const browser = await launchBrowser()
const errors = []
const prices = (mult) =>
  JSON.stringify(Object.fromEntries(ids.map((id, i) => [id, [15, 10, 3, 12][i] * mult])))
const config = {
  VK_DATABASE: ':memory:',
  VK_MODE: 'test',
  VK_TESTERS: 'vk:42,ok:42',
  VK_APP_ID: '123',
  VK_SECRET: 'fixture-local-vk',
  OK_APP_ID: '234',
  OK_APP_SECRET: 'fixture-local-ok',
  OK_APP_KEY: 'local-app',
  VK_PRICES_VK: prices(1),
  VK_PRICES_OK: prices(7),
  WEB_ENABLE: '1',
  WEB_PUBLIC_LOGIN: 'yes',
  WEB_SUPPORT: 'Тест',
  WEB_PRIVACY: 'Правила',
  WEB_CONSENT_VERSION: '1',
  WEB_YANDEX_CLIENT: 'tester',
  WEB_VK_CLIENT: '333',
  WEB_OK_LOGIN: 'yes',
}
const service = createService(config, { web: site(config) })
const origins = new Map(
  ['https://test.invalid', 'https://second.invalid'].map((origin) => [
    origin,
    { access: webAccess({ ...config, WEB_ORIGIN: origin }, service), cookie: '' },
  ])
)
function sign(p, secret = config.VK_SECRET) {
  const text = Object.keys(p)
    .sort()
    .map((k) => k + '=' + p[k])
    .join('')
  return {
    ...p,
    sig: createHash('md5')
      .update(text + secret)
      .digest('hex'),
  }
}
function launch(network) {
  const p = {
    vk_app_id: '123',
    vk_client: network,
    vk_ts: String(Math.floor(Date.now() / 1000)),
    vk_user_id: '42',
  }
  if (network === 'ok') Object.assign(p, { vk_ok_user_id: '91', vk_ok_app_id: '234' })
  const text = new URLSearchParams(Object.entries(p).sort()).toString()
  return text + '&sign=' + createHmac('sha256', config.VK_SECRET).update(text).digest('base64url')
}
try {
  await mkdir('release/screens', { recursive: true })
  for (const mode of ['vk-paid', 'ok-paid', 'ok', 'site']) {
    const net = mode.split('-')[0]
    const web = net === 'site'
    const zip = unzipSync(await readFile('release/' + mode + '.zip'))
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
    p.setDefaultTimeout(22000)
    p.on('pageerror', (e) => errors.push(e.message))
    let counter = 1000
    await p.exposeFunction('completeOrder', (item) => {
      const ok = net === 'ok',
        uid = ok ? '91' : '42'
      const q = {
        item,
        app_id: ok ? '234' : '123',
        site: net,
        user_id: uid,
        receiver_id: uid,
        notification_type: 'get_item_test',
        order_id: String(++counter),
      }
      const { price, item_id } = service.vkCallback(sign(q)).response
      if (ok)
        service.okCallback(
          sign(
            {
              method: 'callbacks.payment',
              uid,
              transaction_time: '2026-12-01 10:00:00',
              transaction_id: q.order_id,
              amount: String(price),
              product_code: item_id,
              application_key: config.OK_APP_KEY,
            },
            config.OK_APP_SECRET
          )
        )
      else
        service.vkCallback(
          sign({
            ...q,
            notification_type: 'order_status_change_test',
            item_id,
            item_price: String(price),
            status: 'chargeable',
          })
        )
    })
    if (mode === 'ok')
      await p.addInitScript(
        (params) => {
          window.signedLaunch = params
        },
        Object.fromEntries(new URLSearchParams(launch(net)))
      )
    await p.addInitScript(() => {
      // Читаем полосу неба на стартовом экране, не обращаясь к состоянию игры.
      window.skyStrip = () => {
        const c = document.getElementById('scene')
        const line = c.getContext('2d').getImageData(0, Math.floor(c.height * 0.14), c.width, 1)
        let green = 0
        for (let i = 1; i < line.data.length; i += 4) green += line.data[i]
        return green / c.width
      }
      window.addEventListener('message', async (e) => {
        const { handler, params, type } = e.data
        if (type !== 'vk-connect') return
        if (handler === 'VKWebAppShowOrderBox') await window.completeOrder(params.item)
        const handlers = ['VKWebAppShowOrderBox', 'VKWebAppStorageGet', 'VKWebAppStorageSet']
        window.postMessage(
          {
            type: handler + 'Result',
            data: {
              ...(handler === 'VKWebAppGetLaunchParams' ? window.signedLaunch : {}),
              request_id: params.request_id,
              keys: [],
              supportedHandlers: handlers,
              handlers,
              result: true,
              status: 'success',
            },
          },
          '*'
        )
      })
    })
    await p.route('**/*', async (r) => {
      const req = r.request(),
        url = new URL(req.url()),
        path = url.pathname.slice(1)
      const fixture = ['https://test.invalid', 'https://second.invalid'].includes(url.origin)
      if (fixture && path.startsWith('api/game/')) {
        const body = req.postDataJSON()
        try {
          const server = origins.get(url.origin)
          const result = web
            ? server.access.api(
                { headers: { ...req.headers(), origin: url.origin, host: url.host, cookie: server.cookie } },
                {
                  setHeader(k, v) {
                    if (k === 'Set-Cookie') server.cookie = v.split(';')[0]
                  },
                },
                path.slice(9),
                body
              )
            : service.api(path.slice(9), body, req.headers().authorization?.slice(7))
          return r.fulfill({ json: result })
        } catch (e) {
          errors.push(path + ' ' + e.status)
          return r.fulfill({ status: e.status || 503, json: {} })
        }
      }
      if (fixture && zip[path])
        return r.fulfill({
          body: Buffer.from(zip[path]),
          contentType: {
            html: 'text/html; charset=utf-8',
            js: 'text/javascript',
            css: 'text/css',
            woff2: 'font/woff2',
            webp: 'image/webp',
            svg: 'image/svg+xml',
          }[path.split('.').pop()],
        })
      errors.push(url.pathname)
      return r.abort()
    })
    const click = (key) => p.click('[data-act="' + key + '"]')
    const shop = async () => {
      if (GAME === 'kotogarden') {
        await p.waitForSelector('.slot')
        await p.click('#shop')
      } else {
        await p.waitForSelector(GAME === 'guild-isles' ? '#i0' : '#go:enabled')
        await p.click('#menu')
        await click('shop')
      }
    }
    await p.goto(
      'https://test.invalid/index.html' +
        (web ? '' : mode === 'ok' ? '?vk_user_id=42&vk_client=ok' : '?' + launch(net))
    )
    await shop()
    if (mode === 'ok') {
      assert.equal(await p.locator('[data-cost]').count(), 0)
      await click('restore')
      await p.getByText('Покупки проверены', { exact: true }).waitFor()
      await p.getByText('Выключить эффект', { exact: true }).waitFor()
      assert.match(await p.textContent('dialog p'), /^100 /)
    } else if (web) {
      await p.setViewportSize({ width: 320, height: 568 })
      assert.equal(await p.locator('[data-act^="oauth-"]').count(), 3)
      await click('oauth-vk')
      await p.getByText('Подтвердите согласие для входа', { exact: true }).waitFor()
      assert.ok(await p.locator('dialog').evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
      await Promise.all([p.waitForEvent('load'), click('create')])
      await shop()
      await click('history')
      await p.getByText('Заказов пока нет', { exact: true }).waitFor()
      await click('reveal')
      const code = await p.inputValue('#my-code')
      assert.match(code, /^[a-zA-Z0-9_-]{32}$/)
      assert.equal(await p.locator('[data-cost]').count(), 0)
      await click('back')
      const [saved] = await Promise.all([
        p.waitForResponse((response) => response.url().endsWith('/api/game/save')),
        click('sound'),
      ])
      assert.equal(saved.status(), 200)
      await p.goto('https://second.invalid/index.html')
      await shop()
      await p.fill('#enter-code', code)
      await Promise.all([p.waitForEvent('load'), click('enter')])
      await p.waitForSelector('#go:enabled')
      await p.click('#menu')
      await p.getByText('Звук выключен', { exact: true }).waitFor()
      await p.getByText('Сайт · Вход выполнен', { exact: true }).waitFor()
      await click('shop')
      await Promise.all([p.waitForEvent('load'), click('logout')])
      await shop()
      assert.equal(await p.locator('#enter-code').count(), 1)
      assert.equal(await p.locator('#my-code').count(), 0)
      await p.goto('https://second.invalid/index.html?' + launch('vk'))
      await shop()
      assert.equal(await p.locator('#enter-code,a[href="/shop"],[data-act^="oauth-"]').count(), 0)
    } else {
      await p.waitForSelector('[data-cost="' + EFFECT + '"]')
      await p.locator('.boutique').scrollIntoViewIfNeeded()
      if (net === 'ok') await p.screenshot({ path: 'release/screens/boutique.jpg', quality: 90 })
      assert.ok(await p.locator('dialog').evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
      await click('effect')
      await p.getByText('Выключить эффект', { exact: true }).waitFor()
      await click(ids[2])
      await p.getByText('Перевести 100 в игру', { exact: true }).waitFor()
      await click('transfer')
      await p.getByText('В игре +100 ' + UNIT, { exact: true }).waitFor()
      await p.reload()
      await shop()
      await click('restore')
      await p.getByText('Покупки проверены', { exact: true }).waitFor()
      await p.getByText('Выключить эффект', { exact: true }).waitFor()
      assert.equal(await p.locator('[data-act=transfer]').count(), 0)
      assert.match(await p.textContent('dialog p'), /^100 /)
      await p.waitForFunction(() => window.skyStrip() > 0)
      const withEffect = await p.evaluate(() => window.skyStrip())
      const [saved] = await Promise.all([
        p.waitForResponse((response) => response.url().endsWith('/api/game/save')),
        click('effect'),
      ])
      assert.equal(saved.status(), 200)
      await p.waitForFunction((sky) => window.skyStrip() < sky - 1, withEffect)
      // У второго origin своя пустая локальная память, но тот же тестовый профиль.
      await p.goto('https://second.invalid/index.html?' + launch(net))
      await shop()
      await p.getByText('Включить эффект', { exact: true }).waitFor()
      assert.match(await p.textContent('dialog p'), /^100 /)
      assert.equal(await p.locator('[data-act=transfer]').count(), 0)
      const [enabled] = await Promise.all([
        p.waitForResponse((response) => response.url().endsWith('/api/game/save')),
        click('effect'),
      ])
      assert.equal(enabled.status(), 200)
      await p.getByText('Выключить эффект', { exact: true }).waitFor()
      await p.waitForFunction((sky) => Math.abs(window.skyStrip() - sky) < 0.5, withEffect)
      if (net === 'vk') {
        await p.emulateMedia({ reducedMotion: 'no-preference' })
        await p.waitForFunction((sky) => Math.abs(window.skyStrip() - sky) > 0.5, withEffect)
        await p.emulateMedia({ reducedMotion: 'reduce' })
        await p.waitForFunction((sky) => Math.abs(window.skyStrip() - sky) < 0.5, withEffect)
      }
      // Отдельное незавершённое оформление: новый сеанс видит точное название, но не теряет уже полученные права.
      const user = service.api('session', { launch: launch(net) })
      const price = user.state.prices[ids[0]]
      const pendingItem = service.api('checkout', { sku: ids[0], price }, user.token).item
      service.vkCallback(
        sign({
          item: pendingItem,
          app_id: net === 'ok' ? '234' : '123',
          site: net,
          user_id: net === 'ok' ? '91' : '42',
          receiver_id: net === 'ok' ? '91' : '42',
          notification_type: 'get_item_test',
          order_id: String(++counter),
        })
      )
      await p.reload()
      await shop()
      await p.getByText('«Хром»: ждём подтверждения площадки.', { exact: false }).waitFor()
      await p.getByText('Выключить эффект', { exact: true }).waitFor()
      assert.equal(await p.locator('[data-cost="prism_paint"]').count(), 0)
      await click('restore')
      await p.getByText('Проверка не завершена. Попробуйте позже.', { exact: true }).waitFor()
      if (net === 'ok') {
        service.okCallback(
          sign(
            {
              method: 'callbacks.payment',
              uid: '91',
              transaction_time: '2026-12-01 10:00:00',
              transaction_id: String(counter),
              amount: String(price),
              product_code: pendingItem,
              application_key: config.OK_APP_KEY,
            },
            config.OK_APP_SECRET
          )
        )
        await click('restore')
        await p.getByText('Покупки проверены', { exact: true }).waitFor()
        assert.equal(await p.getByText('«Хром»: ждём подтверждения площадки.', { exact: false }).count(), 0)
      }
      await click('back')
      if (GAME !== 'kotogarden') await click('play')
      if (net === 'ok') {
        await p.setViewportSize({ width: 1100, height: 680 })
        if (['neon-run', 'sunrift'].includes(GAME)) await p.click('#go')
        await p.waitForTimeout(500)
        await p.screenshot({ path: 'release/screens/edition.jpg', quality: 95 })
      }
    }
    console.log(mode, 'store and profile OK')
    await p.close()
  }
  assert.deepEqual(errors, [])
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
  service.close()
}
