import { fresh, readSave } from './campaign.js'
import { PRODUCT } from './product.js'
export { PRODUCT }
const key = 'neon_run_v1'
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
  async function cloud() {
    const player = await limit(sdk.getPlayer())
    platform.identity = 'ya_' + (player.getUniqueID?.() || 'guest')
    platform.authorized = player.isAuthorized?.() === true
    if (platform.authorized) platform.name = player.getName?.() || ''
    if (!platform.authorized && sdk.auth?.openAuthDialog) {
      platform.login = async () => {
        await sdk.auth.openAuthDialog()
        platform.remote = null
        platform.write = null
        platform.product = null
        platform.premium = false
        await Promise.allSettled([cloud(), ...(paid ? [store()] : [])])
        return platform.authorized
      }
    } else platform.login = null
    const data = await limit(player.getData([key]))
    platform.remote = readSave(data[key])
    platform.write = (state) => player.setData({ [key]: state }, true)
  }
  async function store() {
    const payments = await limit(sdk.getPayments({ signed: false }))
    const purchases = await limit(payments.getPurchases())
    platform.premium = purchases.some((p) => p.productID === PRODUCT)
    if (platform.premium) return
    const catalog = await limit(payments.getCatalog())
    platform.product = catalog.find((p) => p.id === PRODUCT) || null
    if (platform.product)
      platform.buy = async () => {
        const result = await payments.purchase({ id: PRODUCT })
        if (result?.productID !== PRODUCT) return false
        platform.premium = true
        return true
      }
  }
  await Promise.allSettled([cloud(), ...(paid ? [store()] : [])])
  return platform
}

export async function vk(bridge, query, pause) {
  const platform = basic()
  await limit(bridge.send('VKWebAppInit'))
  let launch = {}
  if (!query.get('vk_user_id')) {
    try {
      launch = await limit(bridge.send('VKWebAppGetLaunchParams'), 1500)
    } catch {
      /* older clients */
    }
  }
  const client = query.get('vk_client') || launch.vk_client || 'vk'
  const uid = String(query.get('vk_user_id') || launch.vk_user_id || '')
  const ok =
    client.startsWith('ok') || (query.get('vk_platform') || launch.vk_platform || '').startsWith('ok')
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
  bridge.subscribe(({ detail }) => {
    if (detail.type === 'VKWebAppViewHide') pause('sdk', true)
    if (detail.type === 'VKWebAppViewRestore') pause('sdk', false)
  })
  async function cloud() {
    const { keys } = await limit(bridge.send('VKWebAppStorageGet', { keys: [key] }))
    platform.remote = readSave(keys.find((k) => k.key === key)?.value)
    platform.write = (state) => bridge.send('VKWebAppStorageSet', { key, value: JSON.stringify(state) })
  }
  async function ads() {
    const args = { ad_format: 'reward' }
    if (!(await limit(bridge.send('VKWebAppCheckNativeAds', args)))?.result) return
    platform.ad = async () => (await bridge.send('VKWebAppShowNativeAds', args))?.result === true
  }
  const tasks = [cloud(), ads()]
  if (!ok && import.meta.env?.MODE === 'vk-paid') {
    const { connectOrders } = await import('./vk-store.js')
    tasks.push(limit(connectOrders(platform, bridge, query, PRODUCT), 5000))
  }
  await Promise.allSettled(tasks)
  return platform
}

export async function connect(pause) {
  try {
    if (['yandex', 'yandex-ads'].includes(import.meta.env.MODE)) {
      return await yandex(window, import.meta.env.MODE === 'yandex', pause)
    }
    if (['vk', 'vk-paid'].includes(import.meta.env.MODE)) {
      const { default: bridge } = await import('@vkontakte/vk-bridge')
      return await vk(bridge, new URLSearchParams(location.search), pause)
    }
  } catch (e) {
    console.warn('Игра запущена локально. Платформа недоступна.', e)
  }
  return basic()
}

// Writes are serialized. While one is in flight, only retain the latest state.
export function storage(platform) {
  const localKey = key + ':' + platform.identity
  let local = null
  try {
    local = readSave(localStorage.getItem(localKey))
  } catch {
    /* private browsing */
  }
  const state =
    local && (!platform.remote || local.updated >= platform.remote.updated)
      ? local
      : platform.remote || fresh()
  const write = platform.write
  let timer,
    pending,
    writing = false,
    retries = 0,
    disposed = false
  async function flush() {
    if (disposed || writing || !pending) return
    writing = true
    clearTimeout(timer)
    const next = pending
    pending = null
    try {
      await write(next)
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
    if (disposed) return
    state.updated = Math.max(state.updated + 1, Date.now())
    try {
      localStorage.setItem(localKey, JSON.stringify(state))
    } catch {
      /* remote may work */
    }
    if (!write) return
    pending = structuredClone(state)
    retries = 0
    if (immediate) flush()
    else schedule()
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
