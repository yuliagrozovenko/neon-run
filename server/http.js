import { createServer } from 'node:http'
import { check, parseFields, Failure, createService } from './service.js'
import { site } from './web.js'
import { createOrders } from './orders.js'

export function application(env, options = {}) {
  const legacy =
    env.VK_LEGACY === '1'
      ? createOrders({
          appId: env.VK_APP_ID,
          secret: env.VK_SECRET,
          price: Number(env.VK_PRICE),
          path: env.VK_DATABASE,
          mode: env.VK_MODE,
        })
      : null
  const service = createService(env, { ...options, web: site(env), legacy })
  const server = createServer(async (req, res) => {
    const [route, query] = req.url.split('?')
    const ok = route === '/api/ok/callback',
      vk = route === '/api/vk/callback'
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const json = (data) => res.end(JSON.stringify(data))
    try {
      if (ok) {
        check(req.method === 'GET' && query && req.url.split('?').length === 2, 405)
        return json(service.okCallback(parseFields(query)))
      }
      check(req.method === 'POST' && !query, 405)
      const rk = route.startsWith('/api/web/robokassa/')
      const form = vk || rk || route === '/api/vk/order' || route === '/api/vk/entitlement'
      check(
        req.headers['content-type']?.split(';')[0] ===
          (form ? 'application/x-www-form-urlencoded' : 'application/json'),
        415
      )
      let raw = '',
        bytes = 0
      for await (const chunk of req) {
        bytes += chunk.length
        check(bytes <= 65536, 413)
        raw += chunk.toString('latin1')
      }
      raw = Buffer.from(raw, 'latin1').toString('utf8')
      if (vk) return json(service.vkCallback(parseFields(raw)))
      if (rk) {
        if (route === '/api/web/robokassa/result') {
          const result = service.webResult(parseFields(raw))
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          return res.end(result)
        }
        check(['/api/web/robokassa/success', '/api/web/robokassa/fail'].includes(route), 404)
        res.writeHead(303, { Location: '/#store' })
        return res.end()
      }
      if (form) {
        check(legacy, 404)
        const p = parseFields(raw)
        if (env.VK_MODE === 'test')
          check(
            env.VK_TESTERS.split(',')
              .map((s) => s.trim())
              .includes('vk:' + (p.user_id || p.vk_user_id)),
            403
          )
        if (route === '/api/vk/order') return json(legacy.callback(p))
        const value = legacy.entitlement(p)
        check(value, 403)
        return json(value)
      }
      check(/^\/api\/game\/(session|web-session|state|save|checkout|withdraw)$/.test(route), 404)
      const data = JSON.parse(raw)
      check(data && typeof data === 'object' && !Array.isArray(data))
      const token = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(req.headers.authorization || '')?.[1]
      return json(service.api(route.split('/').pop(), data, token))
    } catch (e) {
      const known = e instanceof Failure
      if (ok) {
        const code = known ? e.code : 2
        res.setHeader('Invocation-error', String(code))
        return json({
          error_code: code,
          error_msg: code === 104 ? 'Invalid signature' : code === 2 ? 'Retry later' : 'Invalid payment',
          error_data: null,
        })
      }
      if (vk)
        return json({
          error: {
            error_code: known ? (e.status === 401 ? 10 : 20) : 2,
            error_msg: 'Order unavailable',
            critical: known,
          },
        })
      res.statusCode = known ? e.status : e instanceof SyntaxError ? 400 : 503
      json({ error: 'unavailable' })
    }
  })
  server.on('close', () => {
    service.close()
    legacy?.close()
  })
  return server
}
