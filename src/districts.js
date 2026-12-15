import { random } from './campaign.js'

// Каждый район рисуется своей геометрией, а не только сменой оттенка старого города.
export const districts = {
  harbor: {
    sky: ['#06132b', '#164f68', '#6eeccc'],
    road: ['#367484', '#172f49', '#0a142d'],
    verge: ['#36c1c6', '#1b3a5b', '#0b152a'],
    stripe: '#98ffe6',
    edge: '#269193',
    frame: '#102d49',
  },
  ridge: {
    sky: ['#15204d', '#a04d74', '#ffbe99'],
    road: ['#7b557c', '#312f50', '#15172b'],
    verge: ['#d1829c', '#453165', '#181a2f'],
    stripe: '#ffe8c7',
    edge: '#af648a',
    frame: '#422d50',
  },
  metro: {
    sky: ['#0c1027', '#433159', '#856b92'],
    road: ['#544d7a', '#2c2947', '#101421'],
    verge: ['#6b4c8f', '#332440', '#101729'],
    stripe: '#c2b9ff',
    edge: '#7258af',
    frame: '#251d3b',
  },
  capital: {
    sky: ['#170f28', '#8d433f', '#fbbb6f'],
    road: ['#75554b', '#423349', '#1d1326'],
    verge: ['#e38d64', '#483044', '#1f132b'],
    stripe: '#ffce8f',
    edge: '#965a5c',
    frame: '#442038',
  },
  storm: {
    sky: ['#0c1425', '#1b385c', '#6b88a6'],
    road: ['#385579', '#192c48', '#0b1325'],
    verge: ['#527a98', '#29375f', '#12182d'],
    stripe: '#b3efff',
    edge: '#3878a8',
    frame: '#182b49',
  },
  launch: {
    sky: ['#11132c', '#422a6c', '#b86bd5'],
    road: ['#6b4393', '#322b54', '#160f2e'],
    verge: ['#a065ca', '#392853', '#170f31'],
    stripe: '#f3a5ff',
    edge: '#955da9',
    frame: '#38254e',
  },
}

function poly(p, fill, points) {
  p.fillStyle = fill
  p.beginPath()
  for (let i = 0; i < points.length; i += 2) p.lineTo(points[i], points[i + 1])
  p.closePath()
  p.fill()
}

const backgrounds = new Map()
export function districtSky(kind) {
  if (backgrounds.has(kind)) return backgrounds.get(kind)
  const c = document.createElement('canvas')
  const p = c.getContext('2d', { alpha: false })
  const width = (c.width = 1000)
  const height = (c.height = 380)
  const t = districts[kind]
  const sky = p.createLinearGradient(0, 0, 0, height)
  sky.addColorStop(0, t.sky[0])
  sky.addColorStop(0.65, t.sky[1])
  sky.addColorStop(1, t.sky[2])
  p.fillStyle = sky
  p.fillRect(0, 0, width, height)
  const rng = random(3787 + Object.keys(districts).indexOf(kind))
  for (let i = 0; i < 114; i++) {
    p.globalAlpha = 0.18 + 0.55 * rng()
    p.fillStyle = '#e3edff'
    p.fillRect(rng() * width, rng() * 243, i % 9 === 0 ? 2 : 1, i % 9 === 0 ? 2 : 1)
  }
  p.globalAlpha = 1
  for (let i = 0; i < 5; i++) {
    const x = 70 + i * 179,
      y = 206 + ((i * 13 + 19) % 46)
    const mist = p.createLinearGradient(x - 160, 0, x + 224, 0)
    mist.addColorStop(0, t.edge + '00')
    mist.addColorStop(0.52, t.stripe + (kind === 'storm' ? '34' : '18'))
    mist.addColorStop(1, t.edge + '00')
    poly(p, mist, [x - 160, y + 13, x - 14, y, x + 81, y + 3, x + 224, y + 12, x + 48, y + 18])
  }
  const moonX = kind === 'ridge' ? 382 : kind === 'launch' ? 626 : 544
  const moonY = kind === 'launch' ? 168 : 181
  const moonR = kind === 'launch' ? 95 : kind === 'metro' ? 34 : 65
  const halo = p.createRadialGradient(moonX, moonY, moonR * 0.28, moonX, moonY, moonR * 2.4)
  halo.addColorStop(0, t.stripe + 'af')
  halo.addColorStop(1, t.stripe + '00')
  p.fillStyle = halo
  p.fillRect(0, 0, width, height)
  p.fillStyle = t.stripe
  p.beginPath()
  p.arc(moonX, moonY, moonR, 0, Math.PI * 2)
  p.fill()
  p.save()
  p.clip()
  for (let y = moonY - 5; y < moonY + moonR; y += 14) {
    p.fillStyle = t.sky[1] + '55'
    p.fillRect(moonX - moonR, y, moonR * 2, 5 + (y - moonY) * 0.08)
  }
  p.restore()

  if (kind === 'ridge' || kind === 'storm') {
    for (let layer = 0; layer < 3; layer++) {
      const base = 319 + layer * 15
      const peaks = [0, height]
      for (let x = -24; x <= width + 140; x += 150) {
        const peak = base - 42 - rng() * (layer === 0 ? 115 : 45)
        const top = x + 61 + rng() * 36
        peaks.push(x, base, top, peak, x + 150, base + 9)
      }
      peaks.push(width, height)
      poly(p, [t.edge, t.frame, t.sky[0]][layer], peaks)
      if (layer === 0 && kind === 'ridge')
        for (let i = 4; i < peaks.length - 4; i += 6)
          poly(p, '#ffdccf', [
            peaks[i] - 25,
            peaks[i + 1] + 35,
            peaks[i],
            peaks[i + 1],
            peaks[i] + 31,
            peaks[i + 1] + 34,
            peaks[i] + 4,
            peaks[i + 1] + 24,
          ])
    }
    if (kind === 'storm') {
      for (let i = 0; i < 8; i++) {
        const x = i * 143 + 19,
          y = 287 + (i % 3) * 12
        poly(p, '#151c3d', [x - 3, 380, x, y, x + 4, 380])
        for (let arm = 0; arm < 3; arm++) {
          p.save()
          p.translate(x, y)
          p.rotate(arm * ((2 * Math.PI) / 3) + i * 0.17)
          poly(p, '#151c3d', [0, 0, -4, -10, -1, -45, 2, -18])
          p.restore()
        }
      }
    }
  } else if (kind === 'harbor') {
    for (let i = 0; i < 12; i++) {
      const x = i * 85 + 9
      const top = 283 + (i % 4) * 9
      const left = i % 2 === 0
      p.save()
      p.translate(x, top)
      p.scale(left ? 1 : -1, 1)
      poly(p, '#102c45', [-7, 85, 7, 85, 7, -21, 54, -5, 65, -12, 0, -37, -7, -16])
      p.fillStyle = '#1c4b65'
      p.fillRect(56, -10, 2, 60)
      p.fillStyle = '#ffcb79'
      p.fillRect(54, 43, 6, 8)
      p.restore()
      for (let j = 0; j < (i % 3) + 2; j++) {
        p.fillStyle = ['#223c57', '#315c69', '#553b68'][j % 3]
        p.fillRect(x - 16 + j * 7, 367 - j * 13, 43, 10)
      }
    }
  } else if (kind === 'launch') {
    p.save()
    p.translate(moonX, moonY)
    p.rotate(-0.15)
    p.strokeStyle = '#f6c6ff70'
    p.lineWidth = 9
    p.beginPath()
    p.ellipse(0, 0, 177, 24, 0, 0, Math.PI)
    p.stroke()
    p.restore()
    for (const [x, r] of [
      [121, 112],
      [343, 64],
      [669, 92],
      [930, 131],
    ]) {
      p.fillStyle = '#281c43'
      p.strokeStyle = '#ae7fe6'
      p.lineWidth = 3
      p.beginPath()
      p.arc(x, height + 33, r, Math.PI, 0)
      p.fill()
      p.stroke()
      for (let j = -2; j <= 2; j++) {
        p.fillStyle = '#ca92ff'
        p.fillRect(x + j * r * 0.21, height - 19, r * 0.1, 3)
      }
    }
  } else {
    // У Нижнего метро короткие навесы, у Верхнего города широкие башни с тёплыми окнами.
    const high = kind === 'capital'
    for (let layer = 0; layer < 2; layer++) {
      let x = -12
      while (x < width) {
        const w = 36 + Math.floor(rng() * 52),
          h = (high ? 51 : 34) + rng() * (high ? 98 : 53) - layer * 14
        const y = height - h
        poly(p, layer ? t.sky[0] : t.frame, [
          x,
          height,
          x,
          y + 9,
          x + w * 0.15,
          y,
          x + w,
          y + 8,
          x + w,
          height,
        ])
        p.fillStyle = layer ? t.stripe + 'ba' : t.edge + 'ba'
        for (let bx = x + 8; bx < x + w - 4; bx += high ? 9 : 15)
          for (let by = y + 18; by < height - 9; by += high ? 10 : 9)
            if (rng() > 0.38) p.fillRect(bx, by, high ? 4 : 9, 3)
        x += w + 4 + rng() * 12
      }
    }
  }
  p.fillStyle = t.stripe + 'b0'
  p.fillRect(0, height - 2, width, 2)
  backgrounds.set(kind, c)
  return c
}

export function roadside(p, kind, x, y, scale, side, id, elapsed, reduce) {
  const t = districts[kind]
  p.save()
  p.translate(x, y)
  p.scale(side * scale, scale)
  p.fillStyle = t.frame
  p.strokeStyle = t.stripe
  if (kind === 'harbor') {
    for (let i = 0; i <= id % 3; i++) {
      const top = -22 * (i + 1),
        length = 93 - i * 8
      poly(p, '#2b5f6b', [1, top, 14, top - 7, length + 12, top - 7, length, top])
      poly(p, '#102a40', [length, top, length + 12, top - 7, length + 12, top + 14, length, top + 21])
      p.fillStyle = i % 2 ? '#24556a' : t.frame
      p.fillRect(1, top, length, 21)
      p.strokeStyle = t.edge
      p.lineWidth = 2
      for (let j = 13; j < 80 - i * 8; j += 12) p.strokeRect(j, top + 4, 7, 12)
    }
  } else if (kind === 'ridge') {
    poly(p, t.frame, [-8, 0, 26, -48, 46, -44, 71, -70, 99, -32, 113, 0])
    poly(p, '#ffd5de', [48, -44, 71, -70, 87, -49, 73, -55, 64, -49])
  } else if (kind === 'metro') {
    poly(p, t.frame, [-9, 0, 13, 0, 20, -96, 7, -111, -63, -118, -64, -105, 2, -93])
    p.lineWidth = 3
    p.beginPath()
    p.moveTo(6, -7)
    p.lineTo(12, -95)
    p.lineTo(-53, -109)
    p.stroke()
  } else if (kind === 'capital') {
    poly(p, t.frame, [-9, 0, 15, 0, 19, -94, 10, -113, -4, -108])
    p.fillStyle = t.stripe
    p.fillRect(-2, -101, 15, 7)
    p.fillRect(2, -89, 11, 6)
    p.fillRect(4, -78, 9, 5)
  } else if (kind === 'storm') {
    poly(p, t.frame, [-6, 0, 6, 0, 3, -95, -2, -95])
    p.translate(0, -95)
    p.rotate(id * 1.1 + (reduce ? 0 : elapsed * 1.6))
    for (let arm = 0; arm < 3; arm++) {
      p.rotate((Math.PI * 2) / 3)
      poly(p, t.edge, [-2, 0, -4, -14, 0, -44, 4, -31, 2, -1])
    }
    p.fillStyle = t.stripe
    p.fillRect(-3, -3, 6, 6)
  } else {
    poly(p, t.frame, [-10, 0, 13, 0, 37, -53, 26, -83, 8, -82, -4, -59])
    p.lineWidth = 4
    p.beginPath()
    p.moveTo(3, -5)
    p.lineTo(23, -52)
    p.lineTo(15, -72)
    p.stroke()
    p.fillStyle = t.stripe
    p.globalAlpha = reduce ? 0.82 : 0.72 + 0.25 * Math.sin(elapsed * 3 + id)
    p.fillRect(17, -65, 17, 7)
  }
  p.restore()
}
