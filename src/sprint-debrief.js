const bands = ['0–25%', '25–50%', '50–75%', '75–100%']
const sectors = (lap) => {
  const splits = lap?.splits
  if (!Array.isArray(splits) || splits.length !== bands.length) return null
  let start = 0
  const times = []
  for (const end of splits) {
    if (!Number.isSafeInteger(end) || end <= start || end > 120_000) return null
    times.push(end - start)
    start = end
  }
  return times
}

export function raceDebrief(lap, previous) {
  const times = sectors(lap)
  if (!times) return null
  const sameTrack =
    previous &&
    previous.level === lap.level &&
    previous.length === lap.length &&
    previous.fingerprint === lap.fingerprint
  const prior = sameTrack ? sectors(previous) : null
  // Считаем время на каждом отрезке отдельно, а не отставание от старта.
  // Храним числа, а не ссылки на запись, которая обновится после нового рекорда.
  const rows = times.map((time, i) => ({
    band: bands[i],
    time,
    goal: prior?.[i] ?? null,
    gap: prior ? time - prior[i] : null,
  }))
  const worst = rows.reduce((index, row, i) => (row.gap > (rows[index]?.gap ?? 0) ? i : index), -1)
  return {
    rows,
    worst,
    total: lap.splits[3],
    previous: prior ? previous.splits[3] : null,
  }
}

const time = (ms) => (ms / 1000).toFixed(3).replace('.', ',') + '\u00a0с'
const difference = (ms) => (ms < 0 ? '−' : ms > 0 ? '+' : '') + time(Math.abs(ms))
const tied = (data) => data.rows.every(({ gap }) => gap === 0)

export function debriefBadge(data) {
  const slow = data.rows[data.worst]
  if (slow) return `${slow.band} · ${difference(slow.gap)}`
  if (data.previous === null) return 'Ваши отрезки'
  return tied(data) ? 'На всех вровень' : 'Без отставания'
}

export function debriefPanel(data, level, button) {
  const compared = data.previous !== null
  const slow = data.rows[data.worst]
  const rows = data.rows
    .map(
      ({ band, time: elapsed, gap }, i) => `<tr${i === data.worst ? ' class="sprint-sector-slow"' : ''}>
        <th scope="row">${band}</th><td>${time(elapsed)}</td>${compared ? `<td>${difference(gap)}</td>` : ''}
      </tr>`
    )
    .join('')
  let note = 'Ни один отрезок не медленнее личного рекорда.'
  let tip = 'На повторе попробуйте удержать темп на всех четырёх отрезках.'
  if (slow) {
    note = `Больше всего потеряно на ${slow.band}: ${time(slow.gap)}.`
    tip = `На повторе попробуйте проехать ${slow.band} за ${time(slow.goal)} или быстрее.`
  } else if (!compared) {
    note = 'Прошлого рекорда для сравнения нет.'
    tip = 'На повторе сравните свой темп с этими четырьмя временами.'
  } else if (tied(data)) note = 'Время на всех отрезках совпало с рекордом.'
  return `<section class="sprint-detail">
    <p id="sprint-detail-tip" class="sprint-detail-tip">${tip}</p>
    <div class="sprint-detail-body" tabindex="0" role="region" aria-label="Время по отрезкам дистанции" aria-describedby="sprint-detail-tip">
      <p class="sprint-detail-clock"><b>${time(data.total)}</b> <span>ваш финиш</span></p>
      ${compared ? `<p class="sprint-detail-meta">Рекорд до старта: ${time(data.previous)}</p>` : ''}
      <table class="sprint-sector-table" aria-label="Отрезки дистанции">
        <thead><tr><th scope="col">Отрезок</th><th scope="col">Ваш заезд</th>${compared ? '<th scope="col">К рекорду</th>' : ''}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="sprint-detail-note">${note}</p>
    </div>
    <div class="sprint-actions">
      ${button('debrief-retry', 'Повторить №' + level, 'primary')}
      ${button('debrief-back', 'К зачёту')}
    </div>
  </section>`
}
