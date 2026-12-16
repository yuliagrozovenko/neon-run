import assert from 'node:assert/strict'
import { build } from 'vite'
import { launchBrowser } from './browser.mjs'
import { LEGACY_LEVELS, LEVELS } from '../src/campaign.js'

// Те же кадры, один и тот же Chromium и рендерер. Меняется лишь повторное
// вычисление одинакового изгиба вдали. Обе измерительные сборки остаются в памяти.
async function bundle(reuse) {
  const built = await build({
    mode: 'offline',
    logLevel: 'warn',
    build: { write: false },
    plugins: [
      {
        name: 'measure-projection',
        enforce: 'pre',
        transform(code, id) {
          if (id.endsWith('/src/main.js'))
            return `
          import { scene } from './scene.js'
          import { race, step } from './game.js'
          const canvas = document.querySelector('#scene')
          const draw = await scene(canvas)
          const context = canvas.getContext('2d')
          window.sample=async (level)=>{
            const state=race(level)
            // Разгон и повороты с одинаковым управлением, без изменения правил трассы.
            for(let tick=0;tick<320+level%180;tick++){
              step(state,{boost:tick>280,steer:tick<55?0.35:0},1/90)
            }
            window.bends=0
            draw(state,level%5,false,5000,level%2===0)
            const bends=window.bends
            const pixels=context.getImageData(0,0,canvas.width,canvas.height).data
            const hash = await crypto.subtle.digest('SHA-256',pixels)
            return [bends,Array.from(new Uint8Array(hash)).join('.')]
          }`
          if (id.endsWith('/src/game.js')) {
            const key = 'export function curve(s, d) {'
            assert.ok(code.includes(key))
            return code.replace(key, key + ' window.bends++;')
          }
          if (!reuse && id.endsWith('/src/scene.js')) {
            const distant = 'const distant = district ? heading * 0.68 + curve(s, s.d + 180) * 0.32 : heading'
            const inside =
              'const ahead = district && z < 180 ? heading * 0.68 + curve(s, s.d + z) * 0.32 : distant'
            assert.ok(code.includes(distant) && code.includes(inside))
            return code
              .replace(distant, '')
              .replace(
                inside,
                'const ahead = district ? heading * 0.68 + curve(s, s.d + Math.min(z,180)) * 0.32 : heading'
              )
          }
        },
      },
    ],
  })
  return built.output.find((f) => f.fileName === 'index.html').source
}
async function run(browser, reuse) {
  const body = await bundle(reuse)
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } })
  try {
    await page.route('https://projection.invalid/', (r) =>
      r.fulfill({ contentType: 'text/html; charset=utf-8', body })
    )
    await page.goto('https://projection.invalid/')
    await page.waitForFunction(() => window.sample)
    return await page.evaluate(async (levels) => {
      const rows = []
      for (let n = 1; n <= levels; n++) rows.push(await window.sample(n))
      return rows
    }, LEVELS)
  } finally {
    await page.close()
  }
}
const browser = await launchBrowser()
try {
  const before = await run(browser, false)
  const after = await run(browser, true)
  let plain = 0,
    optimized = 0
  for (let i = 0; i < LEVELS; i++) {
    assert.equal(after[i][1], before[i][1], 'Различается изображение: ' + (i + 1))
    if (i < LEGACY_LEVELS) assert.equal(before[i][0], after[i][0])
    else {
      assert.ok(after[i][0] < before[i][0])
      plain += before[i][0]
      optimized += after[i][0]
    }
  }
  assert.equal(new Set(after.map(([, hash]) => hash)).size, LEVELS)
  console.log(
    JSON.stringify({ alike: LEVELS, classic: LEGACY_LEVELS, cup: LEVELS - LEGACY_LEVELS, plain, optimized })
  )
} finally {
  await browser.close()
}
