export const CHAPTER = 16
export const LEGACY_LEVELS = 160
export const CUP_SIZE = 20
export const LEGACY_CHAPTERS = LEGACY_LEVELS / CHAPTER
export const LEVELS = LEGACY_LEVELS + 17 * CUP_SIZE
export const chapter = (level) =>
  level <= LEGACY_LEVELS
    ? Math.floor((level - 1) / CHAPTER)
    : LEGACY_CHAPTERS + Math.floor((level - LEGACY_LEVELS - 1) / CUP_SIZE)

export function chapterRange(page) {
  return page < LEGACY_CHAPTERS
    ? { first: page * CHAPTER + 1, count: CHAPTER }
    : { first: LEGACY_LEVELS + (page - LEGACY_CHAPTERS) * CUP_SIZE + 1, count: CUP_SIZE }
}
export function fresh() {
  return { v: 1, updated: 0, stars: [], level: 1, credits: 0, skin: 0, owned: [0], sound: true, run: null }
}
export function cupSave(s) {
  return s?.cups === true || s?.level > LEGACY_LEVELS || s?.stars?.length > LEGACY_LEVELS
}

// Сравниваем звёзды и лицензии, а не только метку времени:
// более свежая запись с другого устройства иногда содержит более ранний прогресс.
export function retainsProgress(candidate, previous) {
  if (!previous) return true
  if (!candidate || (cupSave(previous) && !cupSave(candidate))) return false
  const medals = new Set(candidate.medals)
  return (
    previous.stars.every((stars, i) => candidate.stars[i] >= stars) &&
    (previous.medals ?? []).every((n) => medals.has(n))
  )
}

export function readSave(raw) {
  try {
    const s = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (
      !s ||
      s.v !== 1 ||
      !Number.isSafeInteger(s.updated) ||
      s.updated < 0 ||
      !Array.isArray(s.stars) ||
      s.stars.length > LEVELS ||
      !s.stars.every((n) => [1, 2, 3].includes(n)) ||
      !Number.isInteger(s.level) ||
      s.level < 1 ||
      s.level > Math.min(LEVELS, s.stars.length + 1) ||
      !Number.isSafeInteger(s.credits) ||
      s.credits < 0 ||
      !Array.isArray(s.owned) ||
      !s.owned.includes(0) ||
      !s.owned.every((n) => [0, 1, 2, 3].includes(n)) ||
      ![0, 1, 2, 3, 4].includes(s.skin) ||
      (s.medals !== undefined &&
        (!Array.isArray(s.medals) ||
          s.medals.length > LEVELS ||
          !s.medals.every((v) => Number.isInteger(v) && v > 0 && v <= s.stars.length))) ||
      typeof s.sound !== 'boolean'
    )
      return null
    if (s.skin !== 4 && !s.owned.includes(s.skin)) return { ...s, skin: 0 }
    return s
  } catch {
    return null
  }
}

export function win(data, stars) {
  const id = data.level - 1
  const prev = data.stars[id] || 0
  data.stars[id] = Math.max(prev, stars)
  const award = 10 * (data.stars[id] - prev) + (!prev && data.level % 8 === 0 ? 40 : 0)
  data.credits += award
  return award
}

export function random(seed) {
  let x = Math.imul(seed, 0x9e3779b9)
  return () => {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    return (x >>> 0) / 4294967296
  }
}

export const clamp = (n, min, max) => Math.max(min, Math.min(max, n))

export function contract(s, success) {
  if (!success || !s.stars[s.level - 1] || s.medals?.includes(s.level)) return 0
  ;(s.medals ??= []).push(s.level)
  s.credits += 20
  return 20
}
