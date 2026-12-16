import assert from 'node:assert/strict'
import { fresh, LEGACY_LEVELS, LEVELS } from '../src/campaign.js'
import { lanes, race } from '../src/game.js'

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
        [321, 320, 0, 0],
        [350, 340, 0, 0],
        [390, 390, 44, 28],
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

async function sceneHash(p, skyOnly = false) {
  return p.evaluate(async (skyOnly) => {
    const c = document.getElementById('scene')
    const pixels = c
      .getContext('2d')
      .getImageData(0, 0, c.width, skyOnly ? Math.floor(c.height * 0.42) : c.height)
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels.data)))
  }, skyOnly)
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

async function checkCupProgress(open) {
  const legacy = {
    ...fresh(),
    level: LEGACY_LEVELS,
    stars: Array(LEGACY_LEVELS).fill(3),
    medals: [160],
    credits: 237,
    sound: false,
  }
  const p = await open('web', { seed: legacy, clock: true, viewport: { width: 360, height: 640 } })
  await p.click('#menu')
  await p.click('[data-act=map]')
  await p.click('[data-act=unlocked]')
  assert.equal(await p.locator('.levels > button').count(), 20)
  assert.equal(await p.locator('.levels > button:enabled').count(), 1)
  assert.match(await p.locator('.pages').innerText(), /Контейнерный порт/)
  await p.click('[data-act="161"]')
  assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('neon_run_v1:browser'))), legacy)
  const modern = await p.evaluate(() => JSON.parse(localStorage.getItem('neon_run_v1_cups:browser')))
  assert.equal(modern.level, 161)
  assert.deepEqual(modern.medals, legacy.medals)
  assert.equal(modern.credits, 237)
  assert.match(await p.locator('#controls').innerText(), /Цель: Близкие обгоны/)
  await p.reload()
  await p.waitForSelector('#go:enabled')
  assert.match(await p.locator('#course').innerText(), /161/)
  await checkLayout(p, 161, true)
  await p.setViewportSize({ width: 360, height: 640 })
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  await p.tap('#go')
  await p.evaluate(
    ({ sections, length, lanes }) => {
      const gatePos = document.getElementById('gate-lanes'),
        remaining = document.getElementById('meters'),
        dialog = document.getElementById('modal')
      let active = ''
      const press = (code, down) =>
        window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }))
      const follow = () => {
        if (dialog.open) {
          if (active) press(active, false)
          return
        }
        const d = length - parseInt(remaining.textContent, 10)
        const section = sections.find((part) => d < part.d + 34)
        const position = (parseFloat(gatePos.style.getPropertyValue('--driver')) - 50) * (0.96 / 50)
        const delta = section ? lanes[section.lane] - position : 0
        const key = delta > 0.07 ? 'ArrowRight' : delta < -0.07 ? 'ArrowLeft' : ''
        if (key !== active) {
          if (active) press(active, false)
          if (key) press(key, true)
          active = key
        }
        requestAnimationFrame(follow)
      }
      requestAnimationFrame(follow)
    },
    { ...race(161), lanes }
  )
  for (let frame = 0; frame < 640; frame++) {
    await p.clock.fastForward(87)
    if (frame === 45) await p.screenshot({ path: 'release/screens/cup-harbor.png' })
    if (frame % 25 === 0 && (await p.locator('#modal').evaluate((d) => d.open))) break
  }
  assert.match(await p.locator('#modal').innerText(), /Финиш/)
  assert.match(await p.locator('#modal').innerText(), /Задание выполнено/)
  await p.click('[data-act=next]')
  assert.match(await p.locator('#course').innerText(), /162/)
  await p.close()
}

async function checkCupDistricts(open) {
  const checks = new Set()
  for (const level of [161, 181, 201, 221, 241, 261, LEVELS]) {
    const s = race(level)
    const p = await open('web', {
      seed: { ...fresh(), level, sound: false, stars: Array(level - 1).fill(3) },
      clock: true,
      viewport: { width: 360, height: 640 },
    })
    await p.tap('#go')
    for (let i = 0; i < 53; i++) await p.clock.fastForward(82)
    await p.screenshot({ path: `release/screens/cup-${s.biome}-${level}.png` })
    if (level !== LEVELS) checks.add(String(await sceneHash(p, true)))
    if (level === LEVELS) {
      await checkLayout(p, level)
      await checkMotion(p, false)
    }
    await p.close()
  }
  assert.equal(checks.size, 6, 'Не различаются сцены новых трасс')
}

// Проверяем именно кадр, который браузер отдаст сразу после ResizeObserver.
// Поздний снимок через 150 мс не обнаруживает чёрную вспышку.
async function checkResize(open) {
  const page = await open('offline', { viewport: { width: 320, height: 568 } })
  try {
    await page.evaluate(async () => {
      await document.fonts.ready
      const canvas = document.querySelector('#scene')
      window.paintedSizes = []
      const observer = new ResizeObserver(() => {
        const context = canvas.getContext('2d')
        const pixel = context.getImageData(5, 5, 1, 1).data
        window.paintedSizes.push([canvas.width, canvas.height, pixel[0] + pixel[1] + pixel[2]])
      })
      observer.observe(canvas)
    })
    for (const [width, height] of [
      [568, 320],
      [320, 450],
      [320, 568],
    ]) {
      await page.setViewportSize({ width, height })
      await page.waitForFunction(
        ([w, h]) => window.paintedSizes.some(([x, y]) => x === w && y === h),
        [width, height],
        { polling: 'raf' }
      )
    }
    const samples = await page.evaluate(() => window.paintedSizes)
    assert.ok(
      samples.every(([, , rgb]) => rgb > 0),
      'Пустая сцена после поворота: ' + JSON.stringify(samples)
    )
  } finally {
    await page.close()
  }
}

export async function checkRace(open) {
  await checkResize(open)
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
  await checkCupProgress(open)
  await checkCupDistricts(open)
  console.log('Start screen, race HUD, gate cues, corridor bonus and reduced motion OK')
  console.log('Classic → cups save migration, full 161 lap with license, six cup districts and track 500 OK')
}
