import assert from 'node:assert/strict'

const portrait = { top: 44, right: 0, bottom: 28, left: 0 }
const side = { top: 0, right: 44, bottom: 21, left: 44 }
const reset = { top: 0, right: 0, bottom: 0, left: 0 }

async function send(p, type, insets) {
  // Дождаться именно доставки сообщения, в том числе когда оно должно быть проигнорировано.
  await p.evaluate(
    ({ type, insets }) =>
      new Promise((resolve) => {
        function onMessage(e) {
          if (e.data?.type !== type) return
          window.removeEventListener('message', onMessage)
          requestAnimationFrame(() => resolve())
        }
        window.addEventListener('message', onMessage)
        window.postMessage({ type, data: { insets } }, '*')
      }),
    { type, insets }
  )
}

async function check(p, insets) {
  const problems = await p.evaluate(async (bounds) => {
    await document.fonts.ready
    const errors = []
    for (const [side, n] of Object.entries(bounds))
      if (document.documentElement.style.getPropertyValue('--inset-' + side) !== n + 'px') errors.push(side)
    for (const el of document.querySelectorAll(
      '#menu, .clock, #go, #sprint, #controls, #left, #right, #nitro, dialog[open]'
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

export async function checkInsets(open) {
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
