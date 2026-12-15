import assert from 'node:assert/strict'
import test from 'node:test'
import { LEVELS } from '../src/campaign.js'
import { race, step } from '../src/game.js'
import { dailyRoute } from '../src/daily.js'
const DAY = 86400000

test('daily challenge rotates across unlocked routes, never a qualifier', () => {
  const pool = Array.from({ length: LEVELS }, (_, i) => i + 1).filter((n) => !race(n).mission?.final)
  assert.equal(pool.length, 432)
  for (let n = 0; n <= LEVELS; n++) {
    for (const day of [-1, 0, 1, 20118, 20803]) {
      const route = dailyRoute(n, day * DAY)
      assert.ok(route.level <= n + 1 && pool.includes(route.level))
      const late = dailyRoute(n, (day + 1) * DAY - 1)
      assert.deepEqual([late.level, late.stamp, late.hint], [route.level, route.stamp, route.hint])
      const next = dailyRoute(n, (day + 1) * DAY)
      if (n > 0) assert.notEqual(next.level, route.level)
      assert.notEqual(next.hint, route.hint)
    }
  }
  assert.deepEqual(new Set(pool.map((_, i) => dailyRoute(500, DAY * i).level)), new Set(pool))
})

test('each daily target requires a finish and the indicated action; no game state mutation', () => {
  for (const [day, field, threshold] of [
    [0, 'cleared', 1],
    [1, 'health', 3],
    [2, 'passed', 2],
  ]) {
    const daily = dailyRoute(0, day * DAY)
    const s = race(daily.level)
    s[field] = threshold + 1
    assert.equal(daily.success(s), false)
    s.result = { stars: 0 }
    assert.equal(daily.success(s), false)
    s.result = { stars: 1 }
    s[field] = threshold - 1
    assert.equal(daily.success(s), false)
    s[field] = threshold
    const original = structuredClone(s)
    assert.ok(daily.success(s))
    assert.ok(daily.progress(s).includes(threshold + '/' + threshold))
    assert.deepEqual(s, original)
  }
})

test('first route finishes with gates and passes but lacks hull without steering', () => {
  const s = race(1)
  for (let n = 0; !s.result && n < 9000; n++) step(s, {}, 1 / 90)
  assert.deepEqual(
    [0, 1, 2].map((n) => dailyRoute(0, n * DAY).success(s)),
    [true, false, true]
  )
})
