import test from 'node:test'
import assert from 'node:assert/strict'
import { race, step, lanes } from '../src/game.js'
import { LEVELS, clamp } from '../src/campaign.js'

function drive(s, offset) {
  for (let tick = 0; !s.result && tick < 90 * 55; tick++) {
    const soon = s.traffic.filter((t) => !t.energy && !t.done && t.d > s.d - 4 && t.d - s.d < 76)
    let choice = 0,
      best = -Infinity
    for (const lane of lanes) {
      const shift = Math.abs(s.x - lane)
      let score = -shift + offset * lane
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
test('all courses have a viable route before timeout', () => {
  const seen = new Set(),
    loss = []
  for (let i = 1; i <= LEVELS; i++) {
    const s = race(i)
    seen.add(JSON.stringify(s.traffic))
    if (![0, 0.21, -0.37, 0.54, -0.58].some((offset) => drive(race(i), offset))) loss.push(i)
  }
  assert.deepEqual(loss, [])
  assert.equal(seen.size, LEVELS)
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
  for (let level = 1; level <= 160; level++) {
    const r = race(level)
    assert.ok(r.gates.length > r.goal)
    assert.ok(r.gates.every((g, i) => g.d < r.length && (!i || g.d - r.gates[i - 1].d > 160)))
  }
})
