import { chromium } from 'playwright-core'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export function launchBrowser() {
  const candidates = [
    chromium.executablePath(),
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
      .filter(Boolean)
      .flatMap((dir) => [
        join(dir, 'Google/Chrome/Application/chrome.exe'),
        join(dir, 'Microsoft/Edge/Application/msedge.exe'),
      ]),
  ]
  const executablePath = process.env.CHROMIUM || candidates.find((file) => existsSync(file))
  if (!executablePath || !existsSync(executablePath))
    throw new Error(
      'Для npm run smoke установите Chrome, Edge или Chromium либо укажите путь к браузеру в CHROMIUM.'
    )
  return chromium.launch({ executablePath, args: ['--enable-unsafe-swiftshader'] })
}
