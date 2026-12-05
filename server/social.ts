import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { z } from 'zod'
import type { AccountSnapshot } from '../shared/platformAccounts.ts'
import { researchPlatforms, type ResearchItem, type ResearchMetric } from '../shared/research.ts'
import { canSchedulePublish, socialPlatforms, type PublishJob, type PublishPlatform, type PublishTarget, type SocialPlatform } from '../shared/social.ts'
import type { Data } from '../shared/workbench.ts'
import { clean, publicURL, searchTopic } from './instagramSources.ts'
import { instagramCredential, savedPlatform, savePlatform } from './modelCredentials.ts'
import type { Store } from './store.ts'
import { AppError } from './validation.ts'

const xApi = 'https://api.x.com/2'
const graph = 'https://graph.facebook.com/v27.0'
const tiktokApi = 'https://open.tiktokapis.com/v2'
const instagramApi = 'https://graph.instagram.com/v25.0'
type SocialAccount = { id: string; name: string; token: string; searchToken?: string }
const data = (value: unknown): Data => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {}
const rows = (value: unknown) => Array.isArray(value) ? value.map(data) : []
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
const token = z.string().trim().regex(/^[!-~]{1,2048}$/)
export const socialSettings = z.object({ token, searchToken: token.optional() })
export const socialPlatform = z.enum(socialPlatforms)

class SocialRequestError extends AppError {
  constructor(platform: SocialPlatform | 'instagram', readonly uncertain: boolean, status?: number) {
    super(status ? researchPlatforms[platform].label + ' 接口返回 HTTP ' + status + '。请核对权限、额度和授权有效期。'
      : researchPlatforms[platform].label + ' 未返回可确认的响应。', 502)
  }
}

async function request(platform: SocialPlatform | 'instagram', url: string, access: string, payload?: object) {
  let response: Response
  try {
    response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: 'Bearer ' + access, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      ...(payload ? { method: 'POST', body: JSON.stringify(payload) } : {}) })
  } catch { throw new SocialRequestError(platform, true) }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new SocialRequestError(platform, response.status >= 500, response.status)
  }
  const result = data(await response.json().catch(() => undefined))
  if (!Object.keys(result).length) throw new SocialRequestError(platform, true)
  return result
}

function tiktokData(response: Data) {
  if (data(response.error).code !== 'ok') throw new AppError('TikTok 未授权此操作，或令牌已过期。', 422)
  return data(response.data)
}

export function socialStates(store: Store) {
  return Object.fromEntries(socialPlatforms.map(platform => {
    const account = savedPlatform<SocialAccount>(platform)
    return [platform, { account: account && { id: account.id, name: account.name },
      officialSearch: platform === 'x' && !!account?.searchToken,
      snapshot: store.get<AccountSnapshot>('account-snapshots', platform) }]
  }))
}

export async function connectSocial(store: Store, platform: SocialPlatform, settings: z.infer<typeof socialSettings>) {
  const access = settings.token
  let identity: Data
  if (platform === 'x') identity = data((await request(platform, xApi + '/users/me', access)).data)
  else if (platform === 'facebook') {
    identity = await request(platform, graph + '/me?fields=id,name,category', access)
    if (typeof identity.category !== 'string' || !identity.category) throw new AppError('请提供 Facebook Page Access Token。', 422)
  } else identity = data(tiktokData(await request(platform, tiktokApi + '/user/info/?fields=open_id,display_name', access)).user)
  const id = platform === 'tiktok' ? identity.open_id : identity.id
  const name = clean(identity.username ?? identity.name ?? identity.display_name, 120)
  if (typeof id !== 'string' || !/^[\w-]{1,120}$/.test(id) || !name) throw new AppError('平台未返回可验证的目标账号。', 422)
  const previous = savedPlatform<SocialAccount>(platform)
  const searchToken = platform === 'x' ? settings.searchToken ?? previous?.searchToken : undefined
  savePlatform(platform, { id, name, token: access, ...(searchToken ? { searchToken } : {}) })
  if (previous?.id !== id) store.delete('account-snapshots', platform)
  store.event()
  return socialStates(store)
}

export async function readSocial(store: Store, platform: SocialPlatform) {
  const account = savedPlatform<SocialAccount>(platform)
  if (!account) throw new AppError('请先连接平台账号。', 422)
  let posts: AccountSnapshot['rows']
  if (platform === 'x') {
    const result = await request(platform, xApi + '/users/' + account.id + '/tweets?max_results=20&exclude=replies,retweets&tweet.fields=created_at,public_metrics', account.token)
    posts = rows(result.data).flatMap(post => {
      if (typeof post.id !== 'string' || !/^\d+$/.test(post.id)) return []
      const metrics = data(post.public_metrics)
      return [{ title: clean(post.text, 450), url: 'https://x.com/i/status/' + post.id, date: clean(post.created_at, 40), likes: count(metrics.like_count), comments: count(metrics.reply_count), views: count(metrics.impression_count) }]
    })
  } else if (platform === 'facebook') {
    const result = await request(platform, graph + '/' + account.id + '/posts?fields=message,permalink_url,created_time&limit=20', account.token)
    posts = rows(result.data).map(post => ({ title: clean(post.message, 450) || 'Facebook 帖子', url: platformURL(platform, post.permalink_url), date: clean(post.created_time, 40) }))
  } else {
    const result = tiktokData(await request(platform, tiktokApi + '/video/list/?fields=id,title,video_description,share_url,view_count,like_count,comment_count', account.token, { max_count: 20 }))
    posts = rows(result.videos).map(post => ({ title: clean(post.title ?? post.video_description, 450), url: platformURL(platform, post.share_url), views: count(post.view_count), likes: count(post.like_count), comments: count(post.comment_count) }))
  }
  if (savedPlatform<SocialAccount>(platform)?.token !== account.token) throw new AppError('账号授权已变更，请重新读取。', 409)
  const snapshot: AccountSnapshot = { id: randomUUID(), platform, fetchedAt: Date.now(), rows: posts }
  store.transaction(() => {
    store.put('account-snapshots', platform, snapshot, snapshot.fetchedAt)
    store.put('account-snapshots', snapshot.id, snapshot, snapshot.fetchedAt)
    store.event()
  })
  return snapshot
}

function platformURL(platform: SocialPlatform, value: unknown) {
  const url = publicURL(value)
  const host = researchPlatforms[platform].host
  return url && (url.hostname === host || url.hostname === 'www.' + host) ? url.href : undefined
}

export async function searchRecentX(niche: string, metric: ResearchMetric) {
  const access = savedPlatform<SocialAccount>('x')?.searchToken
  if (!access) return
  const query = '"' + searchTopic(niche) + '" -is:retweet -is:reply'
  const params = new URLSearchParams({ query, max_results: '100', 'tweet.fields': 'created_at,public_metrics', sort_order: 'relevancy' })
  const result = await request('x', xApi + '/tweets/search/recent?' + params, access)
  const field = { likes: 'like_count', comments: 'reply_count', views: 'impression_count', saves: 'bookmark_count' }[metric]
  const items: ResearchItem[] = rows(result.data).flatMap(post => {
    if (typeof post.id !== 'string' || !/^\d+$/.test(post.id)) return []
    const observation = clean(post.text, 700)
    const value = count(data(post.public_metrics)[field])
    return [{ url: 'https://x.com/i/status/' + post.id, title: observation.slice(0, 120), observation,
      date: clean(post.created_at, 40), count: value, proof: value === undefined ? undefined : 'X API · public_metrics.' + field }]
  })
  return { items, queries: [query] }
}

export function publishingTarget(platform: unknown): PublishTarget {
  if (!canSchedulePublish(platform)) throw new AppError('此平台目前只生成交付资料。', 422)
  const account = publishAccount(platform)
  if (!account) throw new AppError('请先在「设置 → 平台接入」连接发布账号。', 422)
  return { platform, accountId: account.id, accountName: account.name }
}

function publishAccount(platform: PublishPlatform) {
  if (platform !== 'instagram') return savedPlatform<SocialAccount>(platform)
  const account = instagramCredential()
  return account && { id: account.user, name: account.user, token: account.token }
}

function publicPhoto(value: unknown) {
  const url = publicURL(value)
  if (!url || isIP(url.hostname.replace(/^\[|\]$/g, '')) || !url.hostname.includes('.') ||
    /\.(?:localhost|local|test|internal|invalid|lan|home|onion)\.?$/i.test(url.hostname)) return
  return url.href
}

export function preparePublishing(runId: string, target: PublishTarget, calendar: unknown, now = Date.now()): PublishJob[] {
  if (publishingTarget(target.platform).accountId !== target.accountId) throw new AppError('发布账号已变更。请重新发起任务并确认账号。', 409)
  const posts = z.array(z.object({ title: z.string().trim().min(1).max(250), caption: z.string().trim().min(1).max(4000),
    date: z.iso.date(), time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    imageUrl: z.string().optional() })).min(1).max(14).safeParse(calendar)
  if (!posts.success) throw new AppError('发布需要完整的正文和每条内容的北京时间。', 422)
  if (new Set(posts.data.map(post => post.caption.normalize('NFKC').replace(/\s+/g, ' '))).size !== posts.data.length) throw new AppError('有重复文案，请修改后再确认排期。', 422)
  return posts.data.map((post, index) => {
    const at = Date.parse(post.date + 'T' + post.time + ':00+08:00')
    if (at <= now) throw new AppError('有发布时间已过，请重新发起并选择未来的首日。', 422)
    if (target.platform === 'x' && xLength(post.caption) > 280) throw new AppError('X 第 ' + (index + 1) + ' 条文案超过 280 字符（中日韩文字按权重计算）。', 422)
    const imageUrl = target.platform === 'instagram' ? publicPhoto(post.imageUrl) : undefined
    if (target.platform === 'instagram' && (!imageUrl || Array.from(post.caption).length > 2200)) {
      throw new AppError('Instagram 第 ' + (index + 1) + ' 条需要可公开访问的 JPEG 链接，文案最多 2200 字符。', 422)
    }
    return { id: runId + ':' + index, runId, target, title: post.title, caption: post.caption, at, status: 'scheduled', ...(imageUrl ? { imageUrl } : {}) }
  })
}

function xLength(value: string) {
  return value.replace(/https?:\/\/[^\s]+/g, 'x'.repeat(23)).normalize('NFC').split(' ').reduce((total, word, index) => total + (index ? 1 : 0)
    + Array.from(word).reduce((length, char) => {
      const point = char.codePointAt(0)!
      return length + (point <= 0x10ff || point >= 0x2000 && point <= 0x200d || point >= 0x2010 && point <= 0x201f || point >= 0x2032 && point <= 0x2037 ? 1 : 2)
    }, 0), 0)
}

function saveJob(store: Store, job: PublishJob) {
  store.transaction(() => { store.put('publish-jobs', job.id, job, job.at); store.event() })
}

export function recoverPublishing(store: Store) {
  for (const job of store.list<PublishJob>('publish-jobs', -1)) {
    if (job.status === 'sending') saveJob(store, { ...job, status: 'unknown', detail: '服务中断，平台可能已接收。请先核对平台后台。' })
  }
}

export async function sendDuePosts(store: Store, now = Date.now()) {
  if (store.list<PublishJob>('publish-jobs', -1).some(job => job.status === 'sending')) return
  const due = store.list<PublishJob>('publish-jobs', -1).filter(job => job.status === 'scheduled' && job.at <= now).sort((a, b) => a.at - b.at)
  for (const job of due) {
    if (store.get<PublishJob>('publish-jobs', job.id)?.status !== 'scheduled') continue
    if (now - job.at > 60 * 60_000) { saveJob(store, { ...job, status: 'failed', detail: '发布窗口已过，未提交至平台。' }); continue }
    const { platform, accountId } = job.target
    const account = publishAccount(platform)
    if (!account || account.id !== accountId) { saveJob(store, { ...job, status: 'failed', detail: '已授权的账号与审批目标不一致。' }); continue }
    saveJob(store, { ...job, status: 'sending' })
    try {
      const result = platform === 'x' ? data((await request(platform, xApi + '/tweets', account.token, { text: job.caption })).data)
        : platform === 'facebook' ? await request(platform, graph + '/' + accountId + '/feed', account.token, { message: job.caption })
        : await postInstagram(job, account.token)
      if (typeof result.id !== 'string' || !/^\d+(?:_\d+)?$/.test(result.id)) throw new SocialRequestError(platform, true)
      const url = platform === 'x' ? 'https://x.com/i/status/' + result.id : platform === 'facebook' ? 'https://www.facebook.com/' + result.id :
        typeof result.permalink === 'string' ? result.permalink : undefined
      saveJob(store, { ...job, status: 'sent', url, remoteId: result.id })
    } catch (cause) {
      const uncertain = cause instanceof SocialRequestError ? cause.uncertain : !(cause instanceof AppError)
      saveJob(store, { ...job, status: uncertain ? 'unknown' : 'failed',
        detail: !uncertain && cause instanceof AppError ? cause.message : '平台可能已接收。请核对平台后台。' })
    }
  }
}

async function postInstagram(job: PublishJob, token: string) {
  const endpoint = instagramApi + '/' + job.target.accountId
  let container: Data
  try {
    container = await request('instagram', endpoint + '/media', token, { image_url: job.imageUrl, caption: job.caption })
  } catch {
    throw new AppError('Instagram 无法创建照片容器，尚未调用发布接口。请检查图片和权限。', 422)
  }
  if (typeof container.id !== 'string' || !/^\d+$/.test(container.id)) throw new AppError('Instagram 未确认照片容器，尚未调用发布接口。', 422)
  const result = await request('instagram', endpoint + '/media_publish', token, { creation_id: container.id })
  if (typeof result.id !== 'string' || !/^\d+$/.test(result.id)) return result
  try {
    const meta = await request('instagram', instagramApi + '/' + result.id + '?fields=permalink', token)
    const url = publicURL(meta.permalink)
    if (url && ['instagram.com', 'www.instagram.com'].includes(url.hostname)) result.permalink = url.href
  } catch { /* The post has already been confirmed. */ }
  return result
}
export function cancelPublishing(store: Store, runId: string) {
  for (const job of store.list<PublishJob>('publish-jobs', -1)) {
    if (job.runId === runId && job.status === 'scheduled') saveJob(store, { ...job, status: 'cancelled' })
  }
}
