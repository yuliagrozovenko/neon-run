import { build } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

// На Android не подключаем сайт, VK, ОК или Яндекс даже при подмене URL.
const license = (
  await Promise.all(
    ['nunito', 'russo-one'].map((font) => readFile('node_modules/@fontsource/' + font + '/LICENSE', 'utf8'))
  )
).join('\n')
for (const mode of ['rustore', 'rustore-demo']) {
  const outDir = 'dist/' + mode
  await build({
    mode,
    build: { outDir, emptyOutDir: true },
    logLevel: 'warn',
    plugins: [
      {
        name: 'android-adapters',
        enforce: 'pre',
        resolveId(id, importer) {
          if (!importer?.replaceAll('\\', '/').endsWith('/src/session.js')) return
          if (id === './platform.js') return resolve('src/android-platform.js')
          if (id === './boutique.js') return resolve('src/android-shop.js')
        },
      },
      viteSingleFile(),
    ],
  })
  const path = outDir + '/index.html'
  const html = (await readFile(path, 'utf8'))
    .replace(
      '<head>',
      `<head>
    <meta name="channel" content="${mode}">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">`
    )
    .replace('<div id="dash" hidden>', '<div id="dash" hidden><button id="brake">Тормоз</button>')
    .replace(
      '<body>',
      `<body>
    <aside id="boot-failed" hidden style="position:fixed;inset:0;padding:24px;z-index:10;background:#110d30;color:white">
    Не удалось загрузить заезд. Обновите Android System WebView или Chrome, затем снова откройте игру.
    </aside>
    <script>setTimeout(function(){if(!window.neonAndroid)document.getElementById('boot-failed').hidden=false},15000)</script>`
    )
  assert.ok(
    html.includes('window.neonAndroid') &&
      html.includes('Content-Security-Policy') &&
      html.includes('id="brake"')
  )
  assert.equal(html.includes('Получить без списания'), mode === 'rustore-demo')
  assert.ok(
    !/YaGames|VKWebApp|auth\.robokassa|<script[^>]*\ssrc=|\/api\/game\/|getPayments|vk-connect/.test(html)
  )
  await writeFile(path, html + '\n<!--\n' + license.replaceAll('--', '- -') + '\n-->')
}
