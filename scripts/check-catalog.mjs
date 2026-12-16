import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchBrowser } from './browser.mjs'
import { fresh, LEVELS } from '../src/campaign.js'
import { chapters } from '../src/game.js'

// Реальная точка входа пользователя. Разблокировка всех страниц только в одноразовом профиле.
// Это проверка выбора и стартового кадра; саму достижимость финиша проверяет levels.test.js.
const [width = 320, height = 568, deviceScaleFactor = 1] = process.argv.slice(2).map(Number)
const browser = await launchBrowser()
try {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor,
    hasTouch: width < 1000,
    reducedMotion: 'reduce',
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript((seed) => localStorage.setItem('neon_run_v1_cups:browser', JSON.stringify(seed)), {
    ...fresh(),
    cups: true,
    stars: Array(LEVELS).fill(3),
    medals: Array.from({ length: LEVELS }, (_, i) => i + 1),
    sound: false,
  })
  await page.goto(pathToFileURL(resolve('release/NeonRun.html')).href)
  await page.waitForSelector('#go:enabled')
  const checks = await page.evaluate(async (levels) => {
    await document.fonts.ready
    const el = (s) => document.querySelector(s)
    const action = (id) => el('[data-act="' + id + '"]')
    const pages = new Set()
    const errors = []
    const canvas = el('#scene'),
      context = canvas.getContext('2d')
    const overflow = (s) => {
      const box = el(s)
      return box.scrollWidth > box.clientWidth + 1
    }
    const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    const rect = (s) => el(s).getBoundingClientRect()
    for (let level = 1; level <= levels; level++) {
      el('#menu').click()
      action('map').click()
      if (!action(level)) action('next').click()
      const name = el('.pages b').firstChild.textContent
      if (!pages.has(name)) {
        pages.add(name)
        for (const selector of ['dialog', '.levels', '.pages', '.pages b']) {
          if (overflow(selector)) errors.push([level, selector])
        }
      }
      action(level).click()
      if (
        parseInt(el('#course').textContent.replace(/\D/g, '')) !== level ||
        el('#go').disabled ||
        el('#modal').open
      )
        errors.push([level, 'переход'])
      if (!el('#district').textContent.startsWith(name)) errors.push([level, 'глава'])
      const sample = context.getImageData(5, 5, 1, 1).data
      if (!(sample[0] + sample[1] + sample[2])) errors.push([level, 'пустой холст'])
      const controls = ['#menu', '.location', '.time', '.clock', 'h1', '#go', '#sprint', '#controls']
        .map((s) => [s, rect(s)])
        .filter(([, r]) => r.width)
      for (const [i, [name, r]] of controls.entries()) {
        if (r.top < 0 || r.left < 0 || r.right > innerWidth || r.bottom > innerHeight)
          errors.push([level, name, 'границы'])
        for (const [other, box] of controls.slice(i + 1))
          if (overlaps(r, box)) errors.push([level, name, other])
      }
      if (level % 10 === 0) await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    return { levels, pages: [...pages], issues: errors.length, examples: errors.slice(0, 6) }
  }, LEVELS)
  console.log(
    JSON.stringify({
      width,
      height,
      deviceScaleFactor,
      scenes: checks.levels,
      chapters: checks.pages.length,
      issues: checks.issues,
      examples: checks.examples,
    })
  )
  assert.deepEqual(errors, [])
  assert.deepEqual(checks.pages, chapters)
  assert.equal(checks.issues, 0)
} finally {
  await browser.close()
}
