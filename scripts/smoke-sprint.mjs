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

async function fitDebrief(p, width, height) {
  await p.setViewportSize({ width, height })
  const valid = await p.evaluate(async () => {
    await document.fonts.ready
    const d = document.querySelector('#modal')
    const body = d.querySelector('.sprint-detail-body')
    const bookends = [
      body,
      d.querySelector('.sprint-detail-tip'),
      ...d.querySelectorAll('.sprint-actions button'),
    ]
    const { top, bottom, left, right } = d.getBoundingClientRect()
    return (
      document.activeElement === body &&
      bookends.every((el) => {
        const r = el.getBoundingClientRect()
        return r.top >= top && r.bottom <= bottom && r.left >= left && r.right <= right
      }) &&
      body.scrollWidth <= body.clientWidth &&
      d.scrollWidth <= d.clientWidth
    )
  })
  assert.ok(valid, 'Не видны фокус или управление разбора: ' + width + '×' + height)
}

export async function checkSprint(open) {
  const p = await open('offline', {
    clock: true,
    viewport: { width: 360, height: 640 },
    seed: { ...fresh(), level: 3, stars: [2, 1], credits: 35, sound: false },
  })
  const action = (name) => p.locator('[data-act="' + name + '"]')
  const sectors = () => p.locator('.sprint-sector-table tbody tr').allTextContents()
  const gapsInReport = async () =>
    (await p.locator('.sprint-sector-table tbody td:last-child').allTextContents()).map((t) =>
      t.replace(/\s+с$/, '')
    )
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
  await action('debrief').focus()
  await p.keyboard.press('Enter')
  assert.match(await p.locator('#modal h2').innerText(), /Разбор · Трасса №1/)
  assert.equal((await sectors()).length, 4)
  assert.deepEqual(await gapsInReport(), ['6,314', '5,475', '5,092', '5,486'])
  assert.match(await p.locator('.sprint-detail-note').innerText(), /Прошлого рекорда для сравнения нет/)
  await p.keyboard.press('Escape')
  assert.ok(await action('debrief').evaluate((el) => document.activeElement === el))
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
  await action('debrief').tap()
  assert.match(await p.locator('.sprint-detail-meta').innerText(), /27,489/)
  assert.deepEqual(await gapsInReport(), ['−1,558', '−0,193', '−1,304', '−0,078'])
  assert.match(await p.locator('.sprint-detail-note').innerText(), /Ни один отрезок не медленнее/)
  assert.equal(await p.locator('.sprint-sector-slow').count(), 0)
  await action('debrief-retry').tap()
  assert.match(await p.locator('#course').innerText(), /36/)
  assert.ok(await p.isVisible('#dash'))
  assert.ok(!(await p.isVisible('#modal')) && !(await p.isVisible('.sprint-detail')))
  await finish(p)
  assert.match(await action('debrief').innerText(), /0–25% · \+1,558/)
  await action('debrief').tap()
  assert.match(await p.locator('.sprint-detail-meta').innerText(), /24,356/)
  assert.deepEqual(await gapsInReport(), ['+1,558', '+0,193', '+1,304', '+0,078'])
  assert.match(await p.locator('.sprint-sector-slow').innerText(), /^0–25%/)
  assert.match(await p.locator('.sprint-detail-tip').innerText(), /0–25% за 5,982/)
  assert.equal(await p.locator('.sprint-detail-tip').count(), 1)
  for (const [w, h] of [
    [320, 320],
    [568, 320],
    [360, 360],
    [360, 640],
  ])
    await fitDebrief(p, w, h)
  await p.screenshot({ path: 'release/screens/sprint-debrief.png' })
  await action('debrief-back').tap()
  assert.ok(await action('debrief').evaluate((el) => document.activeElement === el))
  assert.deepEqual(JSON.parse(await saved()), improved)
  await action('race-1').tap()
  await p.keyboard.down('ArrowDown')
  await finish(p)
  await p.keyboard.up('ArrowDown')
  assert.match(await p.locator('.sprint-last').innerText(), /Время вышло/)
  assert.equal(await action('debrief').count(), 0)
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
    clock: true,
    viewport: { width: 360, height: 360 },
    client: 'vk',
    init: { type: 'VKWebAppUpdateConfig', insets: { top: 44, bottom: 28, left: 0, right: 0 } },
  })
  await vk.tap('#menu')
  await vk.locator('[data-act=sprint]').focus()
  await vk.keyboard.press('Enter')
  await fit(vk, 360, 360)
  await fit(vk, 568, 320)
  await vk.tap('[data-act=drive]')
  await finish(vk)
  await fit(vk, 568, 320)
  await vk.tap('[data-act=debrief]')
  await fitDebrief(vk, 568, 320)
  await fitDebrief(vk, 360, 360)
  await vk.screenshot({ path: 'release/screens/sprint-debrief-compact.png' })
  await vk.close()
  console.log(
    'Offline HTML: three sprint races, medal, loss, weak replay, ghost, reload + campaign isolation OK'
  )
}
