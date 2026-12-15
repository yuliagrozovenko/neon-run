import { race } from './game.js'
import { personalBest, saveBest, trackReplay } from './replay.js'

// Секундомер считает время заезда, а не остаток таймера с бонусами арок.
export const stages = [
  { level: 1, name: 'Спринт', target: 20000, tip: 'Разгоняйтесь на прямой, не задевая край дороги.' },
  { level: 18, name: 'Разряд', target: 21000, tip: 'Ловите голубые арки и сразу используйте нитро.' },
  { level: 36, name: 'Слалом', target: 24000, tip: 'Перестраивайтесь заранее, пока видна следующая арка.' },
]
export const gold = stages.reduce((total, leg) => total + leg.target, 0)
export const silver = gold + 5000

export function standings(times) {
  const next = times.indexOf(null)
  const gaps = times.map((ms, i) => (ms === null ? null : ms - stages[i].target))
  if (next !== -1) return { gaps, next, total: null, medal: null }
  const total = times.reduce((a, b) => a + b, 0)
  const medal = total <= gold ? 'Золото' : total <= silver ? 'Серебро' : 'Бронза'
  // При равенстве рекомендуем более раннюю трассу, в том числе когда все опережают ориентир.
  return { gaps, next: gaps.indexOf(Math.max(...gaps)), total, medal }
}

// Суммируем ровно те сотые доли, которые видит игрок.
const round = (ms) => Math.round(ms / 10) * 10

export function sprintCup(store, scope) {
  // Собственный архив не вытесняет призраков кампании. Меняя подборку, смените и версию.
  const key = 'neon_run_sprint_v1:' + scope
  const tracks = stages.map(({ level }) => trackReplay(race(level)))
  const read = (track) => personalBest(store, scope, track, key)
  const records = tracks.map(read)
  const times = records.map((entry) => (entry ? round(entry.splits[3]) : null))
  const temporary = new Set()
  return {
    scope,
    times,
    get temporary() {
      return !store || !scope || temporary.size > 0
    },
    ghost(i, campaign) {
      const lap = records[i]
      return campaign && (!lap || campaign.ticks < lap.ticks) ? campaign : lap
    },
    finish(i, elapsed, lap) {
      const ms = round(Math.round(elapsed * 1000))
      if (times[i] === null || ms < times[i]) {
        times[i] = ms
        temporary.add(i)
        const track = tracks[i]
        if (scope && lap && lap.level === track.level && lap.fingerprint === track.fingerprint) {
          saveBest(store, scope, lap, key)
          // Другой таб мог уже сохранить ещё более быстрый проезд.
          const saved = read(track)
          if (saved && saved.ticks <= lap.ticks) {
            records[i] = saved
            times[i] = round(saved.splits[3])
            temporary.delete(i)
          } else records[i] = lap
        }
      }
      return ms
    },
  }
}
