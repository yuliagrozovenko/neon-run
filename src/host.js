import { BALANCE, PRODUCT, catalog, ids } from './product.js'
import { applyStore, lockMarket } from './market.js'

export async function request(route, data = {}, token, stamp) {
  const headers = { 'content-type': 'application/json' }
  if (stamp) headers['x-neon-session'] = stamp
  if (token) headers.authorization = 'Bearer ' + token
  const response = await fetch('/api/game/' + route, {
    method: 'POST',
    headers,
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(6000),
    redirect: 'error',
  })
  if (!response.ok) throw Object.assign(Error('Service unavailable'), { status: response.status })
  return response.json()
}
function bounded(promise, ms) {
  let timer
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms)
    }),
  ]).finally(() => clearTimeout(timer))
}
export async function host(p, bridge, params, readSave) {
  // Явные режимы исключают чужую оплату из сборки. Вне Vite режим определяет тестовый Bridge.
  const web = import.meta.env?.MODE === 'site' || (import.meta.env?.MODE === undefined && !bridge)
  const signed =
    params && new URLSearchParams([...params].filter(([k]) => k === 'sign' || k.startsWith('vk_')))
  let session
  if (web) {
    const { account, profilePanel } = await import('./site-account.js')
    session = await account(p, request)
    p.profilePanel = profilePanel
    if (!session) return
  } else {
    if (!signed.has('sign')) return
    session = await request('session', { launch: signed.toString() })
  }
  const { token, state } = session
  let revision = session.revision
  const canOrder = web
    ? !!(p.linked?.length || p.code)
    : import.meta.env?.MODE !== 'ok' &&
      (await bounded(
        Promise.resolve()
          .then(() => bridge.supportsAsync('VKWebAppShowOrderBox'))
          .catch(() => false),
        1500
      )) === true
  const api = (method, data) => request(method, data, token, session.stamp)
  const data = readSave(session.profile)
  if (session.profile && !data) throw Error('Unrecognized save')
  if (!web) {
    const ok = signed.get('vk_client') === 'ok'
    if (state.network !== (ok ? 'ok' : 'vk')) throw Error('Unexpected network')
    p.identity +=
      '_' +
      signed.get('vk_app_id') +
      (ok ? '_' + signed.get('vk_ok_app_id') + '_' + signed.get('vk_ok_user_id') : '') +
      (state.test ? '_test' : '')
  }
  if (data || web || state.test || state.network === 'ok') {
    p.remote = data
    // Собственный профиль (или отдельная тестовая среда) заменяет SDK-снимок, а не дополняет его.
    p.progressBlocked = false
  }
  p.server = true
  p.revision = revision
  p.write = async (profile) => {
    if (p.conflict) return
    try {
      const r = await api('save', { revision, profile })
      p.importGuest = null
      p.revision = revision = r.revision
    } catch (e) {
      if ([409, 401].includes(e.status)) p.conflict = true
      throw e
    }
  }
  function update(s) {
    p.reserve = s.reserve
    p.test = s.test
    p.pending = s.pending
    if (web) p.purchases = null
    else {
      const queued = ids.filter((id) => !catalog[id].amount && s.awaiting?.includes(id))
      p.awaitingPermanent = queued.length > 0
      p.profilePanel = () =>
        queued
          .map(
            (id) =>
              '<small role="status">«' +
              catalog[id].name +
              '»: ждём подтверждения площадки. Не оплачивайте повторно. Нажмите «Восстановить покупки»; если статус не меняется, обратитесь в поддержку площадки и укажите товар и время покупки.</small>'
          )
          .join('')
    }
    const unit = web ? '₽' : s.network === 'ok' ? 'ОК' : null
    const offers = ids
      .filter((id) => canOrder && s.prices[id])
      .map((id) => {
        const value = s.prices[id]
        const currency =
          unit || { one: 'голос', few: 'голоса', many: 'голосов' }[new Intl.PluralRules('ru').select(value)]
        return { id, value, price: value + ' ' + currency }
      })
    applyStore(p, s.owned, offers)
    return s.paid
  }
  update(state)
  p.restore = async () => {
    update(await api('state'))
    return !p.pending && !p.awaitingPermanent
  }
  p.buy = async (id = PRODUCT, details = {}) => {
    const offer = p.offers[id]
    if (!offer || p.pending) return false
    let sale
    try {
      sale = await api('checkout', { ...details, sku: id, price: offer.value })
    } catch (e) {
      update(await api('state'))
      if (e.status === 409) p.changed = true
      return false
    }
    if (web) {
      const f = document.createElement('form')
      f.method = 'POST'
      f.action = 'https://auth.robokassa.ru/Merchant/Index.aspx'
      for (const [name, value] of Object.entries(sale.form)) {
        const input = document.createElement('input')
        input.type = 'hidden'
        input.name = name
        input.value = value
        f.append(input)
      }
      document.body.append(f)
      f.submit()
      return false
    }
    if (import.meta.env?.MODE === 'ok') return false
    let receipt
    try {
      receipt = await bounded(bridge.send('VKWebAppShowOrderBox', { type: 'item', item: sale.item }), 120000)
    } catch {}
    p.pending = true
    for (const delay of [0, 500, 1100, 1800]) {
      if (delay) await new Promise((r) => setTimeout(r, delay))
      if (update(await api('state', { item: sale.item }))) return true
      if (receipt?.status !== 'success') break
    }
    return false
  }
  let prior
  p.withdraw = async (profile) => {
    if (p.reserve < 100) return false
    // После потери ответа повторяем ту же операцию и её снимок, а не только SKU:
    // сервер мог уже перевести резерв, хотя клиент ответа не получил.
    const body = prior ?? { request: crypto.randomUUID(), revision, profile: structuredClone(profile) }
    try {
      const r = await api('withdraw', body)
      p.revision = revision = r.revision
      profile[BALANCE] = r.profile[BALANCE]
      update(r.state)
      p.uncertain = false
      prior = null
      return true
    } catch (e) {
      if ([409, 401].includes(e.status)) p.conflict = true
      p.uncertain = true
      prior = body
      throw e
    }
  }
  lockMarket(p)
}
