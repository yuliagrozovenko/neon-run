import { chapter } from './campaign.js'
import skyURL from './art/city.webp'
import carURL from './art/car.webp'
import { curve, lanes } from './game.js'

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
  let w, h, ratio, filtered, lastHue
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
  function resize() {
    ratio = Math.min(2, devicePixelRatio)
    w = canvas.clientWidth
    h = canvas.clientHeight
    canvas.width = w * ratio
    canvas.height = h * ratio
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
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
  function pad(p) {
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.scale(p.r / 100, p.r / 100)
    ctx.fillStyle = '#0bdaff48'
    ctx.fillRect(-15, -12, 30, 16)
    ctx.shadowBlur = 9
    ctx.shadowColor = '#03ffff'
    for (let y = -15; y <= 0; y += 6)
      polygon('#7effff', -14, y + 3, 0, y, 14, y + 3, 14, y + 6, 0, y + 3, -14, y + 6)
    ctx.restore()
  }
  function drawCar(x, y, width, index, boost = false, lean = 0) {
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
    if (boost)
      for (const side of [-1, 1]) {
        const a = width * 0.27 * side
        ctx.shadowColor = '#1aecff'
        ctx.shadowBlur = 16
        polygon('#189fff', a - 25, -8, a + 18, -8, a + side * 35, height * (0.45 + Math.random() * 0.2))
        polygon('white', a - 13, -8, a + 13, -8, a + side * 26, height * 0.3)
      }
    ctx.restore()
  }
  return (s, skin, ready, now) => {
    const mobile = w / h < 1
    const horizon = h * (mobile ? 0.435 : 0.424)
    const playerY = h * (ready ? (mobile ? 0.74 : 0.816) : mobile ? 0.767 : 0.84)
    const radius = Math.min(w * 0.61, h * 0.92)
    const heading = curve(s, s.d + 65)
    const project = (z) => {
      const f = 11 / (11 + z)
      const bend = (1 - f) * Math.min(z / 135, 1) * heading * radius
      return {
        x: w / 2 + bend - radius * s.x * f * 0.65,
        y: horizon + (playerY - horizon) * f,
        r: radius * f,
      }
    }
    ctx.fillStyle = '#120731'
    ctx.fillRect(0, 0, w, h)
    const sw = Math.max(w * 1.07, horizon * 2.35)
    const sh = (sw * sky.height) / sky.width
    ctx.save()
    const hue = [0, 18, 305, 15, 320, 350, 34, 296, 22, 342][chapter(s.level)]
    ctx.drawImage(skyline(hue), (w - sw) / 2 - heading * 32, horizon - sh + 3, sw, sh)
    ctx.restore()
    const road = ctx.createLinearGradient(0, horizon, 0, h)
    road.addColorStop(0, '#812568')
    road.addColorStop(0.28, '#2a164d')
    road.addColorStop(1, '#110f29')
    const floor = ctx.createLinearGradient(0, horizon, 0, h)
    floor.addColorStop(0, '#fe118c')
    floor.addColorStop(0.13, '#401256')
    floor.addColorStop(1, '#160d34')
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
      if (z < 200 && k % 2 === 0) quad(a, b, -12, 12, '#9521714a')
      quad(a, b, -1.05, 1.05, road)
      if (k % 2 === 0) quad(a, b, -1, 1, '#160e290f')
      for (const side of [-1, 1]) {
        quad(a, b, side * 1.013, side * 1.078, k % 3 === 0 ? '#ab1b80' : '#f648af')
        quad(a, b, side * 0.977, side * 1.006, '#8efaff')
        quad(a, b, side * 0.932, side * 0.97, '#134273')
        quad(a, b, side * 0.75, side * 0.84, '#5097eb0a')
        if (z < 160)
          for (const m of [1.32, 1.91, 2.63, 3.8, 5.3]) quad(a, b, side * m, side * (m + 0.007), '#c33591b8')
      }
      if (k % 3 === 0) for (const line of [-0.5, 0, 0.5]) quad(a, b, line - 0.009, line + 0.009, '#d7c9fc')
      a = b
    }
    if (a.y < h) {
      quad(a, near, -1.05, 1.05, road)
      for (const side of [-1, 1]) quad(a, near, 0.977 * side, side * 1.006, '#8efaff')
    }
    for (let i = 11; i >= 0; i--) {
      const z = i * 20 + 20 - (s.d % 20),
        p = project(z)
      const id = Math.floor(s.d / 20) + i
      for (const side of [-1, 1]) {
        if (id % 2 === 0) beam(p.x + side * p.r * 1.1, p.y, p.r, side)
        if ((id + (side === 1 ? 1 : 0)) % 3 !== 0) palm(p.x + side * p.r * 1.32, p.y, p.r / 182, side)
      }
    }
    const remaining = s.length - s.d
    if (remaining < 220) {
      const p = project(remaining)
      for (let j = 0; j < 3; j++) {
        for (let i = 0; i < 18; i++) {
          quad(
            project(remaining + j + 1),
            project(remaining + j),
            i / 9 - 1,
            (i + 1) / 9 - 1,
            (i + j) % 2 ? '#f8f6ff' : '#21122c'
          )
        }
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
    const visible = s.traffic
      .filter((t) => !t.done && t.d - s.d < 300 && t.d > s.d - 4)
      .sort((a, b) => b.d - a.d)
    for (const t of visible) {
      const p = project(t.d - s.d)
      p.x += lanes[t.lane] * p.r
      if (t.energy) pad(p)
      else drawCar(p.x, p.y, p.r * 0.38, t.paint)
    }
    if (s.boost) {
      ctx.strokeStyle = '#84ffffaa'
      ctx.lineWidth = 1.5
      for (let i = 0; i < 26; i++) {
        const u = Math.random(),
          x = (Math.random() < 0.5 ? 1 : -1) * w * (0.3 + Math.random() * 0.3)
        ctx.beginPath()
        ctx.moveTo(w / 2 + x, h * u)
        ctx.lineTo(w / 2 + x * 1.18, h * (u + 0.2 * (u - 0.4)))
        ctx.stroke()
      }
    }
    if (!s.inv || Math.floor(now / 85) % 3 !== 1)
      drawCar(w / 2 + s.x * radius * 0.35, playerY, Math.min(radius * 0.45, w * 0.35), skin, s.boost, s.lean)
    if (s.flash) {
      ctx.fillStyle = `rgba(255,24,70,${s.flash})`
      ctx.fillRect(0, 0, w, h)
    }
  }
}
