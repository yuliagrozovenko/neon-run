import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { launchBrowser } from './browser.mjs'

const browser = await launchBrowser()
const tablet = process.argv.includes('--tablet')
const shots = tablet || process.argv.includes('--capture')
try {
  const page = await browser.newPage({
    viewport: tablet ? { width: 1280, height: 720 } : { width: 800, height: 450 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  })
  page.setDefaultTimeout(13000)
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text())
      console.error(m.text().slice(0, 200))
    }
  })
  let body
  const url = 'https://neon.invalid/'
  await page.route('**/*', async (route) => {
    const req = route.request()
    if (req.url() === url && req.isNavigationRequest())
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body })
    errors.push('Сетевой запрос ' + req.url().slice(0, 150))
    return route.abort()
  })
  const tap = (selector) => page.locator(selector).tap()
  const act = (name) => tap('[data-act="' + name + '"]')
  const text = (selector) => page.locator(selector).textContent()
  const ready = async () => {
    await page.waitForFunction(() => window.neonAndroid && !document.querySelector('#go').disabled)
    await page.evaluate(() => document.fonts.ready)
  }
  const back = () => page.evaluate(() => window.neonAndroid.back())
  const picture = async (name) => {
    if (shots)
      await page.screenshot({
        path: (tablet ? 'dist/publication-art/tablet/' : 'promo/rustore/screenshots/') + name + '.jpg',
        quality: 94,
      })
  }
  const read = (identity) =>
    page.evaluate((id) => JSON.parse(localStorage.getItem('neon_run_v1_cups:' + id)), identity)
  const open = async (mode) => {
    body = await readFile('dist/' + mode + '/index.html')
    await page.goto(url)
    await ready()
    assert.equal(await page.locator('meta[name=channel]').getAttribute('content'), mode)
  }
  await open('rustore')
  assert.equal(await back(), false)
  await picture('01-start')
  await tap('#menu')
  assert.match(await text('#who'), /Игра без сети/)
  await act('map')
  await picture('02-tracks')
  assert.equal(await back(), true)
  await act('shop')
  assert.doesNotMatch(await text('#modal'), /Хром|[Дд]емо|руб|₽|реклам|оплат/)
  await back()
  await back()
  const start = await text('#meters')
  await tap('#go')
  await page.waitForFunction((m) => document.querySelector('#meters').textContent !== m, start)
  await tap('#right')
  await tap('#nitro')
  await page.waitForFunction(() => Number(document.querySelector('#speed').textContent) > 65)
  await picture('03-race')
  const brake = await page.locator('#brake').boundingBox()
  const touch = await page.context().newCDPSession(page)
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: brake.x + brake.width / 2, y: brake.y + brake.height / 2 }],
  })
  await page.waitForFunction(
    (m) => document.querySelector('#meters').textContent !== m,
    await text('#meters')
  )
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))
  )
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await touch.detach()
  await page.evaluate(() => window.neonAndroid.sleep())
  const at = await text('#meters')
  assert.match(await text('#modal'), /Продолжить/)
  const checkpoint = await read('rustore')
  assert.ok(checkpoint.run.commands.some(([, flags]) => flags & 2))
  await page.reload()
  await ready()
  assert.equal(await text('#meters'), at)
  assert.match(await text('#go'), /Продолжить/)
  // На снимке кнопка могла быть видна, пока предок inert исключал её из дерева
  // доступности. Проверяем семантическую кнопку именно после нового документа.
  const resume = page.getByRole('button', { name: /Продолжить/ })
  await resume.waitFor()
  assert.equal(await resume.getAttribute('id'), 'go')
  for (const [width, height] of [
    [320, 568],
    [360, 740],
    [568, 320],
    [412, 320],
    [800, 450],
  ]) {
    await page.setViewportSize({ width, height })
    const fits = await page.locator('#go').evaluate((button) => {
      const r = button.getBoundingClientRect()
      return r.left >= 0 && r.right <= innerWidth && button.scrollWidth <= button.clientWidth + 1
    })
    assert.ok(fits, 'Надпись «Продолжить» ' + width + '×' + height)
  }
  await tap('#go')
  await page.waitForFunction((m) => document.querySelector('#meters').textContent !== m, at)
  const nitro = page.locator('#nitro')
  const beforeEnergy = parseInt((await nitro.getAttribute('aria-label')).match(/(\d+)%/)[1])
  const beforeMeters = parseInt(await text('#meters'))
  const bounds = await nitro.boundingBox()
  assert.ok(bounds && beforeEnergy >= 15)
  const press = await page.context().newCDPSession(page)
  try {
    await press.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }],
    })
    await page.waitForFunction(
      ([energy, meters]) =>
        document.querySelector('#nitro').classList.contains('lit') &&
        parseInt(
          document
            .querySelector('#nitro')
            .getAttribute('aria-label')
            .match(/(\d+)%/)[1]
        ) < energy &&
        parseInt(document.querySelector('#meters').textContent) < meters,
      [beforeEnergy, beforeMeters]
    )
    console.log(
      'После восстановления: заряд',
      beforeEnergy,
      '→',
      await nitro.getAttribute('aria-label'),
      '; до финиша',
      beforeMeters,
      '→',
      await text('#meters')
    )
  } finally {
    await press.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await press.detach()
  }
  assert.equal(await back(), true)
  await act('audio')
  assert.match(await text('#modal'), /Музыка/)
  await back()
  await act('restart')
  assert.equal((await read('rustore')).run, null)
  assert.equal(await text('#meters'), start)
  await page.setViewportSize({ width: 320, height: 568 })
  await tap('#go')
  await back()
  await act('shop')
  assert.equal(
    await page.evaluate(
      () => document.querySelector('#modal').scrollWidth <= document.querySelector('#modal').clientWidth + 1
    ),
    true
  )
  await back()
  await act('restart')
  const before = await read('rustore')
  console.log('RuStore offline: запуск, карта, гонка, пауза, восстановление, звук и перезапуск OK')
  await open('rustore-demo')
  await tap('#menu')
  await act('shop')
  assert.match(await text('#modal'), /без списаний/)
  await act('4')
  await back()
  assert.equal((await read('rustore_demo'))?.androidDemo?.paint ?? false, false)
  for (const id of ['4', 'aurora_kit', 'neon_run_100', 'neon_run_500', 'reward']) {
    await act(id)
    await tap('#modal .boutique button.primary')
  }
  await act('transfer')
  const profile = await read('rustore_demo')
  assert.deepEqual(profile.androidDemo, { reserve: 500, paint: true, effect: true })
  assert.equal(profile.skin, 4)
  assert.equal(profile.credits, 140)
  await page.reload()
  await ready()
  await tap('#menu')
  await act('shop')
  assert.match(await text('#modal'), /Выключить сияние/)
  assert.match(await text('#modal'), /Запас: 500/)
  await open('rustore')
  await tap('#menu')
  await act('shop')
  assert.doesNotMatch(await text('#modal'), /Хром|[Дд]емо|сияние/)
  assert.deepEqual(await read('rustore'), before)
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).sort()), [
    'neon_run_v1_cups:rustore',
    'neon_run_v1_cups:rustore_demo',
  ])
  assert.deepEqual(errors, [])
  console.log(
    'RuStore demo: отмена, четыре позиции, бонус, перевод, удержание после закрытия, изоляция; внешних запросов и ошибок нет'
  )
} finally {
  await browser.close()
}
