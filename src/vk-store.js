// Only bundled for a separately configured VK deployment on the API's origin.
export async function connectOrders(platform, bridge, query, product) {
  if (!query.has('sign') || (query.has('vk_client') && query.get('vk_client') !== 'vk')) return
  const body = new URLSearchParams([...query].filter(([k]) => k === 'sign' || k.startsWith('vk_')))
  async function check() {
    const res = await fetch('/api/vk/entitlement', {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(3500),
    })
    if (!res.ok) throw new Error('Order service unavailable')
    const state = await res.json()
    platform.premium = state.owned === true
    return state
  }
  const state = await check()
  if (platform.premium || !Number.isInteger(state.price) || state.price < 1) return
  if (!(await bridge.supportsAsync('VKWebAppShowOrderBox'))) return
  const unit = new Intl.PluralRules('ru').select(state.price)
  platform.product = { price: state.price + ' ' + { one: 'голос', few: 'голоса', many: 'голосов' }[unit] }
  platform.buy = async () => {
    if ((await check()).owned) return true
    const result = await bridge.send('VKWebAppShowOrderBox', { type: 'item', item: product })
    if (result?.status !== 'success') return false
    for (let i = 0; i < 4; i++) {
      if ((await check()).owned) return true
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    platform.product = null
    return false
  }
}
