import { chapter, LEVELS } from './campaign.js'

// Сетка в шестнадцатых. Разное группирование на одной длине даёт иную пульсацию.
const setups = {
  street: { meter: [4, 4, 4, 4], mode: 'dorian', lead: 'triangle', bass: 'triangle', kit: 0 },
  subway: { meter: [4, 4, 6], mode: 'minor', lead: 'triangle', bass: 'square', kit: 1 },
  ridge: { meter: [6, 6], mode: 'lydian', lead: 'sine', bass: 'triangle', kit: 2 },
  bay: { meter: [4, 4, 4], mode: 'mix', lead: 'sine', bass: 'sine', kit: 3 },
  port: { meter: [4, 4, 4, 4], mode: 'minor', lead: 'square', bass: 'triangle', kit: 4 },
  storm: { meter: [6, 4, 4], mode: 'harmonic', lead: 'triangle', bass: 'sine', kit: 5 },
  express: { meter: [4, 4, 4, 4, 4], mode: 'dorian', lead: 'triangle', bass: 'square', kit: 6 },
  orbit: { meter: [3, 3, 6], mode: 'harmonic', lead: 'sine', bass: 'triangle', kit: 7 },
  copper: { meter: [4, 4, 4, 4], mode: 'mix', lead: 'triangle', bass: 'triangle', kit: 8 },
}
const modes = {
  dorian: [0, 2, 3, 5, 7, 9, 10],
  minor: [0, 2, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mix: [0, 2, 4, 5, 7, 9, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
}
const progressions = [
  [0, 3, 5, 4, 0, 2, 3, 4],
  [0, 5, 3, 4, 5, 2, 1, 4],
  [0, 1, 5, 2, 3, 5, 1, 4],
  [0, 4, 6, 3, 5, 2, 6, 4],
  [0, 5, 6, 3, 4, 5, 3, 4],
  [0, 2, 3, 4, 5, 3, 2, 4],
  [0, 6, 1, 4, 0, 3, 1, 4],
  [0, 3, 2, 6, 5, 3, 1, 4],
  [0, 2, 5, 1, 6, 4, 5, 4],
]
// По порядку глав: созвучие, тоника, скорость и авторский гармонический маршрут.
const chapters = [
  ['street', 38, 124, 0],
  ['subway', 41, 136, 1],
  ['express', 40, 128, 5],
  ['bay', 42, 114, 3],
  ['copper', 39, 130, 7],
  ['port', 36, 119, 4],
  ['street', 45, 122, 8],
  ['express', 43, 136, 2],
  ['ridge', 40, 124, 6],
  ['storm', 37, 145, 8],
  ['port', 38, 122, 1],
  ['ridge', 43, 113, 2],
  ['express', 40, 142, 5],
  ['copper', 41, 126, 4],
  ['storm', 38, 137, 6],
  ['orbit', 45, 124, 3],
  ['bay', 43, 115, 7],
  ['subway', 37, 134, 5],
  ['copper', 45, 130, 3],
  ['storm', 40, 143, 1],
  ['ridge', 38, 122, 7],
  ['port', 41, 132, 0],
  ['express', 38, 145, 4],
  ['street', 44, 131, 2],
  ['ridge', 42, 118, 8],
  ['orbit', 40, 127, 5],
  ['storm', 36, 150, 6],
]

// Фразы-ячейки и рисунки атаки, а не случайные ноты.
const motifs = [
  [0, 2, 3, 1, 0],
  [0, 3, 2, -1, 1],
  [0, 1, 4, 2, 1],
  [0, -2, -1, 1, 2],
  [0, 4, 3, 1, -1],
  [0, -1, 2, 5, 3],
  [0, 2, -1, 3, 2],
  [0, 1, 2, 5, 4],
  [0, 4, 1, 3, 2],
  [0, -2, 2, 3, 1],
]
const cadence = [
  [0, 1, 3, 2, 0],
  [0, 3, 5, 2, 1],
  [0, -1, -2, 2, 4],
  [0, 2, -2, -1, 1],
  [0, 4, 2, 3, -1],
]
const accents = [
  [0, 2, 6, 10, 13],
  [0, 5, 8, 10, 14],
  [1, 4, 7, 11, 14],
  [0, 3, 5, 9, 12],
  [0, 4, 6, 11, 13],
  [2, 5, 8, 12, 14],
  [0, 2, 7, 10, 14],
  [1, 3, 6, 9, 13],
]

const hz = (note) => 440 * 2 ** ((note - 69) / 12)
const degree = (mode, n) => mode[((n % 7) + 7) % 7] + 12 * Math.floor(n / 7)
const startTicks = (groups) => groups.map((_, i) => groups.slice(0, i).reduce((a, b) => a + b, 0))
const immutable = Object.freeze

function pitched(role, shape, midi, steps, step, gain, bend = 0.998) {
  const first = hz(midi)
  return immutable({
    role,
    shape,
    midi,
    steps,
    first,
    last: first * bend,
    length: steps * step,
    gain,
    delay: 0,
  })
}
function percussion(shape, first, last, steps, step, gain) {
  return immutable({ role: 'drum', shape, first, last, steps, length: steps * step, gain, delay: 0 })
}

export function compileScore(level) {
  if (!Number.isInteger(level) || level < 1 || level > LEVELS) throw RangeError('Трасса вне кампании')
  const [district, key, tempo, harmonyIndex] = chapters[chapter(level)]
  const color = setups[district]
  const mode = modes[color.mode]
  // 137 взаимно просто с 500: каждый заезд получает свою комбинацию 10 × 10 × 5.
  const id = ((level - 1) * 137 + 31) % LEVELS
  const call = motifs[id % 10]
  const answer = motifs[Math.floor(id / 10) % 10]
  const turn = Math.floor(id / 100)
  const bpm = tempo + ((level % 3) - 1) * 2
  const step = 15 / bpm
  const stepsPerBar = color.meter.reduce((a, b) => a + b, 0)
  const barBeats = startTicks(color.meter)
  const bars = 8
  const harmony = progressions[harmonyIndex]
  const slots = []
  for (let bar = 0; bar < bars; bar++) {
    const root = harmony[bar]
    const section = Array.from({ length: stepsPerBar }, () => [])
    const choice = (turn * 3 + bar + color.kit + (bar % 2 ? Math.floor(id / 10) : id % 10)) % accents.length
    const times = accents[choice].map((n) => Math.floor((n * stepsPerBar) / 16))
    const melody = [call, answer, call, cadence[turn], answer, call, cadence[turn], answer][bar]
    const register = bar === 4 || bar === 5 ? (turn % 2 ? 3 : -2) : 0
    for (let i = 0; i < melody.length; i++) {
      const n = times[i]
      const interval = bar === 7 && i === 4 ? -root : melody[i] + register
      const tone = key + 24 + degree(mode, root + interval)
      const steps = Math.min(
        3.55,
        Math.max(0.73, ((times[i + 1] ?? stepsPerBar) - n) * (i === 0 || i === 3 ? 0.87 : 0.71))
      )
      const gain = (color.lead === 'square' ? 0.029 : 0.045) * (i === 0 || i === 3 ? 1.18 : 0.83)
      section[n].push(pitched('lead', color.lead, tone, steps, step, gain))
    }

    const bassSteps = [...new Set([0, barBeats[1], barBeats.at(-1), stepsPerBar - 2])]
    bassSteps.forEach((at, i) => {
      const degreeOffset =
        i === 0 ? 0 : i === 1 ? 4 : i === 2 ? ((bar + turn) % 2 ? 7 : 0) : (turn + bar) % 3 === 0 ? 2 : 4
      const next = bassSteps[i + 1] ?? stepsPerBar
      const note = key + degree(mode, root + degreeOffset)
      section[at].push(
        pitched(
          'bass',
          color.bass,
          note,
          Math.min(3.15, (next - at) * 0.85),
          step,
          color.bass === 'square' ? 0.044 : 0.066
        )
      )
    })
    const padAt = Math.max(1, barBeats[Math.floor(barBeats.length / 2)] - 1)
    const padSteps = Math.min(4.5, stepsPerBar - padAt)
    section[padAt].push(
      pitched('pad', 'sine', key + 12 + degree(mode, root + 2), padSteps, step, 0.032),
      pitched('pad', 'triangle', key + 12 + degree(mode, root + 4), padSteps, step, 0.025)
    )
    section[0].push(percussion('sine', 110 + color.kit * 4, 41, 1.55, step, 0.097))
    if (color.kit !== 2 && color.kit !== 3)
      section[barBeats[Math.floor(barBeats.length / 2)]].push(percussion('sine', 120, 45, 1.2, step, 0.075))
    for (const n of barBeats.slice(1).filter((_, j) => (j + bar + color.kit) % 2 === 0))
      section[n].push(percussion('noise', 1150 + color.kit * 130, 760, 0.95, step, 0.101))
    for (let n = 1; n < stepsPerBar; n += 2)
      if ((n + turn + bar) % 5 !== 1)
        section[n].push(
          percussion('noise', 6250 + color.kit * 125, 5020, 0.49, step, n % 4 === 3 ? 0.064 : 0.041)
        )

    for (const [at, notes] of section.entries()) {
      const steady = immutable(notes)
      const surge =
        at % 4 === 2
          ? immutable([...steady, percussion('noise', 7800, 5620 + color.kit * 70, 0.43, step, 0.059)])
          : steady
      // Финальная четверть: синкопированный ответ между ударами баса.
      const pickup = at === 1 || at === stepsPerBar - 3
      const pitch = at === 1 ? [4, 7, 9][(bar + turn) % 3] : [9, 4, 7][(bar + color.kit) % 3]
      const finale = pickup
        ? immutable([
            pitched(
              'pad',
              bar % 2 ? 'sine' : 'triangle',
              key + 24 + degree(mode, root + pitch),
              1.68,
              step,
              0.034
            ),
          ])
        : null
      slots.push(immutable({ notes: steady, surge, finale }))
    }
  }
  return immutable({ level, bpm, stepsPerBar, bars, step, rate: 1 / step, slots: immutable(slots) })
}

export const SCORE_CACHE_LIMIT = 6
export function scoreCache(build = compileScore) {
  const scores = new Map()
  return (level) => {
    const hit = scores.get(level)
    if (hit) scores.delete(level)
    const score = hit ?? build(level)
    scores.set(level, score)
    if (scores.size > SCORE_CACHE_LIMIT) scores.delete(scores.keys().next().value)
    return score
  }
}
