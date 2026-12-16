import test from 'node:test'
import assert from 'node:assert/strict'
import { enginePlan, raceAudio, renderVoice, tonePlan } from '../src/audio.js'
const settle = () => new Promise((resolve) => setImmediate(resolve))

test('engine gains and filtering follow speed, nitro, braking and different districts', () => {
  const idle = enginePlan(1, 0, 60, false, false)
  const cruise = enginePlan(1, 54, 60, false, false)
  const boost = enginePlan(1, 76, 60, true, false)
  const braking = enginePlan(1, 54, 60, false, true)
  assert.ok(idle.rpm < cruise.rpm && cruise.rpm < boost.rpm)
  assert.ok(idle.gain < cruise.gain && cruise.gain < boost.gain)
  assert.ok(boost.filter > cruise.filter && boost.hiss > cruise.hiss)
  assert.ok(braking.gain < cruise.gain)
  assert.equal(new Set([1, 17, 33].map((n) => enginePlan(n, 54, 60, false, false).grain)).size, 3)
})

test('the original event motifs are distinct', () => {
  const names = [
    'start',
    'time',
    'nitro',
    'repair',
    'line',
    'charge',
    'pass',
    'contact',
    'sector',
    'ahead',
    'sprint',
    'win',
    'loss',
  ]
  assert.ok(names.every((name) => tonePlan(name).length))
  assert.equal(new Set(names.map((name) => JSON.stringify(tonePlan(name)))).size, names.length)
})

function fakeContext() {
  const control = () => ({
    value: 0,
    setValueAtTime(value) {
      this.value = value
    },
    setTargetAtTime(value) {
      this.value = value
    },
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  })
  const started = []
  const graph = (kind) => ({
    kind,
    gain: control(),
    frequency: control(),
    Q: control(),
    threshold: control(),
    ratio: control(),
    connect: (to) => to,
    disconnect() {},
    start() {
      started.push(this)
    },
    stop(at) {
      this.stopped = at === undefined
    },
  })
  return {
    sampleRate: 16000,
    currentTime: 0,
    state: 'suspended',
    started,
    destination: graph('out'),
    createBuffer: (_, count) => ({ getChannelData: () => new Float32Array(count) }),
    createGain: () => graph('gain'),
    createBiquadFilter: () => graph('filter'),
    createDynamicsCompressor: () => graph('compressor'),
    createOscillator: () => graph('osc'),
    createBufferSource: () => graph('noise'),
    async resume() {
      this.state = 'running'
    },
    async suspend() {
      this.state = 'suspended'
    },
  }
}

test('each voice reaches silence before its scheduled stop, including filtered noise', () => {
  for (const note of tonePlan('contact')) {
    const ctx = fakeContext()
    const amp = ctx.createGain()
    const ramps = []
    amp.gain.linearRampToValueAtTime = (gain, at) => ramps.push({ gain, at })
    ctx.createGain = () => amp
    let stop
    const source = ctx.createOscillator()
    source.stop = (at) => (stop = at)
    ctx.createOscillator = ctx.createBufferSource = () => source
    ctx.currentTime = 2
    renderVoice(ctx, ctx.destination, {}, { ...note, delay: 0.3 })
    const end = ramps.at(-1)
    assert.equal(end.gain, 0)
    assert.ok(end.at > 2.3 + note.length && end.at < stop)
  }
})

test('controller is gesture-gated, switches buses independently and cleans up terminal notes', async () => {
  const ctx = fakeContext()
  let created = 0
  const audio = raceAudio(() => (++created, ctx))
  const s = { level: 1, v: 50, max: 60, elapsed: 0, limit: 30 }
  const enabled = { sound: true }
  audio.sync('race', enabled)
  audio.cue('start')
  audio.drive(s, false)
  assert.equal(created, 0)
  audio.gesture()
  await settle()
  assert.equal(created, 1)
  audio.drive(s, false)
  const running = [...ctx.started]
  assert.ok(running.length > 3)
  audio.sync('off', enabled)
  assert.ok(running.every((source) => source.stopped))
  assert.equal(ctx.state, 'suspended')
  audio.sync('race', { ...enabled, soundMusic: false })
  await settle()
  const previous = ctx.started.length
  audio.drive(s, false)
  assert.equal(ctx.started.length - previous, 3, 'Only the three motor sources remain')
  audio.sync('off', enabled)
  audio.sync('race', { ...enabled, soundEffects: false })
  await settle()
  const music = ctx.started.length
  audio.drive({ ...s, elapsed: 1.94 }, false)
  assert.ok(ctx.started.length > music)
  assert.ok(ctx.started.slice(music).every((n) => !n.loop))
  audio.sync('race', { ...enabled, sound: false })
  assert.equal(ctx.state, 'suspended')
  audio.sync('result', enabled)
  audio.cue('win')
  await settle()
  const tails = ctx.started.slice(-tonePlan('win').length)
  assert.ok(tails.every((n) => n.onended))
  for (const n of tails) n.onended()
  assert.equal(ctx.state, 'suspended')
  const before = ctx.started.length
  audio.sync('result', { ...enabled, soundEffects: false })
  audio.cue('sprint')
  await settle()
  assert.equal(ctx.started.length, before)
  audio.sync('result', enabled)
  audio.cue('sprint')
  await settle()
  assert.equal(ctx.started.length - before, tonePlan('sprint').length)
  assert.equal(created, 1)
})

test('a late native resume cannot overtake suspend, nor play while a new transition is pending', async () => {
  const ctx = fakeContext()
  const pending = [],
    calls = []
  for (const [command, state] of [
    ['resume', 'running'],
    ['suspend', 'suspended'],
  ]) {
    ctx[command] = () =>
      new Promise((resolve) => {
        calls.push(command)
        pending.push(() => {
          ctx.state = state
          resolve()
        })
      })
  }
  const audio = raceAudio(() => ctx)
  const enabled = { sound: true }
  const s = { level: 1, elapsed: 0, limit: 28, v: 19, max: 58, boost: false }
  audio.sync('race', enabled)
  audio.gesture()
  audio.sync('off', enabled)
  assert.deepEqual(calls, ['resume'])
  pending.shift()()
  await settle()
  assert.deepEqual(calls, ['resume', 'suspend'])
  audio.sync('race', enabled)
  audio.cue('start')
  audio.drive(s, false)
  assert.deepEqual(calls, ['resume', 'suspend'])
  assert.equal(ctx.started.length, 0)
  pending.shift()()
  await settle()
  assert.deepEqual(calls, ['resume', 'suspend', 'resume'])
  pending.shift()()
  await settle()
  audio.drive(s, false)
  assert.ok(ctx.started.length > 3)
})

test('switching maps discards the old sources, and the original map restarts on the same opening', async () => {
  const ctx = fakeContext()
  const audio = raceAudio(() => ctx)
  audio.sync('race', { sound: true, soundEffects: false })
  audio.gesture()
  await settle()
  const playOnce = (level) => {
    const from = ctx.started.length
    for (let i = 0; i < 13; i++)
      audio.drive({ level, elapsed: i * 0.093, limit: 27, v: 21, max: 54, boost: false }, false)
    return ctx.started.slice(from)
  }
  const sig = (list) => list.map((n) => [n.kind, n.type, n.frequency.value])
  const first = playOnce(1)
  audio.reset()
  assert.ok(first.every((n) => n.stopped))
  const second = playOnce(2)
  assert.notDeepEqual(sig(second), sig(first))
  audio.reset()
  assert.ok(second.every((n) => n.stopped))
  assert.deepEqual(sig(playOnce(1)), sig(first))
})
