import './boutique.css'
import { PRODUCT, EFFECT, UNIT, catalog, ids } from './product.js'
export function boutique({ sdk: p, save, actions, button, run, redraw, store }) {
  const buy = (id) =>
    run(async () => {
      let details = {}
      if (p.web) {
        const mail = document.getElementById('receipt-mail')
        if (!mail?.checkValidity() || !document.getElementById('receipt-consent')?.checked)
          return 'Укажите почту для чека и подтвердите отправку'
        details = { email: mail.value, consent: true }
      }
      p.changed = false
      const ok = await p.buy(id, details)
      if (!ok)
        return p.changed
          ? 'Цена изменилась. Проверьте предложение заново.'
          : p.pending
            ? 'Ожидаем подтверждение. Нажмите «Восстановить покупки».'
            : 'Покупка не завершена'
      if (id === PRODUCT && 'skin' in save) save.skin = 4
      if (id === EFFECT) save.hideEffect = false
      store(true)
      return catalog[id].amount
        ? 'Запас пополнен. Переведите валюту в игру.'
        : 'Получено · ' + catalog[id].name
    })
  const primary = () => buy(PRODUCT)
  let body = ''
  if (p.web) {
    if (p.code) {
      actions.reveal = () => {
        const el = document.getElementById('my-code')
        el.hidden = !el.hidden
        el.value = el.hidden ? '' : p.code
        if (!el.hidden) el.select()
      }
      actions.logout = p.logout
      body +=
        button('reveal', 'Личный код сайта', 'blue') +
        '<input id="my-code" aria-label="Личный код" readonly hidden><small>Код открывает доступ ко всему профилю. Сохраните его перед выходом и никому не сообщайте.</small>' +
        button('logout', 'Выйти из профиля', 'blue')
    } else {
      actions.create = () =>
        run(async () => {
          await p.signIn()
          return 'Профиль создан'
        })
      actions.enter = () =>
        run(async () => {
          const code = document.getElementById('enter-code').value.trim()
          if (!code) return 'Введите код'
          await p.signIn(code)
          return 'Профиль загружен'
        })
      body +=
        '<small>Отдельный профиль сайта для покупок и синхронизации между устройствами. Гостевой прогресс останется на устройстве.</small>' +
        button('create', 'Создать профиль сайта', 'blue') +
        '<input type="password" id="enter-code" autocomplete="off" placeholder="Личный код сайта" aria-label="Личный код сайта">' +
        button('enter', 'Загрузить профиль', 'blue')
    }
  }
  if (p.test) body += '<strong>Тестовый магазин</strong>'
  if (Object.keys(p.offers || {}).length) body += '<small>Все уровни можно пройти без покупок.</small>'
  if (p.web && Object.keys(p.offers || {}).length)
    body +=
      '<label>Эл. почта для чека<input id="receipt-mail" type="email" required maxlength="254"></label><label><input id="receipt-consent" type="checkbox"> Разрешаю передать почту Робокассе для чека</label>'
  if (p.effect || p.offers?.[EFFECT]) {
    const effect = catalog[EFFECT]
    body +=
      '<section class="signature"><svg viewBox="0 0 96 76" aria-hidden="true"><path d="M8 50L14 34L25 29L33 17H65L76 30L85 34L90 50V60H73V53H24V60H8Z M27 30H73M20 40L30 43M67 43L78 40M41 46H57"/><path d="M82 4V20M74 12H90M6 22V31M2 26H11"/></svg><div><strong>' +
      effect.name +
      '</strong><small>' +
      effect.description +
      ' · навсегда</small></div></section>'
    actions.effect = p.effect
      ? () => {
          save.hideEffect = !save.hideEffect
          store()
          redraw()
        }
      : () => buy(EFFECT)
    body += button(
      'effect',
      p.effect
        ? save.hideEffect
          ? 'Включить эффект'
          : 'Выключить эффект'
        : 'Получить · <span data-cost="' + EFFECT + '"></span>',
      'violet'
    )
  }
  const packs = ids.filter((id) => catalog[id].amount && p.offers?.[id])
  if (packs.length || p.reserve) {
    body += '<strong>Запас · ' + (p.reserve || 0) + ' ' + UNIT + '</strong>'
    if (p.reserve >= 100 && !p.conflict && (!p.pending || p.server || p.reserveVerified)) {
      actions.transfer = () =>
        run(async () =>
          (await p.transfer()) ? 'В игре +100 ' + UNIT : 'Перевод недоступен. Проверьте синхронизацию.'
        )
      body += button('transfer', 'Перевести 100 в игру', 'blue')
    } else if (p.reserve < 0)
      body += '<small>Возврат затронул потраченный запас. Обратитесь в поддержку.</small>'
    if (packs.length && p.reserve >= 0) {
      body += '<small>Разовые наборы. Перевод из запаса в игру по 100.</small><div class="packs">'
      for (const id of packs) {
        actions[id] = () => buy(id)
        body += button(id, '+' + catalog[id].amount + '<span data-cost="' + id + '"></span>', 'blue')
      }
      body += '</div>'
    }
  }
  if (p.restore) {
    actions.restore = () =>
      run(async () =>
        (await p.restore()) ? 'Покупки проверены' : 'Проверка не завершена. Попробуйте позже.'
      )
    body += button('restore', 'Восстановить покупки', 'blue')
  }
  if (p.login && p.restore) body += '<small>Для покупок войдите с Яндекс ID через меню.</small>'
  if (p.pending) {
    if (p.orderStatus === 'credited') body += '<small>Валюта зачислена. Ждём подтверждения площадки.</small>'
    body +=
      '<small role="status">Проверка не завершена. Нажмите «Восстановить покупки» перед новой оплатой.</small>'
    if (p.orderStatus)
      body += '<small>Если статус не меняется, обратитесь в поддержку площадки. Играть можно дальше.</small>'
  }
  if (p.conflict) body += '<small>Сеанс устарел. Перезапустите игру, чтобы получить облачную версию.</small>'
  function fill() {
    for (const node of document.querySelectorAll('[data-cost], #price')) {
      const entry = p.offers?.[node.dataset.cost || PRODUCT]
      if (!entry) continue
      node.textContent = entry.price
      try {
        const icon = entry.getPriceCurrencyImage?.('small')
        if (icon) {
          const img = new Image()
          img.alt = ''
          img.src = icon
          node.append(img)
        }
      } catch {
        // Текст цены с валютой доступен и без иконки SDK.
      }
      if (p.pending || p.conflict) node.closest('button').disabled = true
    }
  }
  return { html: body ? '<div class="boutique">' + body + '</div>' : '', fill, primary }
}
