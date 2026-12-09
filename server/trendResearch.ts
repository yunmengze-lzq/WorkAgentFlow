import type { GapReaderOutput, RawEvidenceItem, RawEvidencePlatform, TrendGateOutput } from '../shared/contracts.ts'
import type { Mode } from '../shared/workbench.ts'
import { clean, publicURL, searchPublicWeb, searchTopic } from './instagramSources.ts'
import { modelKey } from './modelCredentials.ts'
import { invokeExternalAgentReach, invokeExternalLast30Days, last30DaysSmokeKey } from './researchTools.ts'
import type { Store } from './store.ts'
import { validateRawEvidenceOutput, validateTrendGateOutput } from './validators/trendContractValidator.ts'

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/gi,
  /disregard\s+(?:all\s+)?(?:previous|prior)\s+instructions?/gi,
  /system\s*prompt\s*:/gi,
  /<\|im_start\|>|<\|im_end\|>/gi,
  /忽略(?:以上|之前|前面|所有)+(?:的)?(?:指令|提示词|设定|规则)/gu,
  /你现在是(?:一个)?新的/gu,
]

export function sanitizeUntrustedEvidence(raw: unknown, maxLength = 1600): string {
  if (typeof raw !== 'string') return ''
  let text = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200f\ufeff]/g, ' ')
  for (const rx of PROMPT_INJECTION_PATTERNS) {
    text = text.replace(rx, '[已过滤外部疑似指令]')
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

function inferPlatformFromUrl(href: string, fallback: RawEvidencePlatform = 'web'): RawEvidencePlatform {
  try {
    const host = new URL(href).hostname.toLowerCase()
    if (host.includes('xiaohongshu.com')) return 'xiaohongshu'
    if (host.includes('bilibili.com')) return 'bilibili'
    if (host.includes('weixin.qq.com')) return 'wechat'
    if (host.includes('youtube.com') || host.includes('youtu.be')) return 'youtube'
    if (host.includes('reddit.com')) return 'reddit'
    if (host === 'x.com' || host.endsWith('.x.com') || host.includes('twitter.com')) return 'x'
    if (host.includes('v2ex.com')) return 'v2ex'
    if (host.includes('xiaoyuzhoufm.com')) return 'xiaoyuzhou'
    if (host.includes('github.com')) return 'github'
    if (host.includes('ycombinator.com')) return 'hackernews'
    if (host.includes('douyin.com')) return 'douyin'
    if (host.includes('instagram.com')) return 'instagram'
    if (host.includes('tiktok.com')) return 'tiktok'
    if (host.includes('facebook.com')) return 'facebook'
    return fallback
  } catch {
    return fallback
  }
}

const signalRank: Record<TrendGateOutput['signal_strength'], number> = { low: 1, medium: 2, high: 3 }

export async function executeTrendGate(
  store: Store,
  options: {
    topic: string
    targetPlatform?: string
    mode: Mode
    minSignal?: 'low' | 'medium' | 'high'
    preferredEngine?: 'auto' | 'last30days-cn' | 'last30days'
  },
): Promise<TrendGateOutput> {
  const topic = clean(options.topic, 120) || '内容选题'
  const minSignal = options.minSignal ?? 'low'

  if (options.mode === 'sample') {
    const sampleOut: TrendGateOutput = {
      recommendation: 'do',
      signal_strength: 'high',
      trend: 'rising',
      controversy_clusters: [
        `入门读者对「${topic}」第一步如何判断存在高频疑问`,
        '实操清单与真实避坑对比的收藏率显著高于泛泛科普',
      ],
      top_questions: [`第一次处理「${topic}」最容易踩哪个坑？`, '有没有可以直接照着核对的步骤表？'],
      source_coverage: { xiaohongshu: 'ok', wechat: 'ok', bilibili: 'ok' },
      engine: 'last30days-cn',
      degraded: false,
    }
    validateTrendGateOutput(sampleOut)
    return sampleOut
  }

  // Live mode: 1) Try external Last30Days / Sidecar first
  const external = await invokeExternalLast30Days(topic)
  if (external.ok && external.data) {
    const data = external.data
    const rawClusters = Array.isArray(data.clusters) ? data.clusters : Array.isArray(data.controversy_clusters) ? data.controversy_clusters : []
    const clusters = rawClusters.slice(0, 6).map(item =>
      typeof item === 'string' ? sanitizeUntrustedEvidence(item, 200) : sanitizeUntrustedEvidence((item as Record<string, unknown>)?.title ?? (item as Record<string, unknown>)?.summary, 200),
    ).filter(x => x.length >= 2)
    const count = clusters.length || Number(data.total_items ?? 0)
    const strength: TrendGateOutput['signal_strength'] = count >= 5 ? 'high' : count >= 2 ? 'medium' : 'low'
    const meetsThreshold = signalRank[strength] >= signalRank[minSignal]
    const output: TrendGateOutput = {
      recommendation: !meetsThreshold ? 'skip' : strength === 'high' ? 'do' : 'observe',
      signal_strength: strength,
      trend: strength === 'high' ? 'rising' : count > 0 ? 'flat' : 'declining',
      controversy_clusters: clusters.length ? clusters : [`近期围绕「${topic}」的公开讨论样本较少`],
      top_questions: Array.isArray(data.top_questions)
        ? data.top_questions.map(q => sanitizeUntrustedEvidence(q, 200)).filter(Boolean).slice(0, 5)
        : [],
      source_coverage: { [external.variant ?? 'last30days']: count > 0 ? 'ok' : 'no-results' },
      engine: external.variant ?? 'last30days',
      degraded: false,
    }
    store.put('metadata', last30DaysSmokeKey, {
      lastRunAt: Date.now(),
      lastTopic: topic,
      lastSuccess: true,
      lastSummary: `${output.engine} 返回 ${clusters.length} 个议题簇（建议: ${output.recommendation}）`,
    })
    return output
  }

  // Live mode: 2) Adaptive Degraded Fallback (A2 双模自适应：未安装外部 Python CLI 时自动降级内置检索并标记 degraded=true)
  let hits: Array<{ title: string; snippet: string; url: string }> = []
  const sourceCoverage: TrendGateOutput['source_coverage'] = {
    last30days_cli: 'skipped-unconfigured',
  }

  if (modelKey('deepseek')) {
    try {
      const q = searchTopic(topic)
      const results = (await searchPublicWeb([`${q} 近期 争议 痛点 讨论`, `${q} 常见问题 经验`], true)).flat()
      hits = results.flatMap(row => {
        const url = publicURL(row.url)
        const title = sanitizeUntrustedEvidence(row.title, 160)
        const snippet = sanitizeUntrustedEvidence(row.summary ?? row.snippet, 320)
        return url && (title || snippet) ? [{ title: title || snippet.slice(0, 40), snippet, url: url.href }] : []
      })
      sourceCoverage.deepseek_web = hits.length > 0 ? 'ok' : 'no-results'
    } catch {
      sourceCoverage.deepseek_web = 'error'
    }
  }

  const uniqueTitles = [...new Set(hits.map(h => h.title).filter(t => t.length >= 4))].slice(0, 6)
  const strength: TrendGateOutput['signal_strength'] = hits.length >= 8 ? 'high' : hits.length >= 2 ? 'medium' : 'low'
  const meetsThreshold = signalRank[strength] >= signalRank[minSignal]
  const recommendation: TrendGateOutput['recommendation'] = !meetsThreshold ? 'skip' : strength === 'high' ? 'do' : 'observe'
  const degradedReason = external.reason
    ? `${external.reason}，已自动降级为工作台内置增强公开检索（degraded=true）。`
    : '未连接外部 last30days 引擎，已降级为内置公开检索。'

  const fallbackOut: TrendGateOutput = {
    recommendation,
    signal_strength: strength,
    trend: hits.length >= 6 ? 'rising' : hits.length > 0 ? 'flat' : 'declining',
    controversy_clusters: uniqueTitles.length ? uniqueTitles : [`围绕「${topic}」暂无外部近30天聚类信号，请控制结论边界`],
    top_questions: hits.slice(0, 3).map(h => h.title).filter(Boolean),
    source_coverage: sourceCoverage,
    engine: 'builtin-fallback',
    degraded: true,
    degraded_reason: degradedReason,
  }
  store.put('metadata', last30DaysSmokeKey, {
    lastRunAt: Date.now(),
    lastTopic: topic,
    lastSuccess: true,
    lastSummary: `内置降级模式完成（命中 ${hits.length} 条公开信号，建议: ${recommendation}）`,
  })
  return fallbackOut
}

export async function executeGapReader(
  _store: Store,
  options: {
    topic: string
    targetPlatform?: string
    mode: Mode
    trendGate?: TrendGateOutput
    channels?: string[]
  },
): Promise<GapReaderOutput> {
  const topic = clean(options.topic, 120) || '内容选题'
  const target = options.targetPlatform ?? 'xiaohongshu'
  if (options.trendGate?.recommendation === 'skip') {
    return {
      triggered: false,
      trigger_reason: '趋势闸门建议跳过（recommendation=skip），缺口深读未触发。',
      channels_used: [],
      degraded: false,
      raw_evidence: [],
    }
  }

  const chinesePlatforms = new Set(['xiaohongshu', 'wechat', 'douyin', 'bilibili'])
  const shouldTrigger = chinesePlatforms.has(target) || options.trendGate?.degraded === true || options.trendGate?.signal_strength !== 'high'
  if (!shouldTrigger) {
    return {
      triggered: false,
      trigger_reason: '上游趋势信号已充足且非中文围墙平台，跳过缺口深读。',
      channels_used: [],
      degraded: false,
      raw_evidence: [],
    }
  }

  if (options.mode === 'sample') {
    const sampleEvidence: GapReaderOutput = {
      triggered: true,
      trigger_reason: `目标平台为 ${target}，补充围墙花园一手正文与评论语料`,
      channels_used: ['xiaohongshu', 'bilibili'],
      degraded: false,
      raw_evidence: [
        {
          platform: 'xiaohongshu',
          title: `${topic} · 读者高频实操反馈样例`,
          content_excerpt: `围绕「${topic}」的实际操作记录，拆解了最容易出错的两个前置核对项。`,
          top_comments: ['请问第一步如果条件不完全吻合该去哪里查？', '收藏了，这种对照表比长篇大论清楚太多'],
          metrics: { likes: 420, saves: 310 },
          source_url: 'https://www.xiaohongshu.com/explore/660000000000000000000001',
        },
      ],
    }
    validateRawEvidenceOutput(sampleEvidence)
    return sampleEvidence
  }

  const desiredChannels = options.channels?.length
    ? options.channels
    : target === 'wechat' ? ['wechat', 'bilibili', 'v2ex'] : ['xiaohongshu', 'bilibili']

  const collected: RawEvidenceItem[] = []
  const channelsUsed: string[] = []
  let usedExternal = false

  for (const channel of desiredChannels.slice(0, 3)) {
    const ext = await invokeExternalAgentReach(channel, topic)
    if (ext.ok && ext.items.length) {
      usedExternal = true
      channelsUsed.push(channel)
      for (const item of ext.items.slice(0, 5)) {
        const url = publicURL(item.source_url ?? item.url ?? item.link)
        if (!url) continue
        const rawComments = Array.isArray(item.top_comments ?? item.comments) ? (item.top_comments ?? item.comments) as unknown[] : []
        collected.push({
          platform: inferPlatformFromUrl(url.href, (channel as RawEvidencePlatform) || 'web'),
          title: sanitizeUntrustedEvidence(item.title, 200) || topic,
          content_excerpt: sanitizeUntrustedEvidence(item.content ?? item.text ?? item.summary ?? item.excerpt, 2200),
          top_comments: rawComments.map(c => sanitizeUntrustedEvidence(typeof c === 'string' ? c : (c as Record<string, unknown>)?.text, 300)).filter(Boolean).slice(0, 6),
          published_at: typeof item.date === 'string' ? clean(item.date, 40) : undefined,
          source_url: url.href,
        })
      }
    }
  }

  // Fallback to built-in deep content search if Agent-Reach didn't yield items
  if (!collected.length && modelKey('deepseek')) {
    try {
      const q = searchTopic(topic)
      const siteQueries = target === 'wechat'
        ? [`${q} 微信公众号 深度解读 常见问题`, `site:bilibili.com ${q}`]
        : [`site:xiaohongshu.com/explore ${q}`, `site:bilibili.com ${q} 经验 避坑`]
      const webRows = (await searchPublicWeb(siteQueries, true)).flat()
      for (const row of webRows.slice(0, 10)) {
        const url = publicURL(row.url)
        if (!url) continue
        const excerpt = sanitizeUntrustedEvidence(row.content ?? row.summary ?? row.snippet, 2000)
        if (!excerpt) continue
        collected.push({
          platform: inferPlatformFromUrl(url.href, 'web'),
          title: sanitizeUntrustedEvidence(row.title, 200) || topic,
          content_excerpt: excerpt,
          top_comments: [],
          published_at: typeof row.date === 'string' ? clean(row.date, 40) : undefined,
          source_url: url.href,
        })
      }
      if (collected.length) channelsUsed.push('builtin-deep-web')
    } catch {
      // Ignore network error in fallback; empty raw_evidence is valid and transparent
    }
  }

  const deduped = [...new Map(collected.map(item => [item.source_url, item])).values()].slice(0, 12)
  return {
    triggered: true,
    trigger_reason: `针对 ${target} 执行缺口深读，补齐具体正文与读者痛点语料`,
    channels_used: channelsUsed,
    degraded: !usedExternal,
    raw_evidence: deduped,
  }
}

export function formatDegradedPrefix(degraded: boolean, template?: string): string {
  if (!degraded) return ''
  return (template?.trim() || '【降级提示：本次运行未连接外部近30天趋势引擎，无跨平台实时趋势背书，结论基于公开网页摘要受控生成】') + '\n\n'
}
