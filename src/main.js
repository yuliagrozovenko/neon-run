import './style.css'
import { $, session } from './session.js'
import { chapters, race, step } from './game.js'
import { scene } from './scene.js'
import { chapter, clamp } from './campaign.js'
import { objective } from './circuits.js'
import { ghostAt, lapRecorder, lapTime, personalBest, saveBest, timeGap, trackReplay } from './replay.js'
import { drivingLog, androidNavigation } from './android-race.js'
const android = import.meta.env.MODE === 'rustore' || import.meta.env.MODE === 'rustore-demo'
let journal
const options = {
  title: 'Неоновый заезд',
  map: 'Выбор трассы',
  chapters,
  next: 'Следующая трасса',
  final: 'Чемпион ночи',
  success: 'Финиш',
  loss: 'Заезд окончен',
  shop: 'Гараж',
  coin: 'кр.',
  skinLabel: 'Цвет кузова',
  skins: ['Рубин', 'Лазурь', 'Янтарь', 'Орхидея', 'Хром'],
  colors: ['#ff153e', '#4598ff', '#ffc400', '#be43ec', '#c0ebed'],
  help: '<p>Проходите световые арки. Цветная полоска вверху показывает, где будет следующая арка. Совместите белый указатель машины с цветной полоской ещё до входа в коридор.</p><p>Держитесь между световыми линиями от начала коридора до арки, чтобы получить ещё 0,5 с. Если линии погасли, обычный бонус арки всё равно доступен.</p><p>Золотая арка даёт секунду, голубая пополняет нитро, зелёная чинит кузов. Со второй арки подряд получайте ещё 10 нитро. Выполните цель по аркам и финишируйте ради лицензии и 20 кредитов.</p><p>Доберитесь до финиша раньше таймера. Машина разгоняется сама. Смотрите на поворот и не прижимайтесь к краю дороги.</p><p>Рулите стрелками или A и D. На телефоне нажимайте кнопки или ведите пальцем. Для торможения нажмите S или ↓.</p><p>Голубые стрелки пополняют нитро. Удерживайте пробел или кнопку ускорения. Дополнительные звёзды дают за целую машину и запас в три секунды.</p><p>В кубках цель меняется. Линии — это полные коридоры, близкий обгон — проезд рядом с машиной, а метры нитро считают только разгон. Держитесь за движущейся машиной на небольшом расстоянии, чтобы пополнить нитро, но уйдите в соседнюю полосу до контакта. Зачётные этапы открывают следующую трассу только после выполнения цели.</p><p>После успешного финиша можно проехать рядом с призраком своего лучшего заезда. Метка каждые 25% показывает отставание (+) или опережение (−). Призрак не сталкивается с машиной. Его можно отключить в меню, а разница времени останется.</p>',
}
const [app, draw] = await Promise.all([session(options), scene($('scene'))])
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const device = (() => {
  try {
    return window.localStorage
  } catch {
    return null
  }
})()
let lastDraw = 0,
  state,
  shownGate,
  ready = true,
  last = 0,
  dtBank = 0,
  textUntil = 0,
  drag = null,
  sector = 0,
  scope,
  reference,
  recorder,
  daily,
  sprint,
  showGhost = true
const keys = new Set(),
  holds = new Map()
// Элементы HUD остаются в DOM весь сеанс. Сохраняем последние значения без чтения разметки на каждом кадре.
function hudField(id, apply = (el, value) => (el.textContent = value)) {
  const el = $(id)
  let shown
  return (value) => {
    if (shown === value) return
    shown = value
    apply(el, value)
  }
}
const dash = {
  count: hudField('gate-count'),
  bonus: hudField('gate-bonus'),
  distance: hudField('gate-distance'),
  driver: hudField('gate-lanes', (el, value) => el.style.setProperty('--driver', value)),
  charge: hudField('gate-info', (el, value) =>
    value === null ? el.style.removeProperty('--charge') : el.style.setProperty('--charge', value)
  ),
  speed: hudField('speed'),
  meters: hudField('meters', (el, value) => {
    el.textContent = value
    el.setAttribute('aria-label', 'До финиша: ' + value)
  }),
  timer: hudField('timer'),
  progress: hudField('progress', (el, value) => (el.style.width = value)),
  boost: hudField('boost', (el, value) => (el.style.width = value)),
  chargeLabel: hudField('nitro', (el, value) => el.setAttribute('aria-label', 'Нитро, заряд ' + value + '%')),
  nitro: hudField('nitro', (el, value) => el.classList.toggle('lit', value)),
  note: hudField('note'),
  split: hudField('replay-split'),
  splitHidden: hudField('replay-split', (el, value) => (el.hidden = value)),
  splitPace: hudField('replay-split', (el, value) => (el.dataset.pace = value)),
}
function load(level) {
  state = race(level)
  scope = app.replayScope
  daily = app.daily
  sprint = app.sprint
  // Даже без записи личного призрака кубок может показать отрезки текущей попытки.
  const track = !daily && (scope || sprint) && trackReplay(state)
  const best = daily ? null : personalBest(device, scope, track)
  reference = sprint ? sprint.ghost(best) : best
  recorder = track && lapRecorder(track)
  if (android) {
    journal = !daily && !sprint ? drivingLog(track || trackReplay(state)) : null
    const restored = journal?.restore(app.data.run, state, recorder)
    $('go').classList.toggle('resume-race', !!restored)
    $('go').innerHTML = restored ? 'Продолжить' : 'Старт <span>❯❯</span>'
  }
  ready = true
  dtBank = 0
  textUntil = 0
  $('district').textContent = daily
    ? 'Ночная смена · ' + daily.stamp
    : sprint
      ? 'Кубок ' + (sprint.index + 1) + '/3 · ' + sprint.name
      : chapters[chapter(level)] +
        ' · ' +
        (state.mission?.title || ['Спринт', 'Разряд', 'Слалом'][state.mode])
  $('course').textContent = 'Трасса ' + String(level).padStart(2, '0')
  $('dash').hidden = true
  $('splash').hidden = false
  $('go').disabled = $('sprint').disabled = false
  const controls = state.mission
    ? (state.mission.final ? 'Зачёт' : 'Цель') + ': ' + objective(state).text
    : matchMedia('(pointer:coarse)').matches
      ? 'Ведите пальцем · Удерживайте нитро'
      : '←  →  Руль     /     Пробел  Нитро'
  $('controls').textContent = reference
    ? 'Рекорд ' + lapTime(reference.splits[3]) + ' · ' + controls
    : controls
  dash.note('')
  update()
  // SDK получает ready только после отрисовки: без чёрной заставки на первом кадре.
  draw(state, app.skin, ready, performance.now(), app.effect)
}
function run() {
  if (!ready || $('modal').open || $('game').inert) return
  ready = false
  $('dash').hidden = false
  $('splash').hidden = true
  sector = 0
  app.start()
  app.cue('start')
  replayHud()
}
function reset() {
  keys.clear()
  holds.clear()
  drag = null
}
$('go').onclick = run
$('sprint').onclick = app.openSprint
app.attach({
  load,
  run,
  device,
  focus: reset,
  ghostControl: () => (reference && !calm.matches ? showGhost : null),
  toggleGhost: () => (showGhost = !showGhost),
})
if (android) {
  options.help = options.help.replace('нажмите S или ↓', 'удерживайте кнопку «Тормоз» над нитро, S или ↓')
  function checkpoint() {
    if (!journal || ready || state.result) return
    app.data.run = journal.snapshot()
    app.save(true)
  }
  androidNavigation(app, reset, checkpoint)
  // Запись только во время заезда. Таймер не влияет на физику.
  setInterval(() => {
    if (app.active) checkpoint()
  }, 2000)
}
addEventListener('keydown', (e) => {
  if ($('modal').open || e.repeat) return
  if (
    ready &&
    ['Space', 'Enter'].includes(e.code) &&
    !e.target?.closest?.('button, a[href], input, select, textarea, [contenteditable=true]')
  ) {
    e.preventDefault()
    run()
    return
  }
  if (!app.active) return
  if (['Space', 'ArrowLeft', 'ArrowRight', 'ArrowDown'].includes(e.code)) e.preventDefault()
  keys.add(e.code)
})
addEventListener('keyup', (e) => keys.delete(e.code))
for (const id of android ? ['left', 'right', 'nitro', 'brake'] : ['left', 'right', 'nitro']) {
  const el = $(id)
  el.onpointerdown = (e) => {
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    holds.set(e.pointerId, id)
  }
  el.onpointercancel = el.onlostpointercapture = el.onpointerup = (e) => holds.delete(e.pointerId)
}
const canvas = $('scene')
canvas.onpointerdown = (e) => {
  if (!app.active) return
  canvas.setPointerCapture(e.pointerId)
  drag = { id: e.pointerId, x: e.clientX, dir: 0 }
}
canvas.onpointermove = (e) => {
  if (drag?.id === e.pointerId) drag.dir = clamp((e.clientX - drag.x) / 55, -1, 1)
}
canvas.onlostpointercapture = () => (drag = null)
function emit(type, gain, linked) {
  if (type === 'gate') {
    const rewards = linked
      ? ['Время +1,5 с', 'Нитро · +0,5 с', 'Ремонт · +0,5 с']
      : ['Время +1 с', 'Нитро', 'Ремонт']
    dash.note(rewards[gain] + (state.streak > 1 ? ' · Серия ×' + state.streak : ''))
    textUntil = state.elapsed + 0.86
    app.cue(['time', 'nitro', 'repair'][gain])
    if (linked) app.cue('line')
    return
  }
  const hit = type === 'hit'
  dash.note(
    hit
      ? 'Контакт'
      : type === 'pass'
        ? 'Близкий обгон'
        : gain > 0
          ? 'Нитро +' + Math.round(gain)
          : 'Нитро заполнено'
  )
  textUntil = state.elapsed + 0.74
  app.cue(hit ? 'contact' : type === 'pass' ? 'pass' : 'charge')
}
function update() {
  const s = state
  const gate = s.gates.find((g) => !g.done)
  if (gate !== shownGate) {
    shownGate = gate
    dash.charge(null)
    $('gate-info').dataset.type = gate?.type ?? 'end'
    if (gate) {
      dash.bonus(['+1 с', 'Нитро', 'Ремонт'][gate.type])
      const lanes = $('gate-lanes')
      lanes.setAttribute('aria-label', 'Арка на полосе ' + (gate.lane + 1) + ' из 4')
      Array.from(lanes.children).forEach((el, i) => el.classList.toggle('target', i === gate.lane))
    }
  }
  dash.count(daily ? daily.progress(s) : sprint ? 'Цель ' + sprint.target / 1000 + ' с' : objective(s).text)
  if (gate) {
    dash.distance(Math.ceil(gate.d - s.d) + ' м')
    // Центры четырёх полос лежат в координатах дороги от −0,72 до 0,72.
    dash.driver((50 + (s.x / 0.96) * 50).toFixed(1) + '%')
    if (gate.linked !== undefined) {
      const charge = gate.linked ? (s.d - gate.start) / (gate.d - gate.start) : 0
      dash.charge((charge * 100).toFixed(1) + '%')
    }
  }
  dash.speed(Math.round(s.v * 3.6))
  dash.meters(Math.ceil(Math.max(0, s.length - s.d)) + ' м')
  dash.timer(Math.max(0, s.limit - s.elapsed).toFixed(1) + ' с')
  dash.progress(s.progress * 100 + '%')
  dash.boost(s.energy + '%')
  dash.chargeLabel(Math.round(s.energy / 5) * 5)
  dash.nitro(s.boost)
  if ($('health').dataset.hp != s.health) {
    $('health').dataset.hp = s.health
    $('health').innerHTML = Array.from(
      { length: 4 },
      (_, i) => `<span class="${i < s.health ? '' : 'empty'}"></span>`
    ).join('')
  }
  if (textUntil < s.elapsed) {
    const approach = gate && gate.start - s.d < 85 && gate.linked !== false
    dash.note(approach ? 'Удержите полосу · +0,5 с' : s.drafting >= 0.25 ? 'Слипстрим · Нитро' : '')
  }
  replayHud()
}
function replayHud() {
  const hidden = !reference || ready || !recorder
  dash.splitHidden(hidden)
  if (hidden) return
  const count = recorder.splits.length
  const delta = count ? recorder.splits[count - 1] - reference.splits[count - 1] : 0
  dash.splitPace(delta < -4 ? 'ahead' : delta > 4 ? 'behind' : 'even')
  dash.split(count ? `${count * 25}% · ${timeGap(delta)}` : 'Личный рекорд · ' + lapTime(reference.splits[3]))
}
function currentLap() {
  if (!recorder || !app.active || document.hidden || document.prerendering || app.replayScope !== scope)
    return null
  return recorder.result()
}
function finishReplay() {
  const replay = currentLap()
  if (!replay) return null
  const saved = saveBest(device, scope, replay)
  if (!saved && !reference) return null
  return {
    label: saved
      ? 'Новый личный рекорд · ' + lapTime(replay.splits[3])
      : 'Личный рекорд · ' + lapTime(reference.splits[3]),
    splits: reference
      ? replay.splits.map((ms, i) => ({ at: (i + 1) * 25 + '%', gap: timeGap(ms - reference.splits[i]) }))
      : [],
  }
}
function frame(now) {
  const dt = Math.min(0.09, (now - last) / 1000)
  last = now
  if (app.active) {
    if (document.hidden || document.prerendering || app.replayScope !== scope) recorder = null
    const ids = [...holds.values()]
    const right = keys.has('ArrowRight') || keys.has('KeyD') || ids.includes('right')
    const left = keys.has('ArrowLeft') || keys.has('KeyA') || ids.includes('left')
    const inputs = {
      steer: drag?.dir || Number(right) - Number(left),
      boost: keys.has('Space') || ids.includes('nitro'),
      brake: keys.has('KeyS') || keys.has('ArrowDown'),
    }
    if (android && ids.includes('brake')) inputs.brake = true
    // Экран может работать на 60, 90 или 120 Гц. Журнал ввода и призрак пишутся
    // по шагам симуляции, поэтому остаток времени переносим, а не округляем по кадру.
    dtBank += dt
    while (dtBank >= 1 / 90) {
      const capture = recorder && !state.result
      if (android && !state.result) journal?.add(inputs)
      step(state, inputs, 1 / 90, emit)
      if (capture) recorder.capture(state)
      dtBank -= 1 / 90
    }
    if (!state.result && !document.hidden) {
      const next = Math.min(3, Math.floor(state.progress * 4))
      if (next > sector) {
        sector = next
        const faster = reference && recorder && recorder.splits[sector - 1] < reference.splits[sector - 1]
        app.cue(faster ? 'ahead' : 'sector')
      }
      app.driveSound(state, inputs.brake)
    }
    update()
    if (state.result && daily) {
      app.finishDaily(state)
    } else if (state.result && sprint) {
      app.finishSprint(state.result, state.elapsed, currentLap(), reference)
    } else if (state.result) {
      const contract = objective(state)
      const summary = state.mission ? contract.text : 'Арки ' + state.cleared + '/' + state.gates.length
      app.finish(state.result.stars, state.result.text + ' · ' + summary, contract.achieved, finishReplay())
    }
  }
  if (!document.hidden && (app.active || now - lastDraw > 150)) {
    const ghost =
      showGhost && recorder && !ready && !state.result && !calm.matches
        ? ghostAt(reference, state.elapsed)
        : null
    draw(state, app.skin, ready, now, app.effect, ghost)
    lastDraw = now
  }
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
