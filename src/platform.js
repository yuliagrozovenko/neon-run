import { connectYandexStore } from './market.js'
import { cupSave, fresh, readSave, retainsProgress } from './campaign.js'
import { PRODUCT } from './product.js'
export { PRODUCT }
const key = 'neon_run_v1'
const cupKey = key + '_cups'

function slots(modern, legacy) {
  const active = readSave(modern)
  return {
    data: active ?? readSave(legacy),
    modern: !!active,
    blocked: modern != null && modern !== '' && !active,
  }
}

function cloudSlots(platform, saved) {
  platform.remote = saved.data
  platform.modern = saved.modern
  platform.progressBlocked = saved.blocked
}
function limit(promise, ms = 3500) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('SDK timeout')), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

function basic() {
  return { identity: 'browser', ready() {}, gameplay() {}, premium: false, ad: null, product: null }
}

export async function yandex(window, paid, pause) {
  const sdk = await limit(window.YaGames.init())
  // Язык из окружения SDK выбираем до LoadingAPI.ready и подготовки первой трассы.
  const supported = ['ru']
  const preferred = sdk.environment?.i18n?.lang
  if (window.document) window.document.documentElement.lang = supported.includes(preferred) ? preferred : 'ru'
  const platform = basic()
  platform.identity = 'ya'
  platform.service = 'Яндекс Игры'
  sdk.on?.('game_api_pause', () => pause('sdk', true))
  sdk.on?.('game_api_resume', () => pause('sdk', false))
  platform.ready = () => sdk.features?.LoadingAPI?.ready()
  platform.gameplay = (active) => {
    const api = sdk.features?.GameplayAPI
    if (active) api?.start()
    else api?.stop()
  }
  if (sdk.adv?.showRewardedVideo) {
    platform.ad = () =>
      new Promise((resolve) => {
        let earned = false
        sdk.adv.showRewardedVideo({
          callbacks: {
            onRewarded: () => {
              earned = true
            },
            onClose: () => resolve(earned),
            onError: () => resolve(false),
          },
        })
      })
  }
  let player
  async function cloud() {
    const current = await limit(sdk.getPlayer())
    player = current
    platform.identity = 'ya_' + (player.getUniqueID?.() || 'guest')
    platform.authorized = player.isAuthorized?.() === true
    if (platform.authorized) platform.name = player.getName?.() || ''
    if (!platform.authorized && sdk.auth?.openAuthDialog) {
      platform.login = async () => {
        await sdk.auth.openAuthDialog()
        platform.remote = null
        platform.modern = platform.progressBlocked = false
        platform.awaitingSync = false
        platform.write = null
        platform.product = null
        platform.offers = {}
        platform.premium = platform.golden = platform.effect = false
        platform.reserve = 0
        platform.withdraw = platform.restore = platform.buy = null
        platform.conflict = platform.pending = false
        player = null
        platform.premium = false
        await cloud().catch(() => {
          player = null
          platform.authorized = false
          platform.identity += '_offline'
        })
        if (paid) await store().catch(() => {})
        return platform.authorized
      }
    } else platform.login = null
    const data = await limit(player.getData([key, cupKey]))
    cloudSlots(platform, slots(data[cupKey], data[key]))
    platform.write = (state) => current.setData({ [cupKey]: state }, true)
  }
  async function store() {
    // Одного параметра paid недостаточно: сборщик оставляет код магазина в рекламном архиве.
    if (import.meta.env?.MODE === 'yandex-ads') return
    const payments = await limit(sdk.getPayments({ signed: false }))
    await connectYandexStore(platform, payments, player, cupKey, limit, key)
  }
  await cloud().catch(() => {
    player = null
    platform.authorized = false
    platform.identity += '_offline'
  })
  if (paid) await store().catch(() => {})
  return platform
}

export async function vk(bridge, query, pause) {
  const previous = new Map()
  let active = true,
    hidden = false
  function onEvent({ detail }) {
    if (!active || !detail) return
    const { type, data } = detail
    if ((type === 'VKWebAppUpdateConfig' || type === 'VKWebAppUpdateInsets') && data?.insets) {
      const style = document.documentElement.style
      for (const side of ['top', 'right', 'bottom', 'left']) {
        const n = data.insets[side]
        if (!Number.isFinite(n) || n < 0 || n > 160) continue
        const name = '--inset-' + side
        if (!previous.has(name)) previous.set(name, style.getPropertyValue(name))
        style.setProperty(name, n + 'px')
      }
    }
    if (type === 'VKWebAppViewHide' || type === 'VKWebAppViewRestore') {
      hidden = type === 'VKWebAppViewHide'
      pause('sdk', hidden)
    }
  }
  // Оболочка может прислать размеры или скрыть игру до ответа на Init.
  bridge.subscribe(onEvent)
  try {
    return await startVk(bridge, query)
  } catch (error) {
    // При переходе к локальному режиму запоздалые события уже не должны менять игру.
    active = false
    bridge.unsubscribe(onEvent)
    for (const [name, value] of previous) document.documentElement.style.setProperty(name, value)
    if (hidden) pause('sdk', false)
    throw error
  }
}

async function startVk(bridge, query) {
  const platform = basic()
  await limit(bridge.send('VKWebAppInit'))
  const okBuild = import.meta.env?.MODE === 'ok' || import.meta.env?.MODE === 'ok-paid'
  const signedBuild = okBuild || import.meta.env?.MODE === 'vk-paid'
  let launch = {}
  const complete = (q) =>
    [
      'vk_app_id',
      'vk_user_id',
      'vk_ts',
      'sign',
      ...(okBuild ? ['vk_client', 'vk_ok_app_id', 'vk_ok_user_id'] : []),
    ].every((k) => !!q.get(k))
  if (!query.get('vk_user_id') || (signedBuild && !complete(query))) {
    try {
      launch = await limit(bridge.send('VKWebAppGetLaunchParams'), 1500)
    } catch {
      /* older clients */
    }
    // Не соединяем поля разных подписанных запусков.
    if (signedBuild) query = new URLSearchParams(launch || {})
    else if (launch?.sign && !query.get('sign')) query = new URLSearchParams(launch)
  }
  launch ||= {}
  const client = query.get('vk_client') || launch.vk_client || 'vk'
  const uid = String(query.get('vk_user_id') || launch.vk_user_id || '')
  const ok =
    client.startsWith('ok') || (query.get('vk_platform') || launch.vk_platform || '').startsWith('ok')
  if (signedBuild && (okBuild !== ok || !complete(query) || (ok && client !== 'ok'))) {
    platform.identity = (okBuild ? 'ok' : 'vk') + '_offline'
    platform.service = 'Локальный режим · нет подтверждения'
    return platform
  }
  platform.service = ok ? 'Одноклассники' : 'ВКонтакте'
  platform.authorized = /^[1-9]\d*$/.test(uid)
  platform.identity = (ok ? 'ok_' : 'vk_') + (platform.authorized ? uid : 'guest')
  // Opening the mini app already supplies a platform session. Reading the
  // display name is optional, never used to verify payments or saved progress.
  platform.profile = async () => {
    const info = await limit(bridge.send('VKWebAppGetUserInfo'))
    if (!info?.first_name) return false
    platform.name = info.first_name
    platform.authorized = true
    return true
  }
  async function cloud() {
    const { keys } = await limit(bridge.send('VKWebAppStorageGet', { keys: [key, cupKey] }))
    const value = (name) => keys.find((k) => k.key === name)?.value
    cloudSlots(platform, slots(value(cupKey), value(key)))
    platform.write = (state) =>
      bridge.send('VKWebAppStorageSet', { key: cupKey, value: JSON.stringify(state) })
  }
  async function ads() {
    const args = { ad_format: 'reward' }
    if (!(await limit(bridge.send('VKWebAppCheckNativeAds', args)))?.result) return
    platform.ad = async () => (await bridge.send('VKWebAppShowNativeAds', args))?.result === true
  }
  await Promise.allSettled([okBuild ? null : cloud(), ads()])
  if (signedBuild) {
    const { host } = await import('./host.js')
    // A failed signed session must not overwrite the platform or another environment.
    platform.write = null
    try {
      await host(platform, bridge, query, readSave)
    } catch {
      platform.identity += '_offline'
      platform.remote = null
      platform.profile = null
      platform.authorized = false
      platform.service = 'Локальный режим · нет подтверждения'
    }
  }
  return platform
}

export async function connect(pause) {
  if (import.meta.env.MODE === 'site') {
    if (
      window.top !== window.self ||
      [...new URLSearchParams(location.search).keys()].some((k) => k.startsWith('vk_') || k === 'sign')
    )
      return { ...basic(), identity: 'site_isolated' }
    const p = basic()
    const { host } = await import('./host.js')
    try {
      await host(p, null, null, readSave)
    } catch {
      return { ...basic(), service: 'Сайт · нет связи' }
    }
    return p
  }
  try {
    if (
      import.meta.env.MODE === 'yandex' ||
      import.meta.env.MODE === 'yandex-ads' ||
      import.meta.env.MODE === 'yandex-restore'
    ) {
      return await yandex(window, import.meta.env.MODE !== 'yandex-ads', pause)
    }
    if (
      import.meta.env.MODE === 'vk' ||
      import.meta.env.MODE === 'vk-paid' ||
      import.meta.env.MODE === 'ok' ||
      import.meta.env.MODE === 'ok-paid'
    ) {
      const { default: bridge } = await import('./vk-bridge.js')
      return await vk(bridge, new URLSearchParams(location.search), pause)
    }
  } catch (e) {
    console.warn('Игра запущена локально. Платформа недоступна.', e)
  }
  const local = basic()
  if (
    ['vk', 'vk-paid', 'ok', 'ok-paid', 'yandex', 'yandex-ads', 'yandex-restore'].includes(
      import.meta.env.MODE
    )
  )
    local.identity = import.meta.env.MODE + '_offline'
  return local
}

// Writes are serialized. While one is in flight, only retain the latest state.
export function storage(platform) {
  const suffix = ':' + platform.identity
  const localKey = key + suffix
  const cupLocalKey = cupKey + suffix
  let local = null,
    modern = false,
    forceRemote = false
  const flag = localKey + ':reread'
  platform.reread = () => {
    try {
      localStorage.setItem(flag, '1')
    } catch {}
  }
  try {
    const saved = slots(localStorage.getItem(cupLocalKey), localStorage.getItem(localKey))
    local = saved.data
    modern = saved.modern
    if (saved.blocked) platform.progressBlocked = true
    if (localStorage.getItem(flag)) {
      // При неясном результате синхронизации не удаляем ни одну локальную копию.
      // Перечитать профиль можно только из подтверждённого актуального слота.
      forceRemote = !!(
        platform.write &&
        platform.remote &&
        (platform.server || platform.modern) &&
        !platform.progressBlocked &&
        retainsProgress(platform.remote, local)
      )
      if (!forceRemote) platform.awaitingSync = true
    }
  } catch {
    /* private browsing */
  }
  if (platform.progressBlocked || platform.awaitingSync) platform.conflict = true
  let state = platform.remote || local || fresh()
  if (local && platform.remote) {
    const remoteModern = !!platform.modern
    const useLocal =
      !platform.server && modern !== remoteModern ? modern : local.updated >= platform.remote.updated
    if (useLocal) state = local
  }
  if (platform.server && platform.remote && local && platform.revision !== local.serverRevision) local = null
  if (platform.server && platform.remote) {
    // Retain a newer offline snapshot only if its base revision still matches.
    if (!local || platform.revision !== local.serverRevision) state = structuredClone(platform.remote)
  }
  if (forceRemote) state = structuredClone(platform.remote)
  const write = platform.write
  let inFlight = Promise.resolve()
  const cache = () => {
    try {
      localStorage.setItem(
        cupLocalKey,
        JSON.stringify(platform.server ? { ...state, serverRevision: platform.revision } : state)
      )
      return true
    } catch {
      return false
    }
  }
  if (forceRemote && cache()) {
    try {
      localStorage.removeItem(flag)
    } catch {}
  }
  let timer,
    pending,
    writing = false,
    retries = 0,
    disposed = false
  async function flush() {
    if (disposed || writing || !pending || platform.conflict || platform.uncertain) return
    writing = true
    clearTimeout(timer)
    const next = pending
    pending = null
    try {
      inFlight = Promise.resolve(write(next))
      await inFlight
      if (platform.server && !disposed) cache()
      retries = 0
    } catch {
      // A newer snapshot supersedes this one. Stop retrying an offline service after two retries.
      if (!pending) {
        pending = next
        retries++
      }
    } finally {
      writing = false
      if (pending && !disposed && retries <= 2) schedule()
    }
  }
  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(flush, 1700 * 2 ** retries)
  }
  function persist(immediate = false) {
    if (disposed || platform.conflict || platform.uncertain) return
    // Маркер сохраняется при повторе ранней трассы до первой звезды в новом кубке.
    if (cupSave(state)) state.cups = true
    state.updated = Math.max(state.updated + 1, Date.now())
    cache()
    if (!write || platform.conflict) return
    pending = structuredClone(state)
    retries = 0
    if (immediate) flush()
    else schedule()
  }
  if (platform.withdraw) {
    platform.transfer = async () => {
      await inFlight.catch(() => {})
      if (pending) await flush()
      if (disposed || pending || writing || platform.conflict) return false
      const ok = await platform.withdraw(state)
      if (ok) cache()
      return ok
    }
  }
  window.addEventListener('pagehide', flush)
  const visibility = () => {
    if (document.hidden) flush()
  }
  document.addEventListener('visibilitychange', visibility)
  function dispose() {
    disposed = true
    clearTimeout(timer)
    window.removeEventListener('pagehide', flush)
    document.removeEventListener('visibilitychange', visibility)
  }
  return { state, persist, dispose, existing: !!(local || platform.remote) }
}
