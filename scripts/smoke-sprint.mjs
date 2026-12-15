import assert from 'node:assert/strict'
import { fresh } from '../src/campaign.js'

async function finish(p) {
  for (let i = 0; i < 50 && !(await p.isVisible('#modal')); i++)
    for (let f = 0; f < 8; f++) await p.clock.fastForward(87)
  assert.ok(await p.isVisible('.sprint-sheet'))
}

async function fit(p, width, height) {
  await p.setViewportSize({ width, height })
  const valid = await p.evaluate(async () => {
    await document.fonts.ready
    const d = document.querySelector('#modal')
    const rows = [...d.querySelectorAll('.sprint-leg,.sprint-head')]
    const drive = d.querySelector('[data-act=drive]')
    const focus = drive.getBoundingClientRect()
    const bounds = d.getBoundingClientRect()
    return (
      document.activeElement === drive &&
      focus.top >= bounds.top &&
      focus.bottom <= bounds.bottom &&
      document.elementFromPoint(focus.x + focus.width / 2, focus.y + focus.height / 2) === drive &&
      d.scrollWidth <= d.clientWidth &&
      rows.every((el) => [...el.children].every((child) => child.scrollWidth <= child.clientWidth + 1))
    )
  })
  assert.ok(valid, 'Таблица или фокус за пределами окна: ' + width + '×' + height)
}

export async function checkSprint(open) {
  const p = await open('offline', {
    clock: true,
    viewport: { width: 360, height: 640 },
    seed: { ...fresh(), level: 3, stars: [2, 1], credits: 35, sound: false },
  })
  const action = (name) => p.locator('[data-act="' + name + '"]')
  const saved = () => p.evaluate(() => localStorage.getItem('neon_run_sprint_v1:browser'))
  const campaign = () =>
    p.evaluate(() =>
      Object.fromEntries(Object.entries(localStorage).filter(([k]) => !k.startsWith('neon_run_sprint_v1:')))
    )
  const original = await campaign()
  assert.match(await p.locator('#course').innerText(), /03/)
  await p.locator('#sprint').focus()
  await p.keyboard.press('Enter')
  assert.match(await p.locator('.sprint-score').innerText(), /0 из 3/)
  await fit(p, 360, 360)
  await p.keyboard.press('Enter')
  await p.setViewportSize({ width: 360, height: 640 })
  assert.match(await p.locator('#district').textContent(), /Кубок 1\/3/)
  await finish(p)
  assert.match(await p.locator('.sprint-score').innerText(), /1 из 3/)
  assert.equal(JSON.parse(await saved()).length, 1)
  assert.deepEqual(await campaign(), original)
  await p.reload()
  await p.waitForSelector('#go:enabled')
  await p.tap('#menu')
  await action('sprint').tap()
  assert.match(await action('drive').innerText(), /№18/)
  await action('drive').tap()
  await finish(p)
  assert.match(await action('drive').innerText(), /№36/)
  await action('drive').tap()
  await finish(p)
  assert.match(await p.locator('.sprint-score').innerText(), /Бронза · 74,17 с/)
  assert.match(await p.locator('.sprint-info').innerText(), /Больше всего потеряно на №36/)
  assert.match(await action('drive').innerText(), /Повторить · №36/)
  const bronze = JSON.parse(await saved())
  assert.equal(bronze.length, 3)
  for (const [w, h] of [
    [320, 320],
    [480, 320],
    [320, 568],
    [568, 320],
    [360, 360],
    [360, 640],
  ])
    await fit(p, w, h)
  await p.screenshot({ path: 'release/screens/sprint-results.png' })
  await action('drive').tap()
  assert.match(await p.locator('#course').innerText(), /36/)
  assert.match(await p.locator('#replay-split').innerText(), /Личный рекорд/)
  await p.tap('#menu')
  assert.equal(await action('ghost').count(), 0)
  assert.equal(await action('shop').count(), 0)
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  await action('play').tap()
  await p.keyboard.press('p')
  await action('ghost').tap()
  assert.match(await action('ghost').innerText(), /Показать призрак/)
  await action('play').tap()
  await p.keyboard.down('Space')
  await finish(p)
  await p.keyboard.up('Space')
  assert.match(await action('drive').innerText(), /Повторить · №18/)
  const improved = JSON.parse(await saved())
  assert.deepEqual(improved.slice(1), bronze.slice(1))
  assert.ok(improved[0].ticks < bronze[0].ticks)
  await action('race-1').tap()
  await p.keyboard.down('ArrowDown')
  await finish(p)
  await p.keyboard.up('ArrowDown')
  assert.match(await p.locator('.sprint-last').innerText(), /Время вышло/)
  assert.match(await action('drive').innerText(), /Повторить · №1 /)
  assert.deepEqual(JSON.parse(await saved()), improved)
  await action('leave').tap()
  assert.match(await p.locator('#course').innerText(), /03/)
  assert.deepEqual(await campaign(), original)
  await p.reload()
  await p.waitForSelector('#go:enabled')
  await p.tap('#sprint')
  assert.match(await action('drive').innerText(), /Повторить · №18/)
  await action('drive').tap()
  await p.keyboard.press('p')
  await action('restart').tap()
  assert.match(await p.locator('#course').innerText(), /18/)
  await p.tap('#menu')
  await action('leave').tap()
  assert.match(await p.locator('#course').innerText(), /03/)
  assert.deepEqual(await campaign(), original)
  await p.close()
  const vk = await open('vk', {
    viewport: { width: 360, height: 360 },
    client: 'vk',
    init: { type: 'VKWebAppUpdateConfig', insets: { top: 44, bottom: 28, left: 0, right: 0 } },
  })
  await vk.tap('#menu')
  await vk.locator('[data-act=sprint]').focus()
  await vk.keyboard.press('Enter')
  await fit(vk, 360, 360)
  await fit(vk, 568, 320)
  await vk.close()
  console.log(
    'Offline HTML: three sprint races, medal, loss, weak replay, ghost, reload + campaign isolation OK'
  )
}
