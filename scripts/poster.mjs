// Авторская обложка и иконка: графика Canvas и собственный спрайт, не кадры из игры.
import { readFile, mkdir } from 'node:fs/promises'
import { launchBrowser } from './browser.mjs'
const car = 'data:image/webp;base64,' + (await readFile('src/art/car.webp')).toString('base64')
const browser = await launchBrowser()
const publication = process.argv.includes('--publication')
const folder = publication ? 'dist/publication-art' : 'promo'
await mkdir(folder, { recursive: true })
try {
  for (const [name, width, height] of publication
    ? [
        ['maskable', 512, 512],
        ['hero-mobile', 1400, 1400],
        ['developer', 512, 512],
      ]
    : [
        ['icon', 512, 512],
        ['cover', 800, 470],
        ['universal-576', 576, 576],
        ['catalog-278', 278, 278],
        ['small-150', 150, 150],
        ['favicon-32', 32, 32],
        ['snippet-1120', 1120, 630],
        ['hero', 1560, 520],
      ]) {
    const p = await browser.newPage({ viewport: { width, height } })
    await p.evaluate(
      async ([car, name]) => {
        const w = innerWidth,
          h = innerHeight
        const hero = new Image()
        hero.src = car
        await hero.decode()
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        document.body.style.margin = 0
        document.body.append(canvas)
        const c = canvas.getContext('2d', { alpha: false })
        if (name === 'developer') {
          c.fillStyle = '#160d3b'
          c.fillRect(0, 0, w, h)
          c.translate(256, 256)
          c.rotate(-Math.PI / 4)
          for (let i = 0; i < 3; i++) {
            c.fillStyle = ['#7af5ff', '#b580ff', '#ff7baa'][i]
            c.beginPath()
            c.roundRect(-172 + i * 48, -122 + i * 94, 222, 55, 26)
            c.fill()
          }
          c.fillStyle = '#fef4bd'
          c.beginPath()
          for (let i = 0; i < 8; i++) {
            const a = (i * Math.PI) / 4
            const r = i % 2 ? 20 : 70
            c.lineTo(133 + r * Math.cos(a), -95 + r * Math.sin(a))
          }
          c.fill()
          return
        }
        const icon = w === h
        const horizon = h * 0.51
        const gradient = (a, b, stops) => {
          const g = c.createLinearGradient(0, a, 0, b)
          for (const [at, color] of stops) g.addColorStop(at, color)
          return g
        }
        const poly = (color, ...points) => {
          c.fillStyle = color
          c.beginPath()
          for (let n = 0; n < points.length; n += 2) c.lineTo(points[n], points[n + 1])
          c.closePath()
          c.fill()
        }
        const glow = (x, y, r, color) => {
          const g = c.createRadialGradient(x, y, 0, x, y, r)
          g.addColorStop(0, color)
          g.addColorStop(1, 'transparent')
          c.fillStyle = g
          c.fillRect(x - r, y - r, 2 * r, 2 * r)
        }
        c.translate(w / 2, 0)
        c.fillStyle = gradient(0, horizon, [
          [0, '#080634'],
          [0.3, '#3a1069'],
          [0.66, '#b61e90'],
          [1, '#ff5871'],
        ])
        c.fillRect(-w / 2, 0, w, h)
        const r = h * (icon ? 0.34 : 0.32)
        const sun = h * (icon ? 0.425 : 0.395)
        glow(0, sun, r * 1.61, '#ff8924cc')
        c.save()
        c.beginPath()
        c.arc(0, sun, r, 0, Math.PI * 2)
        c.clip()
        c.fillStyle = gradient(sun - r, sun + r, [
          [0, '#fff9ac'],
          [0.25, '#ffba3a'],
          [0.64, '#ff4557'],
          [1, '#ff0080'],
        ])
        c.fillRect(-r, 0, r * 2, sun - 0.25 * r)
        for (let i = 0; i < 9; i++)
          c.fillRect(-r, sun - 0.225 * r + i * 0.13 * r, 2 * r, r * (0.108 - 0.009 * i))
        c.restore()
        for (let i = 0; i < 170; i++) {
          const x = (((i * 0.757) % 1) - 0.5) * w,
            y = ((i * 0.349) % 1) * h * 0.42
          if (Math.hypot(x, y - sun) < r * 1.08) continue
          c.fillStyle = i % 6 ? '#dee0ff66' : '#fff1ed'
          c.fillRect(x, y, i % 6 ? 1 : 2, 1.5)
          if (i % 31 === 0) {
            c.fillRect(x - 4, y, 9, 1)
            c.fillRect(x, y - 5, 1, 11)
          }
        }
        for (const side of [-1, 1]) {
          c.save()
          c.scale(side, 1)
          for (let i = 0; i < 23; i++) {
            const f = i / 22,
              x = w * (0.12 + 0.4 * f)
            const y = horizon - h * (0.04 + f * f * (0.14 + 0.31 * ((i * 0.371 + side * 0.2 + 1) % 1)))
            const bw = 0.023 * w + f * 10
            c.fillStyle = i % 2 ? '#160e46' : '#1f104f'
            c.fillRect(x, y, bw, horizon - y)
            c.fillStyle = i % 3 ? '#c630c9' : '#5de0ff'
            c.fillRect(x, y, 2, horizon - y)
            if (i % 3 === 0) c.fillRect(x + 4, y - 20, 1, 20)
            for (let j = 0; j < (horizon - y - 5) / 7; j++) {
              c.fillStyle = (j + i) % 3 ? '#6a4fe0' : '#e37aff'
              c.fillRect(x + 5, y + j * 7 + 3, bw * 0.41, 2)
            }
          }
          c.restore()
        }
        c.fillStyle = gradient(horizon, h, [
          [0, '#cf2987'],
          [0.4, '#43135e'],
          [1, '#090727'],
        ])
        c.fillRect(-w / 2, horizon, w, h - horizon)
        for (let i = 0; i < 18; i++) {
          c.fillStyle = '#cd5cff5b'
          c.fillRect(-w / 2, horizon + (i / 18) ** 2 * (h - horizon), w, 1)
        }
        for (const side of [-1, 1]) {
          c.save()
          c.scale(side, 1)
          for (let i = 0; i < 28; i++) {
            const y = horizon + h * (((i * 0.37) % 1) - 0.32) * 0.68
            const x = w * (0.215 + ((i * 0.759) % 1) * 0.23)
            const n = i % 7 === 1 ? 5 : 1
            poly(
              i % 2 ? '#fe83dc' : '#62ebff',
              x,
              y,
              w * 0.52,
              horizon + ((y - horizon) * w * 0.52) / x,
              w * 0.52,
              horizon + ((y - horizon) * w * 0.52) / x + n
            )
          }
          for (const [end, color, length] of [
            [0.72, '#52e4f9', 0.04],
            [0.81, '#fa3b99', 0.025],
            [0.86, '#fff6f6', 0.012],
            [0.42, '#b88cff', 0.011],
          ]) {
            poly(color, 0, horizon, w * end, h, w * (end + length), h)
          }
          c.restore()
        }
        const cw = name === 'maskable' ? w * 0.68 : icon ? w * 1.05 : h * 1.055,
          ch = cw * 0.5,
          base = h * (name === 'maskable' ? 0.71 : icon ? 0.88 : 0.91)
        glow(0, base - 2, cw * 0.55, '#75fdff9a')
        c.fillStyle = '#080527e6'
        c.beginPath()
        c.ellipse(0, base - 1, cw * 0.48, ch * 0.105, 0, 0, Math.PI * 2)
        c.fill()
        c.drawImage(hero, -cw / 2, base - ch, cw, ch)
        for (const side of [-1, 1]) {
          const x = side * cw * 0.27
          glow(x, base - ch * 0.1, cw * 0.13, '#44ecffce')
          c.save()
          c.translate(x, base - ch * 0.105)
          c.scale(side, 1)
          poly('#03bbff', -cw * 0.062, 0, cw * 0.062, 0, cw * 0.24, ch * 0.82)
          poly('#a1faff', -cw * 0.052, 0, cw * 0.052, 0, cw * 0.156, ch * 0.56)
          poly('#fff', -cw * 0.033, 0, cw * 0.033, 0, cw * 0.092, ch * 0.325)
          c.restore()
        }
      },
      [car, name]
    )
    await p.screenshot({ path: folder + '/' + name + '.png' })
    await p.close()
  }
} finally {
  await browser.close()
}
