export const GAME = 'neon-run'
export const PRODUCT = 'prism_paint'
export const EFFECT = 'aurora_kit'
export const BALANCE = 'credits'
export const UNIT = 'кредитов'
export const catalog = Object.freeze({
  [PRODUCT]: { name: 'Хром', description: 'Особое оформление', amount: 0 },
  [EFFECT]: {
    name: 'Полярное сияние',
    description: 'Переливчатый след за машиной и северное сияние над трассой',
    amount: 0,
  },
  neon_run_100: { name: '100 кредитов', amount: 100 },
  neon_run_500: { name: '500 кредитов', amount: 500 },
})
export const ids = Object.keys(catalog)
