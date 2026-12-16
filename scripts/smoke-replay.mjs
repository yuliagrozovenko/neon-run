import assert from 'node:assert/strict'
import { fresh } from '../src/campaign.js'
import { REPLAY_KEY } from '../src/replay.js'

async function frames(page, count) {
  for (let i = 0; i < count; i++) await page.clock.fastForward(87)
}

async function finish(page) {
  for (let i = 0; i < 40 && !(await page.isVisible('#modal')); i++) await frames(page, 8)
  assert.match(await page.locator('#modal h2').innerText(), /^Финиш$/)
}

async function compact(page) {
  for (const [width, height, top, bottom] of [
    [320, 568, 0, 0],
    [568, 320, 35, 18],
    [360, 360, 44, 28],
  ]) {
    await page.setViewportSize({ width, height })
    const fit = await page.evaluate(
      ([top, bottom]) => {
        document.documentElement.style.setProperty('--inset-top', top + 'px')
        document.documentElement.style.setProperty('--inset-bottom', bottom + 'px')
        const {
          top: y,
          right,
          bottom: end,
          left,
        } = document.querySelector('#replay-split').getBoundingClientRect()
        return (
          right > left &&
          y >= document.querySelector('#gate-info').getBoundingClientRect().bottom &&
          end <= document.querySelector('#note').getBoundingClientRect().top &&
          end < innerHeight - bottom &&
          right < innerWidth &&
          left >= 0
        )
      },
      [top, bottom]
    )
    assert.ok(fit, `Split label obstructs HUD at ${width}×${height}`)
  }
}

export async function checkReplay(open) {
  const page = await open('offline', {
    clock: true,
    viewport: { width: 360, height: 640 },
    seed: { ...fresh(), sound: false },
  })
  const saved = () => page.evaluate((key) => localStorage.getItem(key), REPLAY_KEY)
  const action = (name) => page.locator('[data-act="' + name + '"]')
  await page.locator('#menu').focus()
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('#modal').evaluate((d) => d.open), true)
  assert.ok(await page.isVisible('#splash'))
  await action('play').click()
  assert.equal(await saved(), null)
  await page.locator('#go').focus()
  await page.keyboard.press('Enter')
  assert.ok(await page.isVisible('#dash'))
  const start = await page.textContent('#meters')
  await page.keyboard.down('Escape')
  await page.keyboard.down('Escape')
  await page.keyboard.up('Escape')
  await frames(page, 8)
  assert.ok(await page.isVisible('dialog[open]'), 'Escape не удерживает паузу')
  assert.equal(await page.textContent('#meters'), start)
  await page.keyboard.press('Escape')
  await page.waitForSelector('dialog', { state: 'hidden' })
  await page.keyboard.down('Space')
  await finish(page)
  await page.keyboard.up('Space')
  assert.match(await page.locator('.replay-result').innerText(), /Новый личный рекорд/)
  const fastest = await saved()
  assert.equal(JSON.parse(fastest)[0].splits.length, 4)
  assert.match(await page.locator('#modal').innerText(), /Задание выполнено/)
  await action('again').click()
  assert.match(await page.locator('#controls').innerText(), /Рекорд/)

  await page.evaluate(() => {
    window.ghostFrames = 0
    const original = CanvasRenderingContext2D.prototype.strokeText
    CanvasRenderingContext2D.prototype.strokeText = function (text, ...args) {
      if (this.canvas.id === 'scene' && text === 'ПРИЗРАК') window.ghostFrames++
      return original.call(this, text, ...args)
    }
  })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.tap('#go')
  assert.match(await page.locator('#replay-split').innerText(), /Личный рекорд/)
  await frames(page, 18)
  await page.screenshot({ path: 'release/screens/personal-ghost-silhouette.png' })
  await frames(page, 58)
  assert.match(await page.locator('#replay-split').innerText(), /^25% · \+/)
  assert.ok(await page.evaluate(() => window.ghostFrames > 0), 'Призрак не отрисован')
  await compact(page)
  await page.setViewportSize({ width: 360, height: 640 })
  await page.evaluate(() => {
    document.documentElement.style.removeProperty('--inset-top')
    document.documentElement.style.removeProperty('--inset-bottom')
  })
  await frames(page, 3)
  await page.screenshot({ path: 'release/screens/personal-ghost.png' })
  await page.tap('#menu')
  const timer = await page.locator('#timer').innerText()
  await frames(page, 20)
  assert.equal(await page.locator('#timer').innerText(), timer)
  await action('ghost').focus()
  await page.keyboard.press('Enter')
  assert.equal(await action('ghost').innerText(), 'Показать призрак')
  assert.ok(await action('ghost').evaluate((el) => document.activeElement === el))
  await action('play').click()
  const hidden = await page.evaluate(() => window.ghostFrames)
  await frames(page, 24)
  assert.equal(await page.evaluate(() => window.ghostFrames), hidden)

  await page.tap('#menu')
  await action('ghost').click()
  await action('play').click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const reduceStart = await page.evaluate(() => window.ghostFrames)
  await frames(page, 30)
  assert.equal(await page.evaluate(() => window.ghostFrames), reduceStart)
  assert.ok(await page.isVisible('#replay-split'))
  await finish(page)
  assert.equal(await page.locator('.replay-result dd').count(), 4)
  assert.match((await page.locator('.replay-result dd').allTextContents()).at(-1), /^\+/)
  assert.equal(await saved(), fastest)

  await page.reload()
  await page.waitForSelector('#go:enabled')
  assert.match(await page.locator('#controls').innerText(), /Рекорд/)
  await page.evaluate((key) => localStorage.setItem(key, '[{"damaged":true}]'), REPLAY_KEY)
  await page.reload()
  await page.waitForSelector('#go:enabled')
  assert.doesNotMatch(await page.locator('#controls').innerText(), /Рекорд/)
  await page.tap('#go')
  await frames(page, 12)
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, value: true }))
  await frames(page, 2)
  await page.evaluate(() => delete document.hidden)
  await finish(page)
  assert.equal(await saved(), '[{"damaged":true}]')
  assert.equal(await page.locator('.replay-result').count(), 0)
  await page.close()
  console.log(
    'Offline HTML: keyboard incl. focused menu, touch, personal replay, four splits, motion and save guards OK'
  )
}
