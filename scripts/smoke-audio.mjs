import assert from 'node:assert/strict'
import { fresh } from '../src/campaign.js'
import { installAudioFixture } from './audio-fixture.mjs'

async function monitor(p) {
  await p.evaluate(() => {
    const Real = window.AudioContext
    window.audioProbe = { opened: 0, motor: 0, tones: 0, loops: 0, context: null, commands: [] }
    window.AudioContext = class extends Real {
      constructor(...args) {
        super(...args)
        window.audioProbe.opened++
        window.audioProbe.context = this
      }
      createOscillator() {
        const node = super.createOscillator()
        const set = node.frequency.setTargetAtTime.bind(node.frequency)
        node.frequency.setTargetAtTime = (...args) => {
          window.audioProbe.motor++
          return set(...args)
        }
        const start = node.start.bind(node)
        node.start = (...args) => {
          window.audioProbe.tones++
          return start(...args)
        }
        return node
      }
      createBufferSource() {
        const node = super.createBufferSource()
        const start = node.start.bind(node)
        node.start = (...args) => {
          if (node.loop) window.audioProbe.loops++
          return start(...args)
        }
        return node
      }
      resume() {
        window.audioProbe.commands.push('resume')
        const resumed = super.resume()
        if (!window.audioProbe.delayResume) return resumed
        window.audioProbe.delayResume = false
        return resumed.then(() => new Promise((resolve) => (window.audioProbe.releaseResume = resolve)))
      }
      suspend() {
        window.audioProbe.commands.push('suspend')
        return super.suspend()
      }
    }
  })
}

const probe = (p) =>
  p.evaluate(() => {
    const { context, releaseResume, ...data } = window.audioProbe
    return {
      ...data,
      readyToRelease: !!releaseResume,
      status: context?.state ?? 'none',
      time: context?.currentTime,
    }
  })
async function eventually(p, check) {
  for (let i = 0; i < 80; i++) {
    if (check(await probe(p))) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const actual = await probe(p)
  assert.ok(check(actual), 'Audio context did not settle: ' + JSON.stringify(actual))
}
const status = (p, expected) => eventually(p, (state) => state.status === expected)
async function frames(p, count) {
  for (let i = 0; i < count; i++) await p.clock.fastForward(87)
}
const act = (p, action) => p.locator('[data-act="' + action + '"]')

async function rapidResume(p) {
  await p.keyboard.press('m')
  await status(p, 'suspended')
  await p.evaluate(() => {
    window.audioProbe.commands = []
    window.audioProbe.delayResume = true
  })
  await p.keyboard.press('m')
  await p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await eventually(p, (x) => x.readyToRelease)
  // Не налагаем suspend на незавершённый нативный resume, иначе DSP может застыть при state=running.
  assert.deepEqual((await probe(p)).commands, ['resume'])
  await p.evaluate(() => {
    window.audioProbe.releaseResume()
    delete window.audioProbe.releaseResume
  })
  await status(p, 'suspended')
  const hiddenTime = (await probe(p)).time
  await p.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await p.tap('[data-act="play"]')
  await eventually(p, (x) => x.status === 'running' && x.time > hiddenTime + 0.1)
  assert.deepEqual((await probe(p)).commands, ['resume', 'suspend', 'resume'])
}

async function measurePCM(p) {
  await installAudioFixture(p)
  const values = await p.evaluate(async () => {
    const { enginePlan, motorVoice, noiseBuffer, renderScore, renderVoice, tonePlan } =
      await window.audioFixture()
    async function pcm(apply) {
      const ctx = new OfflineAudioContext(1, 24_000, 24_000)
      const noise = noiseBuffer(ctx)
      apply(ctx, noise)
      const data = (await ctx.startRendering()).getChannelData(0)
      let sum = 0,
        peak = 0,
        zero = 0
      for (let i = 0; i < data.length; i++) {
        sum += data[i] * data[i]
        peak = Math.max(peak, Math.abs(data[i]))
        if (i > 2400 && data[i] > 0 !== data[i - 1] > 0) zero++
      }
      return { rms: Math.sqrt(sum / data.length), peak, zero }
    }
    const tones = {}
    for (const kind of ['start', 'time', 'nitro', 'repair', 'contact', 'sector', 'win', 'loss', 'daily'])
      tones[kind] = await pcm((ctx, noise) => {
        for (const note of tonePlan(kind)) renderVoice(ctx, ctx.destination, noise, note)
      })
    const motor = []
    for (const [level, speed, enhanced] of [
      [1, 0, false],
      [1, 52, false],
      [1, 77, true],
      [17, 52, false],
      [33, 52, false],
    ])
      motor.push(
        await pcm((ctx, noise) =>
          motorVoice(ctx, ctx.destination, noise, enginePlan(level, speed, 60, enhanced, false))
        )
      )
    const scores = []
    let reference = null
    for (const level of [1, 2, 241, 500, 1]) {
      const samples = await renderScore(level, 6)
      let sum = 0,
        peak = 0,
        changes = 0,
        delta = 0,
        maxError = 0
      for (let i = 0; i < samples.length; i++) {
        sum += samples[i] ** 2
        peak = Math.max(peak, Math.abs(samples[i]))
        if (i > 0 && samples[i] > 0 !== samples[i - 1] > 0) changes++
        if (reference) {
          const error = samples[i] - reference[i]
          delta += error * error
          maxError = Math.max(maxError, Math.abs(error))
        }
      }
      reference ??= samples
      scores.push({
        level,
        rms: Math.sqrt(sum / samples.length),
        peak,
        changes,
        difference: Math.sqrt(delta / samples.length),
        maxError,
      })
    }
    const end = await renderScore(1, 6, true)
    const difference = Math.sqrt(end.reduce((sum, v, i) => sum + (v - reference[i]) ** 2, 0) / end.length)
    const peak = end.reduce((max, v) => Math.max(max, Math.abs(v)), 0)
    return { tones, motor, scores, difference, peak }
  })
  assert.ok(values.difference > 0.002 && values.peak < 0.4)
  console.log('Finale RMS delta / peak:', values.difference.toFixed(5), values.peak.toFixed(5))
  const rms = values.motor.map((x) => x.rms)
  assert.ok(rms[0] > 0 && rms[1] > rms[0] && rms[2] > rms[1])
  assert.equal(new Set(values.motor.map((x) => x.zero)).size, 5)
  const tones = Object.values(values.tones)
  assert.ok(tones.every((x) => x.peak > 0.04 && x.peak < 0.6))
  assert.equal(new Set(tones.map((x) => x.zero)).size, tones.length)
  assert.ok(values.scores.every((s) => s.rms > 0.015 && s.peak > 0.07 && s.peak < 0.4 && s.changes > 1000))
  assert.ok(values.scores.slice(1, 4).every((s) => s.difference > 0.016))
  // Порядок сложения float-каналов в DSP может менять младшие биты, не меняя партитуру.
  assert.ok(values.scores[4].maxError < 0.00001)
  console.log(
    'Offline PCM motor idle/cruise/boost RMS:',
    rms
      .slice(0, 3)
      .map((x) => x.toFixed(5))
      .join(' / ')
  )
  console.log('Original score PCM differs on courses 1, 2, 241, 500; replay error < 1/100000')
}

export async function checkAudio(open) {
  const p = await open('offline', {
    clock: true,
    viewport: { width: 360, height: 640 },
    seed: { ...fresh(), credits: 237 },
  })
  await monitor(p)
  await measurePCM(p)
  assert.equal((await probe(p)).opened, 0)
  // JS-клик меняет экран, но не проходит проверку физического жеста.
  await p.locator('#go').evaluate((el) => el.click())
  await frames(p, 9)
  assert.equal((await probe(p)).opened, 0)
  await p.tap('#menu')
  await act(p, 'restart').click()
  await p.locator('#go').focus()
  await p.keyboard.press('Enter')
  await status(p, 'running')
  await frames(p, 12)
  const started = await probe(p)
  assert.equal(started.opened, 1)
  assert.ok(started.motor > 0 && started.tones > 2)
  await p.tap('#menu')
  await status(p, 'suspended')
  await act(p, 'audio').click()
  await act(p, 'music').focus()
  await p.keyboard.press('Enter')
  assert.equal(await act(p, 'music').innerText(), 'Музыка выключена')
  assert.ok(await act(p, 'music').evaluate((el) => el === document.activeElement))
  await act(p, 'back').click()
  await act(p, 'play').click()
  await status(p, 'running')
  const before = await probe(p)
  await frames(p, 7)
  const effects = await probe(p)
  assert.equal(effects.tones - before.tones, 2)
  assert.equal(effects.loops - before.loops, 1)
  await p.keyboard.press('m')
  await status(p, 'suspended')
  await p.keyboard.press('m')
  await status(p, 'running')
  await rapidResume(p)

  await p.tap('#menu')
  await act(p, 'audio').click()
  await act(p, 'effects').click()
  await act(p, 'music').click()
  assert.equal(await act(p, 'effects').innerText(), 'Эффекты выключены')
  await act(p, 'back').click()
  await act(p, 'play').click()
  await status(p, 'running')
  const beforeMusic = await probe(p)
  await frames(p, 18)
  const onlyMusic = await probe(p)
  assert.equal(onlyMusic.motor, beforeMusic.motor)
  assert.equal(onlyMusic.loops, beforeMusic.loops)
  assert.ok(onlyMusic.tones > beforeMusic.tones)
  await p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await status(p, 'suspended')
  await frames(p, 8)
  assert.equal((await probe(p)).tones, onlyMusic.tones)
  await p.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await status(p, 'suspended')
  await act(p, 'audio').click()
  await act(p, 'effects').click()
  await act(p, 'back').click()
  await act(p, 'play').click()
  await status(p, 'running')
  const old = await probe(p)
  for (let i = 0; i < 40 && !(await p.isVisible('#modal')); i++) await frames(p, 8)
  assert.match(await p.locator('#modal h2').innerText(), /^Финиш$/)
  const result = await probe(p)
  assert.ok(result.tones > old.tones)
  await status(p, 'suspended')
  assert.match(await p.locator('.replay-result').innerText(), /Новый личный рекорд/)
  await p.close()

  const ad = await open('yandex-ads', { clock: true, viewport: { width: 390, height: 640 } })
  await monitor(ad)
  await ad.tap('#go')
  await status(ad, 'running')
  await ad.evaluate(() => window.events.game_api_pause())
  await status(ad, 'suspended')
  await ad.evaluate(() => window.events.game_api_resume())
  await status(ad, 'running')
  await ad.tap('#menu')
  await act(ad, 'shop').click()
  await ad.evaluate(() => (window.holdAd = true))
  await act(ad, 'ad').click()
  assert.equal(await ad.evaluate(() => !!window.pendingAd), true)
  await status(ad, 'suspended')
  await ad.evaluate(() => window.pendingAd.onClose())
  await status(ad, 'suspended')
  await ad.close()
  console.log(
    'Audio gesture, keyboard/touch, independent settings, result tail, serialized resume, hidden and SDK/ad hold OK'
  )
}
