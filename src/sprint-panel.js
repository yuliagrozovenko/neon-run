import { lapTime, timeGap } from './replay.js'
import { debriefBadge } from './sprint-debrief.js'
import { gold, silver, stages, standings } from './sprint.js'

export function sprintPanel(cup, last, start, exit, button) {
  const { gaps, next, total, medal } = standings(cup.times)
  const complete = total !== null
  const chosen = last?.failed ? last.index : next
  const handlers = { drive: () => start(chosen), leave: exit }
  const rows = stages
    .map(({ level, name, target }, i) => {
      const ms = cup.times[i]
      const recorded = ms !== null
      const action = 'race-' + level
      const text = `<span>${name} <small>№${level}</small></span><span>${target / 1000} с</span><b>${recorded ? lapTime(ms) : '—'}</b><span>${recorded ? timeGap(gaps[i]) : '—'}</span>`
      if (recorded) handlers[action] = () => start(i)
      const cls = 'sprint-leg' + (i === chosen ? ' chosen' : '')
      return recorded ? button(action, text, cls) : `<div class="${cls}">${text}</div>`
    })
    .join('')
  let description = 'В зачёт идут лучшие заезды. Без звёзд и кредитов.'
  if (complete) {
    const shortfall = total - (total <= silver ? gold : silver)
    const target =
      total <= gold ? 'Золото у вас!' : `До ${total <= silver ? 'золота' : 'серебра'}: ${lapTime(shortfall)}.`
    const weak = gaps[next] > 0 ? 'Больше всего потеряно' : 'Меньше всего запаса'
    description = `${target} ${weak} на №${stages[next].level}.`
  }
  const status = last
    ? `<p class="sprint-last">№${stages[last.index].level} · ${last.failed || 'Финиш ' + lapTime(last.ms) + (last.ms > cup.times[last.index] ? ' · Лучшее сохранено' : '')}</p>`
    : ''
  const brief = last?.debrief
    ? button(
        'debrief',
        `<span>Разбор заезда</span><small>${debriefBadge(last.debrief)} ❯</small>`,
        'sprint-brief'
      )
    : last && !last.failed
      ? '<p class="sprint-detail-meta">Нет замеров отрезков этой попытки.</p>'
      : ''
  const caption = last?.failed || complete ? 'Повторить' : last || chosen > 0 ? 'Дальше' : 'Старт'
  const note = cup.temporary ? 'Только до перезагрузки' : 'На этом устройстве'
  return {
    handlers,
    content: `<section class="sprint-sheet" aria-label="Зачёт кубка">
      <div class="sprint-body">
      <div class="sprint-table">
      <div class="sprint-score">${complete ? medal + ' · ' + lapTime(total) : 'Финиши · ' + cup.times.filter((v) => v !== null).length + ' из 3'}</div>
      ${status}
      ${brief}
      <div class="sprint-head"><span>Трасса</span><span>Цель</span><span>Лучшее</span><span>±</span></div>
      ${rows}
      </div>
      <div class="sprint-tools">
      <p class="sprint-goals">Золото ≤ ${gold / 1000} с · Серебро ≤ ${silver / 1000} с<br>Бронза за три финиша</p>
      <p class="sprint-info">${description}</p>
      <p class="sprint-tip">${stages[chosen].tip}</p>
      <p class="sprint-save">${note} · ± к темпу золота</p>
      </div>
      </div>
      <div class="sprint-actions">
      ${button('drive', caption + ' · №' + stages[chosen].level + ' ❯', 'primary')}
      ${button('leave', 'В кампанию')}
      </div>
      </section>`,
  }
}
