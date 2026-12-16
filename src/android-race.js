import { step } from './game.js'

// Храним только ввод, а не изменяемые объекты физики или готовый результат.
// Повторяем те же 90 шагов/с, включая запись личного призрака.
const limit = 90 * 120
const valid = ([turn, flags, count]) =>
  Number.isFinite(turn) &&
  Math.abs(turn) <= 1 &&
  Number.isInteger(flags) &&
  flags >= 0 &&
  flags <= 3 &&
  Number.isInteger(count) &&
  count > 0 &&
  count <= limit

export function drivingLog(track) {
  const commands = []
  let ticks = 0
  return {
    add({ steer, boost, brake }) {
      if (++ticks > limit) return
      const flags = Number(boost) + 2 * Number(brake)
      const prev = commands.at(-1)
      if (prev && prev[0] === steer && prev[1] === flags) prev[2]++
      else commands.push([steer, flags, 1])
    },
    snapshot() {
      if (!ticks || ticks > limit) return null
      return {
        v: 1,
        level: track.level,
        fingerprint: track.fingerprint,
        commands: commands.map((c) => c.slice()),
      }
    },
    restore(data, state, recorder) {
      if (
        ticks ||
        data?.v !== 1 ||
        data.level !== track.level ||
        data.fingerprint !== track.fingerprint ||
        !Array.isArray(data.commands) ||
        !data.commands.length ||
        data.commands.length > limit ||
        !data.commands.every((c) => Array.isArray(c) && c.length === 3 && valid(c)) ||
        data.commands.reduce((n, c) => n + c[2], 0) > limit
      )
        return false
      // Сначала проверяем всю запись. При испорченной партии не трогаем
      // ни состояние, ни рекордер. Затем воспроизводим уже проверенный ввод.
      const play = (target, capture) => {
        for (const [steer, flags, count] of data.commands) {
          const input = { steer, boost: !!(flags & 1), brake: !!(flags & 2) }
          for (let i = 0; i < count; i++) {
            step(target, input, 1 / 90)
            if (target.result) return false
            if (capture) {
              recorder?.capture(target)
              this.add(input)
            }
          }
        }
        return true
      }
      return play(structuredClone(state), false) && play(state, true)
    },
  }
}

export function androidNavigation(app, reset, checkpoint) {
  const modal = document.getElementById('modal')
  function sleep() {
    reset()
    if (app.active) app.menu()
    checkpoint()
  }
  window.neonAndroid = Object.freeze({
    sleep,
    back() {
      if (modal.open) {
        const confirm = modal.querySelector('[data-confirm]')
        if (confirm) confirm.click()
        else if (modal.querySelector('[data-act=again]')) modal.querySelector('[data-act=again]').click()
        else modal.dispatchEvent(new Event('cancel', { cancelable: true }))
        return true
      }
      if (!app.active) return false
      sleep()
      return true
    },
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) sleep()
  })
  window.addEventListener('pagehide', sleep)
  window.addEventListener('blur', checkpoint)
}
