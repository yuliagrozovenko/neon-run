import { check, digest, matches } from './service.js'
import { GAME, catalog, ids } from '../src/product.js'

// The standalone site has a separate merchant, credentials and profile namespace.
export function site(env) {
  if (env.WEB_ENABLE !== '1') return null
  const scope = env.RK_MODE || 'off',
    test = scope === 'test'
  check(['test', 'live', 'off'].includes(scope))
  const login = env.RK_LOGIN || 'site'
  const first = env[test ? 'RK_TEST_PASSWORD1' : 'RK_LIVE_PASSWORD1']
  const second = env[test ? 'RK_TEST_PASSWORD2' : 'RK_LIVE_PASSWORD2']
  const prices = scope === 'off' ? {} : JSON.parse(env.RK_PRICES || '{}')
  if (scope !== 'off') {
    check(env.RK_LOGIN && /^[a-zA-Z0-9._-]{1,90}$/.test(login))
    check(first?.length >= 8 && second?.length >= 8 && first !== second)
    check(
      Object.keys(prices).length &&
        Object.entries(prices).every(
          ([sku, p]) =>
            ids.includes(sku) && !catalog[sku].amount && Number.isInteger(p) && p > 0 && p < 100000
        )
    )
    if (test) check(/^[a-f0-9]{64}$/.test(env.RK_TEST_PROFILE || ''))
    else
      check(
        env.RK_RECEIPTS_CONFIRMED === 'yes' &&
          ![env.RK_TEST_PASSWORD1, env.RK_TEST_PASSWORD2].some((x) => x === first || x === second)
      )
  }
  return {
    scope: test ? 'test' : 'live',
    login,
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
          Number(p.OutSum) === row.price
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
