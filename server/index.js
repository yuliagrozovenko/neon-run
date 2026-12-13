import { createServer } from 'node:http'
import { createOrders } from './orders.js'

const env = process.env
const orders = createOrders({
  appId: env.VK_APP_ID,
  secret: env.VK_SECRET,
  price: Number(env.VK_PRICE),
  path: env.VK_DATABASE,
  mode: env.VK_MODE || 'test',
})
createServer(async (req, res) => {
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  const reply = (status, body = {}) => {
    res.writeHead(status)
    res.end(JSON.stringify(body))
  }
  if (req.method !== 'POST' || !['/api/vk/order', '/api/vk/entitlement'].includes(req.url)) return reply(404)
  if (!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) return reply(415)
  try {
    let raw = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      raw += chunk
      if (raw.length > 16384) return reply(413)
    }
    const params = new URLSearchParams(raw)
    const data = Object.fromEntries(params)
    if (Object.keys(data).length !== params.size) return reply(400)
    if (req.url === '/api/vk/order') return reply(200, orders.callback(data))
    const result = orders.entitlement(data)
    if (!result) return reply(403)
    reply(200, result)
  } catch {
    reply(500)
  }
}).listen(Number(env.PORT || 3100), '127.0.0.1')
