import { createHash, randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import type { AccountSnapshot, ConnectedPlatform } from '../shared/platformAccounts.ts'
import type { Data } from '../shared/workbench.ts'
import { clean, publicURL } from './instagramSources.ts'
import { savedPlatform, savePlatform } from './modelCredentials.ts'
import type { Store } from './store.ts'
import { AppError } from './validation.ts'

const douyin = 'https://open.douyin.com'
const xhs = 'https://openaccount.xiaohongshu.com'
const wechat = 'https://api.weixin.qq.com'

const object = (value: unknown): Data => value && typeof value === 'object' ? value as Data : {}
const list = (value: unknown): Data[] => Array.isArray(value) ? value.map(object) : []
const counter = (value: unknown) => typeof value === 'number' && value >= 0 && Number.isSafeInteger(value) ? value : undefined

export interface PlatformApp { id: string; secret: string }
interface Grant { appId: string; appRevision: string; access: string; account: string; expiresAt: number }
type OAuthPlatform = 'douyin' | 'xiaohongshu'

function appFor(platform: ConnectedPlatform) {
  const app = savedPlatform<PlatformApp>(platform)
  if (!app) throw new AppError('请先保存此平台开放应用的凭证。', 422)
  return app
}

const appRevision = (app: PlatformApp) => createHash('sha256').update(app.id + '\0' + app.secret).digest('hex')

function accountFor(platform: OAuthPlatform) {
  const item = savedPlatform<Grant>(platform === 'douyin' ? 'douyin-account' : 'xiaohongshu-account')
  const config = savedPlatform<PlatformApp>(platform)
  return item && config && item.appId === config.id && item.appRevision === appRevision(config) && item.expiresAt > Date.now() ? item : undefined
}

async function request(url: string | URL, platform: string, options?: RequestInit) {
  let result: Response
  try { result = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(20_000) }) }
  catch { throw new AppError(`${platform} 官方接口连接失败或超时。`, 502) }
  const urlInfo = new URL(url)
  const body = await (urlInfo.origin === wechat && ['/cgi-bin/comment/list', '/cgi-bin/freepublish/submit'].includes(urlInfo.pathname)
    ? result.text().then(text => JSON.parse(text, (key, value, context?: { source?: string }) =>
      ['user_comment_id', 'publish_id', 'msg_data_id'].includes(key) && typeof value === 'number' ? context?.source ?? value : value))
    : result.json()).catch(() => undefined)
  if (!result.ok || !body || typeof body !== 'object') throw new AppError(`${platform} 接口暂不可用（HTTP ${result.status}）。`, 502)
  return object(body)
}
export const wechatNumericId = (value: unknown) => {
  const id = typeof value === 'number' && Number.isSafeInteger(value) || typeof value === 'string' ? String(value) : ''
  return /^[1-9][0-9]{0,18}$/.test(id) ? id : undefined
}
export const wechatWireId = (id: string) => (JSON as typeof JSON & { rawJSON(value: string): object }).rawJSON(id)
const json = (payload: object): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
const form = (payload: Record<string, string>): RequestInit => ({ method: 'POST', body: new URLSearchParams(payload) })

async function wechatAccess(app: PlatformApp) {
  const token = await request(wechat + '/cgi-bin/stable_token', '微信公众号', json({
    grant_type: 'client_credential', appid: app.id, secret: app.secret, force_refresh: false,
  }))
  if (typeof token.access_token !== 'string') {
    const code = Number(token.errcode)
    if (code === 40164) {
      const address = typeof token.errmsg === 'string' ? /^invalid ip\s+([0-9a-f:.]+)[\s,]/i.exec(token.errmsg)?.[1] : undefined
      throw new AppError(`微信拒绝了本服务的出口 IP${address && isIP(address) ? ' ' + address : ''}（40164）。请在对应账号的开发设置中更新 IP 白名单，再检测一次。`, 422)
    }
    if (code === 40013 || code === 40125) throw new AppError('公众号 AppID 或 AppSecret 校验失败，请在平台接入中检查凭证。', 422)
    throw new AppError('公众号凭证校验失败，请检查 AppID、AppSecret 和服务器 IP 白名单。', 422)
  }
  return token.access_token
}

export function wechatDraftClient() {
  const app = appFor('wechat')
  return {
    account: appRevision(app),
    label: 'AppID 尾号 ' + app.id.slice(-6),
    access: () => wechatAccess(app),
    async call(path: '/cgi-bin/material/add_material' | '/cgi-bin/draft/add' | '/cgi-bin/draft/batchget' | '/cgi-bin/freepublish/batchget' | '/cgi-bin/freepublish/submit' | '/cgi-bin/freepublish/get' | '/cgi-bin/freepublish/getarticle' | '/cgi-bin/media/uploadimg' | '/cgi-bin/comment/list' | '/cgi-bin/comment/reply/add' | '/datacube/getarticletotaldetail', token: string, payload: FormData | object) {
      const current = savedPlatform<PlatformApp>('wechat')
      if (!current || appRevision(current) !== appRevision(app)) throw new AppError('公众号凭证已变更，请重新操作。', 409)
      const url = new URL(path, wechat)
      url.searchParams.set('access_token', token)
      if (path === '/cgi-bin/material/add_material') url.searchParams.set('type', 'image')
      const result = await request(url, '微信公众号', payload instanceof FormData ? { method: 'POST', body: payload } : json(payload))
      const code = Number(result.errcode)
      if (Number.isInteger(code) && code !== 0) {
        if (code === 48001) throw new AppError('公众号尚未获得这个接口的调用权限（48001）。可在公众号后台查看开发接口权限。', 422)
        throw new AppError(`微信公众号拒绝了请求（错误码 ${code}）。请检查接口权限和素材要求。`, code === -1 ? 502 : 422)
      }
      return result
    },
  }
}

export function accountStates(store: Store, origin?: string) {
  const wechatSnapshot = store.get<AccountSnapshot>('account-snapshots', 'wechat')
  return { douyinCallback: origin?.startsWith('https://') ? new URL('/oauth/douyin/callback', origin).href : undefined,
    platforms: {
      douyin: { configured: !!savedPlatform('douyin'), authorized: !!accountFor('douyin'), snapshot: store.get<AccountSnapshot>('account-snapshots', 'douyin') },
      xiaohongshu: { configured: !!savedPlatform('xiaohongshu'), authorized: !!accountFor('xiaohongshu') },
      wechat: { configured: !!savedPlatform('wechat'), authorized: !!wechatSnapshot, snapshot: wechatSnapshot },
    },
  }
}

export function douyinAuthorization(callback: string, state: string) {
  const url = new URL('/platform/oauth/connect/', douyin)
  url.search = new URLSearchParams({ client_key: appFor('douyin').id, response_type: 'code', scope: 'video.list', redirect_uri: callback, state }).toString()
  return url.href
}

export async function finishDouyin(code: string) {
  const app = appFor('douyin')
  const result = object((await request(douyin + '/oauth/access_token/', '抖音', form({
    client_key: app.id, client_secret: app.secret, grant_type: 'authorization_code', code,
  }))).data)
  const expires = Number(result.expires_in)
  if (Number(result.error_code) !== 0 || typeof result.access_token !== 'string' || typeof result.open_id !== 'string' || !(expires > 0)) {
    throw new AppError('抖音未确认授权，请核对回调域名和 video.list 权限。', 422)
  }
  if (savedPlatform<PlatformApp>('douyin')?.id !== app.id || savedPlatform<PlatformApp>('douyin')?.secret !== app.secret) throw new AppError('抖音应用凭证已变更，请重新授权。', 409)
  savePlatform('douyin-account', { appId: app.id, appRevision: appRevision(app), access: result.access_token, account: result.open_id, expiresAt: Date.now() + expires * 1000 })
}

export async function startXhsDevice() {
  const app = appFor('xiaohongshu')
  const result = await request(xhs + '/api/sns/v1/oauth2/device/code', '小红书', json({
    app_id: app.id, app_secret: app.secret, scopes: ['basic_info'], scene: 'web', client_name: '多 Agent 工作台',
  }))
  const data = object(result.data)
  const url = publicURL(data.verification_uri_complete)
  if (result.code !== 0 || typeof data.device_code !== 'string' || !url || url.origin !== xhs || url.pathname !== '/device') {
    throw new AppError('小红书无法创建扫码授权，请核对开放应用及 basic_info 权限。', 422)
  }
  return { appId: app.id, appSecret: app.secret, code: data.device_code, url: url.href, userCode: clean(data.user_code, 20),
    interval: Math.max(1000, Number(data.interval) * 1000 || 5000), expiresAt: Date.now() + Math.min(600, Number(data.expires_in) || 600) * 1000 }
}

export async function checkXhsDevice(device: Awaited<ReturnType<typeof startXhsDevice>>) {
  const app = appFor('xiaohongshu')
  if (app.id !== device.appId || app.secret !== device.appSecret) throw new AppError('应用凭证已变更，请重新开始授权。', 409)
  const result = await request(xhs + '/api/sns/v1/oauth2/device/token', '小红书', json({ app_id: app.id, app_secret: app.secret, device_code: device.code }))
  if (result.code === 37002 || result.code === 37009) return { state: result.code === 37009 ? 'scanned' : 'waiting' }
  const data = object(result.data)
  if (result.code !== 0 || typeof data.access_token !== 'string' || typeof data.open_id !== 'string') throw new AppError('小红书扫码授权未完成或已过期。', 422)
  const current = savedPlatform<PlatformApp>('xiaohongshu')
  if (!current || appRevision(current) !== appRevision(app)) throw new AppError('应用凭证已变更，请重新开始授权。', 409)
  const expiresAt = Number(data.expire_time) * 1000
  if (!(expiresAt > Date.now())) throw new AppError('小红书授权有效期无效，请重新开始。', 422)
  savePlatform('xiaohongshu-account', { appId: app.id, appRevision: appRevision(app), access: data.access_token, account: data.open_id, expiresAt })
  return { state: 'connected' }
}

function douyinRows(data: Data) {
  return list(data.list).flatMap(item => {
    const stats = object(item.statistics)
    const url = publicURL(item.share_url)
    const video = typeof item.video_id === 'string' && /^\d{8,24}$/.test(item.video_id) ? 'https://www.douyin.com/video/' + item.video_id : undefined
    const link = video ?? (url && ['www.douyin.com','www.iesdouyin.com','v.douyin.com'].includes(url.hostname) ? url.href : undefined)
    const date = typeof item.create_time === 'number' && item.create_time > 0 && item.create_time < 4.2e9 ? new Date(item.create_time * 1000).toISOString() : undefined
    const title = clean(item.title, 180)
    return title || link ? [{ title, url: link, date, views: counter(stats.play_count), likes: counter(stats.digg_count), comments: counter(stats.comment_count) }] : []
  })
}

export async function readAccount(store: Store, platform: 'douyin' | 'wechat') {
  const app = appFor(platform)
  let rows: AccountSnapshot['rows']
  if (platform === 'douyin') {
    const account = accountFor('douyin')
    if (!account) throw new AppError('请先完成抖音扫码授权，已过期时重新授权。', 422)
    const url = new URL('/video/list/', douyin)
    url.search = new URLSearchParams({ open_id: account.account, cursor: '0', count: '20' }).toString()
    const data = object((await request(url, '抖音', { headers: { 'access-token': account.access } })).data)
    if (Number(data.error_code) !== 0 || !Array.isArray(data.list)) throw new AppError('抖音没有返回视频列表，请检查 video.list 授权。', 422)
    rows = douyinRows(data)
  } else {
    const url = new URL('/cgi-bin/freepublish/batchget', wechat)
    url.searchParams.set('access_token', await wechatAccess(app))
    const data = await request(url, '微信公众号', json({ offset: 0, count: 10, no_content: 1 }))
    if (!Array.isArray(data.item) && data.item_count !== 0) throw new AppError('公众号无已发布文章读取权限，或接口暂不可用。', 422)
    rows = list(data.item).flatMap(entry => list(object(entry.content).news_item).map(article => {
      const url = publicURL(article.url ?? article.article_url)
      return { title: clean(article.title, 180), url: url?.hostname === 'mp.weixin.qq.com' ? url.href : undefined }
    })).filter(article => article.title || article.url)
  }
  if (savedPlatform<PlatformApp>(platform)?.secret !== app.secret || savedPlatform<PlatformApp>(platform)?.id !== app.id) throw new AppError('账号配置已变更，请重新读取。', 409)
  const snapshot: AccountSnapshot = { id: randomUUID(), platform, fetchedAt: Date.now(), rows: rows.slice(0, 20) }
  store.transaction(() => {
    store.put('account-snapshots', snapshot.id, snapshot, snapshot.fetchedAt)
    store.put('account-snapshots', platform, snapshot, snapshot.fetchedAt)
    store.event()
  })
  return snapshot
}

export function configurePlatform(store: Store, platform: ConnectedPlatform, app: PlatformApp) {
  const previous = savedPlatform<PlatformApp>(platform)
  savePlatform(platform, app)
  if (app.id !== previous?.id || app.secret !== previous?.secret) store.delete('account-snapshots', platform)
}

export async function readDouyinHotWord(niche: string) {
  const app = appFor('douyin')
  const access = object((await request(douyin + '/oauth/client_token/', '抖音', form({
    client_key: app.id, client_secret: app.secret, grant_type: 'client_credential',
  }))).data)
  if (Number(access.error_code) !== 0 || typeof access.access_token !== 'string') throw new AppError('抖音开放应用凭证不可用。', 422)
  const headers = { 'access-token': access.access_token }
  const hot = object((await request(douyin + '/hotsearch/sentences/', '抖音', { headers })).data)
  if (Number(hot.error_code) !== 0 || !Array.isArray(hot.list)) throw new AppError('此抖音应用未开通 hotsearch 权限。', 422)
  const exact = list(hot.list).find(item => item.sentence === niche.trim())
  if (!exact) throw new AppError('这个关键词当前不在抖音实时热点榜。可改用公开搜索或导入垂直领域数据。', 422)
  const url = new URL('/hotsearch/videos/', douyin)
  url.searchParams.set('hot_sentence', String(exact.sentence))
  const data = object((await request(url, '抖音', { headers })).data)
  if (Number(data.error_code) !== 0 || !Array.isArray(data.list)) throw new AppError('抖音没有返回对应热点词的视频。', 422)
  return douyinRows(data)
}
