import assert from 'node:assert/strict'
import test from 'node:test'
import { race, step } from '../src/game.js'
import {
  ghostAt,
  lapRecorder,
  personalBest,
  REPLAY_KEY,
  REPLAY_LIMIT,
  replayScope,
  saveBest,
  timeGap,
  trackReplay,
} from '../src/replay.js'

function memory(value) {
  return {
    value,
    writes: 0,
    getItem(key) {
      assert.equal(key, REPLAY_KEY)
      return this.value
    },
    setItem(key, next) {
      assert.equal(key, REPLAY_KEY)
      this.value = next
      this.writes++
    },
  }
}

function drive(level, boost, count = 6000) {
  const s = race(level)
  const record = lapRecorder(trackReplay(s))
  for (let i = 0; i < count && !s.result; i++) {
    step(s, { boost }, 1 / 90)
    record.capture(s)
  }
  return { s, entry: record.result() }
}

test('only winning runs are recorded and all four comparisons use simulation timestamps', () => {
  const failed = drive(2, true)
  assert.equal(failed.s.result?.stars, 0)
  assert.equal(failed.entry, null)
  assert.equal(drive(1, false, 300).entry, null)
  const { entry, s } = drive(1, false)
  assert.equal(entry.splits.length, 4)
  assert.equal(entry.splits.at(-1), Math.round(s.elapsed * 1000))
  assert.equal(entry.path.at(-2), s.length * 2)
  assert.deepEqual(ghostAt(entry, 0), { d: 0, x: 0 })
  const a = ghostAt(entry, 4.2),
    midpoint = ghostAt(entry, 4.25),
    b = ghostAt(entry, 4.3)
  assert.ok(a.d < midpoint.d && midpoint.d < b.d)
  assert.ok(Math.abs((a.x + b.x) / 2 - midpoint.x) < 0.00001)
  assert.equal(ghostAt(entry, entry.ticks / 90), null)
  assert.equal(ghostAt(entry, NaN), null)
  assert.equal(timeGap(-2), '0,00 с')
  assert.equal(timeGap(-493), '−0,49 с')
  assert.equal(timeGap(493), '+0,49 с')
})

test('best is private to the scope and layout and cannot be replaced by a slower run or a tie', () => {
  const slow = drive(1, false).entry,
    fast = drive(1, true).entry
  const store = memory()
  assert.ok(saveBest(store, 'browser', slow))
  assert.deepEqual(personalBest(store, 'browser', slow), { ...slow, scope: 'browser' })
  assert.ok(saveBest(store, 'browser', fast))
  assert.equal(saveBest(store, 'browser', fast), false)
  assert.equal(saveBest(store, 'browser', slow), false)
  assert.equal(store.writes, 2)
  assert.equal(personalBest(store, 'browser', slow).ticks, fast.ticks)
  assert.equal(personalBest(store, 'vk_53', fast), null)
  assert.equal(personalBest(store, 'browser', drive(3, false).entry), null)
  assert.equal(personalBest(store, 'browser', { ...fast, fingerprint: fast.fingerprint + 1 }), null)
})

test('local history is capped and ignores damaged, out-of-bounds or inaccessible storage', () => {
  const best = drive(1, true).entry
  const store = memory()
  for (let i = 0; i < REPLAY_LIMIT + 2; i++) assert.ok(saveBest(store, 'browser_' + i, best))
  assert.equal(JSON.parse(store.value).length, REPLAY_LIMIT)
  assert.equal(personalBest(store, 'browser_0', best), null)
  assert.ok(personalBest(store, 'browser_' + (REPLAY_LIMIT + 1), best))

  const entry = { ...best, scope: 'browser' }
  const good = memory(JSON.stringify([entry]))
  assert.ok(personalBest(good, 'browser', best))
  const nested = memory(
    '[{"unrecognized":' +
      '['.repeat(8000) +
      '0' +
      ']'.repeat(8000) +
      ',' +
      JSON.stringify(entry).slice(1) +
      ']'
  )
  assert.ok(saveBest(nested, 'other_browser_owner', best))
  assert.ok(personalBest(nested, 'browser', best))
  assert.equal(JSON.parse(nested.value)[1].unrecognized, undefined)
  for (const damaged of [
    '{invalid json',
    '0'.repeat(192_001),
    JSON.stringify([null, 'unrecognized', { ...entry, path: [0, 0, 100000, 1137] }]),
    JSON.stringify([{ ...entry, path: entry.path.map((x, i) => (i === 17 ? 931 : x)) }]),
    JSON.stringify([{ ...entry, path: entry.path.map((x, i) => (i === 20 ? 200 : x)) }]),
    JSON.stringify([{ ...entry, splits: [59, 2, 55, 60] }]),
  ])
    assert.equal(personalBest(memory(damaged), 'browser', best), null)
  const disabled = {
    getItem() {
      throw Error('unavailable')
    },
    setItem() {
      throw Error('quota')
    },
  }
  assert.equal(personalBest(disabled, 'browser', best), null)
  assert.equal(saveBest(disabled, 'browser', best), false)
  let attempted = 0
  const unavailable = {
    getItem() {
      throw Error('cannot confirm existing record')
    },
    setItem() {
      attempted++
    },
  }
  assert.equal(saveBest(unavailable, 'browser', best), false)
  assert.equal(attempted, 0)
  assert.equal(saveBest(good, null, best), false)
  assert.equal(good.writes, 0)
})

test('development, signed test sessions and conflicting profiles have no recording scope', () => {
  const platform = { identity: 'site_abc' }
  assert.equal(replayScope(platform, false), 'site_abc')
  assert.equal(replayScope(platform, true), null)
  assert.equal(replayScope({ ...platform, test: true }, false), null)
  assert.equal(replayScope({ ...platform, conflict: true }, false), null)
})
