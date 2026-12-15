import test from 'node:test'
import assert from 'node:assert/strict'
import { race, step } from '../src/game.js'
import { lapRecorder, trackReplay, REPLAY_KEY, saveBest } from '../src/replay.js'
import { sprintCup, stages, standings } from '../src/sprint.js'

function storage() {
  const values = new Map()
  return { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) }
}
function drive(i, boost = false, from = 0, to = 0) {
  const s = race(stages[i].level)
  const recorder = lapRecorder(trackReplay(s))
  for (let t = 0; t < 4000 && !s.result; t++) {
    step(s, { steer: t >= from && t < to ? -1 : 0, boost }, 1 / 90)
    recorder.capture(s)
  }
  assert.ok(s.result.stars)
  return [s.elapsed, recorder.result()]
}

test('medals require three finishes, use inclusive thresholds and rank losses against each target', () => {
  assert.deepEqual(standings([19990, null, null]), {
    next: 1,
    total: null,
    medal: null,
    gaps: [-10, null, null],
  })
  assert.equal(standings([20000, 21000, 24000]).medal, 'Золото')
  assert.equal(standings([20000, 21010, 24000]).medal, 'Серебро')
  assert.deepEqual(standings([22000, 23000, 25000]), {
    next: 0,
    total: 70000,
    medal: 'Серебро',
    gaps: [2000, 2000, 1000],
  })
  assert.equal(standings([22000, 23010, 25000]).medal, 'Бронза')
  assert.equal(standings([18000, 20990, 22000]).next, 1)
})

test('three distinct disciplines: default bronze, boost silver, steering gold with real physics', () => {
  assert.deepEqual(
    stages.map(({ level }) => race(level).mode),
    [0, 1, 2]
  )
  const store = storage()
  const cup = sprintCup(store, 'browser')
  for (let i = 0; i < 3; i++) cup.finish(i, ...drive(i))
  assert.deepEqual(cup.times, [22370, 24310, 27490])
  assert.deepEqual(standings(cup.times), { gaps: [2370, 3310, 3490], next: 2, total: 74170, medal: 'Бронза' })
  cup.finish(2, ...drive(2, true))
  assert.equal(standings(cup.times).next, 1)
  cup.finish(1, ...drive(1, true))
  assert.equal(standings(cup.times).medal, 'Серебро')
  cup.finish(0, ...drive(0, true, 0, 15))
  cup.finish(1, ...drive(1, true, 220, 250))
  cup.finish(2, ...drive(2, true, 235, 250))
  assert.deepEqual(cup.times, [18560, 20540, 22340])
  assert.equal(standings(cup.times).medal, 'Золото')
  cup.finish(1, ...drive(1))
  assert.deepEqual(sprintCup(store, 'browser').times, [18560, 20540, 22340])
})

test('pick the faster personal ghost but never import campaign times, replace replays or mix players', () => {
  const store = storage()
  const fastest = drive(0, true, 0, 15),
    ordinary = drive(0, true)
  assert.ok(saveBest(store, 'a', ordinary[1]))
  const before = store.getItem(REPLAY_KEY)
  const cup = sprintCup(store, 'a')
  assert.deepEqual(cup.times, [null, null, null])
  cup.finish(0, ...drive(0))
  assert.equal(cup.ghost(0, ordinary[1]), ordinary[1])
  cup.finish(0, ...fastest)
  assert.equal(sprintCup(store, 'a').ghost(0, ordinary[1]).ticks, fastest[1].ticks)
  assert.equal(store.getItem(REPLAY_KEY), before)
  assert.deepEqual(sprintCup(store, 'b').times, [null, null, null])
  assert.equal(cup.temporary, false)
})

test('damaged, disabled or full storage does not prevent play or leak unverified records', () => {
  const store = storage()
  const key = 'neon_run_sprint_v1:a'
  store.setItem(key, 'invalid')
  const cup = sprintCup(store, 'a')
  assert.deepEqual(cup.times, [null, null, null])
  cup.finish(0, ...drive(0))
  assert.equal(sprintCup(store, 'a').times[0], 22370)
  const original = store.getItem(key)
  store.setItem = () => {
    throw new Error('quota')
  }
  cup.finish(0, ...drive(0, true))
  assert.ok(cup.temporary)
  assert.equal(cup.times[0], 20210)
  assert.equal(cup.ghost(0, null).splits[3], 20211)
  assert.equal(store.getItem(key), original)
  const guest = sprintCup(store, null)
  for (let i = 0; i < 3; i++) guest.finish(i, drive(i)[0], null)
  assert.equal(standings(guest.times).medal, 'Бронза')
  assert.equal(guest.ghost(0, null), null)
  assert.ok(guest.temporary)
})
