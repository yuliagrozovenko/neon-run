import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LEVELS } from '../src/campaign.js'
import { installAudioFixture } from './audio-fixture.mjs'
import { launchBrowser } from './browser.mjs'

const [out, ...numbers] = process.argv.slice(2)
const levels = numbers.map(Number)
assert.ok(
  out && levels.length && levels.every((n) => Number.isInteger(n) && n >= 1 && n <= LEVELS),
  'Использование: node scripts/render-score.mjs <папка> <номер трассы>…'
)
const secs = 6
const rate = 24_000
const browser = await launchBrowser()
function wav(samples) {
  const length = samples.length * 2
  const result = Buffer.alloc(44 + length)
  result.write('RIFF', 0)
  result.writeUInt32LE(length + 36, 4)
  result.write('WAVEfmt ', 8)
  result.writeUInt32LE(16, 16)
  result.writeUInt16LE(1, 20)
  result.writeUInt16LE(1, 22)
  result.writeUInt32LE(rate, 24)
  result.writeUInt32LE(rate * 2, 28)
  result.writeUInt16LE(2, 32)
  result.writeUInt16LE(16, 34)
  result.write('data', 36)
  result.writeUInt32LE(length, 40)
  for (const [i, value] of samples.entries()) {
    // У образца есть мягкий обрезанный конец. В игре играет весь луп.
    const fade = Math.min(1, (samples.length - i - 1) / (rate * 0.065))
    const n = Math.round(Math.max(-1, Math.min(1, value * fade)) * 32767)
    result.writeInt16LE(n, 44 + i * 2)
  }
  return result
}

try {
  const page = await browser.newPage()
  await page.route('https://score.invalid/', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><title>PCM preview</title>',
    })
  )
  await page.goto('https://score.invalid/')
  await installAudioFixture(page)
  await mkdir(out, { recursive: true })
  for (const level of levels) {
    const sample = await page.evaluate(
      async ({ level, secs }) => {
        const { renderScore } = await window.audioFixture()
        return Array.from(await renderScore(level, secs))
      },
      { level, secs }
    )
    assert.equal(sample.length, secs * rate)
    assert.ok(sample.every(Number.isFinite))
    const name = 'neon-run-' + String(level).padStart(3, '0') + '.wav'
    await writeFile(join(out, name), wav(sample))
    const sum = sample.reduce((a, x) => a + x * x, 0)
    const peak = sample.reduce((a, x) => Math.max(a, Math.abs(x)), 0)
    console.log(
      JSON.stringify({
        level,
        name,
        seconds: secs,
        rate,
        rms: Number(Math.sqrt(sum / sample.length).toFixed(5)),
        peak: Number(peak.toFixed(5)),
      })
    )
  }
} finally {
  await browser.close()
}
