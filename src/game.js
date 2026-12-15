import { LEVELS, chapter, clamp, random } from './campaign.js'
export const chapters = [
  'Неон-Сити',
  'Сектор Дельта',
  'Эстакада',
  'Южный залив',
  'Высотки',
  'Порт Сириус',
  'Огни востока',
  'Большое кольцо',
  'Полуночный пик',
  'Последний луч',
]
export const lanes = [-0.72, -0.24, 0.24, 0.72]
export const corridorHalf = 0.22
export function race(level) {
  const rand = random(4800 + level)
  const rank = (level - 1) / (LEVELS - 1)
  const length = Math.floor(1100 + rank * 850 + ((level - 1) % 8) * 48)
  const max = 54 + rank * 15
  const limit = Math.ceil(length / max + 7 - rank * 3)
  const traffic = []
  const gap = 90 - rank * 34
  for (let d = 80; d < length; d += gap + rand() * 42) {
    const lane = Math.floor(rand() * 4)
    const double = rand() < 0.13 + rank * 0.4
    const other = (lane + 1 + Math.floor(rand() * 3)) % 4
    const speed = 14 + rand() * 9
    traffic.push({ d, lane, v: speed, paint: 1 + Math.floor(rand() * 5) })
    if (double) traffic.push({ d, lane: other, v: speed, paint: 2 + Math.floor(rand() * 4) })
  }
  for (let d = 100; d < length - 20; d += 95 + rand() * 48)
    traffic.push({ d, lane: Math.floor(rand() * 4), v: 0, energy: true })
  // Gates use a separate seed. Existing traffic patterns remain stable.
  const path = random(35111 + level)
  const segments = 3 + Math.floor(rank * 3)
  const mode = level < 4 ? 0 : (level + Math.floor(level / 16)) % 3
  const corridor = 36 + 4 * chapter(level)
  const gates = Array.from({ length: segments }, (_, i) => {
    const d = Math.round((length * (i + 1)) / (segments + 1))
    return {
      d,
      start: d - corridor,
      lane: level <= 2 ? (i % 2) + 1 : Math.floor(path() * 4),
      type: mode === 2 ? i % 3 : mode,
      done: false,
    }
  })
  return {
    level,
    mode,
    gates,
    cleared: 0,
    goal: level < 6 ? 1 : level < 90 ? 2 : 3,
    weather: level < 3 ? 0 : Math.floor(path() * 3),
    streak: 0,
    trail: 0,
    pulse: null,
    length,
    max,
    limit,
    traffic,
    d: 0,
    v: 0,
    x: 0,
    energy: 65,
    health: 4,
    boost: false,
    elapsed: 0,
    inv: 0,
    flash: 0,
    count: 0,
    passed: 0,
    lean: 0,
    turn: rank * 0.12 + 0.13,
    phase: rand() * 8,
    progress: 0,
    result: null,
  }
}
export function curve(s, d) {
  return Math.sin(s.phase + d * 0.006) * s.turn + Math.sin(d * 0.014 + s.level) * 0.068
}
export function step(s, input, dt, emit = () => {}) {
  if (s.result) return
  s.elapsed += dt
  s.inv = Math.max(0, s.inv - dt)
  s.flash = Math.max(0, s.flash - dt)
  s.boost = !!(input.boost && s.energy > 0)
  if (s.boost) s.energy = Math.max(0, s.energy - dt * 28)
  const top = s.max * (s.boost ? 1.52 : 1) * (input.brake ? 0.54 : 1)
  s.v = clamp(s.v + clamp(top - s.v, -50 * dt, dt * (s.boost ? 38 : 22)), 0, 110)
  const steer = input.steer || 0
  s.lean += (steer - s.lean) * Math.min(1, dt * 12)
  s.x = clamp(s.x + (steer * 1.65 - ((curve(s, s.d) * s.v) / s.max) * 0.64) * dt, -0.93, 0.93)
  if (Math.abs(s.x) > 0.88) s.v = Math.min(s.v, s.max * 0.72)
  const previous = s.d
  s.d += s.v * dt
  s.progress = Math.min(1, s.d / s.length)
  s.trail = Math.max(0, s.trail - dt)
  for (const gate of s.gates) {
    if (gate.done || s.d < gate.start) continue
    const dx = Math.abs(s.x - lanes[gate.lane])
    // Въезд с середины и повторный въезд не возвращают бонус, но сама арка остаётся доступной.
    gate.linked ??= previous <= gate.start
    if (dx > corridorHalf) gate.linked = false
    if (s.d < gate.d) continue
    gate.done = true
    if (dx > 0.28) {
      s.streak = 0
      continue
    }
    s.streak++
    s.cleared++
    s.trail = 0.6
    s.pulse = gate.linked ? gate.type : null
    if (gate.linked) s.limit += 0.5
    if (gate.type === 0) s.limit += 1
    else if (gate.type === 1) s.energy = Math.min(100, s.energy + 26)
    else s.health = Math.min(4, s.health + 1)
    if (s.streak >= 2) s.energy = Math.min(100, s.energy + 10)
    emit('gate', gate.type, !!gate.linked)
  }
  for (const t of s.traffic) {
    if (t.done) continue
    t.d += t.v * dt
    const z = t.d - s.d
    const dx = Math.abs(lanes[t.lane] - s.x)
    if (Math.abs(z) < 3.7 && dx < (t.energy ? 0.203 : 0.26)) {
      t.done = true
      if (t.energy) {
        const gain = Math.min(100 - s.energy, 34)
        s.energy += gain
        s.count++
        emit('charge', gain)
      } else if (!s.inv) {
        s.health--
        s.v *= 0.44
        s.flash = 0.34
        s.inv = 1.35
        emit('hit')
      }
    } else if (z < -4) {
      t.done = true
      if (!t.energy) s.passed++
    }
  }
  if (s.health <= 0 || s.elapsed >= s.limit)
    s.result = { stars: 0, text: s.health ? 'Время вышло' : 'Машина повреждена' }
  else if (s.d >= s.length)
    s.result = {
      stars: 1 + Number(s.health === 4) + Number(s.elapsed <= s.limit - 3),
      text: `${s.elapsed.toFixed(1)} с · Обгонов ${s.passed}`,
    }
}
