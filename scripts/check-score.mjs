import assert from 'node:assert/strict'
import { LEVELS } from '../src/campaign.js'
import { installAudioFixture } from './audio-fixture.mjs'
import { launchBrowser } from './browser.mjs'

// Полный цикл, включая переход с последнего такта обратно на первый.
// Проверяем сигнал после компрессора, а не только параметры партитуры.
const browser = await launchBrowser()
try {
  const page = await browser.newPage()
  await page.route('https://score.invalid/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>PCM audit</title>' })
  )
  await page.goto('https://score.invalid/')
  await installAudioFixture(page)
  const rows = await page.evaluate(async (levels) => {
    const { compileScore, renderScore } = await window.audioFixture()
    const rows = []
    for (let level = 1; level <= levels; level++) {
      const score = compileScore(level)
      const seconds = score.step * score.slots.length
      const samples = await renderScore(level, seconds + 0.25)
      const split = Math.round(24000 * seconds)
      let sum = 0,
        peak = 0,
        seam = 0
      for (let i = 0; i < samples.length; i++) {
        const x = samples[i]
        sum += x * x
        peak = Math.max(peak, Math.abs(x))
        if (i > split - 720 && i < split + 2160) seam = Math.max(seam, Math.abs(x - samples[i - 1]))
      }
      const hash = await crypto.subtle.digest('SHA-256', samples)
      rows.push({
        level,
        seconds,
        rms: Math.sqrt(sum / samples.length),
        peak,
        seam,
        sha256: Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join(''),
      })
    }
    return rows
  }, LEVELS)
  assert.equal(new Set(rows.map((s) => s.sha256)).size, LEVELS)
  for (const s of rows) {
    assert.ok(s.rms > 0.001 && s.peak < 1, 'Тишина, NaN или клиппинг на трассе ' + s.level)
    assert.ok(s.seam < 0.25, 'Скачок уровня на границе цикла: ' + s.level)
  }
  const range = (field) => {
    const values = rows.map((s) => s[field])
    return [Math.min(...values), Math.max(...values)]
  }
  console.log(
    JSON.stringify({
      loops: rows.length,
      seconds: range('seconds'),
      rms: range('rms'),
      peak: range('peak'),
      seam: range('seam'),
    })
  )
  if (process.argv.includes('--details')) console.log(JSON.stringify(rows))
} finally {
  await browser.close()
}
