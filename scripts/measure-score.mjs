import assert from 'node:assert/strict'
import { compileScore, scoreCache, SCORE_CACHE_LIMIT } from '../src/score.js'

// Одинаковые вызовы музыкального планировщика на шести 60-Hz прогонах.
// Считаем работу с партитурой, не время кадра и не запуск звуковых узлов DSP.
const runList = [
  [1, 23],
  [241, 34],
  [500, 44],
  [1, 23],
  [241, 34],
  [500, 44],
]
function count(reuse) {
  const counts = { compilations: 0, descriptors: 0, frames: 0, playbackSlots: 0, scheduledNotes: 0 }
  const make = (level) => {
    counts.compilations++
    const score = compileScore(level)
    for (const { notes, surge, finale } of score.slots)
      counts.descriptors += new Set([...notes, ...surge, ...(finale ?? [])]).size
    return score
  }
  const open = reuse ? scoreCache(make) : make
  for (const [level, seconds] of runList) {
    const score = open(level)
    let last = -1
    for (let frame = 0; frame < seconds * 60; frame++) {
      counts.frames++
      const elapsed = frame / 60
      const tick = Math.floor(elapsed * score.rate + 1e-8)
      if (tick === last) continue
      last = tick
      const slot = score.slots[tick % score.slots.length]
      counts.playbackSlots++
      if (slot.finale && elapsed / seconds >= 0.75) counts.scheduledNotes += slot.finale.length
      counts.scheduledNotes += (elapsed > seconds - 5 ? slot.surge : slot.notes).length
    }
  }
  return counts
}
const withoutCache = count(false)
const cached = count(true)
assert.equal(cached.frames, withoutCache.frames)
assert.equal(cached.playbackSlots, withoutCache.playbackSlots)
assert.equal(cached.scheduledNotes, withoutCache.scheduledNotes)
const make = count(true)
assert.deepEqual(make, cached)
console.log(JSON.stringify({ runList, limit: SCORE_CACHE_LIMIT, withoutCache, cached }, null, 2))
