import assert from 'node:assert/strict'
import { fresh } from '../src/campaign.js'

async function drive(p) {
  for (let n = 0; n < 52 && !(await p.isVisible('.shift')); n++)
    for (let i = 0; i < 8; i++) await p.clock.fastForward(87)
  assert.ok(await p.isVisible('.shift'))
}
async function fit(p) {
  const valid = await p.evaluate(async () => {
    await document.fonts.ready
    const dlg = document.querySelector('#modal')
    const body = dlg.querySelector('.shift-body')
    const actions = [...dlg.querySelectorAll('.shift-actions button')]
    const r = dlg.getBoundingClientRect()
    return (
      actions.length === 2 &&
      actions[0] === document.activeElement &&
      dlg.scrollWidth <= dlg.clientWidth &&
      body.scrollWidth <= body.clientWidth &&
      getComputedStyle(body.querySelector('.shift-banner'), '::before').animationName === 'none' &&
      [body, ...actions].every((el) => {
        const b = el.getBoundingClientRect()
        return (
          b.top >= r.top &&
          b.left >= r.left &&
          b.bottom <= r.bottom &&
          b.right <= r.right &&
          b.height >= 44 &&
          el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
        )
      })
    )
  })
  assert.ok(valid, 'Тренировка: задеты кнопки или скрыта цель')
}

export async function checkDaily(open) {
  const p = await open('offline', {
    clock: true,
    seed: { ...fresh(), stars: [2, 1], level: 3, credits: 80, sound: false },
  })
  const store = () => p.evaluate(() => ({ ...localStorage }))
  const before = await store()
  await p.focus('#menu')
  await p.keyboard.press('Enter')
  await p.focus('[data-act=daily]')
  await p.keyboard.press('Space')
  assert.match(await p.innerText('.shift-banner'), /Трасса №1/)
  for (const [width, height] of [
    [1280, 720],
    [320, 320],
    [568, 320],
    [360, 640],
  ]) {
    await p.setViewportSize({ width, height })
    await fit(p)
  }
  await p.keyboard.press('Enter')
  assert.match(await p.textContent('#gate-count'), /Арки 0\/1/)
  await drive(p)
  await fit(p)
  assert.equal(await p.textContent('#modal-heading'), 'Смена пройдена')
  const best = await p.innerText('.shift-best')
  await p.clock.fastForward(86400000)
  await p.tap('[data-act=drive]')
  assert.match(await p.textContent('#district'), /01\.01/)
  await p.keyboard.down('ArrowDown')
  await drive(p)
  await p.keyboard.up('ArrowDown')
  assert.equal(await p.textContent('#modal-heading'), 'Цель не достигнута')
  assert.equal(await p.innerText('.shift-best'), best)
  await p.keyboard.press('Escape')
  assert.match(await p.textContent('#course'), /03/)
  assert.deepEqual(await store(), before)
  await p.tap('#menu')
  await p.tap('[data-act=daily]')
  assert.match(await p.innerText('.shift-banner'), /Трасса №3/)
  assert.equal(await p.locator('.shift-best').count(), 0)
  await p.tap('[data-act=drive]')
  assert.match(await p.textContent('#district'), /02\.01/)
  await p.tap('#menu')
  await p.tap('[data-act=restart]')
  await p.tap('#menu')
  await p.tap('[data-act=leave]')
  assert.deepEqual(await store(), before)
  await p.close()

  for (const mode of ['vk', 'yandex-ads']) {
    const platform = await open(mode, {
      clock: true,
      viewport: { width: 568, height: 320 },
      init: { type: 'VKWebAppUpdateConfig', insets: { top: 44, bottom: 28, left: 48, right: 18 } },
    })
    await platform.tap('#menu')
    await platform.tap('[data-act=daily]')
    await fit(platform)
    await platform.tap('[data-act=drive]')
    await drive(platform)
    await fit(platform)
    await platform.tap('[data-act=leave]')
    assert.equal(
      await platform.evaluate(() =>
        (window.vkCalls || window.calls).some((call) =>
          ['VKWebAppStorageSet', 'save', 'VKWebAppShowOrderBox', 'payments'].includes(call)
        )
      ),
      false
    )
    await platform.close()
  }
  console.log('Ночная смена: полночь, цель, повтор, пауза, VK/ОК и Яндекс без записи прогресса')
}
