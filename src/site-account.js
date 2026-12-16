import { GAME } from './product.js'
import { readSave } from './campaign.js'

// Личный код не нужен для синхронизации: браузер отправляет короткую HttpOnly-сессию.
// Показываем восстановительный код только во вкладке, где его выдали или ввели.
const legacy = GAME + '_web_profile'
const keyStore = GAME + '_tab_code'
const labels = { yandex: 'Яндекс ID', vk: 'VK ID', ok: 'ОК через VK ID' }
export async function account(p, request) {
  const read = () => request('web-current')
  const remember = (code) => sessionStorage.setItem(keyStore, code)
  let info = await read()
  if (!info.session && localStorage.getItem(legacy)) {
    try {
      const x = await request('web-session', { key: localStorage.getItem(legacy) })
      remember(x.key)
      info = await read()
      // Не удаляем единственную локальную копию старого кода до явного выхода.
    } catch {
      p.notice = 'Не удалось загрузить старый профиль. Ваш локальный код сохранён.'
    }
  }
  p.web = true
  p.service = 'Сайт'
  const s = info.session
  const post = (route, data) => request(route, data, null, s?.stamp)
  const result = {
    '#account-login': 'Профиль загружен',
    '#account-linked': 'Способ входа привязан',
    '#account-new': 'Профиль создан',
    '#account-conflict': 'Этот вход уже привязан. Профили не объединены.',
    '#account-cancel': 'Вход отменён или устарел. Попробуйте ещё раз.',
  }
  if (Object.hasOwn(result, location.hash)) {
    p.notice = result[location.hash]
    history.replaceState(null, '', location.pathname)
  }
  if (!s) {
    p.signIn = async (code) => {
      const x = await post('web-session', code ? { key: code } : { create: true })
      remember(x.key)
      const current = await read()
      if (!current.session) throw Error('Cookies unavailable')
      location.reload()
    }
  } else {
    const code = sessionStorage.getItem(keyStore) || localStorage.getItem(legacy)
    if (code) {
      const fingerprint = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))
      const id = Array.from(new Uint8Array(fingerprint), (x) => x.toString(16).padStart(2, '0')).join('')
      if (id === s.identity) p.code = code
      else sessionStorage.removeItem(keyStore)
    }
    p.identity = 'site_' + s.identity + (s.state.test ? '_test' : '')
    p.authorized = true
    p.reference = s.identity.slice(0, 8)
    p.linked = s.linked
    p.logout = async () => {
      await post('web-logout')
      if (p.code && p.code === localStorage.getItem(legacy)) localStorage.removeItem(legacy)
      sessionStorage.removeItem(keyStore)
      location.reload()
    }
    p.history = async () => {
      p.purchases = (await post('history')).items
    }
    if (!s.profile && s.revision === 0) {
      const guest =
        readSave(localStorage.getItem('neon_run_v1_cups:browser')) ||
        readSave(localStorage.getItem('neon_run_v1:browser'))
      if (guest)
        p.importGuest = async () => {
          await post('save', { revision: 0, profile: guest })
          location.reload()
        }
    }
  }
  p.providers = info.providers.filter(
    (id) => Object.hasOwn(labels, id) && !s?.linked.includes(id === 'ok' ? 'vk' : id)
  )
  p.openProvider = async (provider) => {
    const { url } = await post('web-start', {
      provider,
      version: info.version,
      mode: s ? 'link' : 'login',
      consent: true,
    })
    if (!['https://id.vk.ru', 'https://oauth.yandex.ru'].includes(new URL(url).origin))
      throw Error('Login unavailable')
    location.assign(url)
  }
  return s
}

export function profilePanel({ sdk: p, actions, run, button }) {
  let body =
    '<strong>' + (p.authorized ? 'Профиль сайта · ' + p.reference : 'Играете как гость') + '</strong>'
  if (p.authorized) {
    if (p.code) {
      actions.reveal = () => {
        const el = document.getElementById('my-code')
        el.hidden = !el.hidden
        el.value = el.hidden ? '' : p.code
        if (!el.hidden) el.select()
      }
      body +=
        button('reveal', 'Личный код сайта', 'blue') +
        '<input id="my-code" aria-label="Личный код" readonly hidden><small>Сохраните код сейчас: он открывает весь профиль. После закрытия вкладки код не показывается. Сессия действует 12 часов.</small>'
    }
    if (!p.code && !p.linked.length)
      body +=
        '<small>Сохраните доступ к профилю: привяжите вход или используйте сохранённый код. До этого новые покупки недоступны.</small>'
    if (p.linked.length) body += '<small>Вход: ' + p.linked.map((x) => labels[x]).join(', ') + '</small>'
    if (p.importGuest && p.revision === 0) {
      actions.copyGuest = () => run(p.importGuest)
      body += button('copyGuest', 'Скопировать прогресс гостя', 'blue')
    }
    actions.logout = () => run(p.logout)
    actions.history = () =>
      run(async () => {
        await p.history()
        return 'Последние заказы сайта'
      })
    body +=
      button('history', 'История покупок', 'blue') +
      '<ul id="purchases"></ul>' +
      button('logout', 'Выйти из профиля', 'blue')
  } else {
    actions.create = () => run(() => p.signIn())
    actions.enter = () =>
      run(async () => {
        const code = document.getElementById('enter-code').value.trim()
        if (!code) return 'Введите код'
        await p.signIn(code)
      })
    body +=
      '<small>Гостевой прогресс останется на устройстве. Играли раньше? Откройте прежний профиль перед привязкой другого входа.</small>' +
      button('create', 'Создать профиль сайта', 'blue') +
      '<input type="password" id="enter-code" autocomplete="off" placeholder="Личный код сайта" aria-label="Личный код сайта">' +
      button('enter', 'Загрузить профиль', 'blue')
  }
  body += '<a href="/shop" target="_blank" rel="noopener noreferrer">О продавце, данных и возвратах</a>'
  if (p.providers.length) {
    body +=
      '<small>Вход действует только на сайте. Прогресс и покупки из социальных сетей не переносятся.</small>' +
      '<label><input id="login-consent" type="checkbox"> Согласен на обработку идентификатора для входа и привязки</label>'
    for (const id of p.providers) {
      actions['oauth-' + id] = () =>
        run(async () => {
          if (!document.getElementById('login-consent').checked) return 'Подтвердите согласие для входа'
          await p.openProvider(id)
        })
      body += button('oauth-' + id, (p.authorized ? 'Привязать ' : 'Войти · ') + labels[id], 'blue')
    }
  }
  return body
}
