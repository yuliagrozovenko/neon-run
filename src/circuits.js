import { CUP_SIZE, LEGACY_LEVELS, random } from './campaign.js'

// В главах чередуются заезды на линии (l), обгоны (o), разгон (b), бережность (c) и арки (g).
// Сценарий повторяется с новым порядком, маршрутом и условиями в каждом следующем туре.
export const cups = [
  ['Контейнерный порт', 'harbor', 'olgob', 'YCHNP'],
  ['Перевал Янтаря', 'ridge', 'lcgcl', 'HNCYP'],
  ['Линия Экспресс', 'metro', 'bogbo', 'NPYCH'],
  ['Медный квартал', 'capital', 'ocloc', 'CYNHP'],
  ['Грозовые поля', 'storm', 'cgolc', 'HYCNP'],
  ['Космодром «Искра»', 'launch', 'blgbo', 'PCNHY'],
  ['Маяки залива', 'harbor', 'glbgo', 'HCPYN'],
  ['Северные тоннели', 'metro', 'lcolg', 'YHPNC'],
  ['Кольцо витрин', 'capital', 'obgoc', 'CYPNH'],
  ['Штормовой фронт', 'storm', 'colcb', 'NHCPY'],
  ['Розовый хребет', 'ridge', 'lbogl', 'HNPCY'],
  ['Фарватер', 'harbor', 'golcb', 'NCHYP'],
  ['Узел пересадок', 'metro', 'ogclo', 'YCPHN'],
  ['Верхний город', 'capital', 'cblcg', 'CPYHN'],
  ['Ледяное седло', 'ridge', 'clbcl', 'HYNPC'],
  ['Орбита', 'launch', 'bolgb', 'PHNCY'],
  ['Нулевой меридиан', 'storm', 'lobgc', 'CHPNY'],
]

// Маршруты: последовательности полос до зеркалирования и фазового сдвига.
// Последняя строка каждого тура — длинный финал, в котором лицензионное задание обязательно.
const routes = [
  '123210',
  '210122',
  '011232',
  '232103',
  '10231230',
  '310213',
  '022131',
  '213231',
  '103212',
  '23120321',
  '1323021',
  '3201232',
  '0320131',
  '2013022',
  '120231031',
  '31201323',
  '23112031',
  '01320213',
  '10231023',
  '3201320131',
]
// Секции: крутая дуга, плавная дуга, двусторонняя «змейка», короткий излом или разгонная прямая.
const bends = { H: 1, Y: 0.52, C: 0.76, N: 0.94, P: 0.18 }
const titles = { o: 'Дуэль', l: 'Траектория', b: 'Форсаж', c: 'На чистоту', g: 'Аркада' }

export function circuit(level) {
  const index = level - LEGACY_LEVELS - 1
  const division = Math.floor(index / CUP_SIZE)
  const round = index % CUP_SIZE
  const tier = Math.floor(round / 5)
  const final = round % 5 === 4
  const [name, biome, playlist, geometry] = cups[division]
  const event = playlist[(round + tier) % playlist.length]
  const rand = random(71391 + level * 17)
  const phase = Math.floor(rand() * 4)
  const mirror = rand() < 0.5
  const distance = 51 + division + 4 * tier
  const max = 68 + division * 0.23 + tier * 0.75
  const turn = 0.19 + division * 0.007 + tier * 0.019
  const start = 220 + Math.floor(rand() * 27)
  const guide = Array.from(routes[round], (lane) => (phase + Number(lane) * (mirror ? 3 : 1)) % 4)
  const gates = []
  const sections = []
  const traffic = []
  let end = start
  for (const [i, lane] of guide.entries()) {
    const change = Math.abs(lane - (guide[i - 1] ?? 2))
    const curve = geometry[(i + round) % geometry.length]
    // У машин есть запас для перестроения даже на нитро; трафик не выходит за пределы секции.
    const from = end === start ? start : end + 52 + change * 49 + Math.floor(rand() * 20)
    const d = from + distance
    end = d + 45
    const direction = rand() < 0.5 ? -1 : 1
    sections.push({ from, d, end, lane, curve, turn: direction * turn * bends[curve] })
    gates.push({ d, start: from, lane, type: event === 'b' ? 1 : (i + round + division) % 3, done: false })
    const next = lane === 0 ? 1 : lane === 3 ? 2 : lane + direction
    const outer = [0, 1, 2, 3].filter((n) => n !== lane && n !== next)
    const kind = ['sport', 'van', 'coupe'][(round + i + division) % 3]
    const rival = {
      d: from + 7 + Math.round(rand() * 9),
      v: 10 + Math.round(rand() * 8),
      lane: next,
      paint: 1 + Math.floor(rand() * 5),
      kind,
      trigger: from - 115,
      cap: d + 23,
      sway: kind === 'sport' ? 0.1 : 0,
    }
    if (event === 'o' || (i + round) % 3 !== 2) traffic.push(rival)
    else traffic.push({ d: from + 24, v: 0, lane: next, kind: 'barrier' })
    if (curve === 'H' || division + tier > 7 || final) {
      traffic.push({ d: from + 24 + Math.round(rand() * 18), lane: outer[i % 2], v: 0, kind: 'barrier' })
    }
    if (event === 'b' || i % 2 === 0) {
      traffic.push({ d: from + 20, v: 0, lane, energy: true, kind: 'pad' })
    }
  }
  const length = end + 160 + Math.floor(rand() * 61)
  const count = gates.length
  const target = {
    l: Math.ceil(count * (0.5 + 0.065 * tier)),
    o: Math.ceil(count * (0.59 + 0.07 * tier)),
    b: 200 + division * 8 + tier * 55 + (final ? 140 : 0),
    c: tier < 2 && !final ? 1 : 0,
    g: Math.ceil(count * (0.53 + 0.075 * tier)),
  }[event]
  const mission = { event, title: titles[event], target, final, lines: 0, near: 0, distance: 0, hits: 0 }
  return {
    level,
    biome,
    name,
    sections,
    mission,
    gates,
    traffic,
    length,
    max,
    limit: Math.ceil(length / max + 8.5 - tier * 1.45 - division * 0.085 - (event === 'b' ? 2 : 0)),
    weather: biome === 'storm' ? 1 : biome === 'ridge' && tier > 1 ? 2 : 0,
    phase: rand() * 8,
    turn,
  }
}

export function objective(s) {
  if (!s.mission) return { text: `Арки ${s.cleared}/${s.goal}`, achieved: s.cleared >= s.goal }
  const { event, target, lines, near, distance, hits } = s.mission
  const [label, value, unit] = {
    l: ['Линии', lines, ''],
    o: ['Близкие обгоны', near, ''],
    b: ['Нитро', Math.floor(distance), ' м'],
    c: ['Контакты', hits, ''],
    g: ['Арки', s.cleared, ''],
  }[event]
  return {
    text: `${label} ${value}/${target}${unit}`,
    achieved: event === 'c' ? value <= target : value >= target,
  }
}
