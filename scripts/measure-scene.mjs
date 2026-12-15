import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'vite'
import { fresh } from '../src/campaign.js'
import { launchBrowser } from './browser.mjs'

// Изолируем только кэш: обе версии содержат исправленный порядок отрисовки арок и первый кадр до ready.
// Пробная сборка остаётся в памяти, рабочие файлы и release/ не меняются.
const plain = await build({
  mode: 'offline',
  logLevel: 'warn',
  build: { write: false },
  plugins: [
    {
      name: 'measure-without-road-cache',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/scene.js')) return
        const condition = 'if (!road || paintedDistrict !== district) {'
        assert.ok(source.includes(condition))
        return source.replace(condition, '{')
      },
    },
  ],
})
const html = plain.output.find((f) => f.fileName === 'index.html').source
const sources = [html, await readFile('release/NeonRun.html')]
const browser = await launchBrowser()
async function lap(body) {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 }, reducedMotion: 'reduce' })
  try {
    await page.clock.install({ time: 0 })
    await page.clock.pauseAt(60000)
    await page.addInitScript(
      (seed) => {
        localStorage.setItem('neon_run_v1:browser', JSON.stringify(seed))
        window.paint = { gradients: 0, frames: 0 }
        const api = CanvasRenderingContext2D.prototype
        const create = api.createLinearGradient
        api.createLinearGradient = function (x0, y0, x1, y1) {
          if (
            this.canvas.id === 'scene' &&
            x0 === 0 &&
            x1 === 0 &&
            y0 > 0 &&
            y1 === innerHeight &&
            y0 < innerHeight * 0.5
          )
            window.paint.gradients++
          return create.call(this, x0, y0, x1, y1)
        }
        const fill = api.fillRect
        api.fillRect = function (x, y, w, h) {
          if (this.canvas.id === 'scene' && !x && !y && w === innerWidth && h === innerHeight)
            window.paint.frames++
          return fill.call(this, x, y, w, h)
        }
      },
      { ...fresh(), sound: false }
    )
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body }))
    await page.goto('https://scene.invalid/')
    await page.waitForSelector('#go:enabled')
    await page.evaluate(() => document.fonts.ready)
    for (let n = 0; n < 3; n++) await page.clock.fastForward(87)
    await page.click('#go')
    const checkpoints = []
    for (let frame = 0; frame < 300; frame++) {
      await page.clock.fastForward(87)
      if (frame % 25 === 0 || frame === 256)
        checkpoints.push(
          await page.evaluate(async () => {
            const scene = document.querySelector('#scene')
            const { data } = scene.getContext('2d').getImageData(0, 0, scene.width, scene.height)
            return [
              document.querySelector('#meters').textContent,
              ...new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
            ]
          })
        )
      if (await page.isVisible('#modal')) break
    }
    assert.equal(await page.textContent('#modal-heading'), 'Финиш')
    return { checkpoints, paint: await page.evaluate(() => window.paint) }
  } finally {
    await page.close()
  }
}
try {
  for (let n = 0; n < 3; n++) {
    const [before, after] = [await lap(sources[0]), await lap(sources[1])]
    assert.deepEqual(before.checkpoints, after.checkpoints)
    assert.equal(before.paint.frames, after.paint.frames)
    assert.equal(before.paint.gradients, 2 * before.paint.frames)
    assert.ok(after.paint.gradients > 0 && after.paint.gradients < before.paint.gradients)
    console.log({
      pass: n + 1,
      matchingFrames: after.checkpoints.length,
      before: before.paint,
      after: after.paint,
    })
  }
} finally {
  await browser.close()
}
