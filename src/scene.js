import { chapter } from './campaign.js'
import skyURL from './art/city.webp'
import carURL from './art/car.webp'
import { corridorHalf, curve, lanes, trafficX } from './game.js'
import { districts, districtSky, roadside } from './districts.js'

const gateColors = ['#ffce55', '#62edff', '#78ff93']

// Свет затухает вдоль плавного нижнего края, а не обрывается на границах столбцов.
// Текстура строится один раз при включении эффекта, независимо от размеров окна.
function auroraRibbon() {
  const ribbon = document.createElement('canvas')
  ribbon.width = 960
  ribbon.height = 192
  const p = ribbon.getContext('2d')
  for (let x = 0; x < ribbon.width; x++) {
    const u = (x / ribbon.width) * 1.25 - 0.125
    const base = (0.54 + 0.19 * Math.sin(u * 7) + 0.11 * Math.sin(u * 13)) * ribbon.height
    const light = p.createLinearGradient(0, 0, 0, base)
    light.addColorStop(0, '#9c56ff00')
    light.addColorStop(0.52, '#6488ff40')
    light.addColorStop(0.78, '#22d8ec74')
    light.addColorStop(0.91, '#7affd9ab')
    light.addColorStop(1, '#47f4e300')
    p.globalAlpha = 0.58 + 0.26 * Math.cos(u * 30) + 0.12 * Math.cos(u * 135)
    p.fillStyle = light
    p.fillRect(x, 0, 1, ribbon.height)
  }
  return ribbon
}

export async function scene(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false })
  const sky = new Image(),
    car = new Image()
  sky.src = skyURL
  car.src = carURL
  await Promise.all([sky.decode(), car.decode()])
  const cars = [0, 196, 48, 270, 145, 90].map((deg, i) => {
    const sprite = document.createElement('canvas')
    sprite.width = car.width
    sprite.height = car.height
    const p = sprite.getContext('2d')
    p.filter = `hue-rotate(${deg}deg) ${i === 4 ? 'saturate(.28) brightness(1.7)' : ''}`
    p.drawImage(car, 0, 0)
    return sprite
  })
  let w, h, ratio, filtered, lastHue, ghostCar
  function skyline(hue) {
    if (!hue) return sky
    if (hue !== lastHue) {
      lastHue = hue
      filtered = document.createElement('canvas')
      filtered.width = sky.width
      filtered.height = sky.height
      const base = filtered.getContext('2d')
      base.filter = 'hue-rotate(' + hue + 'deg)'
      base.drawImage(sky, 0, 0)
    }
    return filtered
  }
  let road, floor, paintedDistrict, lastFrame
  function resize() {
    const nextRatio = Math.min(2, devicePixelRatio)
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (!width || !height || (w === width && h === height && ratio === nextRatio)) return
    road = floor = null
    ratio = nextRatio
    w = width
    h = height
    canvas.width = w * ratio
    canvas.height = h * ratio
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    // Изменение размера стирает Canvas уже после requestAnimationFrame.
    // Восстанавливаем сцену до показа кадра, не продвигая физику и музыку.
    if (lastFrame) paint(...lastFrame)
  }
  new ResizeObserver(resize).observe(canvas)
  resize()
  function quad(a, b, left, right, color) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(a.x + a.r * left, a.y)
    ctx.lineTo(b.x + b.r * left, b.y)
    ctx.lineTo(b.x + b.r * right, b.y + 0.5)
    ctx.lineTo(a.x + a.r * right, a.y + 0.5)
    ctx.fill()
  }
  function polygon(c, ...pts) {
    ctx.fillStyle = c
    ctx.beginPath()
    for (let i = 0; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1])
    ctx.closePath()
    ctx.fill()
  }
  function palm(x, y, s, dir) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(s * dir, s)
    polygon('#100b32', -5, 0, 7, 0, 1, -57, -12, -110, -8, -65)
    ctx.translate(-10, -106)
    for (let i = 0; i < 9; i++) {
      ctx.save()
      ctx.rotate(i * 0.68 - 0.95)
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.quadraticCurveTo(32, -29, 66, 8)
      ctx.quadraticCurveTo(35, -7, 4, 7)
      ctx.fillStyle = '#100b32'
      ctx.fill()
      ctx.strokeStyle = '#882278'
      ctx.lineWidth = 0.85
      ctx.stroke()
      ctx.restore()
    }
    ctx.restore()
  }
  function beam(x, y, r, side) {
    const f = r / 165
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(f * side, f)
    polygon('#180d41', -6, 0, 5, 0, 2, -109, -35, -129, -37, -123, -4, -104)
    ctx.shadowBlur = 10 * f
    ctx.shadowColor = '#50f8ff'
    polygon('#99ffff', -2, -104, -5, -104, -39, -122, -36, -125)
    ctx.fillStyle = '#6b76dc'
    ctx.fillRect(-6, -100, 1.3, 96)
    ctx.restore()
  }
  function pad(p, elapsed, id) {
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.scale(p.r / 100, p.r / 100)
    ctx.fillStyle = '#0bdaff48'
    ctx.fillRect(-15, -12, 30, 16)
    ctx.shadowBlur = 9
    ctx.shadowColor = '#03ffff'
    for (let y = -15; y <= 0; y += 6) {
      ctx.globalAlpha =
        elapsed == null || reduced.matches ? 1 : 0.74 + 0.26 * Math.sin(elapsed * 7 - y * 0.37 + id)
      polygon('#7effff', -14, y + 3, 0, y, 14, y + 3, 14, y + 6, 0, y + 3, -14, y + 6)
    }
    ctx.restore()
  }
  function barrier(p, elapsed, id) {
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.scale(p.r / 100, p.r / 100)
    polygon('#090c1eaa', -26, 2, 26, 2, 33, 6, -33, 6)
    ctx.fillStyle = '#211929'
    ctx.fillRect(-21, -22, 42, 17)
    polygon('#493f49', -24, -23, 24, -23, 22, -9, -22, -9)
    for (let x = -17; x <= 15; x += 10) polygon('#ffd480', x - 5, -12, x, -12, x + 8, -20, x + 3, -20)
    ctx.fillStyle = '#2c1f3a'
    ctx.fillRect(-20, -8, 7, 9)
    ctx.fillRect(13, -8, 7, 9)
    ctx.fillStyle = '#ffb452'
    ctx.globalAlpha = reduced.matches ? 0.92 : 0.76 + 0.24 * Math.sin(elapsed * 5 + id * 0.03)
    ctx.fillRect(-18, -27, 8, 4)
    ctx.fillRect(10, -27, 8, 4)
    ctx.restore()
  }
  function van(p, accent, braking) {
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.scale(p.r / 100, p.r / 100)
    ctx.fillStyle = '#080b1b96'
    ctx.beginPath()
    ctx.ellipse(0, -1, 21, 4, 0, 0, Math.PI * 2)
    ctx.fill()
    polygon('#242a43', -18, 0, 18, 0, 20, -26, 15, -33, -15, -33, -20, -26)
    polygon('#4e5670', -19, -25, -14, -32, 14, -32, 19, -25, 16, -24, -16, -24)
    ctx.fillStyle = accent
    ctx.fillRect(-16, -21, 32, 13)
    ctx.fillStyle = '#152c40'
    ctx.fillRect(-14, -22, 12, 8)
    ctx.fillRect(2, -22, 12, 8)
    ctx.fillStyle = '#ff64a5'
    ctx.globalAlpha = braking ? 1 : 0.73
    ctx.fillRect(-16, -8, 6, 4)
    ctx.fillRect(10, -8, 6, 4)
    ctx.fillStyle = '#f6e1d8'
    ctx.fillRect(-4, -7, 8, 2)
    ctx.restore()
  }
  function slipstream(z, project, x, active, elapsed) {
    const tail = project(Math.max(0, z - 21))
    const head = project(z - 4)
    const glow = ctx.createLinearGradient(0, head.y, 0, tail.y + 1)
    glow.addColorStop(0, active ? '#88fff18c' : '#76e5ff55')
    glow.addColorStop(1, '#76e5ff03')
    quad(head, tail, x - 0.12, x + 0.12, glow)
    if (reduced.matches || !active) return
    for (let i = 0; i < 3; i++) {
      const u = (elapsed * 2.1 + i * 0.33) % 1
      const p = project(Math.max(0, z - 5 - u * 16))
      const v = p.x + x * p.r
      polygon('#b5fff460', v - p.r * 0.11, p.y, v + p.r * 0.11, p.y, v, p.y + p.r * 0.035)
    }
  }
  function corridor(gate, s, project) {
    const color = gateColors[gate.type]
    const lane = lanes[gate.lane]
    const from = Math.max(gate.start, s.d)
    ctx.save()
    // Участки по 6 м повторяют изгиб дороги. Волна движется по времени заезда и замирает на паузе.
    let a = project(gate.d - s.d)
    for (let d = gate.d; d > from; d -= 6) {
      const b = project(Math.max(from, d - 6) - s.d)
      quad(a, b, lane - corridorHalf, lane + corridorHalf, color + '29')
      ctx.globalAlpha = reduced.matches ? 0.85 : 0.7 + 0.3 * Math.cos((gate.d - d) * 0.27 + s.elapsed * 6)
      for (const edge of [lane - corridorHalf, lane + corridorHalf]) {
        quad(a, b, edge - 0.025, edge + 0.025, color + '60')
        quad(a, b, edge - 0.01, edge + 0.01, color)
      }
      ctx.globalAlpha = 1
      a = b
    }
    if (!gate.linked) {
      const x = a.x + lane * a.r
      const w = a.r * corridorHalf
      polygon(
        color,
        x - w,
        a.y,
        x,
        a.y - w * 0.3,
        x + w,
        a.y,
        x + w,
        a.y + w * 0.1,
        x,
        a.y - w * 0.2,
        x - w,
        a.y + w * 0.1
      )
    }
    ctx.restore()
  }
  function arch(g, p, time) {
    const width = 0.53 * p.r
    const x = p.x + lanes[g.lane] * p.r
    ctx.save()
    ctx.translate(x, p.y)
    ctx.scale(width / 100, width / 100)
    const tone = gateColors[g.type]
    ctx.strokeStyle = tone
    ctx.fillStyle = tone
    ctx.lineWidth = 4.3
    ctx.beginPath()
    ctx.moveTo(-50, 0)
    ctx.lineTo(-50, -66)
    ctx.lineTo(-35, -84)
    ctx.lineTo(35, -84)
    ctx.lineTo(50, -66)
    ctx.lineTo(50, 0)
    ctx.stroke()
    ctx.fillStyle = '#14133a'
    ctx.fillRect(-32, -96, 64, 27)
    ctx.fillStyle = tone
    ctx.font = 'bold 21px Body'
    ctx.textAlign = 'center'
    ctx.fillText(['+1 с', 'N₂O', '✚'][g.type], 0, -75)
    ctx.globalAlpha = 0.5 + 0.24 * Math.cos(time * 7)
    ctx.fillRect(-48, -4.8, 96, 4.8)
    ctx.restore()
  }
  function drawCar(x, y, width, index, boost = false, lean = 0, lamps = false, elapsed = 0) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(lean * 0.035)
    const height = (width * car.height) / car.width
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, width * 0.56)
    glow.addColorStop(0, boost ? '#11d7ff' : '#f72165ab')
    glow.addColorStop(1, '#ff227600')
    ctx.save()
    ctx.scale(1, 0.24)
    ctx.fillStyle = glow
    ctx.fillRect(-width, -width, width * 2, width * 2)
    ctx.restore()
    ctx.fillStyle = '#060419bd'
    ctx.beginPath()
    ctx.ellipse(0, -height * 0.064, width * 0.47, height * 0.135, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.drawImage(cars[index], -width / 2, -height, width, height)
    if (lamps) {
      ctx.save()
      ctx.fillStyle = '#ff668b'
      ctx.shadowColor = '#ff2a60'
      ctx.shadowBlur = 7
      for (const side of [-1, 1])
        ctx.fillRect(side * width * 0.28 - width * 0.07, -height * 0.24, width * 0.14, 2)
      ctx.restore()
    }
    if (boost)
      for (const side of [-1, 1]) {
        const a = width * 0.27 * side
        ctx.shadowColor = '#1aecff'
        ctx.shadowBlur = 16
        const wave = reduced.matches ? 0 : Math.sin(elapsed * 23 + side)
        const jet = height * (0.55 + wave * 0.08)
        const base = -height * 0.06
        polygon('#189fff', a - width * 0.08, base, a + width * 0.08, base, a + side * width * 0.13, jet)
        polygon(
          'white',
          a - width * 0.048,
          base,
          a + width * 0.048,
          base,
          a + side * width * 0.083,
          jet * 0.6
        )
      }
    ctx.restore()
  }
  function drawGhost(p, lane, opacity) {
    if (!ghostCar) {
      ghostCar = document.createElement('canvas')
      ghostCar.width = car.width
      ghostCar.height = car.height
      const ink = ghostCar.getContext('2d')
      ink.filter = 'grayscale(1) brightness(1.38)'
      ink.drawImage(car, 0, 0)
      ink.filter = 'none'
      ink.globalCompositeOperation = 'source-atop'
      ink.fillStyle = '#70ecff7b'
      ink.fillRect(0, 0, car.width, car.height)
    }
    const width = p.r * 0.39
    const height = (width * car.height) / car.width
    const x = p.x + p.r * lane
    ctx.save()
    ctx.globalAlpha = opacity * 0.57
    ctx.drawImage(ghostCar, x - width / 2, p.y - height, width, height)
    if (width > 15) {
      ctx.globalAlpha = opacity * 0.92
      ctx.font = `bold ${Math.min(13, 8 + width * 0.07)}px Body`
      ctx.textAlign = 'center'
      ctx.lineWidth = 3
      ctx.strokeStyle = '#08182f'
      ctx.strokeText('ПРИЗРАК', x, p.y - height - 5)
      ctx.fillStyle = '#c9ffff'
      ctx.fillText('ПРИЗРАК', x, p.y - height - 5)
    }
    ctx.restore()
  }
  let ribbon
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  return (...frame) => {
    lastFrame = frame
    paint(...frame)
  }
  function paint(s, skin, ready, now, aurora, ghost = null) {
    if (!w || !h) return
    const district = districts[s.biome]
    const time = reduced.matches ? 0 : now * 0.001
    const mobile = w / h < 1
    const horizon = h * (mobile ? 0.435 : 0.424)
    const playerY = h * (ready ? (mobile ? 0.74 : 0.816) : mobile ? 0.767 : 0.84)
    const radius = Math.min(w * 0.61, h * 0.92)
    const heading = curve(s, s.d + 65)
    // Все точки вдали ориентированы по одному сечению, заново считаем его на каждом кадре.
    const distant = district ? heading * 0.68 + curve(s, s.d + 180) * 0.32 : heading
    const project = (z) => {
      const f = 11 / (11 + z)
      const ahead = district && z < 180 ? heading * 0.68 + curve(s, s.d + z) * 0.32 : distant
      const bend = (1 - f) * Math.min(z / 135, 1) * ahead * radius
      return {
        x: w / 2 + bend - radius * s.x * f * 0.65,
        y: horizon + (playerY - horizon) * f,
        r: radius * f,
      }
    }
    ctx.fillStyle = '#120731'
    ctx.fillRect(0, 0, w, h)
    const sw = Math.max(w * 1.07, horizon * (district ? 2.7 : 2.35))
    ctx.save()
    const backdrop = district
      ? districtSky(s.biome)
      : skyline([0, 18, 305, 15, 320, 350, 34, 296, 22, 342][chapter(s.level)])
    const sh = (sw * backdrop.height) / backdrop.width
    ctx.drawImage(backdrop, (w - sw) / 2 - heading * 32, horizon - sh + 3, sw, sh)
    ctx.restore()
    if (aurora) {
      ribbon ??= auroraRibbon()
      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      const drift = 0.125 + Math.sin(time * 0.42) * 0.1
      ctx.drawImage(ribbon, -drift * w, 0, w * 1.25, horizon * (1 + 0.08 * Math.sin(time * 0.71)))
      ctx.globalAlpha = 0.4
      ctx.translate(w, 0)
      ctx.scale(-1, 1)
      ctx.drawImage(ribbon, (drift - 0.25) * w, 0, w * 1.25, horizon * (0.72 + 0.1 * Math.sin(time)))
      ctx.restore()
    }
    // Цвета статичны до смены района; геометрию сбрасывает resize.
    if (!road || paintedDistrict !== district) {
      paintedDistrict = district
      road = ctx.createLinearGradient(0, horizon, 0, h)
      road.addColorStop(0, district?.road[0] ?? '#812568')
      road.addColorStop(0.28, district?.road[1] ?? '#2a164d')
      road.addColorStop(1, district?.road[2] ?? '#110f29')
      floor = ctx.createLinearGradient(0, horizon, 0, h)
      floor.addColorStop(0, district?.verge[0] ?? '#fe118c')
      floor.addColorStop(0.13, district?.verge[1] ?? '#401256')
      floor.addColorStop(1, district?.verge[2] ?? '#160d34')
    }
    ctx.fillStyle = floor
    ctx.fillRect(0, horizon + 1, w, h)
    const far = project(700),
      near = project(-5)
    const back = { x: far.x, y: horizon, r: 1 }
    quad(back, far, -1, 1, '#dd257f')
    const offset = s.d % 4
    let a = far
    for (let j = 145; j >= 0; j--) {
      const z = j * 4 - offset
      const b = project(z)
      const k = Math.floor(s.d / 4) + j
      if (z < 200 && k % 2 === 0) quad(a, b, -12, 12, district ? district.edge + '36' : '#9521714a')
      quad(a, b, -1.05, 1.05, road)
      if (k % 2 === 0) quad(a, b, -1, 1, '#160e290f')
      for (const side of [-1, 1]) {
        quad(
          a,
          b,
          side * 1.013,
          side * 1.078,
          district ? (k % 3 === 0 ? district.frame : district.edge) : k % 3 === 0 ? '#ab1b80' : '#f648af'
        )
        quad(a, b, side * 0.977, side * 1.006, district?.stripe ?? '#8efaff')
        quad(a, b, side * 0.932, side * 0.97, '#134273')
        quad(a, b, side * 0.75, side * 0.84, '#5097eb0a')
        if (z < 160)
          for (const m of [1.32, 1.91, 2.63, 3.8, 5.3])
            quad(a, b, side * m, side * (m + 0.007), district ? district.edge + 'ab' : '#c33591b8')
      }
      if (k % 3 === 0) for (const line of [-0.5, 0, 0.5]) quad(a, b, line - 0.009, line + 0.009, '#d7c9fc')
      a = b
    }
    if (a.y < h) {
      quad(a, near, -1.05, 1.05, road)
      for (const side of [-1, 1]) quad(a, near, 0.977 * side, side * 1.006, district?.stripe ?? '#8efaff')
    }
    for (let i = 11; i >= 0; i--) {
      const z = i * 20 + 20 - (s.d % 20),
        p = project(z)
      const id = Math.floor(s.d / 20) + i
      for (const side of [-1, 1]) {
        if (district) {
          if (id % 3 !== 0)
            roadside(
              ctx,
              s.biome,
              p.x + side * p.r * 1.19,
              p.y,
              p.r / 146,
              side,
              id,
              s.elapsed,
              reduced.matches
            )
        } else {
          if (id % 2 === 0) beam(p.x + side * p.r * 1.1, p.y, p.r, side)
          if ((id + (side === 1 ? 1 : 0)) % 3 !== 0) palm(p.x + side * p.r * 1.32, p.y, p.r / 182, side)
        }
      }
    }
    const visible = s.traffic.filter((t) => !t.done && t.d - s.d < 300 && t.d > s.d - 4)
    for (const g of s.gates) {
      if (g.done || g.d - s.d > 270) continue
      if (g.linked !== false) corridor(g, s, project)
      visible.push(g)
    }
    // Арки и машины рисуем от дальних к ближним: иначе далёкие машины закрывают табло бонуса.
    visible.sort((a, b) => b.d - a.d)
    const remaining = s.length - s.d
    if (remaining < 220) {
      const p = project(remaining)
      let row = p
      for (let j = 0; j < 3; j++) {
        const next = project(remaining + j + 1)
        for (let i = 0; i < 18; i++) {
          quad(next, row, i / 9 - 1, (i + 1) / 9 - 1, (i + j) % 2 ? '#f8f6ff' : '#21122c')
        }
        row = next
      }
      ctx.fillStyle = '#ff3a90'
      for (const side of [-1, 1]) ctx.fillRect(p.x + side * p.r - p.r * 0.024, p.y - p.r, p.r * 0.048, p.r)
      ctx.fillStyle = '#281851'
      ctx.fillRect(p.x - p.r, p.y - p.r, 2 * p.r, p.r * 0.23)
      ctx.textAlign = 'center'
      ctx.font = p.r * 0.19 + 'px Title'
      ctx.fillStyle = '#78fff8'
      ctx.fillText('ФИНИШ', p.x, p.y - 0.81 * p.r)
    }
    const ghostZ = ghost ? ghost.d - s.d : -1
    // Не выдаём машину игрока за призрак, пока они ещё едут в одной точке.
    let remainingGhost =
      !reduced.matches && ghostZ >= 0 && ghostZ < 210 && (ghostZ >= 4 || Math.abs(ghost.x - s.x) >= 0.3)
    function ghostLayer() {
      drawGhost(project(ghostZ), ghost.x, Math.min(1, (210 - ghostZ) / 46))
      remainingGhost = false
    }
    for (const t of visible) {
      const z = t.d - s.d
      if (remainingGhost && z < ghostZ) ghostLayer()
      const p = project(z)
      if (t.start !== undefined) {
        arch(t, p, time)
        continue
      }
      const x = trafficX(t)
      p.x += x * p.r
      if (t.trigger !== undefined && t.d < t.cap && z > 9 && z < 64)
        slipstream(z, project, x, s.drafting >= 0.25 && Math.abs(x - s.x) < 0.22, s.elapsed)
      if (t.energy) pad(p, t.kind ? s.elapsed : null, t.d)
      else if (t.kind === 'barrier') barrier(p, s.elapsed, t.d)
      else if (t.kind === 'van') van(p, district.stripe, t.d >= t.cap)
      else
        drawCar(
          p.x,
          p.y,
          p.r * (t.kind === 'sport' ? 0.41 : 0.38),
          t.paint,
          false,
          t.sway ? Math.cos(t.d * 0.058 + t.paint) * 0.4 : 0
        )
    }
    if (remainingGhost) ghostLayer()
    if (s.weather && !reduced.matches) {
      ctx.save()
      ctx.strokeStyle = s.weather === 1 ? '#83edff50' : '#ffc4e06b'
      ctx.lineWidth = s.weather === 1 ? 1.1 : 2.5
      ctx.beginPath()
      for (let i = 0; i < 78; i++) {
        const x = (i * 71.63 + time * 19) % w
        const y = (i * 111.3 + time * (s.weather === 1 ? 470 : 64) + s.d * 1.1) % h
        ctx.moveTo(x, y)
        ctx.lineTo(x + (s.weather === 1 ? -6 : 1), y + (s.weather === 1 ? 18 : 2))
      }
      ctx.stroke()
      ctx.restore()
    }
    if (aurora || s.trail > 0) {
      const cx = w / 2 + s.x * radius * 0.35
      const size = Math.min(radius * 0.45, w * 0.35)
      if (s.trail > 0 && s.pulse !== null && !reduced.matches) {
        const strength = s.trail / 0.6
        const r = size * (0.45 + 0.8 * (1 - strength * strength))
        ctx.save()
        ctx.strokeStyle = ctx.shadowColor = gateColors[s.pulse]
        ctx.shadowBlur = 10
        ctx.lineWidth = Math.max(2, size * 0.035) * strength
        ctx.globalAlpha = strength
        ctx.beginPath()
        ctx.ellipse(cx, playerY - size * 0.08, r, r * 0.28, 0, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      }
      for (const side of [-1, 1]) {
        const x = cx + side * size * 0.32
        const grad = ctx.createLinearGradient(0, playerY - 6, 0, h)
        grad.addColorStop(0, aurora ? '#81ffef' : '#ffce46')
        grad.addColorStop(0.56, aurora ? '#bf63fd90' : '#ffa93356')
        grad.addColorStop(1, '#8100ff00')
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.moveTo(x - size * 0.055, playerY - 6)
        ctx.lineTo(x + size * 0.055, playerY - 6)
        ctx.lineTo(x + side * size * 0.3 - size * s.lean * 0.32 + size * 0.1, h)
        ctx.lineTo(x + side * size * 0.3 - size * s.lean * 0.32 - size * 0.1, h)
        ctx.fill()
      }
    }
    if (s.boost && !reduced.matches) {
      ctx.strokeStyle = '#84ffffaa'
      ctx.lineWidth = 1.5
      // Полосы разлетаются от горизонта; на паузе сохраняют фазу и не мерцают.
      ctx.beginPath()
      for (let i = 0; i < 26; i++) {
        const t = (s.elapsed * (1.5 + (i % 4) * 0.22) + i * 0.618) % 1
        const x = (i % 2 ? 1 : -1) * w * (0.29 + 0.25 * t)
        const y = h * (((i * 0.373) % 1) - 0.42)
        const streak = 0.19 * Math.sin(Math.PI * t)
        ctx.moveTo(w / 2 + x, horizon + y * t)
        ctx.lineTo(w / 2 + x * (1 + streak), horizon + y * (t + streak))
      }
      ctx.stroke()
    }
    if (reduced.matches || !s.inv || Math.floor(now / 85) % 3 !== 1)
      drawCar(
        w / 2 + s.x * radius * 0.35,
        playerY,
        Math.min(radius * 0.45, w * 0.35),
        skin,
        s.boost,
        s.lean,
        s.braking,
        s.elapsed
      )
    if (reduced.matches && s.inv) {
      // Статичная рамка сохраняет сигнал контакта без мигания машины и вспышки на весь экран.
      ctx.strokeStyle = '#ff376eb0'
      ctx.lineWidth = 6
      ctx.strokeRect(0, 0, w, h)
    } else if (s.flash) {
      ctx.fillStyle = `rgba(255,24,70,${s.flash})`
      ctx.fillRect(0, 0, w, h)
    }
  }
}
