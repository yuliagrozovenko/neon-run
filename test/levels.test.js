import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { race, step, lanes } from '../src/game.js'
import { LEGACY_LEVELS, LEVELS, CUP_SIZE, clamp } from '../src/campaign.js'
import { cups, objective } from '../src/circuits.js'

function drive(s, offset, seekGate = false) {
  for (let tick = 0; !s.result && tick < 90 * 55; tick++) {
    const soon = s.traffic.filter((t) => !t.energy && !t.done && t.d > s.d - 4 && t.d - s.d < 76)
    const gate = seekGate && s.gates.find((g) => !g.done && g.d - s.d < 90)
    let choice = 0,
      best = -Infinity
    for (const lane of lanes) {
      const shift = Math.abs(s.x - lane)
      let score = -shift + offset * lane
      if (gate && lane === lanes[gate.lane]) score += 2
      for (const t of soon) {
        const time = Math.max(0, (t.d - s.d) / Math.max(s.v - t.v, 20))
        const diff = lanes[t.lane] - s.x
        if (lanes[t.lane] === lane) score -= 8 / (time + 0.14)
        else if (diff * (lane - s.x) > 0 && Math.abs(diff) < shift && Math.abs(diff) / 1.65 + 0.21 > time)
          score -= 23
      }
      if (score > best) {
        best = score
        choice = lane
      }
    }
    step(s, { steer: clamp((choice - s.x) * 15, -1, 1), boost: s.v >= s.max * 0.9 }, 1 / 90)
  }
  return s.result?.stars
}
test('all classic courses have a viable route and match the original generation', () => {
  const seen = new Set(),
    loss = [],
    classic = []
  for (let i = 1; i <= LEGACY_LEVELS; i++) {
    const s = race(i)
    classic.push(s)
    seen.add(JSON.stringify(s.traffic))
    if (![0, 0.21, -0.37, 0.54, -0.58].some((offset) => drive(race(i), offset))) loss.push(i)
  }
  assert.deepEqual(loss, [])
  assert.equal(seen.size, LEGACY_LEVELS)
  // Состояния race(1..160) в 93d3969: прежние препятствия, арки, погода, таймеры и физика.
  assert.equal(
    createHash('sha256').update(JSON.stringify(classic)).digest('hex'),
    'd22165ef6be281bf12f271f4b68d96df6b343b5d9e877f7fedc95e3f5a3240bc'
  )
})
function meetsDailyTargets(s) {
  assert.ok(s.result?.stars && s.cleared >= 1 && s.health >= 3 && s.passed >= 2, 'Трасса №' + s.level)
}
test('classic practice routes can meet all three night shift goals with normal input', () => {
  for (let level = 1; level <= LEGACY_LEVELS; level++) {
    const s = race(level)
    drive(s, 0, true)
    meetsDailyTargets(s)
  }
})
test('pads refill nitro, crashes have a cooldown, timeout stops simulation', () => {
  const s = race(12)
  s.x = lanes[0]
  s.traffic = [
    { d: 0, v: 0, lane: 0, energy: true },
    { d: 0, v: 0, lane: 0 },
    { d: 0, v: 0, lane: 0 },
  ]
  step(s, {}, 1 / 90)
  assert.equal(s.energy, 99)
  assert.equal(s.health, 3)
  s.elapsed = s.limit
  step(s, {}, 1 / 90)
  assert.equal(s.result.stars, 0)
  const end = s.d
  step(s, { boost: true }, 1 / 90)
  assert.equal(s.d, end)
})
test('nitro events report only the energy actually stored', () => {
  const s = race(1)
  s.traffic = [{ d: 0, v: 0, energy: true, lane: 1 }]
  s.x = lanes[1]
  s.energy = 95
  const events = []
  step(s, {}, 1 / 90, (...e) => events.push(e))
  assert.deepEqual(events, [['charge', 5]])
  assert.equal(s.energy, 100)
})

test('gates count once, award distinct bonuses and do not require a purchase', () => {
  const s = race(12)
  s.traffic = []
  s.health = 2
  s.x = lanes[1]
  const time = s.limit
  s.gates = [0, 1, 2].map((type) => ({ type, d: 0, lane: 1 }))
  step(s, {}, 1 / 90)
  step(s, {}, 1 / 90)
  assert.equal(s.cleared, 3)
  assert.equal(s.health, 3)
  assert.equal(s.energy, 100)
  assert.equal(s.limit, time + 1)
  for (let level = 1; level <= LEGACY_LEVELS; level++) {
    const r = race(level)
    assert.ok(r.gates.length > r.goal)
    assert.ok(r.gates.every((g, i) => g.d < r.length && (!i || g.d - r.gates[i - 1].d > 160)))
    assert.ok(r.gates.every((g) => g.start > 0 && g.d - g.start === 36 + 4 * Math.floor((level - 1) / 16)))
  }
})

test('every cup trace and qualifying target can be driven with stock steering and boost', () => {
  const designs = new Set()
  const wins = []
  for (let level = LEGACY_LEVELS + 1; level <= LEVELS; level++) {
    const s = race(level)
    const pattern = s.sections.map(({ lane, curve }) => `${lane}${curve}`).join('')
    designs.add(`${pattern}/${s.mission.event}`)
    assert.equal(s.mission.final, (level - LEGACY_LEVELS) % 5 === 0)
    let input = {}
    for (let frame = 0; !s.result && frame < 90 * 100; frame++) {
      if (frame % 6 === 0) {
        const section = s.sections.find((x) => s.d < x.d + 34) || s.sections.at(-1)
        const delta = lanes[section.lane] - s.x + 0.035
        input = {
          steer: clamp(delta * 11, -1, 1),
          boost:
            s.v > s.max * 0.94 &&
            Math.abs(delta) < 0.12 &&
            (s.mission.event === 'b' ? s.energy > 6 : s.energy > 22 && s.d > 120 && frame % 640 < 38),
        }
      }
      step(s, input, 1 / 90)
    }
    if (s.result?.stars && objective(s).achieved) wins.push(level)
    if (!s.mission.final) meetsDailyTargets(s)
  }
  assert.deepEqual(
    wins,
    Array.from({ length: LEVELS - LEGACY_LEVELS }, (_, i) => LEGACY_LEVELS + i + 1)
  )
  assert.equal(designs.size, LEVELS - LEGACY_LEVELS)
  for (let i = 0; i < cups.length; i++) {
    const course = Array.from({ length: CUP_SIZE }, (_, j) => race(LEGACY_LEVELS + 1 + i * CUP_SIZE + j))
    assert.ok(new Set(course.map((s) => s.mission.event)).size >= 3)
    assert.ok(course[19].max - course[0].max >= 2.2)
    assert.ok(course[19].turn - course[0].turn >= 0.05)
    assert.ok(course[19].gates.length - course[0].gates.length >= 4)
  }
})

test('qualifying final requires the advertised goal in addition to the finish', () => {
  for (const [level, event] of [
    [165, 'b'],
    [170, 'o'],
    [175, 'l'],
    [195, 'c'],
    [180, 'g'],
  ]) {
    const finish = (achieved) => {
      const s = race(level)
      assert.equal(s.mission.final, true)
      assert.equal(s.mission.event, event)
      s.traffic = []
      s.gates = []
      s.d = s.length + 0.01
      const n = s.mission.target
      s.mission.distance = s.mission.near = s.mission.lines = s.cleared = n - Number(!achieved)
      s.mission.hits = n + Number(!achieved)
      step(s, {}, 1 / 90)
      return s.result
    }
    assert.equal(finish(false).stars, 0)
    assert.equal(finish(true).stars, 3)
  }
})

test('slipstream refills only while aligned behind a moving opponent and stops under boost', () => {
  const s = race(161)
  s.gates = []
  s.traffic = [{ d: 18, v: 10, lane: 1, trigger: 0, cap: 70, kind: 'sport' }]
  s.x = lanes[1]
  for (let i = 0; i < 21; i++) step(s, {}, 1 / 90)
  assert.equal(s.energy, 65)
  for (let i = 0; i < 9; i++) step(s, {}, 1 / 90)
  assert.ok(s.energy > 65)
  const charge = s.energy
  step(s, { boost: true }, 1 / 90)
  assert.equal(s.drafting, 0)
  assert.ok(s.energy < charge)
  s.x = lanes[0]
  const residual = s.energy
  for (let i = 0; i < 30; i++) step(s, {}, 1 / 90)
  assert.equal(s.energy, residual)
})

test('a full corridor adds half a second once, on top of each kind of gate', () => {
  for (const [level, index, type] of [
    [1, 0, 0],
    [4, 0, 1],
    [5, 2, 2],
    [160, 0, 0],
  ]) {
    const s = race(level)
    const gate = s.gates[index]
    assert.equal(gate.type, type)
    const limit = s.limit
    s.traffic = []
    s.gates = [gate]
    s.x = lanes[gate.lane]
    s.d = gate.start - 0.1
    s.v = s.max
    s.energy = 20
    s.health = 2
    const events = []
    for (let i = 0; i < 110; i++) {
      const steer = clamp((lanes[gate.lane] - s.x) * 15, -1, 1)
      step(s, { steer }, 1 / 90, (...e) => events.push(e))
      if (i === 0) {
        assert.equal(gate.linked, true)
        assert.equal(s.limit, limit)
      }
    }
    assert.deepEqual(events, [['gate', type, true]])
    assert.equal(s.cleared, 1)
    assert.equal(s.limit, limit + (type === 0 ? 1.5 : 0.5))
    assert.equal(s.energy, type === 1 ? 46 : 20)
    assert.equal(s.health, type === 2 ? 3 : 2)
  }
})

test('entering late or leaving a corridor keeps the regular gate and streak, not the extra time', () => {
  for (const gap of [0, 25, 59]) {
    const s = race(1)
    const gate = s.gates[0]
    const limit = s.limit
    s.traffic = []
    s.streak = 1
    s.d = gate.start - 0.1
    s.v = s.max
    const events = []
    for (let i = 0; i < 65; i++) {
      s.x = lanes[gate.lane] + (i === gap ? 0.25 : 0)
      step(s, {}, 1 / 90, (...e) => events.push(e))
    }
    assert.deepEqual(events, [['gate', 0, false]])
    assert.equal(s.limit, limit + 1)
    assert.equal(s.streak, 2)
    assert.equal(s.energy, 75)
    assert.equal(s.pulse, null)
  }
})
