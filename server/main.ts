import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { config } from 'dotenv'
import { createApp } from './app.ts'
import { previewRecipe } from './browserPreview.ts'
import type { BrowserPublisherOptions } from './browserPublishing.ts'
import { loadModelCredentials } from './modelCredentials.ts'
import { Store } from './store.ts'

config({ path: ['.env.local', '.env'], quiet: true })
const host = process.env.WORKBENCH_HOST || '127.0.0.1'
const port = Number(process.env.WORKBENCH_PORT || 4188)
const root = resolve(process.env.WORKBENCH_DATA || 'data')
const password = process.env.WORKBENCH_PASSWORD?.trim()
const origin = process.env.WORKBENCH_ORIGIN?.trim().replace(/\/$/, '')
const browserRecipe = process.env.WORKBENCH_BROWSER_PUBLISH_RECIPE?.trim()
const localDesktop = process.env.WORKBENCH_LOCAL_DESKTOP === 'true'
const localPreview = !browserRecipe && port > 0 && !origin && ['127.0.0.1', '::1', 'localhost'].includes(host)

if (password && password.length < 12) throw new Error('WORKBENCH_PASSWORD 至少需要 12 个字符。')
if (!['127.0.0.1', '::1', 'localhost'].includes(host) && (!password || !origin?.startsWith('https://'))) {
  throw new Error('非本机部署需要设置工作台密码和 HTTPS 的 WORKBENCH_ORIGIN。')
}
if (origin && new URL(origin).origin !== origin) throw new Error('WORKBENCH_ORIGIN 必须是完整来源地址，不包含路径。')

loadModelCredentials(resolve(root, 'model-credentials'))
const store = new Store(resolve(root, 'workbench.sqlite'))
const channel = process.env.WORKBENCH_BROWSER_CHANNEL === 'chrome' ||
  (process.platform === 'darwin' && existsSync('/Applications/Google Chrome.app')) ? 'chrome' : undefined
const profileDirectory = resolve(root, 'publisher-browser')
const browserPublisher: BrowserPublisherOptions | undefined = browserRecipe
  ? { recipe: JSON.parse(browserRecipe), profileDirectory, channel }
  : localPreview ? {
    recipe: previewRecipe(`http://${host === '::1' ? '[::1]' : host}:${port}`),
    profileDirectory: resolve(root, 'preview-browser'), channel, headless: true, previewToken: randomBytes(32).toString('hex'),
  } : undefined
const { app } = await createApp({
  store, artifactDirectory: resolve(root, 'artifacts'), frontendDirectory: resolve('dist'), password, origin, localDesktop,
  seedPreview: process.env.WORKBENCH_SEED_PREVIEW === 'true',
  showSamples: process.env.WORKBENCH_SEED_PREVIEW === 'true',
  browserPublisher,
  platformBrowser: process.platform !== 'linux' || process.env.DISPLAY || process.env.WAYLAND_DISPLAY ?
    { directory: root, channel } : undefined,
  xhsBrowserPublisher: { recipe: undefined, profileDirectory: resolve(root, 'xiaohongshu-browser'), channel, xiaohongshu: true },
})
export const address = await app.listen({ host, port })
console.log(`多 Agent 工作台 ${address}`)
function shutdown() {
  void app.close().then(() => store.close()).catch(error => {
    console.error('工作台关闭失败。', error)
    process.exitCode = 1
  })
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
