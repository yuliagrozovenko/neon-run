import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fresh } from '../src/campaign.js'
import { race, step } from '../src/game.js'
import { lapRecorder, REPLAY_KEY, trackReplay } from '../src/replay.js'
import { launchBrowser } from './browser.mjs'

const paths = process.argv.slice(2)
assert.equal(paths.length, 2, 'Укажите прежний и новый автономные HTML')
const files = await Promise.all(paths.map((path) => readFile(path)))
const s = race(1)
const recorder = lapRecorder(trackReplay(s))
while (!s.result) {
  step(s, { boost: true }, 1 / 90)
  recorder.capture(s)
}
const sample = { ...recorder.result(), scope: 'browser' }

const browser = await launchBrowser()
async function lap(html) {
  const p = await browser.newPage({
    viewport: { width: 360, height: 640 },
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  try {
    await p.clock.install({ time: 0 })
    await p.clock.pauseAt(60000)
    await p.addInitScript(
      ({ sample, key, seed }) => {
        localStorage.setItem('neon_run_v1:browser', JSON.stringify(seed))
        localStorage.setItem(key, JSON.stringify([sample]))
      },
      { sample, key: REPLAY_KEY, seed: { ...fresh(), sound: false } }
    )
    await p.route('https://hud.invalid/index.html', (route) =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
    )
    await p.goto('https://hud.invalid/index.html')
    await p.waitForSelector('#go:enabled')
    await p.evaluate(() => {
      const read = document.getElementById.bind(document)
      const ids = new Set([
        'gate-bonus',
        'gate-info',
        'gate-count',
        'gate-distance',
        'gate-lanes',
        'note',
        'speed',
        'meters',
        'timer',
        'progress',
        'boost',
        'nitro',
        'health',
        'replay-split',
      ])
      const styles = new Map([
        [read('gate-lanes').style, 'driver'],
        [read('gate-info').style, 'charge'],
        [read('boost').style, 'boost'],
        [read('progress').style, 'progress'],
      ])
      const nitro = read('nitro').classList
      const counts = { lookups: 0, driver: 0, charge: 0, boost: 0, progress: 0, nitro: 0 }
      document.getElementById = (id) => {
        if (ids.has(id)) counts.lookups++
        return read(id)
      }
      const set = CSSStyleDeclaration.prototype.setProperty
      CSSStyleDeclaration.prototype.setProperty = function (...args) {
        const key = styles.get(this)
        if (key) counts[key]++
        return set.apply(this, args)
      }
      const clear = CSSStyleDeclaration.prototype.removeProperty
      CSSStyleDeclaration.prototype.removeProperty = function (...args) {
        if (styles.get(this) === 'charge') counts.charge++
        return clear.apply(this, args)
      }
      for (const id of ['boost', 'progress']) {
        const el = read(id)
        const style = el.style
        Object.defineProperty(el, 'style', {
          value: new Proxy(style, {
            set(target, property, value) {
              if (property === 'width') counts[id]++
              return Reflect.set(target, property, value, target)
            },
            get(target, property) {
              const value = Reflect.get(target, property, target)
              return typeof value === 'function' ? value.bind(target) : value
            },
          }),
        })
      }
      const toggle = DOMTokenList.prototype.toggle
      DOMTokenList.prototype.toggle = function (...args) {
        if (this === nitro) counts.nitro++
        return toggle.apply(this, args)
      }
      window.snapshotHUD = () => ({
        counts: { ...counts },
        labels: [
          ...['speed', 'meters', 'timer', 'gate-count', 'replay-split'].map((id) => read(id).textContent),
          read('gate-lanes').style.getPropertyValue('--driver'),
          read('progress').style.width,
          read('boost').style.width,
          read('nitro').classList.contains('lit'),
        ],
      })
    })
    // Устанавливаем одинаковую предыдущую метку RAF до старта, независимо от загрузки HTML/изображений.
    for (let i = 0; i < 3; i++) await p.clock.fastForward(87)
    await p.tap('#go')
    const milestones = []
    let updates = 0
    for (let frame = 0; frame < 300; frame++) {
      await p.clock.fastForward(87)
      updates++
      if (frame % 25 === 0) milestones.push((await p.evaluate(() => window.snapshotHUD())).labels)
      if (await p.isVisible('#modal')) break
    }
    const report = await p.evaluate(() => window.snapshotHUD())
    assert.ok(report.counts.progress > 0, 'Не удалось посчитать записи CSS width')
    assert.match(await p.locator('#modal h2').innerText(), /^Финиш$/)
    return { updates, counts: report.counts, milestones, final: report.labels }
  } finally {
    await p.close()
  }
}

try {
  const pairs = []
  for (let pass = 1; pass <= 3; pass++) {
    const before = await lap(files[0])
    const after = await lap(files[1])
    assert.equal(after.updates, before.updates)
    assert.deepEqual(after.milestones, before.milestones)
    assert.deepEqual(after.final, before.final)
    assert.ok(after.counts.lookups < before.counts.lookups && after.counts.boost < before.counts.boost)
    pairs.push({ pass, updates: before.updates, before: before.counts, after: after.counts })
  }
  console.log(JSON.stringify({ viewport: '360×640', level: 1, sameMilestones: true, pairs }, null, 2))
} finally {
  await browser.close()
}
