import { dailyPanel, dailyRoute } from './daily.js'
import { boutique } from './boutique.js'
import { connect, storage } from './platform.js'
import { contract, win, LEVELS, chapter, chapterRange } from './campaign.js'
import { replayScope } from './replay.js'
import { raceAudio } from './audio.js'
import { sprintCup, stages as sprintStages } from './sprint.js'
import { sprintPanel } from './sprint-panel.js'
import { debriefPanel, raceDebrief } from './sprint-debrief.js'
export const $ = (id) => document.getElementById(id)
export function label(id, value) {
  const el = $(id)
  const next = String(value)
  if (el.textContent !== next) el.textContent = next
}
export function button(id, text, cls = '') {
  return `<button data-act="${id}" class="${cls}">${text}</button>`
}
export async function session(options) {
  const modal = $('modal'),
    root = $('game')
  const audio = raceAudio()
  let store,
    sdk,
    game,
    cup,
    daily,
    shiftBest,
    leg = -1,
    finished = false,
    pending = false,
    started = false,
    active = false,
    resultSound = false
  // Паузы SDK, рекламы и скрытой вкладки независимы: возврат из рекламы
  // не должен оживить физику и звук в по-прежнему скрытой игре.
  const holds = new Set()
  const api = {
    get data() {
      return store.state
    },
    get active() {
      return active
    },
    get replayScope() {
      // Тестовые кабинеты, Vite и конфликт профиля не создают личных рекордов.
      return replayScope(sdk, import.meta.env.DEV)
    },
    get sprint() {
      if (leg < 0) return null
      return { ...sprintStages[leg], index: leg, ghost: (best) => cup.ghost(leg, best) }
    },
    get daily() {
      return daily
    },
    finishDaily,
    openSprint,
    finishSprint,
    get effect() {
      return !!sdk.effect && !store.state.hideEffect
    },
    get skin() {
      return store.state.skin === 4 && !sdk.premium ? 0 : store.state.skin
    },
    save: (flush = false) => store.persist(flush),
    start,
    finish,
    menu,
    stages,
    shop,
    cue: audio.cue,
    driveSound: audio.drive,
    mute,
    attach(value) {
      game = value
      load(true)
      sdk.ready()
      if (sdk.notice) shop(menu, sdk.notice)
      else if (sdk.web && location.hash === '#store') shop(menu, 'Проверьте статус покупки')
      sync()
    },
  }
  function sync() {
    if (!sdk || !game) return
    const locked = holds.size > 0
    root.inert = locked
    modal.inert = locked
    const running = !locked && !modal.open && !finished && started
    audio.sync(
      locked || document.hidden ? 'off' : running ? 'race' : resultSound && modal.open ? 'result' : 'off',
      api.data
    )
    if (active === running) return
    active = running
    game.focus?.(running)
    sdk.gameplay(running)
  }
  function hold(k, yes) {
    if (yes) holds.add(k)
    else holds.delete(k)
    sync()
  }
  function mute() {
    api.data.sound = !api.data.sound
    api.save()
    sync()
    game.refresh?.()
  }
  function start() {
    started = true
    modal.close()
    sync()
  }
  function load(restore = false) {
    modal.close()
    finished = false
    resultSound = false
    started = !!options.immediate
    audio.reset()
    if (!restore) api.data.run = null
    sync()
    if (daily) game.load(daily.level)
    else if (leg >= 0) game.load(sprintStages[leg].level)
    else game.load(api.data.level, restore ? api.data.run : null)
    if (!restore) api.save(true)
    sync()
  }
  function show(title, content, handlers, back, cue = null) {
    if (pending) return
    resultSound = cue !== null
    modal.innerHTML = `<h2 id="modal-heading">${title}</h2>${content}`
    modal.onclick = (e) => {
      const action = e.target.closest('button')?.dataset.act
      if (action && !pending && Object.hasOwn(handlers, action)) handlers[action]()
    }
    modal.oncancel = (e) => {
      e.preventDefault()
      if (!pending) back?.()
    }
    if (!modal.open) modal.showModal()
    modal.scrollTop = 0
    sync()
    if (cue) audio.cue(cue)
  }
  function resume() {
    modal.close()
    resultSound = false
    sync()
  }
  function openDaily() {
    if (started || finished || pending || root.inert) return
    daily = dailyRoute(api.data.stars.length)
    shiftBest = null
    dailyBoard()
  }
  function driveDaily() {
    load(true)
    game.run()
  }
  function leaveDaily() {
    daily = null
    load(true)
    $('menu').focus({ preventScroll: true })
  }
  function dailyBoard(state = null) {
    const panel = dailyPanel(daily, state, shiftBest, button)
    show(panel.title, panel.content, { drive: driveDaily, leave: leaveDaily }, leaveDaily, panel.cue)
    modal.querySelector('[data-act=drive]').focus({ preventScroll: true })
  }
  function finishDaily(state) {
    if (finished || !daily) return
    finished = true
    if (daily.success(state)) shiftBest = Math.min(shiftBest ?? Infinity, state.elapsed)
    dailyBoard(state)
  }
  function openSprint() {
    if (started || finished || pending || root.inert) return
    if (!cup || cup.scope !== api.replayScope) cup = sprintCup(game.device, api.replayScope)
    sprintBoard()
  }
  function driveSprint(index) {
    leg = index
    // Не меняем уровень кампании, не сбрасываем сохранение и не платим за финиши.
    load(true)
    game.run()
  }
  function leaveSprint() {
    leg = -1
    load(true)
  }
  function sprintBoard(last = null, returning = false) {
    const panel = sprintPanel(cup, last, driveSprint, leaveSprint, button)
    if (last?.debrief) panel.handlers.debrief = () => showDebrief(last)
    show(
      'Кубок «Три огня»',
      panel.content,
      panel.handlers,
      leaveSprint,
      last && !returning ? (last.failed ? 'loss' : 'sprint') : null
    )
    modal
      .querySelector(returning ? '[data-act=debrief]' : '[data-act=drive]')
      .focus({ preventScroll: !returning })
  }
  function showDebrief(last) {
    const back = () => sprintBoard(last, true)
    const level = sprintStages[last.index].level
    show(
      'Разбор · Трасса №' + level,
      debriefPanel(last.debrief, level, button),
      { 'debrief-back': back, 'debrief-retry': () => driveSprint(last.index) },
      back
    )
    modal.querySelector('.sprint-detail-body').focus({ preventScroll: true })
  }
  function finishSprint(result, elapsed, lap, reference) {
    if (finished || leg < 0) return
    finished = true
    if (api.replayScope !== cup.scope) {
      show(
        'Профиль изменился',
        '<p>Попытка не записана.</p>' + button('leave', 'В кампанию', 'primary'),
        { leave: leaveSprint },
        leaveSprint
      )
      return
    }
    if (result.stars) {
      // Эталон выбран до старта. Не подменяем его только что записанной попыткой.
      const debrief = raceDebrief(lap, reference)
      sprintBoard({ index: leg, ms: cup.finish(leg, elapsed, lap), debrief })
    } else sprintBoard({ index: leg, failed: result.text })
  }
  function finish(stars, summary, achieved = false, replay = null) {
    if (finished) return
    finished = true
    const s = api.data
    s.run = null
    const base = stars ? win(s, stars) : 0
    const extra = contract(s, stars && achieved)
    const earned = base + extra
    api.save(true)
    const complete = s.level === LEVELS && stars
    const title = complete ? options.final : stars ? options.success : options.loss
    const actions = {
      again: () => load(),
      next: () => {
        s.level++
        load()
      },
      levels: () => stages(chapter(s.level), result),
      shop: () => shop(result),
    }
    let fanfare = stars ? 'win' : 'loss'
    function result() {
      const medals = stars
        ? `<div class="medals" aria-label="${stars} из 3">${'★'.repeat(stars)}<span>${'★'.repeat(3 - stars)}</span></div>`
        : ''
      show(
        title,
        medals +
          (extra ? '<p class="badge-win">◆ Задание выполнено · +20</p>' : '') +
          `<p>${summary}${earned ? ' · +' + earned + ' ' + options.coin : ''}</p>` +
          (replay
            ? `<section class="replay-result" aria-label="Личный рекорд"><p>${replay.label}</p>${
                replay.splits.length
                  ? '<dl>' +
                    replay.splits.map(({ at, gap }) => `<div><dt>${at}</dt><dd>${gap}</dd></div>`).join('') +
                    '</dl>'
                  : ''
              }</section>`
            : '') +
          (stars && !complete ? button('next', options.next, 'primary') : '') +
          button('again', 'Ещё раз', stars ? '' : 'primary') +
          button('levels', options.map) +
          button('shop', options.shop),
        actions,
        null,
        fanfare
      )
      fanfare = null
    }
    result()
  }
  function stages(page = chapter(api.data.level), back = menu, focus = null) {
    const pages = options.chapters.length
    const unlocked = Math.min(LEVELS, api.data.stars.length + 1)
    const lastPage = chapter(unlocked)
    const { first, count } = chapterRange(page)
    const handlers = {
      prev: () => stages((page + pages - 1) % pages, back, 'prev'),
      next: () => stages((page + 1) % pages, back, 'next'),
      unlocked: () => stages(lastPage, back, String(unlocked)),
      back,
    }
    const levels = Array.from({ length: count }, (_, i) => {
      const level = first + i
      if (level > unlocked) return `<button disabled>${level}</button>`
      handlers[level] = () => {
        if (level === api.data.level && !finished) {
          resume()
          return
        }
        const go = () => {
          api.data.level = level
          load()
        }
        if (started && !finished)
          show(
            'Сменить этап?',
            `<p>Текущая партия завершится.</p>` +
              button('yes', 'Перейти', 'primary') +
              button('no', 'Отмена'),
            { yes: go, no: () => stages(page, back) },
            () => stages(page, back)
          )
        else go()
      }
      return button(
        level,
        level + '<small>' + '★'.repeat(api.data.stars[level - 1] || 0) + '</small>',
        (api.data.level === level ? 'primary' : '') + (api.data.medals?.includes(level) ? ' contract' : '')
      )
    }).join('')
    show(
      options.map,
      `<div class="pages">${button('prev', '‹')}<b>${options.chapters[page]}<small>Глава ${page + 1} / ${pages}</small></b>${button('next', '›')}</div><div class="levels">${levels}</div><p>◆ Лицензии пилота · ${api.data.medals?.length || 0} / ${LEVELS}</p>` +
        (page !== lastPage ? button('unlocked', 'К открытой трассе № ' + unlocked) : '') +
        button('back', 'Назад'),
      handlers,
      back
    )
    for (const [action, title] of [
      ['prev', 'Предыдущая глава'],
      ['next', 'Следующая глава'],
    ])
      modal.querySelector('[data-act=' + action + ']').setAttribute('aria-label', title)
    modal.querySelector('.pages b').setAttribute('aria-live', 'polite')
    if (focus) modal.querySelector('[data-act="' + focus + '"]')?.focus({ preventScroll: true })
  }
  async function outside(work, after) {
    if (pending) return
    pending = true
    hold('external', true)
    let message
    try {
      message = await work()
    } catch {
      message = 'Действие отменено или недоступно'
    } finally {
      pending = false
      hold('external', false)
    }
    after(message)
  }
  function shop(back = menu, message = '') {
    const prices = [0, 50, 120, 240]
    const s = api.data
    const actions = { back }
    const cabinet = boutique({
      sdk,
      save: s,
      actions,
      button,
      run: (fn) =>
        outside(fn, (m) => {
          game.refresh?.()
          shop(back, m)
        }),
      redraw: () => {
        game.refresh?.()
        shop(back)
      },
      store: api.save,
    })
    const skins = options.skins
      .map((name, i) => {
        if (i === 4 && !sdk.product && !sdk.premium) return ''
        const owned = i === 4 ? sdk.premium : s.owned.includes(i)
        actions[i] = () => {
          if (i === 4 && !owned) {
            cabinet.primary()
            return
          }
          if (!owned) {
            if (s.credits < prices[i])
              return shop(back, 'Нужно ещё ' + (prices[i] - s.credits) + ' ' + options.coin)
            s.credits -= prices[i]
            s.owned.push(i)
          }
          s.skin = i
          api.save()
          game.refresh?.()
          shop(back)
        }
        return button(
          i,
          `<b style="--swatch:${options.colors[i]}">${name}</b><span>${api.skin === i ? 'Выбрано' : owned ? 'Выбрать' : i === 4 ? '<span id="price"></span>' : prices[i] + ' ' + options.coin}</span>`,
          'item'
        )
      })
      .join('')
    actions.ad = () =>
      outside(
        async () => {
          if (!(await sdk.ad())) return 'Просмотр не завершён'
          s.credits += 40
          api.save(true)
          return 'Награда получена'
        },
        (m) => shop(back, m)
      )
    show(
      options.shop,
      `<p>${s.credits} ${options.coin} · ${options.skinLabel}</p>${skins}<p role="status">${message || 'За каждую новую звезду вы получаете 10 ' + options.coin}</p>` +
        cabinet.html +
        (sdk.ad ? button('ad', 'Смотреть рекламу · +40 ' + options.coin) : '') +
        button('back', 'Назад', 'primary'),
      actions,
      back
    )
    cabinet.fill()
  }
  function menu(message = '') {
    if (!game || finished || pending) return
    const ghost = game.ghostControl()
    const ghostButton = ghost == null ? '' : button('ghost', ghost ? 'Скрыть призрак' : 'Показать призрак')
    function toggleGhost() {
      game.toggleGhost()
      menu()
      modal.querySelector('[data-act=ghost]')?.focus()
    }
    if (leg >= 0 || daily) {
      show(
        daily ? 'Пауза · Ночная смена' : 'Пауза · Кубок ' + (leg + 1) + '/3',
        button('play', 'Продолжить', 'primary') +
          button('restart', 'Повторить заезд') +
          ghostButton +
          button('audio', 'Музыка и эффекты') +
          button('leave', 'Выйти в кампанию'),
        {
          play: resume,
          restart: daily ? driveDaily : () => driveSprint(leg),
          ghost: toggleGhost,
          audio: () => audioMenu(),
          leave: daily ? leaveDaily : leaveSprint,
        },
        resume
      )
      return
    }
    const who = sdk.service
      ? sdk.service + ' · ' + (sdk.authorized ? sdk.name || 'Вход выполнен' : 'Гость')
      : 'Прогресс на этом устройстве'
    const auth = sdk.login
      ? '<p>Продолжайте на других устройствах. При входе загрузится сохранение аккаунта.</p>' +
        button('login', 'Войти с Яндекс ID')
      : sdk.profile && !sdk.name
        ? button('profile', 'Показать имя из профиля')
        : ''
    show(
      options.title,
      `<section class="pit-board" aria-label="Пит-лейн"><p class="pit-stage">Пит-лейн · Трасса ${String(api.data.level).padStart(2, '0')}</p>` +
        button('play', started ? 'Продолжить' : 'К игре', 'primary') +
        '<div class="pit-group">' +
        (started ? '' : button('sprint', 'Кубок «Три огня»') + button('daily', 'Ночная смена · трасса дня')) +
        button('map', options.map) +
        button('restart', 'Начать заново') +
        ghostButton +
        '</div><div class="pit-group pit-tools">' +
        button('shop', options.shop) +
        button('help', 'Как играть') +
        button('sound', api.data.sound ? 'Звук включён' : 'Звук выключен') +
        button('audio', 'Музыка и эффекты') +
        `</div><p id="who"></p>${auth}<p role="status">${message}</p></section>`,
      {
        play: resume,
        sprint: openSprint,
        daily: openDaily,
        map: () => stages(),
        restart: () => load(),
        ghost: toggleGhost,
        shop: () => shop(),
        sound: () => {
          mute()
          menu()
        },
        audio: () => audioMenu(),
        help: () =>
          show(
            'Как играть',
            options.help + button('back', 'Понятно', 'primary'),
            { back: () => menu() },
            () => menu()
          ),
        profile: () => outside(async () => ((await sdk.profile()) ? '' : 'Имя недоступно'), menu),
        login: () =>
          outside(
            async () => {
              if (!(await sdk.login())) return 'Вход отменён'
              const prev = api.data
              store.dispose()
              store = storage(sdk)
              if (!store.existing) {
                Object.assign(api.data, prev)
                api.save(true)
              }
              return 'ok'
            },
            (msg) => {
              if (msg === 'ok') load(true)
              else menu(msg)
            }
          ),
      },
      resume
    )
    $('who').textContent = sdk.progressBlocked
      ? 'Не удалось прочитать профиль кубков. Изменения не будут сохранены.'
      : sdk.awaitingSync
        ? 'Ожидается сверка профиля с облаком. Локальная копия сохранена.'
        : sdk.conflict
          ? 'Профиль обновлён на другом устройстве. Перезапустите игру.'
          : who
  }
  function audioMenu(focus = null) {
    const data = api.data
    const toggle = (key, action) => {
      data[key] = data[key] === false
      api.save()
      audioMenu(action)
    }
    show(
      'Музыка и эффекты',
      '<p>M переключает весь звук. Двигатель относится к эффектам.</p>' +
        button('sound', data.sound ? 'Весь звук включён' : 'Весь звук выключен') +
        button('music', data.soundMusic === false ? 'Музыка выключена' : 'Музыка включена') +
        button('effects', data.soundEffects === false ? 'Эффекты выключены' : 'Эффекты включены') +
        button('back', 'Назад', 'primary'),
      {
        sound: () => {
          mute()
          audioMenu('sound')
        },
        music: () => toggle('soundMusic', 'music'),
        effects: () => toggle('soundEffects', 'effects'),
        back: menu,
      },
      () => menu()
    )
    if (focus) modal.querySelector('[data-act=' + focus + ']')?.focus()
  }
  // Не снимаем паузу SDK, меню или рекламы при возврате из истории.
  window.addEventListener('pagehide', () => hold('page', true))
  window.addEventListener('pageshow', () => {
    hold('visibility', document.hidden)
    hold('page', false)
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resultSound = false
    if (document.hidden && active && !options.immediate) menu()
    hold('visibility', document.hidden)
  })
  window.addEventListener('blur', () => {
    if (active && !options.immediate) menu()
    else if (resultSound) {
      resultSound = false
      sync()
    }
  })
  document.addEventListener('contextmenu', (e) => e.preventDefault())
  function audioUnlock(e) {
    if (e.isTrusted && !root.inert && !document.hidden) audio.gesture()
  }
  document.addEventListener('pointerdown', audioUnlock, true)
  document.addEventListener('click', audioUnlock, true)
  addEventListener('keydown', (e) => {
    audioUnlock(e)
    // Первое нажатие Escape открывает меню. Без отмены штатного действия
    // браузер тем же нажатием тут же закрывает только что открытый dialog.
    if (e.key === 'Escape' && e.repeat) e.preventDefault()
    if (modal.open || !game || e.repeat || holds.size) return
    if (e.key === 'Escape' || e.code === 'KeyP') {
      e.preventDefault()
      menu()
    }
    if (e.code === 'KeyM') mute()
  })
  sdk = await connect(hold)
  store = storage(sdk)
  if (document.hidden) hold('visibility', true)
  $('menu').onclick = () => menu()
  return api
}
