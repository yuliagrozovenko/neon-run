import { readFileSync } from 'node:fs'
import { defineConfig, loadEnv } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
export default defineConfig(({ mode }) => ({
  base: './',
  server: { allowedHosts: [loadEnv(mode, process.cwd(), 'GAME_').GAME_HOST].filter(Boolean) },
  plugins: [
    ...(mode === 'offline' ? [viteSingleFile()] : []),
    {
      name: 'publication',
      generateBundle() {
        if (mode !== 'site') return
        for (const [fileName, source] of [
          ['preview.png', 'snippet-1120.png'],
          ['app-icon.png', 'icon.png'],
          ['favicon.png', 'favicon-32.png'],
        ]) {
          this.emitFile({
            type: 'asset',
            fileName,
            source: readFileSync(new URL('./promo/' + source, import.meta.url)),
          })
        }
      },
      transformIndexHtml(html) {
        if (mode === 'production' || mode === 'site') {
          html = html.replace('<head>', '<head>\n    <meta name="format-detection" content="telephone=no" />')
        }
        if (mode === 'production') {
          const preview = `
    <meta property="og:title" content="Неоновый заезд" />
    <meta property="og:type" content="website" />
    <meta property="og:locale" content="ru_RU" />
    <meta property="og:description" content="Поймайте световой коридор и обгоните призрака своего лучшего заезда на неоновой трассе." />`
          html = html.replace('</head>', preview + '\n  </head>')
        }
        if (mode === 'site') {
          // Без подтверждённого домена не указываем чужой абсолютный адрес.
          const origin = process.env.GAME_WEB_ORIGIN || ''
          if (origin && (!origin.startsWith('https://') || new URL(origin).origin !== origin))
            throw Error('GAME_WEB_ORIGIN должен быть HTTPS origin')
          const meta = [
            '<link rel="icon" href="/favicon.png">',
            '<link rel="apple-touch-icon" href="/app-icon.png">',
            '<meta property="og:image:width" content="1120">',
            '<meta property="og:image:height" content="630">',
            '<meta property="og:image:alt" content="Автомобиль на неоновой трассе">',
            '<meta property="og:type" content="website">',
            '<meta property="og:title" content="Неоновый заезд">',
            '<meta property="og:description" content="Откройте 500 трасс и обгоните призрака своего лучшего заезда.">',
            '<meta property="og:image" content="' + origin + '/preview.png">',
            origin ? '<meta property="og:url" content="' + origin + '/">' : '',
          ]
          return html
            .replace('<link rel="icon" href="data:," />', meta.join('\n'))
            .replace('<!-- platform -->', '')
        }
        return html.replace(
          '<!-- platform -->',
          mode.startsWith('yandex') ? '<script src="/sdk.js"></script>' : ''
        )
      },
    },
  ],
  build: { chunkSizeWarningLimit: 700, target: 'es2022' },
}))
