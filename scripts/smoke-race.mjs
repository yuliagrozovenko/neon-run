import assert from 'node:assert/strict'
import { fresh } from '../src/campaign.js'
import { race } from '../src/game.js'

async function checkLayout(p, level, start = false) {
  const viewports = start
    ? [
        [360, 360, 0, 0],
        [360, 360, 44, 28],
        [568, 320, 44, 28],
        [640, 520, 44, 28],
        [1280, 720, 0, 0],
        [320, 568, 0, 0],
      ]
    : [
        [320, 568, 0, 0],
        [568, 320, 0, 0],
        [390, 844, 0, 0],
        [844, 390, 0, 0],
        [360, 640, 44, 28],
        [640, 360, 35, 18],
      ]
  for (const [width, height, top, bottom] of viewports) {
    await p.setViewportSize({ width, height })
    const errors = await p.evaluate(
      async ([top, bottom, start]) => {
        const root = document.documentElement
        root.style.setProperty('--inset-top', top + 'px')
        root.style.setProperty('--inset-bottom', bottom + 'px')
        await document.fonts.ready
        const boxes = new Map(),
          errors = []
        const visible = start
          ? ['h1', '#go', '#controls']
          : ['#gate-info', '#note', '.speed', '#nitro', '.steer']
        for (const id of ['#menu', '.location', '.time', '.clock', ...visible]) {
          const r = document.querySelector(id).getBoundingClientRect()
          if (!r.width && id === '#note') continue
          if (id === '#go' && r.height < 44) errors.push('Низкая кнопка старта')
          if (id === 'h1' && r.top < boxes.get('.time').bottom + 4)
            errors.push('Название задевает шкалу финиша')
          if (
            !r.width ||
            !r.height ||
            r.top < top ||
            r.bottom > innerHeight - bottom ||
            r.left < 0 ||
            r.right > innerWidth
          )
            errors.push('Обрезан ' + id)
          for (const [name, s] of boxes)
            if (r.left < s.right && r.right > s.left && r.top < s.bottom && r.bottom > s.top)
              errors.push(name + ' перекрывает ' + id)
          boxes.set(id, r)
        }
        return errors
      },
      [top, bottom, start]
    )
    assert.deepEqual(errors, [], level + ': ' + width + '×' + height + ' ' + errors.join(', '))
  }
}

async function sceneHash(p) {
  return p.evaluate(async () => {
    const c = document.getElementById('scene')
    const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height)
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels.data)))
  })
}

async function checkMotion(p, effect) {
  // Меню останавливает физику, но фон продолжает перерисовываться каждые 150 мс.
  await p.click('#menu')
  await p.clock.fastForward(170)
  const frame = await sceneHash(p)
  for (let i = 0; i < 3; i++) {
    await p.clock.fastForward(170)
    assert.deepEqual(await sceneHash(p), frame, 'Лишнее движение при системном ограничении')
  }
  if (effect) {
    await p.emulateMedia({ reducedMotion: 'no-preference' })
    await p.clock.fastForward(170)
    assert.notDeepEqual(await sceneHash(p), frame, 'Нет эффекта: ' + effect)
  }
  await p.click('[data-act=play]')
}

async function checkCorridor(open) {
  const p = await open('web', {
    viewport: { width: 320, height: 568 },
    seed: { ...fresh(), sound: false },
    clock: true,
  })
  await p.tap('#go')
  await p.keyboard.down('ArrowLeft')
  for (let i = 0; i < 4; i++) await p.clock.fastForward(80)
  await p.keyboard.up('ArrowLeft')
  for (let i = 0; i < 70; i++) await p.clock.fastForward(80)
  const charge = () => p.locator('#gate-info').evaluate((el) => el.style.getPropertyValue('--charge'))
  assert.ok(parseFloat(await charge()) > 0)
  assert.equal(await p.textContent('#note'), 'Удержите полосу · +0,5 с')
  await checkLayout(p, 1)
  const before = parseFloat(await p.textContent('#timer'))
  for (let i = 0; i < 7; i++) await p.clock.fastForward(80)
  assert.equal(await p.textContent('#gate-count'), 'Арки 1/1')
  assert.equal(await p.textContent('#note'), 'Время +1,5 с')
  assert.ok(parseFloat(await p.textContent('#timer')) > before + 0.8)
  assert.equal(await charge(), '')
  await checkMotion(p, 'кольцо коридора')
  await p.close()
}

export async function checkRace(open) {
  await checkCorridor(open)
  for (const level of [1, 80, 160]) {
    const p = await open('web', {
      viewport: { width: 320, height: 568 },
      seed: { ...fresh(), level, sound: false, stars: Array(level - 1).fill(3) },
      clock: true,
    })
    await checkLayout(p, level, true)
    if (level === 80) await p.keyboard.press('Enter')
    else if (level === 160) await p.keyboard.press('Space')
    else await p.tap('#go')
    assert.ok(await p.isVisible('#dash'), 'Не запущена трасса ' + level)
    const initial = race(level).gates[0]
    assert.equal(await p.textContent('#gate-bonus'), ['+1 с', 'Нитро', 'Ремонт'][initial.type])
    assert.equal(await p.locator('#gate-lanes > span').count(), 4)
    assert.ok(
      await p
        .locator('#gate-lanes > span')
        .nth(initial.lane)
        .evaluate((el) => el.classList.contains('target'))
    )
    if (level === 1) {
      await p.keyboard.down('Space')
      await p.keyboard.down('ArrowLeft')
      await p.clock.fastForward(80)
      assert.ok(await p.isVisible('#nitro.lit'))
      assert.ok(
        await p
          .locator('#gate-lanes')
          .evaluate((el) => parseFloat(el.style.getPropertyValue('--driver')) < 50)
      )
      await checkMotion(p, 'ускорение')
    }
    if (level === 160) {
      // На последней трассе без руля первый контакт происходит около 3,52 с.
      for (let i = 0; i < 45; i++) await p.clock.fastForward(80)
      assert.equal(await p.textContent('#note'), 'Контакт')
      await checkMotion(p, false)
    }
    await checkLayout(p, level)
    if (level === 160) {
      for (let i = 0; i < 49; i++) await p.clock.fastForward(80)
      assert.equal(await p.textContent('#gate-count'), 'Арки 1/3')
      assert.equal(await p.textContent('#gate-bonus'), 'Нитро')
    }
    await p.close()
  }
  console.log('Start screen, race HUD, gate cues, corridor bonus and reduced motion OK')
}
