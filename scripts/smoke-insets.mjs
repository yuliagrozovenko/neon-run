import { fresh } from '../src/campaign.js'
import assert from 'node:assert/strict'

const portrait = { top: 44, right: 0, bottom: 28, left: 0 }
const side = { top: 0, right: 44, bottom: 21, left: 44 }
const reset = { top: 0, right: 0, bottom: 0, left: 0 }

async function send(p, type, insets, frozen = false) {
  // Дождаться именно доставки сообщения, в том числе когда оно должно быть проигнорировано.
  await p.evaluate(
    ({ type, insets, frozen }) =>
      new Promise((resolve) => {
        function onMessage(e) {
          if (e.data?.type !== type) return
          window.removeEventListener('message', onMessage)
          if (frozen) resolve()
          else requestAnimationFrame(() => resolve())
        }
        window.addEventListener('message', onMessage)
        window.postMessage({ type, data: { insets } }, '*')
      }),
    { type, insets, frozen }
  )
}

async function check(p, insets) {
  const problems = await p.evaluate(async (bounds) => {
    await document.fonts.ready
    const errors = []
    for (const [side, n] of Object.entries(bounds))
      if (document.documentElement.style.getPropertyValue('--inset-' + side) !== n + 'px') errors.push(side)
    for (const el of document.querySelectorAll(
      '#menu, .clock, #go, #sprint, #controls, #left, #right, #nitro, .speed, #gate-info, dialog[open]'
    )) {
      const r = el.getBoundingClientRect()
      if (
        r.width &&
        (r.left < bounds.left ||
          r.right > innerWidth - bounds.right ||
          r.top < bounds.top ||
          r.bottom > innerHeight - bounds.bottom)
      )
        errors.push(el.id || el.className)
    }
    return errors
  }, insets)
  assert.deepEqual(problems, [], 'Нарушены отступы ВК: ' + problems.join(', '))
}

async function checkRaceInsets(open) {
  const page = await open('vk', {
    client: 'vk',
    viewport: { width: 320, height: 320 },
    clock: true,
    init: { type: 'VKWebAppUpdateConfig', insets: portrait },
  })
  // Кубковая трасса: видны и арки, и трёхзначная скорость при разгоне.
  await page.evaluate((profile) => localStorage.setItem('neon_run_v1_cups:vk_23', JSON.stringify(profile)), {
    ...fresh(),
    level: 341,
    sound: false,
    stars: Array(340).fill(3),
  })
  await page.reload()
  await page.waitForSelector('#go:enabled')
  assert.equal(await page.textContent('#course'), 'Трасса 341')
  await page.tap('#go')
  await page.keyboard.down('Space')
  for (let frame = 0; frame < 27; frame++) await page.clock.fastForward(87)
  assert.ok(Number(await page.textContent('#speed')) >= 100)
  // Проверяем запас под широкие цифры без изменения физики заезда.
  await page.evaluate(() => (document.getElementById('speed').textContent = '288'))
  assert.ok(await page.isVisible('#gate-info'))

  for (const [left, right] of [
    [40, 18],
    [18, 40],
    [44, 44],
    [0, 0],
  ]) {
    const bounds = { ...portrait, left, right }
    await send(page, 'VKWebAppUpdateInsets', bounds, true)
    for (const [width, height] of [
      [320, 320],
      [321, 320],
      [320, 505],
      [320, 530],
      [320, 568],
      [351, 531],
      [351, 820],
      [380, 820],
      [532, 505],
      [566, 530],
    ]) {
      await page.setViewportSize({ width, height })
      await check(page, bounds)
      const problems = await page.evaluate(() => {
        const errors = []
        // Тень спидометра и наклон кнопок меняют scrollWidth. Измеряем сами элементы.
        const items = ['#left', '#right', '.speed', '#nitro', '#gate-info']
        function box(name) {
          const el = document.querySelector(name)
          if (name !== '.speed') return el.getBoundingClientRect()
          const parts = [el, ...el.children].map((e) => e.getBoundingClientRect())
          return {
            width: parts[0].width,
            left: Math.min(...parts.map((p) => p.left)),
            right: Math.max(...parts.map((p) => p.right)),
            top: Math.min(...parts.map((p) => p.top)),
            bottom: Math.max(...parts.map((p) => p.bottom)),
          }
        }
        for (const [i, name] of items.entries()) {
          const el = document.querySelector(name)
          const r = box(name)
          if (!r.width || (['#nitro', '#gate-info'].includes(name) && el.scrollWidth > el.clientWidth + 1))
            errors.push(name)
          for (const other of items.slice(i + 1)) {
            const b = box(other)
            if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top)
              errors.push([name, other, r.left, r.right, b.left, b.right])
          }
        }
        return errors
      })
      assert.deepEqual(problems, [], 'ВК, гонка ' + [width, height, left, right].join('/'))
    }
  }
  await page.close()
  console.log('VK race: 40 compact layouts with safe areas OK')
}

export async function checkInsets(open) {
  await checkRaceInsets(open)
  const page = await open('vk', {
    client: 'vk',
    viewport: { width: 360, height: 640 },
    init: { type: 'VKWebAppUpdateConfig', insets: portrait },
  })
  await check(page, portrait)
  await page.tap('#go')
  await page.tap('#menu')
  assert.equal(await page.textContent('[data-act=play]'), 'Продолжить')
  await page.setViewportSize({ width: 568, height: 320 })
  assert.ok(await page.isVisible('dialog[open]'))
  await check(page, portrait)
  await send(page, 'VKWebAppUpdateInsets', side)
  await check(page, side)
  await page.tap('[data-act=play]')
  assert.equal(await page.isVisible('dialog[open]'), false)
  await page.tap('#menu')
  await page.tap('[data-act=restart]')
  await check(page, side)
  await send(page, 'VKWebAppUpdateConfig', reset)
  await check(page, reset)
  await page.tap('#go')
  await page.waitForFunction(() => Number(document.getElementById('speed').textContent) > 10)
  await page.close()

  const ok = await open('vk', {
    client: 'ok',
    viewport: { width: 568, height: 320 },
    init: { type: 'VKWebAppUpdateInsets', insets: side },
  })
  await check(ok, side)
  await send(ok, 'VKWebAppViewHide')
  assert.equal(await ok.evaluate(() => document.getElementById('game').inert), true)
  await send(ok, 'VKWebAppViewRestore')
  assert.equal(await ok.evaluate(() => document.getElementById('game').inert), false)
  await ok.close()

  const offline = await open('vk', {
    client: 'ok',
    init: { type: 'VKWebAppUpdateInsets', insets: portrait, fail: true },
  })
  await send(offline, 'VKWebAppUpdateConfig', side)
  await send(offline, 'VKWebAppViewHide')
  assert.equal(
    await offline.evaluate(() => document.documentElement.style.getPropertyValue('--inset-top')),
    ''
  )
  assert.equal(await offline.evaluate(() => document.getElementById('game').inert), false)
  await offline.tap('#menu')
  assert.equal(await offline.textContent('#who'), 'Прогресс на этом устройстве')
  await offline.close()
  console.log('VK early insets, pause dialog, rotation, reset and failed init OK')
}
