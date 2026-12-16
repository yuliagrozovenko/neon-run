import { PRODUCT, EFFECT, catalog, ids } from './product.js'
import './boutique.css'

// Оба приложения локальны. Только .demo умеет симулировать выдачу;
// его учёт никогда не становится правами магазина или аккаунта сайта.
export function setupDemo(sdk, save) {
  const demo = save.androidDemo
  const reserve =
    Number.isSafeInteger(demo?.reserve) && demo.reserve >= 0 && demo.reserve <= 999999 ? demo.reserve : 0
  save.androidDemo = { reserve, paint: demo?.paint === true, effect: demo?.effect === true }
  sdk.premium = save.androidDemo.paint
  sdk.effect = save.androidDemo.effect
  sdk.product = true
}

export function boutique({ sdk, save, actions, button, store, redraw }) {
  if (import.meta.env.MODE !== 'rustore-demo' || !sdk.test) return { html: '', fill() {} }
  const wallet = save.androidDemo
  const confirm = (id) => {
    const modal = document.getElementById('modal')
    const name = id === 'reward' ? 'Демо-бонус · 40 кредитов' : catalog[id].name
    const box = document.createElement('section')
    box.className = 'boutique'
    box.innerHTML =
      '<strong>' +
      name +
      '</strong><p>Демонстрация на этом устройстве. Деньги не списываются, реклама не загружается.</p><button class="primary">Получить без списания</button><button data-confirm>Отмена</button>'
    modal.replaceChildren(box)
    const [yes, no] = box.querySelectorAll('button')
    no.onclick = redraw
    yes.onclick = () => {
      if (!box.isConnected) return
      if (id === PRODUCT) {
        wallet.paint = sdk.premium = true
        save.skin = 4
      } else if (id === EFFECT) {
        wallet.effect = sdk.effect = true
        save.hideEffect = false
      } else if (id === 'reward') save.credits += 40
      else if (wallet.reserve + catalog[id].amount <= 999999) wallet.reserve += catalog[id].amount
      store(true)
      redraw()
    }
    no.focus()
  }
  let body =
    '<strong>Тестовый гараж · без списаний</strong><small>Только на этом устройстве. Данные не переносятся в обычную игру.</small>'
  for (const id of ids) {
    if (id === PRODUCT) continue
    if (id === EFFECT && sdk.effect) {
      actions[id] = () => {
        save.hideEffect = !save.hideEffect
        store(true)
        redraw()
      }
      body += button(id, (save.hideEffect ? 'Включить' : 'Выключить') + ' сияние')
    } else if (!catalog[id].amount || wallet.reserve + catalog[id].amount <= 999999) {
      actions[id] = () => confirm(id)
      body += button(id, catalog[id].name + ' · демо')
    }
  }
  body += '<small>Запас: ' + wallet.reserve + ' кр.</small>'
  if (wallet.reserve >= 100) {
    actions.transfer = () => {
      if (wallet.reserve < 100) return
      wallet.reserve -= 100
      save.credits += 100
      store(true)
      redraw()
    }
    body += button('transfer', 'Перевести 100 в игру')
  }
  body += button('reward', 'Проверить демо-бонус · 40 кр.')
  actions.reward = () => confirm('reward')
  return {
    html: '<div class="boutique">' + body + '</div>',
    primary: () => confirm(PRODUCT),
    fill: () => {
      const cost = document.getElementById('price')
      if (cost) cost.textContent = 'Демо'
    },
  }
}
