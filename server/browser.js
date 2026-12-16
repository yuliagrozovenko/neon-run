import { createHash, randomBytes } from 'node:crypto'
import { check, digest, parseFields, random, matches } from './service.js'

const name = '__Host-neon-session',
  flow = '__Host-neon-oauth'
const header = (id, value, lifetime) =>
  id + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + lifetime
function cookie(req, id) {
  const prefix = id + '='
  const parts = (req.headers.cookie || '')
    .split(';')
    .map((v) => v.trim())
    .filter((v) => v.startsWith(prefix))
  check(parts.length <= 1, 403)
  const value = parts[0]?.slice(prefix.length)
  return /^[a-zA-Z0-9_-]{32}$/.test(value || '') ? value : null
}
const stamp = (token) => digest('neon:session:' + token)
export function webAccess(env, service, { clock = Date.now, providerFetch = fetch } = {}) {
  const origin = env.WEB_ORIGIN
  if (origin) check(new URL(origin).origin === origin && origin.startsWith('https://'))
  const enabled = env.WEB_ENABLE === '1' && origin
  const providers = new Map()
  if (env.WEB_PUBLIC_LOGIN === 'yes') {
    check(enabled && ['WEB_CONSENT_VERSION', 'WEB_SUPPORT', 'WEB_PRIVACY'].every((key) => env[key]?.trim()))
    if (env.WEB_YANDEX_CLIENT) {
      check(/^[A-Za-z0-9_-]{6,128}$/.test(env.WEB_YANDEX_CLIENT))
      providers.set('yandex', env.WEB_YANDEX_CLIENT)
    }
    if (env.WEB_VK_CLIENT) {
      check(/^[1-9]\d{0,16}$/.test(env.WEB_VK_CLIENT))
      providers.set('vk', env.WEB_VK_CLIENT)
      if (env.WEB_OK_LOGIN === 'yes') providers.set('ok', env.WEB_VK_CLIENT)
    }
    check(providers.size)
  }
  // Одноразовая заявка живёт только в памяти сервера. Не записываем code, секрет PKCE
  // и токен провайдера в SQLite; перезапуск означает «начните вход заново».
  const flows = new Map()
  const options = { providers: [...providers.keys()], version: env.WEB_CONSENT_VERSION || null }
  function start(body, token) {
    const { provider, mode, consent, version } = body
    check(providers.has(provider) && consent === true && version === options.version, 403)
    check(mode === (token ? 'link' : 'login'), 409)
    for (const [k, v] of flows) if (v.end <= clock()) flows.delete(k)
    check(flows.size < 512, 429)
    const client = providers.get(provider)
    const issuer = provider === 'yandex' ? 'yandex' : 'vk'
    const verifier = randomBytes(48).toString('base64url')
    const state = random(),
      browser = random(),
      redirect = origin + '/api/web/oauth/' + issuer
    const url = new URL(issuer === 'vk' ? 'https://id.vk.ru/authorize' : 'https://oauth.yandex.ru/authorize')
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: client,
      redirect_uri: redirect,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })
    if (provider === 'ok') url.searchParams.set('provider', 'ok_ru')
    flows.set(state, {
      end: clock() + 600000,
      browser,
      client,
      issuer,
      verifier,
      redirect,
      tokenHash: digest(token || ''),
    })
    return { browser, url: url.toString() }
  }
  async function json(url, init) {
    const r = await providerFetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(6000) })
    check(r.ok, 502)
    const value = await r.json()
    check(value && !value.error, 502)
    return value
  }
  async function finish(issuer, params, browser, token) {
    const { state, code, device_id } = params
    const f = flows.get(state)
    check(f && matches(browser, f.browser) && issuer === f.issuer, 403)
    flows.delete(state)
    check(f.end > clock() && f.tokenHash === digest(token || '') && code && !params.error, 403)
    const fields = { grant_type: 'authorization_code', client_id: f.client, code_verifier: f.verifier }
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' }
    let user
    if (issuer === 'yandex') {
      const auth = await json('https://oauth.yandex.ru/token', {
        method: 'POST',
        headers,
        body: new URLSearchParams({ ...fields, code }),
      })
      check(typeof auth.access_token === 'string' && auth.access_token, 502)
      const info = await json('https://login.yandex.ru/info?format=json', {
        headers: { authorization: 'OAuth ' + auth.access_token },
      })
      check(info.client_id === f.client, 403)
      user = info.id
    } else {
      check(device_id && device_id.length <= 2048)
      const auth = await json('https://id.vk.ru/oauth2/auth', {
        method: 'POST',
        headers,
        body: new URLSearchParams({ ...fields, redirect_uri: f.redirect, device_id, state, code }),
      })
      check(auth.access_token && auth.state === state, 403)
      user = auth.user_id
    }
    check(
      (typeof user === 'string' || Number.isSafeInteger(user)) && /^[1-9]\d{0,19}$/.test(String(user)),
      403
    )
    return {
      issuer,
      subject: digest(JSON.stringify([issuer, f.client, String(user)])),
      consent: options.version,
    }
  }
  function user(req, res) {
    const token = cookie(req, name)
    if (!token) return {}
    try {
      return { token, user: service.api('web-current', {}, token) }
    } catch (error) {
      if (error.status !== 401) throw error
      res.setHeader('Set-Cookie', header(name, '', 0))
      return {}
    }
  }
  async function callback(req, res, route, query) {
    check(enabled && req.method === 'GET' && req.headers.host === new URL(origin).host, 403)
    let result = 'cancel'
    const cookies = [header(flow, '', 0)]
    try {
      const browser = cookie(req, flow),
        token = cookie(req, name)
      const id = await finish(route.split('/').pop(), parseFields(query), browser, token)
      const login = service.acceptLogin(id, token)
      if (login.token) cookies.push(header(name, login.token, 43200))
      result = login.linked ? 'linked' : login.created ? 'new' : 'login'
    } catch (e) {
      if (e.status === 409) result = 'conflict'
    }
    res.setHeader('Set-Cookie', cookies)
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.writeHead(303, { Location: '/#account-' + result })
    res.end()
  }
  function api(req, res, op, body) {
    check(enabled && req.headers.origin === origin && req.headers.host === new URL(origin).host, 403)
    check(!req.headers.authorization, 403)
    const { user: session, token } = user(req, res)
    if (op === 'web-current')
      return { ...options, session: token ? { ...session, stamp: stamp(token) } : null }
    if (token) check(req.headers['x-neon-session'] === stamp(token), 409)
    else check(!req.headers['x-neon-session'], 401)
    if (op === 'web-start') {
      const { browser, url } = start(body, token)
      res.setHeader('Set-Cookie', header(flow, browser, 600))
      return { url }
    }
    if (op === 'web-session') {
      check(!token, 409)
      const issue = service.api(op, body)
      res.setHeader('Set-Cookie', header(name, issue.token, 43200))
      return { key: issue.key, created: body.create === true }
    }
    check(token && ['state', 'save', 'checkout', 'web-logout', 'history'].includes(op), 401)
    const result = service.api(op, body, token)
    if (op === 'web-logout') res.setHeader('Set-Cookie', header(name, '', 0))
    return result
  }
  return { api, callback }
}
