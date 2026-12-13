import test from 'node:test'
import assert from 'node:assert/strict'
import { fresh, readSave, win, LEVELS } from '../src/campaign.js'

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
  assert.equal(s.credits, 5600)
  assert.equal(readSave({ ...s, level: 161 }), null)
})
