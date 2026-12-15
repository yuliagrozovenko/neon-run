import { LEGACY_LEVELS, LEVELS } from './campaign.js'

// Никакого нового профиля или календарной награды. Дата и состав трасс фиксируются при входе.
const missions = [
  { field: 'cleared', target: 1, name: 'Арки', hint: 'Пройдите хотя бы одну арку и финишируйте.' },
  {
    field: 'health',
    target: 3,
    name: 'Кузов',
    hint: 'Финишируйте с тремя или четырьмя делениями прочности.',
  },
  { field: 'passed', target: 2, name: 'Обгоны', hint: 'Обгоните две машины без касания и финишируйте.' },
]
const mod = (n, size) => ((n % size) + size) % size

export function dailyRoute(completed, now = Date.now()) {
  const day = Math.floor(now / 86400000)
  const pool = []
  for (let n = 1; n <= Math.min(LEVELS, completed + 1); n++) {
    // На зачётном этапе уже есть обязательное условие финиша.
    if (n <= LEGACY_LEVELS || (n - LEGACY_LEVELS) % 5 !== 0) pool.push(n)
  }
  // Простое число больше пула: при неизменном прогрессе все трассы пройдут один раз за круг.
  const level = pool[mod(day * 659, pool.length)]
  const stamp = new Date(now).toISOString().slice(5, 10).split('-').reverse().join('.')
  const mission = missions[mod(day, missions.length)]
  return {
    level,
    stamp,
    hint: mission.hint,
    progress: (s) => mission.name + ' ' + s[mission.field] + '/' + mission.target,
    success: (s) => !!s.result?.stars && s[mission.field] >= mission.target,
  }
}

export function dailyPanel(route, state, best, button) {
  const success = state && route.success(state)
  const report = state
    ? '<p class="shift-report">' +
      route.progress(state) +
      ' · ' +
      (state.result.stars ? seconds(state.elapsed) : state.result.text) +
      '</p>'
    : ''
  const title = !state ? 'Ночная смена' : success ? 'Смена пройдена' : 'Цель не достигнута'
  const note = best == null ? '' : '<p class="shift-best">Лучшее за смену · ' + seconds(best) + '</p>'
  return {
    title,
    content:
      '<section class="shift" aria-label="Тренировка дня">' +
      '<div class="shift-body" tabindex="0"><div class="shift-banner"><b>Трасса №' +
      route.level +
      '</b><span>' +
      route.stamp +
      ' UTC</span></div>' +
      report +
      '<p>' +
      route.hint +
      '</p>' +
      note +
      '<small>Тренировка без наград. Время хранится до выхода в кампанию. Новая смена с 00:00 UTC.</small></div>' +
      '<div class="shift-actions">' +
      button('drive', state ? 'Повторить' : 'На старт', 'primary') +
      button('leave', 'В кампанию') +
      '</div></section>',
    cue: !state ? null : success ? 'daily' : 'loss',
  }
}
function seconds(value) {
  return value.toFixed(3).replace('.', ',') + ' с'
}
