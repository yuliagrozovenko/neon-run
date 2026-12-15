import { boutique } from './boutique.js'
import { connect, storage } from './platform.js'
import { contract, win, LEVELS, chapter, chapterRange } from './campaign.js'
import { replayScope } from './replay.js'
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
  let audio,
    store,
    sdk,
    game,
    finished = false,
    pending = false,
    started = false,
    active = false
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
    beep,
    mute,
    attach(value) {
      game = value
      load(true)
      sdk.ready()
      if (sdk.web && location.hash === '#store') shop(menu, 'Проверьте статус покупки')
      sync()
    },
  }
  function sync() {
    if (!sdk || !game) return
    const locked = holds.size > 0
    root.inert = locked
    modal.inert = locked
    if (locked || !api.data.sound || modal.open) audio?.suspend().catch(() => {})
    else if (audio?.state === 'suspended') audio.resume().catch(() => {})
    const running = !locked && !modal.open && !finished && started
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
  function beep(note = 72, duration = 0.1, wave = 'sine', volume = 0.045, delay = 0) {
    if (!audio || !api.data.sound || audio.state !== 'running') return
    const osc = audio.createOscillator(),
      gain = audio.createGain(),
      now = audio.currentTime + delay
    osc.type = wave
    osc.frequency.value = 440 * 2 ** ((note - 69) / 12)
    gain.gain.setValueAtTime(0.001, now)
    gain.gain.linearRampToValueAtTime(volume, now + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    osc.connect(gain).connect(audio.destination)
    osc.start(now)
    osc.stop(now + duration + 0.01)
  }
  function mute() {
    api.data.sound = !api.data.sound
    api.save()
    sync()
    beep()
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
    started = !!options.immediate
    if (!restore) api.data.run = null
    sync()
    game.load(api.data.level, restore ? api.data.run : null)
    if (!restore) api.save(true)
    sync()
  }
  function show(title, content, handlers, back) {
    if (pending) return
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
  }
  function resume() {
    modal.close()
    sync()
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
        actions
      )
    }
    result()
  }
  function stages(page = chapter(api.data.level), back = menu) {
    const pages = options.chapters.length
    const unlocked = Math.min(LEVELS, api.data.stars.length + 1)
    const lastPage = chapter(unlocked)
    const { first, count } = chapterRange(page)
    const handlers = {
      prev: () => stages((page + pages - 1) % pages, back),
      next: () => stages((page + 1) % pages, back),
      unlocked: () => stages(lastPage, back),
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
    const who = sdk.service
      ? sdk.service + ' · ' + (sdk.authorized ? sdk.name || 'Вход выполнен' : 'Гость')
      : 'Прогресс на этом устройстве'
    const auth = sdk.login
      ? '<p>Продолжайте на других устройствах. При входе загрузится сохранение аккаунта.</p>' +
        button('login', 'Войти с Яндекс ID')
      : sdk.profile && !sdk.name
        ? button('profile', 'Показать имя из профиля')
        : ''
    const ghost = game.ghostControl()
    show(
      options.title,
      button('play', started ? 'Продолжить' : 'К игре', 'primary') +
        button('map', options.map) +
        button('restart', 'Начать заново') +
        (ghost == null ? '' : button('ghost', ghost ? 'Скрыть призрак' : 'Показать призрак')) +
        button('shop', options.shop) +
        button('help', 'Как играть') +
        button('sound', api.data.sound ? 'Звук включён' : 'Звук выключен') +
        `<p id="who"></p>${auth}<p role="status">${message}</p>`,
      {
        play: resume,
        map: () => stages(),
        restart: () => load(),
        ghost: () => {
          game.toggleGhost()
          menu()
          modal.querySelector('[data-act=ghost]')?.focus()
        },
        shop: () => shop(),
        sound: () => {
          mute()
          menu()
        },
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
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && active && !options.immediate) menu()
    hold('visibility', document.hidden)
  })
  window.addEventListener('blur', () => {
    if (active && !options.immediate) menu()
  })
  document.addEventListener('contextmenu', (e) => e.preventDefault())
  function audioUnlock() {
    if (!store) return
    try {
      audio ??= new AudioContext()
      if (api.data.sound && !holds.size && !modal.open) audio.resume().catch(() => {})
    } catch {}
  }
  document.addEventListener('pointerdown', audioUnlock, true)
  addEventListener('keydown', (e) => {
    audioUnlock()
    if (modal.open || !game || e.repeat || holds.size) return
    if (e.key === 'Escape' || e.code === 'KeyP') menu()
    if (e.code === 'KeyM') mute()
  })
  sdk = await connect(hold)
  store = storage(sdk)
  if (document.hidden) hold('visibility', true)
  $('menu').onclick = () => menu()
  return api
}
