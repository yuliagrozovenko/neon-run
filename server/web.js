import { check, digest, matches } from './service.js'
import { GAME, PRODUCT, EFFECT, catalog, ids } from '../src/product.js'

// The standalone site has a separate merchant, credentials and profile namespace.
export function site(env) {
  if (env.WEB_ENABLE !== '1') return null
  const scope = env.RK_MODE || 'off',
    test = scope === 'test'
  check(['test', 'live', 'off', 'drain'].includes(scope))
  const login = env.RK_LOGIN || 'site'
  const first = env[test ? 'RK_TEST_PASSWORD1' : 'RK_LIVE_PASSWORD1']
  const second = env[test ? 'RK_TEST_PASSWORD2' : 'RK_LIVE_PASSWORD2']
  const prices = ['off', 'drain'].includes(scope) ? {} : JSON.parse(env.RK_PRICES || '{}')
  if (scope !== 'off') {
    check(env.RK_LOGIN && /^[a-zA-Z0-9._-]{1,90}$/.test(login))
    check(first?.length >= 8 && second?.length >= 8 && first !== second)
    check(
      (scope === 'drain' || Object.keys(prices).length) &&
        Object.entries(prices).every(
          ([sku, p]) =>
            ids.includes(sku) && !catalog[sku].amount && Number.isInteger(p) && p > 0 && p < 100000
        )
    )
    if (test) check(/^[a-f0-9]{64}$/.test(env.RK_TEST_PROFILE || ''))
    else
      check(
        (scope === 'drain' ||
          (env.RK_RECEIPTS_CONFIRMED === 'yes' &&
            env.WEB_ORIGIN &&
            ['WEB_SELLER', 'WEB_SUPPORT', 'WEB_TERMS', 'WEB_PRIVACY'].every((key) => env[key]?.trim()))) &&
          ![env.RK_TEST_PASSWORD1, env.RK_TEST_PASSWORD2].some((x) => x === first || x === second)
      )
  }
  return {
    scope: test ? 'test' : 'live',
    login,
    publicPrices: scope === 'live' ? prices : {},
    offers: (uid) => (test && uid !== env.RK_TEST_PROFILE ? {} : prices),
    validate(body) {
      check(
        body.consent === true &&
          typeof body.email === 'string' &&
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email) &&
          body.email.length <= 254
      )
    },
    form(row, body) {
      const InvId = row.invoice,
        OutSum = row.price.toFixed(2),
        Description = GAME + ' · ' + catalog[row.sku].name
      const Receipt = encodeURIComponent(
        JSON.stringify({ items: [{ name: Description, quantity: 1, sum: row.price, tax: 'none' }] })
      )
      const SignatureValue = digest([login, OutSum, InvId, Receipt, first, 'Shp_order=' + row.item].join(':'))
      return {
        item: row.item,
        form: {
          MerchantLogin: login,
          InvId,
          OutSum,
          Description,
          Receipt,
          SignatureValue,
          Email: body.email,
          IsTest: test ? '1' : '0',
          Shp_order: row.item,
          Culture: 'ru',
          Encoding: 'utf-8',
        },
      }
    },
    verify(p, row) {
      check(scope !== 'off' && Object.keys(p).every((k) => !/^shp_/i.test(k) || k === 'Shp_order'))
      check(new Set(Object.keys(p).map((x) => x.toLowerCase())).size === Object.keys(p).length)
      check(
        p.InvId === row.invoice &&
          /^[1-9]\d{0,5}(\.0{1,6})?$/.test(p.OutSum) &&
          p.OutSum.split('.')[0] === String(row.price)
      )
      check(p.IsTest === undefined || p.IsTest === (test ? '1' : '0'))
      check(
        matches(
          p.SignatureValue?.toLowerCase(),
          digest([p.OutSum, p.InvId, second, 'Shp_order=' + row.item].join(':'))
        ),
        401
      )
      return p.InvId
    },
  }
}

// Публичная памятка — только поля витрины. Условия и каналы поддержки задаёт владелец.
const quote = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const style =
  '<style>body{margin:0 auto;padding:24px;max-width:660px;color:#faf8ff;background:#100b24;font:18px/1.5 system-ui;overflow-wrap:anywhere}h2,strong{color:#7ef0ff}article{padding:0 18px 16px;margin:12px 0;border:1px solid #6f5294;border-radius:20px}a{color:#ff9bd1}p{white-space:pre-line}</style>'
const header =
  '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
const nav =
  '<nav><a href="/shop">Гараж</a> · <a href="/privacy">Данные</a> · <a href="/terms">Условия</a> · <a href="/support">Поддержка</a></nav><p><a href="/">Назад в игру</a></p></html>'

export function infoPage(env, web, route) {
  check(web, 404)
  const contact = env.WEB_SUPPORT?.trim() || 'Контакт не указан'
  const pages = {
    '/privacy': ['Обработка данных', env.WEB_PRIVACY?.trim() || 'Документ не опубликован.'],
    '/terms': ['Условия и возврат', env.WEB_TERMS?.trim() || 'Продажи не открыты.'],
    '/support': [
      'Поддержка',
      'В гостевом режиме прогресс хранится только в этом браузере. На другом устройстве войдите тем же способом. Для личного кода нужна сохранённая копия кода. Не передавайте код поддержке. В гараже можно восстановить подтверждённые покупки своего профиля. При обращении укажите товар, номер заказа и дату, без данных карты.',
    ],
  }
  check(Object.hasOwn(pages, route), 404)
  const [title, body] = pages[route]
  return (
    header +
    '<title>' +
    title +
    ' · Неоновый заезд</title>' +
    style +
    '<h1>' +
    title +
    '</h1><p>' +
    quote(body) +
    '</p><h2>Поддержка</h2><p>' +
    quote(contact) +
    '</p>' +
    nav
  )
}

export function shopPage(env, web) {
  check(web, 404)
  const prices = web.publicPrices
  const goods = [PRODUCT, EFFECT]
    .map(
      (k) =>
        '<article><h2>' +
        catalog[k].name +
        '</h2><p>' +
        catalog[k].description +
        '</p><strong>' +
        (prices[k] ? prices[k] + ' ₽' : 'Не продаётся') +
        '</strong></article>'
    )
    .join('')
  return (
    header +
    '<title>Гараж · Неоновый заезд</title>' +
    style +
    '<h1>Неоновый заезд · Гараж</h1><p>Все трассы доступны без покупок. Оформление машины действует бессрочно только в оплатившем профиле сайта, не в социальных сетях. После подтверждения Робокассой откройте «Восстановить покупки» в гараже.</p>' +
    goods +
    '<h2>Продавец и поддержка</h2><p>' +
    quote(env.WEB_SELLER || 'Продажи не открыты') +
    '\n' +
    quote(env.WEB_SUPPORT || 'Контакт не указан') +
    '</p>' +
    '<h2>Условия и возврат</h2><p>' +
    quote(env.WEB_TERMS || 'Оплата недоступна.') +
    '</p>' +
    '<h2>Данные</h2><p>' +
    quote(env.WEB_PRIVACY || 'Документ не опубликован.') +
    '</p>' +
    nav
  )
}
