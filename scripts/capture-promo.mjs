import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { launchBrowser } from './browser.mjs'
import { installAudioFixture } from './audio-fixture.mjs'
import { fresh } from '../src/campaign.js'
import { lanes } from '../src/game.js'

const game = await readFile('release/NeonRun.html')
const browser = await launchBrowser()
const publication = process.argv.includes('--publication')
const silent = process.argv.includes('--silent')
const seconds = 12
const fps = 25
await mkdir('promo', { recursive: true })
await mkdir('dist', { recursive: true })

// Игровая страница не меняется. В отдельном профиле открываем нужную трассу и рулём идём к следующей арке.
async function capture(level, name, frames, format) {
  const mobile = format === 'mobile' || format === 'portrait'
  const video = format === 'video' || format === 'portrait'
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 360, height: 640 }
      : format === 'vk'
        ? { width: 1200, height: 600 }
        : video
          ? { width: 1280, height: 720 }
          : { width: 1280, height: 720 },
    hasTouch: mobile,
    isMobile: mobile,
    deviceScaleFactor: mobile ? 2 : 1,
  })
  try {
    await page.clock.install({ time: 0 })
    await page.clock.pauseAt(60000)
    await page.addInitScript(
      (data) => localStorage.setItem('neon_run_v1_cups:browser', JSON.stringify(data)),
      { ...fresh(), sound: false, stars: Array(level - 1).fill(3), level }
    )
    await page.route('**/*', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: game }))
    await page.goto('https://promo.invalid/')
    await page.waitForSelector('#go:enabled')
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.textContent('#course'), 'Трасса ' + String(level).padStart(2, '0'))
    let encoder, closed
    if (video) {
      // Та же партитура, что в игре, отдельно от звуков мотора и эффектов. Виртуальное время не замедляет аудио.
      if (!silent) {
        await installAudioFixture(page)
        const pcm = await page.evaluate(
          async ([level, seconds]) => {
            const { renderScore } = await window.audioFixture()
            const samples = new Uint8Array((await renderScore(level, seconds)).buffer)
            let bytes = ''
            for (let n = 0; n < samples.length; n += 8192)
              bytes += String.fromCharCode(...samples.subarray(n, n + 8192))
            return btoa(bytes)
          },
          [level, frames / fps]
        )
        await writeFile('dist/promo.f32', Buffer.from(pcm, 'base64'))
      }
      encoder = spawn(
        process.env.FFMPEG || 'ffmpeg',
        [
          '-loglevel',
          'error',
          '-y',
          '-f',
          'image2pipe',
          '-framerate',
          String(fps),
          '-vcodec',
          'mjpeg',
          '-i',
          'pipe:0',
          ...(silent ? ['-an'] : ['-f', 'f32le', '-ar', '24000', '-ac', '1', '-i', 'dist/promo.f32']),
          '-vf',
          'scale=in_range=full:out_range=tv,format=yuv420p,setsar=1',
          '-c:v',
          'libx264',
          '-threads',
          '2',
          '-crf',
          '22',
          '-preset',
          'medium',
          ...(silent
            ? []
            : ['-c:a', 'aac', '-b:a', '80k', '-af', 'afade=t=out:st=' + (frames / fps - 0.6) + ':d=0.6']),
          '-movflags',
          '+faststart',
          'promo/' + name,
        ],
        { stdio: ['pipe', 'ignore', 'inherit'] }
      )
      closed = once(encoder, 'close')
    }
    for (let n = 0; n < 3; n++) await page.clock.fastForward(40)
    if (name === 'mobile-2.jpg') {
      await page.tap('#menu')
      await page.tap('[data-act=daily]')
      await page.tap('[data-act=drive]')
      await page.tap('#scene')
    } else if (mobile) await page.tap('#go')
    else await page.keyboard.press('Enter')
    let key = ''
    for (let frame = 0; frame < frames; frame++) {
      const desired = await page.evaluate((lanes) => {
        const road = document.querySelector('#gate-lanes')
        const target = [...road.children].findIndex((el) => el.classList.contains('target'))
        const x = ((parseFloat(road.style.getPropertyValue('--driver')) - 50) * 0.96) / 50
        const dx = lanes[target] - x
        return Math.abs(dx) > 0.04 ? (dx > 0 ? 'ArrowRight' : 'ArrowLeft') : ''
      }, lanes)
      if (key !== desired) {
        if (key) await page.keyboard.up(key)
        if (desired) await page.keyboard.down(desired)
        key = desired
      }
      if (frame === 110 || frame === 231) await page.keyboard.down('Space')
      if (frame === 147 || frame === 259) await page.keyboard.up('Space')
      await page.clock.fastForward(1000 / fps)
      if (video) {
        const shot = await page.screenshot({ type: 'jpeg', quality: 92 })
        if (!encoder.stdin.write(shot)) await once(encoder.stdin, 'drain')
      }
    }
    if (video) {
      encoder.stdin.end()
      assert.equal((await closed)[0], 0)
    } else await page.screenshot({ path: 'promo/' + name, quality: 95 })
    assert.equal(await page.isVisible('dialog'), false)
    console.log(name, level, await page.textContent('#gate-distance'), await page.textContent('#speed'))
  } finally {
    await page.close()
  }
}
try {
  if (publication || process.argv.includes('--video')) {
    await capture(1, 'gameplay.mp4', fps * seconds, 'video')
    if (publication || !process.argv.includes('--landscape'))
      await capture(1, 'portrait.mp4', fps * seconds, 'portrait')
    if (publication)
      for (const format of ['video', 'portrait']) {
        for (const level of [161, 241]) await capture(level, format + '-' + level + '.mp4', fps * 5, format)
      }
  } else {
    await capture(1, 'action.jpg', 140, 'desktop')
    await capture(182, 'gameplay.jpg', 201, 'desktop')
    await capture(161, 'mobile.jpg', 132, 'mobile')
    await capture(1, 'mobile-2.jpg', 100, 'mobile')
    await capture(241, 'mobile-3.jpg', 154, 'mobile')
    await capture(482, 'desktop-3.jpg', 133, 'desktop')
    for (const [i, n] of [1, 161, 182, 241, 482].entries())
      await capture(n, 'vk-0' + (i + 1) + '.jpg', 103 + i * 10, 'vk')
  }
} finally {
  await browser.close()
}
