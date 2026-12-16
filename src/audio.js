import { scoreCache } from './score.js'

// Оригинальный синтез. Все события берут время из заезда, а звук не управляет физикой.
const themes = [
  { engine: 'triangle', grain: 'sawtooth', base: 46, range: 95 },
  { engine: 'sine', grain: 'triangle', base: 65, range: 126 },
  { engine: 'triangle', grain: 'square', base: 35, range: 83 },
]
const hz = (note) => 440 * 2 ** ((note - 69) / 12)
const clip = (n, low, high) => Math.max(low, Math.min(high, n))
const voice = (shape, first, last, length, gain, delay = 0) => ({ shape, first, last, length, gain, delay })
const bell = (note, gain, delay = 0) => voice('sine', hz(note), hz(note) * 0.995, 0.19, gain, delay)
const cues = {
  start: [voice('triangle', 210, 390, 0.18, 0.1), bell(74, 0.08, 0.1)],
  time: [bell(76, 0.075), bell(81, 0.062, 0.09)],
  nitro: [voice('triangle', 290, 760, 0.18, 0.072), bell(84, 0.052, 0.065)],
  repair: [bell(67, 0.07), bell(71, 0.055, 0.015), bell(76, 0.055, 0.055)],
  line: [bell(88, 0.047, 0.13)],
  charge: [voice('sine', 430, 640, 0.13, 0.075)],
  pass: [voice('triangle', 610, 380, 0.13, 0.062)],
  contact: [voice('noise', 430, 190, 0.18, 0.2), voice('triangle', 100, 38, 0.16, 0.1)],
  sector: [bell(71, 0.075), bell(78, 0.058, 0.075)],
  ahead: [bell(74, 0.075), bell(83, 0.062, 0.065)],
  // Заставка «Трёх огней»: три вспышки ми–си–фа-диез и ответ на октаву выше.
  sprint: [
    bell(76, 0.09),
    bell(83, 0.08, 0.09),
    bell(78, 0.08, 0.18),
    voice('triangle', hz(52), hz(52), 0.35, 0.05, 0.33),
    bell(88, 0.1, 0.33),
  ],
  daily: [bell(69, 0.07), bell(76, 0.06, 0.085), bell(79, 0.064, 0.18), bell(86, 0.082, 0.32)],
  loss: [voice('triangle', 245, 146, 0.22, 0.079), bell(55, 0.065, 0.14)],
  win: [bell(65, 0.1), bell(69, 0.09, 0.075), bell(72, 0.09, 0.15), bell(77, 0.1, 0.225)],
}
const themeFor = (level) =>
  themes[Math.floor((level - (level <= 160 ? 1 : 161)) / (level <= 160 ? 16 : 20)) % 3]

export function tonePlan(kind) {
  return cues[kind] ?? []
}

export function enginePlan(level, speed, max, boost, brake) {
  const tone = themeFor(level)
  const rate = clip(speed / max, 0, 1.55)
  const gear = Math.min(3, Math.floor(rate * 4))
  const rpm = tone.base + rate * tone.range - gear * 10 + (boost ? 32 : 0)
  return {
    sound: tone.engine,
    grain: tone.grain,
    rpm,
    gain: (0.023 + rate * 0.024 + (boost ? 0.032 : 0)) * (brake ? 0.74 : 1),
    filter: 155 + rate * 330 + (boost ? 620 : 0),
    hiss: boost ? 0.027 + rate * 0.013 : rate * 0.012,
  }
}

export function noiseBuffer(ctx) {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.38), ctx.sampleRate)
  const samples = buffer.getChannelData(0)
  let x = 172167
  for (let i = 0; i < samples.length; i++) {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    samples[i] = x / 2147483648
  }
  return buffer
}

export function renderVoice(ctx, out, noise, note, onEnd = () => {}) {
  const amp = ctx.createGain(),
    filtered = note.shape === 'noise' ? ctx.createBiquadFilter() : null
  const source = filtered ? ctx.createBufferSource() : ctx.createOscillator()
  const now = ctx.currentTime + note.delay
  if (filtered) {
    source.buffer = noise
    filtered.type = 'bandpass'
    filtered.Q.value = 0.62
    source.connect(filtered).connect(amp)
  } else {
    source.type = note.shape
    source.connect(amp)
  }
  const pitch = filtered ? filtered.frequency : source.frequency
  pitch.setValueAtTime(note.first, now)
  pitch.exponentialRampToValueAtTime(note.last, now + note.length)
  amp.connect(out)
  amp.gain.setValueAtTime(0.0001, now)
  // У синтезатора есть тело ноты, а не только атака. Короткие эффекты и ударные сохраняют прежний спад.
  const musicNote = note.role === 'lead' || note.role === 'bass' || note.role === 'pad'
  const attack = note.role === 'pad' ? Math.min(0.042, note.length * 0.2) : 0.009
  amp.gain.linearRampToValueAtTime(note.gain, now + attack)
  if (musicNote) {
    amp.gain.linearRampToValueAtTime(note.gain * 0.59, now + note.length * 0.48)
    amp.gain.linearRampToValueAtTime(note.gain * 0.43, now + note.length * 0.72)
  }
  amp.gain.exponentialRampToValueAtTime(0.0001, now + note.length)
  // Экспонента не может дойти до нуля. Гасим и остаток до остановки источника:
  // иначе на границе блока DSP последний сэмпл иногда обрывался ненулевым.
  amp.gain.linearRampToValueAtTime(0, now + note.length + 0.003)
  const disconnect = () => {
    source.onended = null
    source.disconnect()
    filtered?.disconnect()
    amp.disconnect()
  }
  source.onended = () => {
    disconnect()
    onEnd()
  }
  source.start(now)
  source.stop(now + note.length + 0.005)
  return () => {
    try {
      source.stop()
    } catch {}
    disconnect()
  }
}

export function motorVoice(ctx, output, noise, initial) {
  const bass = ctx.createOscillator(),
    texture = ctx.createOscillator(),
    wind = ctx.createBufferSource()
  const low = ctx.createBiquadFilter(),
    hiss = ctx.createBiquadFilter(),
    motor = ctx.createGain(),
    air = ctx.createGain()
  bass.type = initial.sound
  texture.type = initial.grain
  low.type = 'lowpass'
  low.Q.value = 0.56
  hiss.type = 'bandpass'
  hiss.frequency.value = 1740
  hiss.Q.value = 0.4
  wind.buffer = noise
  wind.loop = true
  bass.connect(motor)
  texture.connect(low).connect(motor)
  wind.connect(hiss).connect(air).connect(output)
  motor.connect(output)
  motor.gain.value = air.gain.value = 0
  function update(p) {
    const now = ctx.currentTime
    bass.frequency.setTargetAtTime(p.rpm, now, 0.022)
    texture.frequency.setTargetAtTime(p.rpm * 2.013, now, 0.028)
    low.frequency.setTargetAtTime(p.filter, now, 0.042)
    motor.gain.setTargetAtTime(p.gain, now, 0.048)
    air.gain.setTargetAtTime(p.hiss, now, 0.035)
  }
  update(initial)
  bass.start()
  texture.start()
  wind.start()
  return {
    update,
    stop() {
      for (const n of [bass, texture, wind]) n.stop()
      for (const n of [bass, texture, wind, motor, air, low, hiss]) n.disconnect()
    },
  }
}

export function raceAudio(makeContext = () => new AudioContext()) {
  const songFor = scoreCache()
  let ctx, noise, gain, musicBus, fxBus, motor
  let score
  let mode = 'off',
    seen = false,
    awake = false,
    tail = false,
    changing = false
  let music = false,
    effects = false,
    lastBeat = -1,
    lastMotor = -1,
    motorBoost
  const voices = new Map()
  let pending = null
  const wanted = () => (mode === 'race' ? music || effects : mode === 'result' && effects && tail)

  function open() {
    try {
      ctx = makeContext()
      noise = noiseBuffer(ctx)
      const compressor = ctx.createDynamicsCompressor()
      compressor.threshold.value = -16
      compressor.ratio.value = 4
      gain = ctx.createGain()
      musicBus = ctx.createGain()
      fxBus = ctx.createGain()
      gain.gain.value = 0
      musicBus.connect(gain)
      fxBus.connect(gain)
      gain.connect(compressor).connect(ctx.destination)
    } catch {
      ctx?.close?.().catch(() => {})
      ctx = null
    }
  }
  function master(on) {
    if (awake === on) return
    awake = on
    gain.gain.setValueAtTime(on ? 0.78 : 0, ctx.currentTime)
  }
  function switchAudio() {
    const play = seen && wanted()
    if (!ctx && play) open()
    if (!ctx) return
    // Тишина нужна сразу. Сам resume/suspend ждёт завершения предыдущей команды:
    // при наложении Chrome может сообщить running с остановившимися DSP-часами.
    if (!play) master(false)
    if (changing || ctx.state === 'closed') return
    if ((ctx.state === 'running') === play) {
      if (play) {
        master(true)
        flush()
      }
      return
    }
    changing = true
    master(false)
    const settled = (ok) => {
      changing = false
      if ((seen && wanted()) !== play) switchAudio()
      else if (ok && play && ctx.state === 'running') {
        master(true)
        flush()
      }
    }
    try {
      const operation = play ? ctx.resume() : ctx.suspend()
      operation.then(
        () => settled(true),
        () => settled(false)
      )
    } catch {
      settled(false)
    }
  }
  function stop(group = null) {
    for (const [cancel, type] of voices) {
      if (group && group !== type) continue
      cancel()
      voices.delete(cancel)
    }
    if (motor && group !== 'music') {
      motor.stop()
      motor = null
    }
  }
  function play(group, notes) {
    const output = group === 'music' ? musicBus : fxBus
    for (const note of notes) {
      // Музыкальные ноты не могут вытеснить все короткие предупреждения.
      if (voices.size >= (group === 'music' ? 8 : 14)) return
      const cancel = renderVoice(ctx, output, noise, note, () => {
        voices.delete(cancel)
        if (mode === 'result' && voices.size === 0 && !pending) {
          tail = false
          switchAudio()
        }
      })
      voices.set(cancel, group)
    }
  }
  function flush() {
    if (!pending || !wanted() || ctx.state !== 'running') return
    const cue = pending
    pending = null
    play('effects', tonePlan(cue))
  }
  return {
    gesture() {
      seen = true
      if (wanted() && (!awake || ctx?.state !== 'running')) switchAudio()
    },
    sync(next, state) {
      const nextMusic = state.sound && state.soundMusic !== false
      const nextEffects = state.sound && state.soundEffects !== false
      if (mode === next && nextMusic === music && nextEffects === effects) return
      if (mode !== next) {
        stop()
        pending = null
        tail = false
      }
      mode = next
      music = nextMusic
      effects = nextEffects
      if (!music) stop('music')
      if (!effects) {
        stop('effects')
        pending = null
        tail = false
      }
      switchAudio()
    },
    reset() {
      stop()
      pending = null
      lastBeat = lastMotor = -1
    },
    cue(kind) {
      if (!effects || !seen || !tonePlan(kind).length || mode === 'off') return
      if (mode === 'result') {
        pending = kind
        tail = true
        switchAudio()
      } else if (awake && ctx?.state === 'running') play('effects', tonePlan(kind))
      else if (kind === 'start') pending = kind
    },
    drive(state, brake) {
      if (mode !== 'race' || !awake || ctx?.state !== 'running') return
      flush()
      if (effects && (!motor || state.elapsed - lastMotor >= 0.052 || motorBoost !== state.boost)) {
        const plan = enginePlan(state.level, state.v, state.max, state.boost, brake)
        if (motor) motor.update(plan)
        else motor = motorVoice(ctx, fxBus, noise, plan)
        lastMotor = state.elapsed
        motorBoost = state.boost
      }
      if (music) {
        if (score?.level !== state.level) {
          score = songFor(state.level)
          lastBeat = -1
        }
        const tick = Math.floor(state.elapsed * score.rate + 1e-8)
        if (tick !== lastBeat) {
          lastBeat = tick
          const beat = score.slots[tick % score.slots.length]
          play('music', state.boost || state.limit - state.elapsed < 5 ? beat.surge : beat.notes)
          if (state.progress >= 0.75 && beat.finale) play('music', beat.finale)
        }
      }
    },
  }
}
