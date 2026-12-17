import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
const manifest = await readFile('release/SHA256SUMS.txt', 'utf8')
const expected = new Set([
  'web.zip',
  'vk.zip',
  'ok.zip',
  'ok-paid.zip',
  'vk-paid.zip',
  'site.zip',
  'yandex.zip',
  'yandex-ads.zip',
  'yandex-restore.zip',
  'NeonRun.html',
])
for (const line of manifest.trim().split(/\r?\n/)) {
  const [hash, name] = line.split('  ')
  assert.ok(expected.delete(name), 'Unexpected or duplicate entry ' + name)
  const bytes = await readFile('release/' + name)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hash, name)
  const offline = name.endsWith('.html')
  const files = offline ? {} : unzipSync(bytes)
  const code = offline
    ? bytes.toString('utf8')
    : Object.entries(files)
        .filter(([path]) => path.endsWith('.js'))
        .map(([, data]) => Buffer.from(data).toString('utf8'))
        .join('\n')
  // Отложенный импорт может положить ненужный SDK в архив, даже если его не запрашивали.
  const vk = /^(vk|ok)(-paid)?\.zip$/.test(name)
  assert.equal(code.includes('vk-connect'), vk, name + ': VK Bridge')
  // Bridge перечисляет название метода и в рекламном режиме; вызывать его можно только в vk-paid и ok-paid.
  if (!vk) assert.ok(!code.includes('VKWebAppShowOrderBox'), name + ': VK order method')
  const paid = name === 'vk-paid.zip' || name === 'ok-paid.zip'
  assert.equal(/\.supportsAsync\(\s*['"`]VKWebAppShowOrderBox/.test(code), paid, name + ': VK order check')
  assert.equal(/\.send\(\s*['"`]VKWebAppShowOrderBox/.test(code), paid, name + ': VK order call')
  assert.equal(code.includes('YaGames'), name.startsWith('yandex'), name + ': YaGames')
  for (const method of ['getPayments', 'getPurchases', 'consumePurchase'])
    assert.equal(
      code.includes(method),
      ['yandex.zip', 'yandex-restore.zip'].includes(name),
      name + ': ' + method
    )
  assert.equal(code.includes('getCatalog'), name === 'yandex.zip', name + ': new offers')
  assert.equal(/\.purchase\(/.test(code), name === 'yandex.zip', name + ': purchase')
  if (name.startsWith('yandex'))
    for (const method of ['getPlayer', 'getData', 'setData', 'showRewardedVideo'])
      assert.ok(code.includes(method), name + ': ' + method)
  assert.equal(code.includes('auth.robokassa.ru'), name === 'site.zip', name + ': Robokassa')
  for (const indicator of ['web-start', 'web-current', '/shop', 'Войти · ', 'oauth.yandex.ru'])
    assert.equal(code.includes(indicator), name === 'site.zip', name + ': ' + indicator)
  if (offline) continue
  const site = name === 'site.zip'
  const html = Buffer.from(files['index.html']).toString('utf8')
  for (const path of ['favicon.png', 'preview.png', 'app-icon.png']) {
    assert.equal(!!files[path], site)
    assert.equal(html.includes(path), site)
  }
  assert.equal(html.includes('og:image'), site)
  if (site)
    for (const [file, art] of [
      ['preview.png', 'snippet-1120.png'],
      ['app-icon.png', 'icon.png'],
      ['favicon.png', 'favicon-32.png'],
    ])
      assert.deepEqual(Buffer.from(files[file]), await readFile('promo/' + art))
  const licenses = Buffer.from(files['licenses.txt']).toString('utf8')
  for (const dependency of ['@vkontakte/vk-bridge', '@swc/helpers'])
    assert.equal(licenses.includes(dependency), vk, name + ': ' + dependency)
  for (const path of ['index.html', 'licenses.txt']) assert.ok(files[path]?.length, name + ' / ' + path)
  assert.equal(
    Buffer.from(files['index.html']).toString('utf8').includes('/sdk.js'),
    name.startsWith('yandex'),
    name
  )
  for (const path of Object.keys(files)) {
    assert.ok(
      !/(^|\/)(?:\.env[^/]*|\.git|server|node_modules)(?:\/|$)|\.(?:sqlite|db|map|key|pem|jks|keystore|p12|pfx|dpapi)(?:$|-)/i.test(
        path
      ),
      'Unexpected file in ' + name + ': ' + path
    )
  }
}
assert.deepEqual([...expected], [])
console.log('Release hashes, structure and SDK modes OK')
