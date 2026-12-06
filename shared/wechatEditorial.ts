export const wechatLayouts = {
  guide: { label: '步骤指南', accent: '#246653', paper: '#e8f3eb', ink: '#17372d' },
  analysis: { label: '深度解读', accent: '#3e5d91', paper: '#edf0f8', ink: '#253954' },
  column: { label: '专栏随笔', accent: '#a35c38', paper: '#fbefe2', ink: '#523521' },
}

export type WechatLayout = keyof typeof wechatLayouts
export const wechatPilot = '第一次考公，怎么筛掉不适合自己的岗位？'
export const wechatSeedreamModel = 'doubao-seedream-5-0-flash-260915'
export const wechatDefaults = { audience: '第一次准备这个主题的读者', voice: '像懂行的朋友一样，具体、自然', column: '实用指南', reply: '温和自然，先回应留言里的具体问题' }
export type WechatPreferences = typeof wechatDefaults & { topic?: string; commentTime?: string | null; commentTimes?: string[] }
export const wechatLayout = (value: unknown): WechatLayout => typeof value === 'string' && Object.hasOwn(wechatLayouts, value) ? value as WechatLayout : 'guide'
export const wechatBlocks = (body: string) => body.trim().split(/\r?\n\s*\r?\n/).filter(Boolean).map(value => {
  const text = value.trim()
  const marker = /^(#{2,3}|>|-|\d+[.)、])\s+/.exec(text)?.[1]
  const ordered = !!marker && /^\d/.test(marker)
  const list = ordered || marker === '-'
  return { kind: marker === '>' ? 'quote' : list ? 'list' : marker ? 'heading' : 'paragraph',
    subheading: marker === '###', ordered,
    text: marker && !list ? text.slice(marker.length).trimStart() : text }
})
export const wechatListItems = (text: string) => text.split(/\r?\n/)
  .map(line => line.replace(/^\s*(?:-|\d+[.)、])\s+/, '').trim()).filter(Boolean)
export const wechatEmphasisParts = (text: string) => text.split(/\*\*([^*\r\n]+)\*\*/)
export const wechatPlainText = (text: string) => wechatEmphasisParts(text).join('')
export const wechatThemeNames: Record<WechatLayout, string> = { guide: '摸鱼绿', analysis: '红白色系', column: '留白禅意' }
export type EditorialDiagram = { kind: 'compare' | 'flow'; labels: string[] }

export type WechatLayoutPlan = {
  edition?: 'gzh-components'
  lead?: number
  emphasis?: { block: number; phrase: string }[]
  accents?: { block: number; kind: 'takeaway' | 'warning' }[]
  citations?: { block: number; source: number; phrase: string }[]
  navigation?: boolean
  cover?: { scene: string; purpose: string; anchor?: string }
  inline?: { block: number; scene: string; purpose: string; anchor?: string; diagram?: EditorialDiagram }
}

export function wechatReadingBlocks(caption: string, plan?: WechatLayoutPlan) {
  return wechatBlocks(caption).map((block, index) => {
    if (block.kind !== 'paragraph' && block.kind !== 'quote') return block
    const highlights = plan?.emphasis?.filter(item => item.block === index) ?? []
    let text = block.text
    for (const { phrase } of highlights) {
      if (!text.includes('**') && phrase && text.includes(phrase)) text = text.replace(phrase, () => `**${phrase}**`)
    }
    return { ...block, kind: plan?.lead === index && index === 0 ? 'quote' : block.kind, text }
  })
}

export const wechatOfficial = {
  url: 'https://shanghai.chinatax.gov.cn/xxgk/rsxx/202610/t481763.html',
  title: '中央机关及其直属机构2027年度考试录用公务员公告',
  observation: '逐项核对具体职位和资格条件，详见当年度招考简章；存在专业、学历等资格疑问时向招录机关咨询。本文只借它说明筛选方法，不作为报名时间提醒。',
  date: '2026-10', kind: '官方公告',
}

export interface WechatComment {
  id: string
  text: string
  createdAt: number
  reply?: string
  draft?: string
  status: 'new' | 'draft' | 'approved' | 'sending' | 'submitted' | 'confirmed' | 'unknown' | 'failed' | 'skipped'
  approved?: string
  message?: string
  usage?: import('./workbench.ts').Usage
}

export const wechatManualFields = { reads: '阅读人数', likes: '点赞人数', comments: '留言条数', replies: '本批回复条数' } as const

export interface WechatMetrics {
  slot: '即时' | '24 小时' | '7 天' | '手动'
  at: number
  status: 'available' | 'waiting' | 'unavailable'
  date?: string
  source?: 'operator'
  message?: string
  values?: Record<string, number>
}

export interface WechatFollowup {
  published: boolean
  originalUrl?: string
  apiTracked?: boolean
  watchUntil?: number
  scanAt?: number
  lastSlot?: number
  nextCheck?: number
  lastCheck?: number
  commentMessage?: string
  comments: WechatComment[]
  metrics: WechatMetrics[]
}
