import { instagramCredential, modelKey } from './modelCredentials.ts'
import { AppError } from './validation.ts'
import type { Data } from '../shared/workbench.ts'

const searchURL = 'https://api.deepseek.com/v1/tools/search'
const metaHost = 'https://graph.instagram.com'
const profileName = /^[a-z\d._]{1,30}$/i
const blockedPaths = new Set(['about', 'accounts', 'api', 'create', 'developer', 'direct', 'explore', 'legal', 'p', 'reel', 'reels', 'stories', 'tv', 'web'])
export const instagramPostPath = /^\/(?:p|reel|tv)\/[\w-]+\/?$/i

export function clean(value: unknown, max: number) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

export function publicURL(value: unknown) {
  try {
    const url = new URL(String(value))
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 1000) return
    url.hash = ''
    return url
  } catch { return }
}

function asList(value: unknown): Data[] {
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && !Array.isArray(item)) : []
}

export function searchTopic(niche: string) {
  return Array.from(niche.replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || niche.trim()).slice(0, 80).join('')
}

export async function searchPublicWeb(queries: string[], needContent = false) {
  const key = modelKey('deepseek')
  if (!key) throw new AppError('自动调研需要 DeepSeek，请先在「模型接入」保存密钥，或改用手动导入。', 422)
  return Promise.all(queries.map(async query => {
    let response: Response
    try {
      response = await fetch(searchURL, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25_000),
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, count: 25, need_content: needContent }) })
    } catch { throw new AppError('DeepSeek 公开搜索连接失败或超时。', 502) }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      const reason = response.status === 401 || response.status === 403 ? '凭证或搜索权限有误' :
        response.status === 402 ? '余额不足' : response.status === 429 ? '请求受限' : `HTTP ${response.status}`
      throw new AppError(`DeepSeek 公开搜索失败：${reason}。`, 502)
    }
    const payload: Data | null = await response.json().catch(() => null)
    if (!Array.isArray(payload?.results)) throw new AppError('DeepSeek 公开搜索没有返回来源列表。', 502)
    return asList(payload.results)
  }))
}
 
export async function collectPublicInstagram(niche: string) {
  const topic = searchTopic(niche)
  const queries = [topic + ' Instagram Reels 创作者 内容案例', topic + ' Instagram 选题 案例']
  const collected = await searchPublicWeb(queries)
  const posts: Data[] = [], accounts: Data[] = [], webSources: Data[] = []
  const seen = new Set<string>()
  for (const row of collected.flat()) {
    const url = publicURL(row.url)
    const observation = clean(row.summary, 480) || clean(row.snippet, 480) || clean(row.title, 160)
    if (!url || !observation) continue
    const instagram = /^(?:www\.)?instagram\.com$/i.test(url.hostname)
    if (instagram) { url.hostname = 'www.instagram.com'; url.search = '' }
    const identity = url.href.replace(/\/$/, '')
    if (seen.has(identity)) continue
    seen.add(identity)
    const name = url.pathname.replace(/^\/+|\/+$/g, '')
    const entry = { url: url.href, title: clean(row.title, 160), observation, ...(clean(row.date, 32) ? { date: clean(row.date, 32) } : {}) }
    if (instagram && instagramPostPath.test(url.pathname)) posts.push(entry)
    else if (instagram && profileName.test(name) && !blockedPaths.has(name.toLowerCase())) accounts.push(entry)
    else if (!instagram) webSources.push(entry)
  }
  if (!posts.length && !accounts.length && !webSources.length) throw new AppError('公开搜索没有取得可用来源。请换一个更具体的领域关键词或导入已有证据。', 422)
  return { posts: posts.slice(0, 10), accounts: accounts.slice(0, 10), webSources: webSources.slice(0, 12), queries }
}

export async function readOwnInstagram(credential = instagramCredential(), includeComments = true) {
  if (!credential) throw new AppError('请先在「设置 → 平台接入 → Instagram」授权专业账号。', 422)
  const { user, token } = credential
  async function get(path: string, fields: string, limit: number) {
    const endpoint = new URL('/v25.0/' + path, metaHost)
    endpoint.searchParams.set('fields', fields)
    endpoint.searchParams.set('limit', String(limit))
    let response: Response
    try {
      response = await fetch(endpoint, { redirect: 'error', headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(20_000) })
    } catch { throw new AppError('连接 Instagram 官方接口失败或超时。', 502) }
    const payload: Data | null = await response.json().catch(() => null)
    if (!response.ok || !Array.isArray(payload?.data)) {
      throw new AppError(`Instagram 未授权读取此数据，或接口暂不可用（HTTP ${response.status}）。请核对账号与媒体、评论权限。`, 502)
    }
    return asList(payload.data).slice(0, limit)
  }
  const media = await get(user + '/media', 'id,permalink,caption,like_count,comments_count,timestamp,media_type', 10)
  const eligible = includeComments ? media.filter(item => typeof item.id === 'string' && /^\d{1,30}$/.test(item.id) && typeof item.comments_count === 'number' && item.comments_count > 0).slice(0, 3) : []
  const comments = (await Promise.all(eligible.map(item => get(item.id + '/comments', 'text', 6)))).flat()
  const ownPosts = media.flatMap(item => {
    const url = publicURL(item.permalink)
    if (!url || !/^(?:www\.)?instagram\.com$/i.test(url.hostname) || !instagramPostPath.test(url.pathname)) return []
    return [{ url: url.href, observation: clean(item.caption, 450), date: clean(item.timestamp, 40), format: clean(item.media_type, 32),
      likes: typeof item.like_count === 'number' ? item.like_count : null, commentCount: typeof item.comments_count === 'number' ? item.comments_count : null }]
  })
  return { ownPosts, comments: [...new Set(comments.map(item => clean(item.text, 350)).filter(Boolean))].map(text => ({ text })) }
}
