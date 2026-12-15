import assert from 'node:assert/strict'
import test from 'node:test'
import { LEVELS, chapter } from '../src/campaign.js'
import { compileScore, scoreCache, SCORE_CACHE_LIMIT } from '../src/score.js'

function normalized(score) {
  const lead = score.slots.flatMap(({ notes }, at) =>
    notes.filter((n) => n.role === 'lead').map(({ midi }) => [at, midi])
  )
  const tonic = lead[0][1]
  return lead.map(([at, midi]) => [at, midi - tonic])
}

test('500 real lead lines differ even after removing tempo and transposition', () => {
  const lines = [],
    harmonies = new Map()
  const rhythm = new Set(),
    contours = new Set(),
    openings = new Set()
  for (let level = 1; level <= LEVELS; level++) {
    const s = compileScore(level)
    const lead = normalized(s)
    assert.equal(s.bars, 8)
    assert.equal(s.slots.length, s.stepsPerBar * s.bars)
    assert.equal(lead.length, 40)
    assert.ok(s.step > 0.09)
    lines.push(lead)
    rhythm.add(JSON.stringify(lead.map(([at]) => at)))
    contours.add(JSON.stringify(lead.map(([, pitch]) => pitch)))
    openings.add(JSON.stringify(lead.slice(0, 20)))
    const chords = s.slots.flatMap(({ notes }) => notes.filter((n) => n.role === 'pad').map((n) => n.midi))
    harmonies.set(chapter(level), [s.stepsPerBar, chords.map((m) => m - chords[0])])
    assert.equal(s.slots.filter((slot) => slot.finale).length, 2 * s.bars)
    assert.ok(s.slots.every(({ surge, finale }) => surge.length + (finale?.length ?? 0) <= 6))
    assert.ok(s.slots.some(({ notes, surge }) => surge.length > notes.length))
    assert.ok(s.slots.every(({ notes, surge }) => surge.length <= 6 && notes.every((n) => n.length > 0)))
  }
  assert.equal(contours.size, 500)
  assert.equal(openings.size, 500)
  assert.ok(rhythm.size >= 200)
  assert.ok(new Set([...harmonies.values()].map((a) => JSON.stringify(a))).size >= 23)
  let closest = Infinity
  for (let i = 0; i < lines.length; i++) {
    for (let j = 0; j < i; j++) {
      let distinct = 0
      for (let n = 0; n < 40; n++) {
        const [at, pitch] = lines[i][n],
          [other, otherPitch] = lines[j][n]
        if (at !== other || pitch !== otherPitch) distinct++
      }
      closest = Math.min(closest, distinct)
    }
  }
  assert.ok(closest >= 6, 'The closest pair must differ in at least six audible cells')
})

test('replays use the same immutable score, and the LRU discards the least recent score', () => {
  const builds = []
  const getScore = scoreCache((level) => {
    builds.push(level)
    return compileScore(level)
  })
  const first = getScore(1)
  assert.strictEqual(first, getScore(1))
  for (let i = 2; i < SCORE_CACHE_LIMIT + 1; i++) getScore(i)
  assert.strictEqual(first, getScore(1))
  getScore(SCORE_CACHE_LIMIT + 1)
  assert.strictEqual(first, getScore(1))
  getScore(2)
  assert.deepEqual(builds, [1, 2, 3, 4, 5, 6, 7, 2])
  assert.deepEqual(first, compileScore(1))
  assert.ok(Object.isFrozen(first.slots[0].notes))
  assert.throws(() => compileScore(0), RangeError)
  assert.throws(() => compileScore(LEVELS + 1), RangeError)
})
