import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchBrowser } from '../scripts/browser.mjs'

const [width, height, dpr = 1] = process.argv.slice(2).map(Number)
const browser = await launchBrowser()
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(pathToFileURL(resolve('release/NeonRun.html')).href)
  const start = page.getByRole('button', { name: /Старт/ })
  await start.waitFor()
  await page.waitForFunction(() => !document.querySelector('#go').disabled)
  await page.evaluate(() => document.fonts.ready)
  const dir = process.env.QA_CAPTURE_DIR
  if (dir) await mkdir(dir, { recursive: true })
  const shot = async (label) => {
    if (dir)
      await page.screenshot({ path: join(dir, label + '.jpg'), type: 'jpeg', quality: 72, scale: 'css' })
  }
  // Непустого пикселя не хватает: одинокая полоса или цвет фона пройдут такую
  // проверку. Сэмплируем весь холст, а также требуем смену кадров и работающий HUD.
  const scene = () =>
    page.locator('#scene').evaluate((canvas) => {
      const sample = document.createElement('canvas')
      sample.width = sample.height = 24
      const ctx = sample.getContext('2d')
      ctx.drawImage(canvas, 0, 0, 24, 24)
      const rgba = ctx.getImageData(0, 0, 24, 24).data
      const colors = new Set()
      let h = 2166136261
      for (let i = 0; i < rgba.length; i += 4) {
        colors.add((rgba[i] >> 3) * 1024 + (rgba[i + 1] >> 3) * 32 + (rgba[i + 2] >> 3))
        for (let k = 0; k < 3; k++) h = Math.imul(h ^ rgba[i + k], 16777619)
      }
      return { colors: colors.size, hash: h >>> 0 }
    })
  const images = [await scene()]
  await shot('01-start')
  await start.click()
  const at = await page.locator('#meters').textContent()
  await page.waitForFunction((meters) => document.querySelector('#meters').textContent !== meters, at)
  images.push(await scene())
  await shot('02-race')
  const raceMeters = await page.locator('#meters').textContent()
  await page.waitForFunction(
    (m) => parseInt(document.querySelector('#meters').textContent) < parseInt(m) - 8,
    raceMeters
  )
  images.push(await scene())
  await page.getByRole('button', { name: 'Меню', exact: true }).click()
  const modal = page.getByRole('dialog')
  await modal.getByRole('button', { name: 'Продолжить', exact: true }).waitFor()
  // После поворота WebView/окна управление должно остаться и видимым, и
  // доступным в дереве ролей. Это браузерная проверка, не перезагрузка Android.
  await page.setViewportSize({ width: height, height: width })
  const menuButton = modal.getByRole('button', { name: 'Продолжить', exact: true })
  const bounds = await menuButton.boundingBox()
  assert.ok(
    bounds &&
      bounds.x >= 0 &&
      bounds.y >= 0 &&
      bounds.x + bounds.width <= height + 1 &&
      bounds.y + bounds.height <= width + 1,
    'Кнопка продолжения вне окна после поворота'
  )
  await shot('03-menu-rotated')
  await menuButton.click()
  await page.setViewportSize({ width, height })
  const restored = await page.locator('#meters').textContent()
  await page.waitForFunction(
    (m) => parseInt(document.querySelector('#meters').textContent) < parseInt(m),
    restored
  )
  assert.ok(
    images.every(({ colors }) => colors >= 24),
    'Почти пустой холст'
  )
  assert.notEqual(images[1].hash, images[2].hash, 'Изображение остановилось во время гонки')
  assert.deepEqual(errors, [])
  console.log(
    'VISUAL:',
    JSON.stringify({
      width,
      height,
      dpr,
      colors: images.map((x) => x.colors),
      startRacePauseResume: true,
      consoleErrors: errors.length,
    })
  )
} finally {
  await browser.close()
}
