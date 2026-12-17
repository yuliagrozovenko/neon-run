import { LEVELS } from './campaign.js'

export const REPLAY_KEY = 'neon_run_replays_v1'
export const REPLAY_LIMIT = 12
const RATE = 90
const SAMPLE = 9
const MAX_TICKS = RATE * 120
const MAX_CHARS = 192_000
const MAX_SPEED = 110
const toMs = (tick) => Math.round((tick * 1000) / RATE)

export function trackReplay(state) {
  // Отпечаток исходной трассы и её условий. При изменении физики повышайте версию ключа.
  let hash = 2166136261
  for (const ch of JSON.stringify(state)) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619)
  return { level: state.level, length: state.length, fingerprint: hash >>> 0 }
}

export function lapRecorder(track) {
  let ticks = 0,
    previous = 0,
    complete = false
  const splits = [],
    path = [0, 0]
  return {
    capture({ d, x, result }) {
      if (complete || ++ticks > MAX_TICKS) return
      // Граница сектора обычно между двумя тиками. Интерполируем по дистанции,
      // иначе округление даёт искусственное отставание относительно призрака.
      for (let i = splits.length + 1; i < 4; i++) {
        const checkpoint = (track.length * i) / 4
        if (d < checkpoint) break
        splits.push(toMs(ticks - 1 + (checkpoint - previous) / (d - previous)))
      }
      previous = d
      complete = !!result?.stars && d >= track.length
      if (complete) splits.push(toMs(ticks))
      if (complete || ticks % SAMPLE === 0)
        path.push(Math.round(Math.min(d, track.length) * 2), Math.round(x * 1000) || 0)
    },
    get splits() {
      return splits
    },
    result() {
      return complete ? { ...track, ticks, splits, path } : null
    },
  }
}

function scopeOk(scope) {
  return typeof scope === 'string' && scope.length > 0 && scope.length <= 160
}
export function replayScope(platform, dev) {
  return !dev && !platform.test && !platform.conflict && scopeOk(platform.identity) ? platform.identity : null
}

const int = (n, low, high) => Number.isSafeInteger(n) && n >= low && n <= high

function valid(entry) {
  if (!entry || !scopeOk(entry.scope)) return false
  const { level, length, fingerprint, ticks, splits, path } = entry
  if (
    !int(level, 1, LEVELS) ||
    !int(length, 1, 120 * MAX_SPEED) ||
    !int(fingerprint, 0, 0xffffffff) ||
    !int(ticks, Math.ceil((length * RATE) / MAX_SPEED), MAX_TICKS) ||
    !Array.isArray(splits) ||
    splits.length !== 4 ||
    !splits.every((ms, i) => int(ms, (splits[i - 1] ?? 0) + 1, toMs(ticks))) ||
    splits[3] !== toMs(ticks) ||
    !Array.isArray(path) ||
    path.length !== (Math.ceil(ticks / SAMPLE) + 1) * 2 ||
    path[0] !== 0 ||
    path[1] !== 0 ||
    path.at(-2) !== length * 2
  )
    return false
  for (let i = 2; i < path.length; i += 2) {
    const dt = Math.min(SAMPLE, ticks - ((i - 2) / 2) * SAMPLE)
    if (
      !int(path[i], path[i - 2], path[i - 2] + Math.ceil((2 * MAX_SPEED * dt) / RATE)) ||
      !int(path[i + 1], -930, 930)
    )
      return false
  }
  return true
}

function load(store, key) {
  let raw
  try {
    raw = store?.getItem(key)
  } catch {
    return null
  }
  try {
    if (!raw || raw.length > MAX_CHARS) return []
    const data = JSON.parse(raw)
    if (!Array.isArray(data) || data.length > REPLAY_LIMIT) return []
    return data.filter(valid).map(({ scope, level, length, fingerprint, ticks, splits, path }) => ({
      scope,
      level,
      length,
      fingerprint,
      ticks,
      splits,
      path,
    }))
  } catch {
    return []
  }
}

function matches(entry, scope, track) {
  return (
    entry.scope === scope &&
    entry.level === track.level &&
    entry.length === track.length &&
    entry.fingerprint === track.fingerprint
  )
}

export function personalBest(store, scope, track, key = REPLAY_KEY) {
  return scopeOk(scope) ? (load(store, key)?.find((entry) => matches(entry, scope, track)) ?? null) : null
}

export function saveBest(store, scope, replay, key = REPLAY_KEY) {
  const entry = { ...replay, scope }
  if (!store || !valid(entry)) return false
  const entries = load(store, key)
  if (!entries || entries.some((other) => matches(other, scope, entry) && other.ticks <= entry.ticks))
    return false
  const recent = entries.filter((other) => other.scope !== scope || other.level !== entry.level)
  try {
    const raw = JSON.stringify([entry, ...recent.slice(0, REPLAY_LIMIT - 1)])
    if (raw.length > MAX_CHARS) return false
    store.setItem(key, raw)
    return true
  } catch {
    return false
  }
}

export function ghostAt(replay, elapsed) {
  const tick = elapsed * RATE
  if (!replay || !Number.isFinite(tick) || tick < 0 || tick >= replay.ticks) return null
  const i = Math.floor(tick / SAMPLE)
  const from = i * SAMPLE
  const u = (tick - from) / (Math.min(from + SAMPLE, replay.ticks) - from)
  const pair = i * 2,
    path = replay.path
  const mix = (offset, units) => (path[pair + offset] * (1 - u) + path[pair + offset + 2] * u) / units
  return { d: mix(0, 2), x: mix(1, 1000) }
}

export const lapTime = (ms) => (ms / 1000).toFixed(2).replace('.', ',') + ' с'

export function timeGap(ms) {
  const rounded = Math.round(Math.abs(ms) / 10) * 10
  return (rounded ? (ms < 0 ? '−' : '+') : '') + lapTime(rounded)
}
