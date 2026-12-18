import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { launchBrowser } from './browser.mjs'
import { fresh } from '../src/campaign.js'

// Одна проходка — один новый профиль; размер и трассу задаёт номер в серии.
// Бинарник — передаваемый автономный клиент, а не страница Vite.
const run = Number(process.argv[2] || 1)
assert.ok(Number.isInteger(run) && run >= 1 && run <= 50)
const photo = process.argv.includes('--docs')
const level = run === 50 ? 500 : 1 + (run - 1) * 10
const widths = [320, 360, 390, 430, 667, 740, 844, 1024, 1280, 1440]
const heights = [568, 640, 844, 768, 375, 360, 390, 768, 720, 900]
const i = (run - 1) % widths.length
const viewport = { width: widths[i], height: heights[i] + 4 * Math.floor((run - 1) / 10) }
const browser = await launchBrowser()
const errors = []
try {
  const page = await browser.newPage({
    viewport,
    hasTouch: true,
    reducedMotion: run % 2 ? 'reduce' : 'no-preference',
  })
  page.setDefaultTimeout(7500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const html = await readFile('release/NeonRun.html')
  await page.route('**/*', (route) => {
    assert.equal(route.request().url(), 'https://race.invalid/')
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
  })
  await page.addInitScript((seed) => localStorage.setItem('neon_run_v1_cups:browser', JSON.stringify(seed)), {
    ...fresh(),
    level,
    stars: Array.from({ length: level - 1 }, () => 3),
  })
  await page.goto('https://race.invalid/')
  await page.locator('#go:enabled').waitFor()
  await page.evaluate(() => document.fonts.ready)
  const course = async () => Number((await page.locator('#course').textContent()).replace(/\D/g, ''))
  assert.equal(await course(), level, 'fixture must actually select the named track')
  const act = (n) => page.locator('[data-act="' + n + '"]')
  const visit = async (action) => {
    await act(action).click()
    await fits()
  }
  async function fits() {
    const e = await page.locator('dialog').evaluate((m) => {
      if (!m.open) return 'no modal'
      const controls = [...m.querySelectorAll('button')]
        .map((b) => b.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0)
      for (let i = 0; i < controls.length; i++) {
        const a = controls[i]
        for (const b of controls.slice(i + 1))
          if (
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
          )
            return 'overlapping controls'
      }
      return m.scrollWidth > m.clientWidth + 1 ? 'horizontal overflow' : ''
    })
    assert.equal(e, '')
  }
  await page.locator('#menu').click()
  await fits()
  if (photo) {
    await mkdir('docs/media', { recursive: true })
    await page.screenshot({ path: 'docs/media/pit-board.jpg', quality: 90 })
  }
  await visit('map')
  const chapter = await page.locator('.pages b').innerText()
  await page.getByRole('button', { name: 'Следующая глава' }).click()
  assert.notEqual(await page.locator('.pages b').innerText(), chapter)
  assert.equal(await act('next').evaluate((e) => e === document.activeElement), true)
  await act('prev').click()
  assert.equal(await page.locator('.pages b').innerText(), chapter)
  await visit('back')
  await visit('audio')
  await visit('music')
  await visit('music')
  await visit('effects')
  await visit('effects')
  await visit('back')
  await visit('help')
  await visit('back')
  await visit('shop')
  await page.keyboard.press('Escape')
  await fits()
  await visit('daily')
  await act('leave').click()
  await page.locator('#sprint').click()
  await fits()
  await act('leave').click()
  assert.equal(await course(), level, 'leaving modes preserves selected track')
  await page.locator('#go').click()
  await page.locator('#nitro').waitFor()
  const at = parseInt(await page.locator('#meters').textContent())
  await page.keyboard.down('Space')
  await page.waitForFunction(
    (m) =>
      document.querySelector('#nitro').classList.contains('lit') &&
      parseInt(document.querySelector('#meters').textContent) < m &&
      Number(document.querySelector('#speed').textContent) > 5 &&
      /заряд (?:[0-5]?\d|60)%/.test(document.querySelector('#nitro').getAttribute('aria-label')),
    at
  )
  await page.keyboard.up('Space')
  const meters = parseInt(await page.locator('#meters').textContent())
  const speed = Number(await page.locator('#speed').textContent())
  const frame = await page.locator('#scene').screenshot()
  await page.locator('#menu').click()
  await fits()
  assert.equal(await act('play').innerText(), 'Продолжить')
  await act('play').click()
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      run,
      level,
      viewport,
      meters,
      speed,
      frameSHA256: createHash('sha256').update(frame).digest('hex'),
      errors,
    })
  )
} finally {
  await browser.close()
}
