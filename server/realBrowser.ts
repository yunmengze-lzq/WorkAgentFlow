import { existsSync } from 'node:fs'

const chromeCandidates: Record<string, string[]> = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ],
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ],
  linux: [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/microsoft-edge',
  ],
}

export function detectRealBrowserExecutable(): string | undefined {
  const custom = process.env.WORKBENCH_CHROME_EXECUTABLE?.trim()
  if (custom && existsSync(custom)) return custom
  const candidates = chromeCandidates[process.platform] ?? []
  return candidates.find(path => existsSync(path))
}

export function stealthLaunchOptions(options: { channel?: 'chrome'; headless?: boolean; restoreSession?: boolean }) {
  const executablePath = !options.channel && !options.headless ? detectRealBrowserExecutable() : undefined
  const args = [
    '--disable-blink-features=AutomationControlled',
    ...(options.restoreSession ? ['--restore-last-session'] : []),
  ]
  return {
    ...(executablePath ? { executablePath } : options.channel ? { channel: options.channel } : {}),
    headless: options.headless ?? false,
    chromiumSandbox: true,
    acceptDownloads: false,
    ignoreDefaultArgs: ['--enable-automation'],
    args,
  }
}

export async function humanDelay(minMs: number, maxMs: number, fastMode = false): Promise<void> {
  if (fastMode || maxMs <= 0) return
  const span = Math.max(0, maxMs - minMs)
  const ms = minMs + Math.floor(Math.random() * (span + 1))
  if (ms > 0) await new Promise<void>(resolve => setTimeout(resolve, ms))
}
