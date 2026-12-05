export const connectedPlatforms = ['xiaohongshu', 'douyin', 'wechat'] as const
export type ConnectedPlatform = typeof connectedPlatforms[number]
export const browserPlatformLinks = {
  wechat: 'https://mp.weixin.qq.com/',
  douyin: 'https://creator.douyin.com/',
  instagram: 'https://www.instagram.com/',
  tiktok: 'https://www.tiktok.com/tiktokstudio/upload',
  facebook: 'https://business.facebook.com/latest/home',
  x: 'https://x.com/home',
} as const
export type BrowserPlatform = keyof typeof browserPlatformLinks
export function hasPlatformBrowser(value: string): value is BrowserPlatform {
  return Object.hasOwn(browserPlatformLinks, value)
}
export interface PlatformBrowserStatus {
  available: boolean
  state: 'closed' | 'saved' | 'waiting' | 'connected' | 'unverified'
  account?: string
  checkedAt?: number
}
export interface AccountSnapshot {
  id: string
  platform: ConnectedPlatform | SocialPlatform
  fetchedAt: number
  rows: { title: string; url?: string; date?: string; views?: number; likes?: number; comments?: number }[]
}
export type AccountsState = {
  douyinCallback?: string
  xhsBrowser?: { available: boolean; account?: string; checkedAt?: number }
  platforms: Record<ConnectedPlatform, { configured: boolean; authorized: boolean; snapshot?: AccountSnapshot }>
}
export interface WechatConnectionCheck {
  account: string
  checks: { key: 'drafts' | 'published'; available: boolean; message?: string }[]
}
export const wechatLinks = {
  developer: 'https://developers.weixin.qq.com/platform/',
  credentials: 'https://developers.weixin.qq.com/doc/oplatform/developers/dev/appid.html',
  authorization: 'https://developers.weixin.qq.com/doc/oplatform/Third-party_Platforms/2.0/Before_Develop/Authorization_Process_Technical_Description.html',
  publish: 'https://developers.weixin.qq.com/doc/subscription/api/public/api_freepublish_submit.html',
}
export function wechatArticleLink(value: string): string | undefined {
  try {
    const url = new URL(value)
    if (url.origin !== 'https://mp.weixin.qq.com' || url.username || url.password) return undefined
    if (/^\/s\/[a-zA-Z0-9_-]+$/.test(url.pathname)) return url.origin + url.pathname
    if (url.pathname !== '/s') return undefined
    const biz = url.searchParams.get('__biz')
    const mid = url.searchParams.get('mid')
    const idx = url.searchParams.get('idx')
    const sn = url.searchParams.get('sn')
    if (!biz || !/^[A-Za-z0-9+/=]+$/.test(biz) || !mid || !/^\d+$/.test(mid) ||
      !idx || !/^[1-9]\d*$/.test(idx) || !sn || !/^[a-f0-9]+$/i.test(sn)) return undefined
    return url.origin + '/s?' + new URLSearchParams({ __biz: biz, mid, idx, sn })
  } catch { return undefined }
}

export interface WechatDraftReceipt {
  source?: 'browser'
  status: 'saving' | 'saved' | 'failed' | 'unknown'
  updatedAt: number
  title: string
  mediaId?: string
  accountLabel?: string
  message?: string
  draftSaveRequested?: boolean
  publication?: { status: 'submitting' | 'pending' | 'published' | 'failed' | 'unknown'; at: number; id?: string; url?: string; articleId?: string; msgDataId?: string; index?: number; submittedAt?: number; confirmedAt?: number; editorOpenedAt?: number; browserStep?: 'opening' | 'opened' | 'confirming' | 'confirmed'; receiptChecks?: number; receiptSource?: 'operator'; attention?: 'verify' | 'confirm' | 'editor'; message: string }
}
import type { SocialPlatform } from './social.ts'

