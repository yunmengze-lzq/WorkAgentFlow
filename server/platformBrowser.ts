import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, type BrowserContext, type Page } from 'playwright'
import { browserPlatformLinks, type BrowserPlatform, type PlatformBrowserStatus } from '../shared/platformAccounts.ts'
import { stealthLaunchOptions } from './realBrowser.ts'
import { AppError } from './validation.ts'

const hosts: Record<BrowserPlatform, string[]> = {
  wechat: ['mp.weixin.qq.com', 'open.weixin.qq.com'],
  douyin: ['creator.douyin.com', 'sso.douyin.com', 'www.douyin.com'],
  instagram: ['www.instagram.com', 'instagram.com'],
  tiktok: ['www.tiktok.com', 'tiktok.com'],
  facebook: ['business.facebook.com', 'www.facebook.com', 'facebook.com', 'accountscenter.facebook.com'],
  x: ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'],
}

export interface PlatformBrowserOptions {
  directory: string
  channel?: 'chrome'
}

function official(platform: BrowserPlatform, url: URL) {
  return url.protocol === 'https:' && hosts[platform].includes(url.host)
}

export async function inspectPlatformPage(platform: BrowserPlatform, page: Page): Promise<PlatformBrowserStatus> {
  const result = (state: PlatformBrowserStatus['state'], account?: string): PlatformBrowserStatus => ({
    available: true, state,
    ...(state === 'connected' && { checkedAt: Date.now(), account: account?.replace(/\s+/g, ' ').trim().slice(0, 80) || undefined }),
  })
  const url = new URL(page.url())
  if (!official(platform, url)) return result('unverified')
  const { hostname, pathname } = url
  const text = (match: RegExp) => page.getByText(match).filter({ visible: true }).first().isVisible()
  const has = (selector: string) => page.locator(selector).filter({ visible: true }).first().isVisible()
  if (/\/(?:login(?:\.php|page)?|checkpoint|challenge|passport|sso|two_factor)(?:\/|$)/i.test(pathname) ||
      await has('input[type="password"], input[autocomplete="one-time-code"]')) return result('waiting')

  if (platform === 'wechat') {
    if (hostname !== 'mp.weixin.qq.com' || pathname === '/' || await text(/^扫码登录$|^使用账号登录$|请使用微信扫码|请重新登录|登录超时|登录状态已失效|^安全验证$|^选择账号登录$/)) return result('waiting')
    const [name] = await page.locator('.weui-desktop-account__nickname:visible, .weui-desktop-account__name:visible').allTextContents()
    const menu = await text(/^(内容与互动|内容管理|文章管理|发表记录|新的创作|已发表|草稿箱|素材管理|数据看板|设置与开发)$/)
    return pathname.startsWith('/cgi-bin/') && (name || menu) ? result('connected', name) : result('unverified')
  }

  if (platform === 'instagram') {
    const inbox = await has('a[href^="/direct/inbox"]')
    const profile = await has('a[href^="/accounts/edit"], a[role="link"]:has(img[alt$="profile picture"]), a[role="link"]:has(img[alt$="的头像"])')
    if (inbox && profile) return result('connected')
  } else if (platform === 'x') {
    const switcher = page.getByTestId('SideNav_AccountSwitcher_Button')
    if (await switcher.isVisible()) {
      const [name] = await switcher.getByText(/^@[\w]{1,30}$/).allTextContents()
      return result('connected', name)
    }
  } else if (platform === 'facebook') {
    const suite = hostname === 'business.facebook.com' && pathname.startsWith('/latest/')
    if (suite && await text(/^(Create post|Notifications|创建帖子|创建贴文|建立貼文|通知|收件箱)$/i) &&
        await text(/^(Planner|Insights|All tools|Content|Inbox|内容|內容|规划工具|洞察报告|所有工具|收件匣)$/i)) return result('connected')
  } else if (platform === 'tiktok') {
    if (pathname.startsWith('/tiktokstudio/') &&
        await text(/^(Upload video|Select video(?: to upload)?|Upload files|上传视频|选择视频|選擇影片)$/i) &&
        await text(/^(Posts|Analytics|Comments|Monetization|帖子|分析|数据分析|评论|收益)$/i)) return result('connected')
  } else if (hostname === 'creator.douyin.com') {
    if (await text(/^(作品管理|内容管理|发布作品|发布视频)$/) &&
        await text(/^(数据中心|数据概览|创作服务|互动管理|评论管理|账号管理|帐号管理)$/)) return result('connected')
    if (pathname === '/' && await text(/^抖音创作者的一站式创作与服务平台$/)) return result('waiting')
  }
  if (await text(/^(Log in|Sign in|Login|登录|登入|扫码登录|请先登录|请使用抖音扫码登录|Log into Facebook)$/i)) return result('waiting')
  return result('unverified')
}

export function platformBrowser(platform: BrowserPlatform, options?: PlatformBrowserOptions) {
  const login = browserPlatformLinks[platform]
  const marker = options && join(options.directory, '.login-verified')
  let saved = !!marker && existsSync(marker)
  let context: Promise<BrowserContext> | undefined
  let tab: Promise<Page> | undefined

  function browser() {
    if (!options) throw new AppError('此工作台主机没有可打开的桌面浏览器。', 409)
    context ??= (async () => {
      await mkdir(options.directory, { recursive: true, mode: 0o700 })
      const session = await chromium.launchPersistentContext(options.directory, {
        ...stealthLaunchOptions({ channel: options.channel, headless: false, restoreSession: true }),
        timeout: 12_000,
      })
      session.once('close', () => { context = undefined; tab = undefined })
      return session
    })().catch(() => { context = undefined; throw new AppError('无法启动浏览器，请确认工作台主机的桌面会话可用。', 503) })
    return context
  }

  async function navigate(page: Page) {
    try { await page.goto(login, { waitUntil: 'domcontentloaded', timeout: 15_000 }) }
    catch {
      if (!official(platform, new URL(page.url()))) throw new AppError('平台网页暂时打不开，请检查工作台主机的网络后重试。', 502)
    }
  }

  async function openTab() {
    const active = await tab
    if (active?.isClosed()) tab = undefined
    tab ??= (async () => {
      const session = await browser()
      // Keep a partially completed login or editor in its original tab.
      const restored = [...session.pages()].reverse().find(candidate => official(platform, new URL(candidate.url())))
      if (restored) return restored
      const page = session.pages().find(candidate => candidate.url() === 'about:blank') ?? await session.newPage()
      await navigate(page)
      return page
    })().catch(cause => { tab = undefined; throw cause })
    return tab
  }

  async function read(page: Page) {
    const unavailable: PlatformBrowserStatus = { available: true, state: 'unverified' }
    const current = await inspectPlatformPage(platform, page).catch(() => unavailable)
    if (current.state === 'connected') return { page, status: current }
    for (const other of page.context().pages()) {
      if (page === other) continue
      const status = await inspectPlatformPage(platform, other).catch(() => unavailable)
      if (status.state === 'connected') {
        tab = Promise.resolve(other)
        return { page: other, status }
      }
    }
    return { page, status: current }
  }

  async function remember(status: PlatformBrowserStatus) {
    if (status.state === 'connected' && marker && !saved) {
      await writeFile(marker, '', { mode: 0o600 })
      saved = true
    }
    return status
  }

  return {
    async open() {
      const initial = await openTab()
      const { page } = await read(initial)
      if (!official(platform, new URL(page.url()))) {
        // Leave any account-provider prompt intact and return to the known platform URL.
        const next = await page.context().newPage()
        await navigate(next)
        tab = Promise.resolve(next)
        await next.bringToFront()
        return remember((await read(next)).status)
      }
      await page.bringToFront()
      return remember((await read(page)).status)
    },
    async check(activeOnly = false): Promise<PlatformBrowserStatus> {
      if (!options) return { available: false, state: 'closed' }
      const existing = await tab
      if (activeOnly && (!existing || existing.isClosed())) return { available: true, state: saved ? 'saved' : 'closed' }
      return remember((await read(existing && !existing.isClosed() ? existing : await openTab())).status)
    },
    async withExisting<T>(task: (session: BrowserContext) => Promise<T>) {
      const session = await context
      if (!session || !session.pages().length) throw new AppError('工作台未找到本次发布保留的浏览器窗口。请在公众号后台核对发表记录。', 409)
      return task(session)
    },
    async withHome<T>(task: (page: Page) => Promise<T>) {
      const { page, status } = await read(await openTab())
      if (status.state !== 'connected') throw new AppError('请先登录并检测微信公众号网页。', 409)
      const session = page.context()
      const home = session.pages().find(candidate => official(platform, new URL(candidate.url())) && new URL(candidate.url()).pathname === '/cgi-bin/home')
        ?? await session.newPage()
      if (home.url() === 'about:blank') await navigate(home)
      if ((await inspectPlatformPage(platform, home)).state !== 'connected') throw new AppError('公众号首页的登录已失效。', 409)
      return task(home)
    },
    async close() { await (await context?.catch(() => undefined))?.close() },
  }
}
