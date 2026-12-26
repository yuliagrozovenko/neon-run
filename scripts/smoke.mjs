import { launchBrowser } from './browser.mjs'
import { readFile, mkdir } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import assert from 'node:assert/strict'
import { fresh, LEGACY_LEVELS } from '../src/campaign.js'
import { checkRace } from './smoke-race.mjs'
import { checkReplay } from './smoke-replay.mjs'
import { checkDaily } from './smoke-daily.mjs'
import { checkSprint } from './smoke-sprint.mjs'
import { checkInsets } from './smoke-insets.mjs'
import { checkAudio } from './smoke-audio.mjs'

const browser = await launchBrowser()
const errors = []
async function open(
  mode,
  {
    viewport = { width: 1280, height: 720 },
    seed = null,
    client = 'ok',
    clock = false,
    init = null,
    account = null,
  } = {}
) {
  const page = await browser.newPage({ viewport, hasTouch: true, reducedMotion: 'reduce' })
  page.setDefaultTimeout(16000)
  if (clock) {
    // Repeated pixel reads can switch Chromium from GPU to software rendering,
    // changing antialiasing between identical paused frames. Keep one backend.
    await page.addInitScript(() => {
      const native = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (kind, options) {
        if (kind === '2d' && this.id === 'scene') options = { ...options, willReadFrequently: true }
        return native.call(this, kind, options)
      }
    })
    await page.clock.install({ time: 0 })
    await page.clock.pauseAt(60000)
  }
  page.on('pageerror', (e) => errors.push(mode + ' ' + e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(mode + ' ' + m.text().slice(0, 200))
  })
  if (account) {
    await page.addInitScript((snapshot) => {
      localStorage.auth = 'true'
      window.account = { neon_run_v1_cups: snapshot }
    }, account)
  }
  if (seed) {
    const key = seed.level > LEGACY_LEVELS ? 'neon_run_v1_cups:browser' : 'neon_run_v1:browser'
    await page.addInitScript(([key, s]) => localStorage.setItem(key, JSON.stringify(s)), [key, seed])
  }
  const offline = mode === 'offline'
  const zip = offline
    ? { 'index.html': await readFile('release/NeonRun.html') }
    : unzipSync(await readFile('release/' + mode + '.zip'))
  if (!offline) assert.ok('index.html' in zip)
  if (mode === 'vk')
    await page.addInitScript((init) => {
      window.vkCalls = []
      window.addEventListener('message', (e) => {
        const { handler, params, type } = e.data
        if (type !== 'vk-connect') return
        window.vkCalls.push(handler)
        if (handler === 'VKWebAppInit' && init) {
          window.postMessage({ type: init.type, data: { insets: init.insets } }, '*')
          if (init.fail) {
            window.postMessage({ type: 'VKWebAppViewHide', data: {} }, '*')
            window.postMessage(
              {
                type: handler + 'Failed',
                data: { request_id: params.request_id, error_type: 'client_error', error_data: {} },
              },
              '*'
            )
            return
          }
        }
        window.postMessage(
          {
            type: handler + 'Result',
            data: { request_id: params.request_id, keys: [], first_name: 'Марина', result: true },
          },
          '*'
        )
      })
    }, init)
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    const file = url.pathname.slice(1)
    if (mode.startsWith('yandex') && file === 'sdk.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body: `
      document.documentElement.lang='und'; window.calls=[]; window.events={}
      window.YaGames={init:async()=>({
        environment:{i18n:{get lang(){calls.push('locale');return '${mode === 'yandex' ? 'ru' : 'en'}'}}},
        on:(k,fn)=>window.events[k]=fn,
        features:{LoadingAPI:{ready:()=>calls.push('ready')},GameplayAPI:{start:()=>calls.push('start'),stop:()=>calls.push('stop')}},
        auth:{openAuthDialog:async()=>{if(window.cancelLogin)throw new Error('Cancel');localStorage.auth='true'}},
        getPlayer:async()=>({getUniqueID:()=>localStorage.auth?'123':'guest',getName:()=>'Кира',
          isAuthorized:()=>!!localStorage.auth,
          getData:async()=>localStorage.auth?window.account||{}:{},
          setData:async(data)=>{calls.push('save'); if(data.neon_run_v1_cups)window.lastSave=data.neon_run_v1_cups}}),
        getPayments:async()=>{calls.push('payments');return {
          getCatalog:async()=>[{id:'prism_paint',price:'75 ЯН'}],
          getPurchases:async()=>localStorage.owned?[{productID:'prism_paint',purchaseToken:'permanent'}]:[],
          purchase:async({id,developerPayload})=>{localStorage.owned='yes';return {productID:id,purchaseToken:'synthetic',developerPayload}}
        }},
        adv:{showRewardedVideo:({callbacks:c})=>{if(window.holdAd){window.pendingAd=c;return}if(window.earn)c.onRewarded();c.onClose()}}
      })}
    `,
      })
    if (url.hostname === 'test.invalid' && zip[file])
      return route.fulfill({
        body: Buffer.from(zip[file]),
        contentType: {
          html: 'text/html; charset=utf-8',
          js: 'text/javascript',
          css: 'text/css',
          webp: 'image/webp',
          woff2: 'font/woff2',
          svg: 'image/svg+xml',
        }[file.split('.').pop()],
      })
    errors.push('Unexpected request: ' + url.href.slice(0, 150))
    return route.abort()
  })
  await page.goto('https://test.invalid/index.html?vk_user_id=23&vk_client=' + client)
  await page.waitForSelector('#go:enabled')
  return page
}
const act = (name) => '[data-act="' + name + '"]'
try {
  await mkdir('release/screens', { recursive: true })
  const page = await open('offline', { viewport: { width: 1060, height: 640 } })
  await page.screenshot({ path: 'release/screens/gameplay.jpg', quality: 92 })

  await page.tap('#go')
  await page.waitForSelector('#nitro')
  await page.keyboard.down('Space')
  await page.waitForFunction(() => Number(document.querySelector('#speed').textContent) > 40)
  await page.keyboard.up('Space')
  await page.click('#menu')
  await page.click(act('map'))
  assert.equal(await page.locator('.levels button:enabled').count(), 1)
  await page.click(act('back'))
  await page.click(act('play'))
  await page.close()
  const late = await open('web', {
    viewport: { width: 390, height: 844 },
    seed: { ...fresh(), level: 160, stars: Array(159).fill(3) },
  })
  assert.match(await late.textContent('#course'), /160/)
  await late.tap('#go')
  await late.waitForTimeout(360)
  await late.screenshot({ path: 'release/screens/mobile.jpg', quality: 88 })
  await late.close()
  console.log('Offline and web builds OK')
  await checkInsets(open)
  await checkRace(open)
  await checkReplay(open)
  await checkSprint(open)
  await checkDaily(open)
  await checkAudio(open)
  for (const [mode, client] of [
    ['vk', 'vk'],
    ['vk', 'ok'],
    ['yandex-ads', 'ya'],
    ['yandex-restore', 'ya'],
    ['yandex', 'ya'],
  ]) {
    const p = await open(mode, { client, viewport: { width: 672, height: 384 } })
    const click = (name) => p.click(act(name))
    await p.click('#menu')
    if (mode === 'vk') {
      assert.match(await p.textContent('#who'), client === 'ok' ? /Одноклассники/ : /ВКонтакте/)
      await click('profile')
      await p.waitForFunction(() => document.querySelector('#who')?.textContent.includes('Марина'))
      await click('shop')
      await click('ad')
      await p.waitForFunction(() => window.vkCalls.includes('VKWebAppStorageSet'))
      const calls = await p.evaluate(() => window.vkCalls)
      for (const method of ['Init', 'StorageGet', 'StorageSet', 'CheckNativeAds', 'ShowNativeAds'])
        assert.ok(calls.includes('VKWebApp' + method), method)
    } else {
      const boot = await p.evaluate(() => ({ lang: document.documentElement.lang, calls: window.calls }))
      assert.equal(boot.lang, 'ru')
      assert.ok(
        boot.calls.indexOf('locale') >= 0 && boot.calls.indexOf('locale') < boot.calls.indexOf('ready')
      )
      await click('login')
      await p.waitForSelector('dialog', { state: 'hidden' })
      await p.click('#menu')
      assert.match(await p.textContent('#who'), /Кира/)
      await click('shop')
      await click('ad')
      await p.waitForFunction(() =>
        document.querySelector('dialog').textContent.includes('Просмотр не завершён')
      )
      assert.match(await p.textContent('dialog p'), /^0 /)
      await p.evaluate(() => (window.earn = true))
      await click('ad')
      await p.waitForFunction(() => window.lastSave?.credits === 40)
      const calls = await p.evaluate(() => window.calls)
      assert.ok(calls.includes('ready'))
      assert.equal(calls.includes('payments'), mode !== 'yandex-ads')
      if (mode === 'yandex-ads') {
        // Свежий профиль Chromium получает только снимок из имитации облака.
        // Не переносим localStorage с первого устройства.
        const account = await p.evaluate(() => window.lastSave)
        const mobile = await open(mode, { client, account, viewport: { width: 360, height: 640 } })
        try {
          for (let launch = 0; launch < 2; launch++) {
            if (launch) await mobile.reload()
            await mobile.waitForSelector('#go:enabled')
            await mobile.click('#menu')
            assert.match(await mobile.textContent('#who'), /Кира/)
            await mobile.click(act('shop'))
            await mobile.waitForFunction(() =>
              document.querySelector('dialog p')?.textContent.startsWith('40 ')
            )
            assert.equal(await mobile.locator(act(4)).count(), 0)
            assert.equal(await mobile.evaluate(() => window.calls.includes('payments')), false)
          }
          console.log('Yandex ads: fresh mobile profile, cloud restore and restart OK (mock)')
        } finally {
          await mobile.close()
        }
      }
    }
    await p.waitForFunction(() => document.querySelector('dialog p')?.textContent.startsWith('40 '))
    if (mode === 'yandex') {
      await click(4)
      await p.waitForFunction(() => localStorage.owned)
      await p.reload()
      await p.waitForSelector('#go:enabled')
      await p.click('#menu')
      await click('shop')
      assert.match(await p.textContent(act(4)), /Выбрано/)
    } else {
      assert.equal(await p.locator(act(4)).count(), 0)
      if (mode === 'yandex-restore') {
        await p.evaluate(() => {
          localStorage.owned = 'yes'
        })
        await click('restore')
        await p.getByText('Покупки проверены', { exact: true }).waitFor()
        assert.match(await p.textContent(act(4)), /Выбрать/)
        assert.equal(await p.locator('[data-cost], #price').count(), 0)
      }
    }
    await p.close()
    console.log(mode, client, 'mock platform OK')
  }
  assert.deepEqual(errors, [])
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
