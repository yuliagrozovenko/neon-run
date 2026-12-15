import { readFile } from 'node:fs/promises'

export async function installAudioFixture(page) {
  const files = ['campaign', 'score', 'audio']
  const sources = await Promise.all(files.map((name) => readFile('src/' + name + '.js', 'utf8')))
  await page.evaluate((sources) => {
    window.audioFixture = async () => {
      const blob = (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
      const campaign = blob(sources[0])
      const score = blob(sources[1].replace("'./campaign.js'", JSON.stringify(campaign)))
      const audio = blob(sources[2].replace("'./score.js'", JSON.stringify(score)))
      const modules = await Promise.all([import(audio), import(score)])
      for (const link of [audio, score, campaign]) URL.revokeObjectURL(link)
      const [{ noiseBuffer, renderVoice }, { compileScore }] = modules
      return {
        ...modules[0],
        compileScore,
        async renderScore(level, seconds, finale = false) {
          const ctx = new OfflineAudioContext(1, Math.round(24_000 * seconds), 24_000)
          const score = compileScore(level)
          const mix = ctx.createGain()
          mix.gain.value = 0.78
          const compressor = ctx.createDynamicsCompressor()
          compressor.threshold.value = -16
          compressor.ratio.value = 4
          mix.connect(compressor).connect(ctx.destination)
          const noise = noiseBuffer(ctx)
          for (let i = 0; i * score.step < seconds; i++) {
            const slot = score.slots[i % score.slots.length]
            const notes = finale && slot.finale ? [...slot.notes, ...slot.finale] : slot.notes
            for (const note of notes) renderVoice(ctx, mix, noise, { ...note, delay: i * score.step })
          }
          return (await ctx.startRendering()).getChannelData(0)
        },
      }
    }
  }, sources)
}
