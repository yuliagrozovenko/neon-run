import test from 'node:test'
import assert from 'node:assert/strict'
import { drivingLog } from '../src/android-race.js'
import { race, step } from '../src/game.js'
import { lapRecorder, trackReplay } from '../src/replay.js'

test('Android: 500 трасс, точная остановка и продолжение из сериализованного ввода', () => {
  for (let level = 1; level <= 500; level++) {
    const first = race(level),
      track = trackReplay(first),
      journal = drivingLog(track)
    const recorder = lapRecorder(track)
    for (let tick = 0; tick < 150; tick++) {
      const input = { steer: tick < 35 ? 0 : tick < 90 ? 0.34 : -0.8, boost: tick < 70, brake: tick > 112 }
      journal.add(input)
      step(first, input, 1 / 90)
      recorder.capture(first)
    }
    const saved = JSON.parse(JSON.stringify(journal.snapshot()))
    assert.ok(saved.commands.length < 8)
    const resumed = race(level),
      again = drivingLog(track),
      restoredRecorder = lapRecorder(track)
    assert.ok(again.restore(saved, resumed, restoredRecorder))
    assert.deepEqual(resumed, first)
    assert.deepEqual(restoredRecorder.splits, recorder.splits)
    assert.deepEqual(again.snapshot(), saved)
    assert.equal(again.restore(saved, resumed, restoredRecorder), false)
  }
})
test('Android: чужая трасса, повреждённый или уже завершённый заезд не меняют физику', () => {
  const state = race(1),
    track = trackReplay(state)
  const old = { ...track, v: 1, commands: [[0, 0, 45]] }
  const cases = [
    null,
    { ...old, v: 2 },
    { ...old, fingerprint: track.fingerprint + 1 },
    { ...old, level: 2 },
    ...[
      [],
      [null],
      [[0, 4, 1]],
      [[2, 1, 1]],
      [[0, 1.1, 1]],
      [[0, 0, 0]],
      [
        [0, 1, 6500],
        [0, 2, 6500],
      ],
      [[0, 0, 10800]],
    ].map((commands) => ({ ...old, commands })),
  ]
  for (const value of cases) {
    const journal = drivingLog(track)
    assert.equal(journal.restore(value, state), false)
    assert.deepEqual(state, race(1))
    assert.equal(journal.snapshot(), null)
  }
})
