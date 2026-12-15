import test from 'node:test'
import assert from 'node:assert/strict'
import { storage, vk, yandex } from '../src/platform.js'
import { fresh } from '../src/campaign.js'

function setup(t, write, records = new Map(), platform = { identity: 'test', write }) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const restore = []
  for (const name of ['window', 'document', 'localStorage']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    const value =
      name === 'localStorage'
        ? {
            getItem: (key) => records.get(key) ?? null,
            setItem: (key, value) => records.set(key, value),
            removeItem: (key) => records.delete(key),
          }
        : new EventTarget()
    Object.defineProperty(globalThis, name, { value, configurable: true })
    restore.push(() =>
      previous ? Object.defineProperty(globalThis, name, previous) : Reflect.deleteProperty(globalThis, name)
    )
  }
  const store = storage(platform)
  t.after(() => {
    store.dispose()
    for (const reset of restore) reset()
  })
  return store
}
const settle = () => new Promise((resolve) => setImmediate(resolve))
test('transient cloud errors retry twice at most and never after disposal', async (t) => {
  let attempts = 0
  const store = setup(t, async () => {
    attempts++
    throw new Error('offline')
  })
  store.persist(true)
  await settle()
  for (let n = 0; n < 4; n++) {
    t.mock.timers.tick(10000)
    await settle()
  }
  assert.equal(attempts, 3)
  store.persist(true)
  await settle()
  store.dispose()
  t.mock.timers.tick(10000)
  window.dispatchEvent(new Event('pagehide'))
  assert.equal(attempts, 4)
})

test('a later legacy tab cannot hide a local cup save, including while replaying an early track', (t) => {
  const legacy = { ...fresh(), stars: Array(160).fill(3), level: 160, updated: 1 }
  const records = new Map([['neon_run_v1:test', JSON.stringify(legacy)]])
  const store = setup(t, undefined, records)
  assert.deepEqual(store.state, legacy)
  store.state.level = 161
  store.persist(true)
  assert.deepEqual(JSON.parse(records.get('neon_run_v1:test')), legacy)
  store.state.level = 1
  store.persist(true)
  const advanced = JSON.parse(records.get('neon_run_v1_cups:test'))
  assert.equal(advanced.cups, true)
  assert.equal(advanced.level, 1)
  records.set('neon_run_v1:test', JSON.stringify({ ...fresh(), updated: advanced.updated + 1 }))
  const reloaded = storage({ identity: 'test' })
  try {
    assert.deepEqual(reloaded.state, advanced)
  } finally {
    reloaded.dispose()
  }
})

test('reread keeps both backups until a complete modern snapshot exists', async (t) => {
  const legacy = { ...fresh(), level: 160, stars: Array(160).fill(3), updated: 1 }
  const modern = { ...legacy, cups: true, level: 500, stars: Array(499).fill(3), updated: 2 }
  const records = new Map([
    ['neon_run_v1:test', JSON.stringify(legacy)],
    ['neon_run_v1_cups:test', JSON.stringify(modern)],
    ['neon_run_v1:test:reread', '1'],
  ])
  const platform = { identity: 'test', write: () => assert.fail('cloud write before confirmation') }
  const store = setup(t, undefined, records, platform)
  store.persist(true)
  assert.equal(platform.awaitingSync, true)
  assert.deepEqual(store.state, modern)
  assert.deepEqual(JSON.parse(records.get('neon_run_v1:test')), legacy)
  assert.deepEqual(JSON.parse(records.get('neon_run_v1_cups:test')), modern)
  assert.equal(records.get('neon_run_v1:test:reread'), '1')
  const remote = { ...modern, credits: 237, updated: modern.updated + 1 }
  const reread = storage({ identity: 'test', write: platform.write, remote, modern: true })
  try {
    assert.deepEqual(reread.state, remote)
    assert.deepEqual(JSON.parse(records.get('neon_run_v1:test')), legacy)
    assert.deepEqual(JSON.parse(records.get('neon_run_v1_cups:test')), remote)
    assert.equal(records.has('neon_run_v1:test:reread'), false)
  } finally {
    reread.dispose()
  }
})

test('Yandex and VK/OK legacy writers cannot truncate shared cup data', async (t) => {
  const classic = { ...fresh(), level: 160, stars: Array(160).fill(3), updated: 10 }
  const progress = { ...classic, level: 500, stars: Array(499).fill(3), updated: 20 }
  const world = { neon_run_v1: classic }
  const bootYa = () =>
    yandex(
      {
        YaGames: {
          init: async () => ({
            getPlayer: async () => ({
              getUniqueID: () => '47',
              isAuthorized: () => true,
              getData: async (keys) => Object.fromEntries(keys.map((k) => [k, world[k]])),
              setData: async (data) => Object.assign(world, structuredClone(data)),
            }),
          }),
        },
      },
      false,
      () => {}
    )
  const bridge = {
    subscribe() {},
    send: async (method, args) => {
      if (method === 'VKWebAppStorageGet') {
        return {
          keys: args.keys.map((key) => ({ key, value: world[key] ? JSON.stringify(world[key]) : '' })),
        }
      }
      if (method === 'VKWebAppStorageSet') world[args.key] = JSON.parse(args.value)
      return { result: true }
    },
  }
  for (const [name, boot] of [
    ['Yandex', bootYa],
    ['OK/VK Bridge', () => vk(bridge, new URLSearchParams('vk_user_id=47&vk_client=ok'), () => {})],
  ]) {
    await t.test(name, async (t) => {
      delete world.neon_run_v1_cups
      world.neon_run_v1 = classic
      const previous = await boot()
      assert.deepEqual(previous.remote, classic)
      await previous.write(progress)
      assert.deepEqual(world.neon_run_v1, classic)
      // У старой сборки допустимы только 1–160. Она обновляет v1 и не знает о новом ключе.
      world.neon_run_v1 = { ...classic, level: 1, updated: progress.updated + 1 }
      assert.deepEqual((await boot()).remote, progress)
      world.neon_run_v1_cups = { damaged: true }
      const unreadable = await boot()
      assert.equal(unreadable.progressBlocked, true)
      assert.deepEqual(unreadable.remote, world.neon_run_v1)
      const before = structuredClone(world)
      const store = setup(t, undefined, new Map(), unreadable)
      store.persist(true)
      await settle()
      assert.deepEqual(world, before)
      assert.equal(unreadable.conflict, true)
    })
  }
})
test('newest snapshot wins even if an earlier write fails in flight', async (t) => {
  const seen = []
  let reject
  const store = setup(t, async (state) => {
    seen.push(state.sound)
    if (seen.length === 1)
      return new Promise((_, fail) => {
        reject = fail
      })
  })
  store.persist(true)
  store.persist(true)
  store.state.sound = false
  store.persist(true)
  assert.deepEqual(seen, [true])
  reject(new Error('offline'))
  await settle()
  t.mock.timers.tick(1700)
  await settle()
  assert.deepEqual(seen, [true, false])
})
