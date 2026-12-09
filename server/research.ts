import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { rankEvidence } from '../shared/rankEvidence.ts'
import { researchMetrics, researchPlatforms, type ResearchAsset, type ResearchItem, type ResearchMetric, type ResearchPlatform } from '../shared/research.ts'
import type { Data } from '../shared/workbench.ts'
import { clean, instagramPostPath, publicURL, searchPublicWeb, searchTopic } from './instagramSources.ts'
import { readDouyinHotWord } from './platformAccounts.ts'
import { savedPlatform } from './modelCredentials.ts'
import { searchRecentX } from './social.ts'
import type { Store } from './store.ts'
import { AppError } from './validation.ts'

export const researchInput = z.object({
  platform: z.enum(Object.keys(researchPlatforms) as ResearchPlatform[]),
  niche: z.string().trim().min(2).max(120),
  metric: z.enum(['views', 'likes', 'comments', 'saves']),
  previousId: z.uuid().optional(),
})
const item = z.object({
  url: z.string().max(1000), title: z.string().trim().max(180).default(''), observation: z.string().trim().max(700).default(''),
  count: z.number().int().nonnegative().safe().optional(), proof: z.string().trim().max(500).optional(), date: z.string().trim().max(40).optional(),
})
export const researchImport = researchInput.extend({ items: z.array(item).min(1).max(80) })

export function canonicalContent(platform: ResearchPlatform, value: string) {
  const url = publicURL(value)
  if (!url) return
  const path = url.pathname.replace(/\/$/, '')
  if (platform === 'x') {
    const id = /^\/(?:[a-zA-Z0-9_]+\/status|i\/web\/status)\/(\d{5,30})$/.exec(path)?.[1]
    return id && /^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(url.hostname) ? 'https://x.com/i/status/' + id : undefined
  }
  if (platform === 'wechat') {
    if (url.hostname !== 'mp.weixin.qq.com' || !/^\/s(?:\/[\w-]+)?$/.test(path)) return
    if (path === '/s') {
      const id = ['__biz', 'mid', 'idx', 'sn'].flatMap(key => {
        const field = url.searchParams.get(key)
        return field ? [[key, field]] : []
      })
      if (id.length < 3) return
      url.search = new URLSearchParams(id).toString()
    } else url.search = ''
    return url.href
  }
  if (platform === 'douyin' && url.hostname === 'www.iesdouyin.com' && /^\/share\/video\/[A-Za-z0-9+/_=-]+$/.test(path)) {
    url.search = ''
    return url.href
  }
  const pathPattern = {
    instagram: instagramPostPath, xiaohongshu: /^\/(?:explore|discovery\/item)\/[\da-f]{24}$/i,
    douyin: /^\/(?:video|note)\/\d{8,24}$/,
    facebook: /^\/(?:[\w.-]+\/posts\/[\w.-]+|reel\/\d+)$/,
    tiktok: /^\/@[\w.-]+\/(?:video|photo)\/\d+$/,
  }[platform]
  const host = researchPlatforms[platform].host
  if (![host, 'www.' + host].includes(url.hostname) || !pathPattern.test(path)) return
  url.hostname = 'www.' + host
  url.pathname = platform === 'xiaohongshu' ? path.replace('/discovery/item/', '/explore/') : path
  url.search = ''
  return url.href
}

const labels = {
  views: 'views?|plays?|reads?|播放(?:量|次数)?|阅读(?:量|次数)?',
  likes: 'likes?|点赞(?:量|数)?|获赞',
  comments: 'comments?|评论(?:量|数)?',
  saves: 'saves?|收藏(?:量|数)?',
}

function indexedEvidence(text: string, metric: ResearchMetric) {
  const label = labels[metric]
  const quantity = '(\\d[\\d,]*(?:\\.\\d+)?)\\s*([kmb万亿]?)'
  const found = text.match(new RegExp(`(?:${label})\\s*[:：]\\s*${quantity}(?![\\d.,])|${quantity}\\s*(?:${label})(?![a-z])`, 'i'))
  if (!found) return {}
  const count = Math.round(Number((found[1] ?? found[3]).replaceAll(',', '')) *
    ({ k: 1e3, m: 1e6, b: 1e9, 万: 1e4, 亿: 1e8 }[(found[2] ?? found[4]).toLowerCase()] ?? 1))
  return Number.isSafeInteger(count) ? { count, proof: '搜索索引摘要：' + found[0] } : {}
}

export async function searchResearch(input: z.infer<typeof researchInput>) {
  const topic = searchTopic(input.niche)
  const { host, label } = researchPlatforms[input.platform]
  const queries = input.platform === 'xiaohongshu' ? [
    `site:xiaohongshu.com/explore ${topic}`, `site:xiaohongshu.com/discovery/item ${topic}`,
    `小红书 ${topic} 笔记 ${researchMetrics[input.metric]}`,
  ] : [`site:${host} ${topic}`, `${topic} ${label} ${researchMetrics[input.metric]}`]
  const results = (await searchPublicWeb(queries)).flat()
  const background = [...new Map(results.flatMap(row => {
    const url = publicURL(row.url)
    if (!url || url.hostname === host || url.hostname.endsWith('.' + host)) return []
    const title = clean(row.title, 180)
    const observation = clean(row.summary, 420) || clean(row.snippet, 420)
    return observation ? [[url.href, { url: url.href, title, observation }]] as const : []
  })).values()].slice(0, 8)
  const items = results.flatMap(row => {
    const url = canonicalContent(input.platform, String(row.url))
    if (!url) return []
    const title = clean(row.title, 180)
    const summary = clean(row.summary, 500)
    const snippet = clean(row.snippet, 500)
    return [{ url, title, observation: summary || snippet || title, date: clean(row.date, 40),
      ...indexedEvidence(title + ' ' + snippet, input.metric) }]
  })
  return { items, queries, background }
}

export async function searchDouyinResearch(input: z.infer<typeof researchInput>) {
  if (input.platform !== 'douyin' || input.metric === 'saves') throw new AppError('抖音热点视频接口支持播放、点赞和评论排序。')
  const videos = await readDouyinHotWord(input.niche)
  return videos.flatMap(row => {
    if (!row.url || !canonicalContent('douyin', row.url)) return []
    const count = row[input.metric as 'views' | 'likes' | 'comments']
    return [{ url: row.url, title: row.title, observation: row.title, date: row.date, count,
      proof: count === undefined ? undefined : '抖音开放平台 · 热点词聚合视频'}]
  })
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const normalizeNiche = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()

export function saveResearch(store: Store, input: z.infer<typeof researchInput>, rows: ResearchItem[], method: ResearchAsset['method'], queries?: string[], background: ResearchItem[] = []) {
  const samePlatformRows: ResearchItem[] = []
  const crossPlatformRows: ResearchItem[] = [...background]
  for (const row of rows) {
    if (row.count !== undefined && !row.proof?.trim()) throw new AppError('有热度数值的内容必须写明数值的证据来源。')
    const canonical = canonicalContent(input.platform, row.url)
    if (canonical) {
      samePlatformRows.push({ ...row, url: canonical })
      continue
    }
    const externalUrl = publicURL(row.url)
    if (!externalUrl || /(?:^|\.)example\.(?:com|org|net)$|\.invalid$/i.test(externalUrl.hostname)) {
      throw new AppError('证据必须使用可核对的公开 HTTPS 内容链接，请展开原帖链接后再导入。', 422)
    }
    if (!crossPlatformRows.some(existing => existing.url === externalUrl.href)) {
      crossPlatformRows.push({ ...row, url: externalUrl.href })
    }
  }
  const { items, top, candidates } = rankEvidence(samePlatformRows)
  const selected = top.length ? top : candidates.length ? candidates.slice(0, 10) : crossPlatformRows
  const fingerprint = hash([input.platform, normalizeNiche(input.niche), input.metric,
    top.length, selected.map(({ url, title, observation, count, proof, date }) => ({ url, title, observation, count, proof, date }))])
  return store.transaction(() => {
    const same = (asset: ResearchAsset) => asset.platform === input.platform && asset.metric === input.metric && normalizeNiche(asset.niche) === normalizeNiche(input.niche)
    const latest = store.list<ResearchAsset>('research-assets', -1).filter(same).sort((a, b) => b.version - a.version)[0]
    const previous = input.previousId ? readResearch(store, input.previousId) : latest
    if (previous && !same(previous)) throw new AppError('新版本需要沿用原资产的平台、领域和热度口径。')
    const createdAt = Date.now()
    const asset: ResearchAsset = { id: randomUUID(), platform: input.platform, niche: input.niche, metric: input.metric, version: (latest?.version ?? 0) + 1,
      ...(previous ? { previousId: previous.id } : {}), createdAt, method, ...(queries ? { queries } : {}), items, top, candidates, ...(crossPlatformRows.length ? { background: crossPlatformRows } : {}), fingerprint }
    store.put('research-assets', asset.id, asset, createdAt)
    store.event()
    return asset
  })
}

export function readResearch(store: Store, id: string) {
  const asset = store.get<ResearchAsset>('research-assets', id)
  if (!asset) throw new AppError('调研资产不存在。', 404)
  return asset
}

export function researchHasEvidence(asset: ResearchAsset) {
  return Boolean(asset.top.length || asset.candidates.length || asset.background?.length)
}

export function researchEvidence(asset: ResearchAsset) {
  const type = asset.top.length ? `${researchMetrics[asset.metric]} · 样本排名` : asset.candidates.length ? '公开候选 · 缺少热度数值' : '公开背景资料 · 无平台排名'
  return { researchAssetId: asset.id, niche: asset.niche, evidenceType: `${researchPlatforms[asset.platform].label} · ${type}`,
    coverage: { metric: researchMetrics[asset.metric], ranked: asset.top.length, observed: asset.items.length, candidates: asset.candidates.length, background: asset.background?.length ?? 0, method: asset.method },
    posts: asset.top.length ? asset.top.map((row, index) => ({ rank: index + 1, ...row })) : asset.candidates.slice(0, 10),
    accounts: [], ...(asset.background?.length ? { webSources: asset.background } : {}) }
}

export async function prepareOperationResearch(store: Store, value: unknown, refresh: boolean) {
  const check = researchInput.safeParse(value)
  if (!check.success) throw new AppError('请填写细分领域、调研平台和热度指标。')
  const input = check.data
  const latest = store.list<ResearchAsset>('research-assets', -1).filter(asset =>
    asset.platform === input.platform && asset.metric === input.metric && normalizeNiche(asset.niche) === normalizeNiche(input.niche) && researchHasEvidence(asset)
  ).sort((a, b) => b.version - a.version)[0]
  const cachedDays = input.platform === 'xiaohongshu' && latest && latest.top.length < 10 ? 1 : 7
  if (latest && !refresh && Date.now() - latest.createdAt < cachedDays * 86_400_000) return { asset: latest, reused: true }
  let sourceNote: string | undefined
  try {
    const official = input.platform === 'x' ? await searchRecentX(input.niche, input.metric) :
      input.platform === 'douyin' && input.metric !== 'saves' && savedPlatform('douyin') ? { items: await searchDouyinResearch(input), queries: [input.niche] } : undefined
    if (official?.items.length) return { asset: saveResearch(store, input, official.items, 'official', official.queries), reused: false }
    if (official) sourceNote = '官方接口未返回本主题的公开内容，已回退到公开网页索引。'
  } catch (cause) {
    if (!(cause instanceof AppError)) throw cause
    sourceNote = cause.message + ' 已尝试使用公开网页索引。'
  }
  const result = await searchResearch(input)
  return { asset: saveResearch(store, input, result.items, 'search', result.queries, result.background), reused: false, sourceNote }
}

export function researchCacheKey(asset: ResearchAsset, model: { provider: string; model: string; instructions: string; maxOutput: number }, skills: string) {
  return hash(['ranked-posts-v2', asset.fingerprint, model.provider, model.model, model.maxOutput, model.instructions, skills])
}

export interface SavedResearchAnalysis {
  assetId: string
  fingerprint: string
  completedAt: number
  model: string
  skills: { name: string; version: number }[]
  output: Data
}
