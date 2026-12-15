import test from 'node:test'
import assert from 'node:assert/strict'
import {
  fresh,
  readSave,
  win,
  LEVELS,
  LEGACY_LEVELS,
  CHAPTER,
  CUP_SIZE,
  chapter,
  chapterRange,
  cupSave,
} from '../src/campaign.js'

test('progress is sequential and rewards only improvements plus first milestone wins', () => {
  const s = fresh()
  assert.equal(readSave({ ...s, level: 2 }), null)
  assert.equal(readSave('not a save'), null)
  for (let level = 1; level <= LEVELS; level++) {
    s.level = level
    assert.equal(win(s, 2), level % 8 === 0 ? 60 : 20)
    assert.equal(win(s, 1), 0)
    assert.equal(win(s, 3), 10)
    assert.deepEqual(readSave(JSON.stringify(s)), s)
  }
  assert.equal(s.credits, 30 * LEVELS + 40 * Math.floor(LEVELS / 8))
  assert.equal(readSave({ ...s, level: LEVELS + 1 }), null)
  assert.equal(readSave({ ...s, stars: [...s.stars, 3] }), null)
})

import { chapters } from '../src/game.js'
test('boundaries match the map and stale cosmetic selection keeps progress', () => {
  const all = []
  for (let i = 0; i < chapters.length; i++) {
    const { first, count } = chapterRange(i)
    assert.equal(count, i < LEGACY_LEVELS / CHAPTER ? CHAPTER : CUP_SIZE)
    assert.equal(chapter(first), i)
    assert.equal(chapter(first + count - 1), i)
    for (let n = first; n < first + count; n++) all.push(n)
  }
  assert.deepEqual(
    all,
    Array.from({ length: LEVELS }, (_, i) => i + 1)
  )
  const s = { ...fresh(), skin: 2, credits: 30 }
  assert.deepEqual(readSave(s), { ...s, skin: 0 })
  assert.equal(readSave({ ...s, skin: 4 }).skin, 4)
})

test('classic and complete cup profiles survive serialization and fit within the bridge budget', () => {
  const legacy = {
    ...fresh(),
    stars: Array(160).fill(3),
    level: 160,
    medals: [13, 160],
    credits: 237,
    skin: 1,
    owned: [0, 1],
  }
  assert.deepEqual(readSave(JSON.stringify(legacy)), legacy)
  assert.equal(cupSave(legacy), false)
  assert.equal(cupSave(readSave({ ...legacy, level: 161 })), true)
  const complete = {
    ...legacy,
    level: LEVELS,
    stars: Array(LEVELS).fill(3),
    medals: Array.from({ length: LEVELS }, (_, i) => i + 1),
    cups: true,
  }
  const json = JSON.stringify(complete)
  assert.ok(Buffer.byteLength(json) <= 4096)
  assert.deepEqual(readSave(json), complete)
  assert.equal(cupSave(readSave({ ...complete, level: 2 })), true)
})

test('additional goal pays once, including on a replay', async () => {
  const { fresh, win, contract, readSave } = await import('../src/campaign.js')
  const s = fresh()
  assert.equal(contract(s, true), 0)
  win(s, 1)
  assert.equal(contract(s, false), 0)
  assert.equal(contract(s, true), 20)
  assert.equal(contract(readSave(JSON.stringify(s)), true), 0)
  assert.equal(s.credits, 30)
})
