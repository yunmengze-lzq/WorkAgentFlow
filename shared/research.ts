export const researchPlatforms = {
  instagram: { label: 'Instagram', host: 'instagram.com' },
  xiaohongshu: { label: '小红书', host: 'xiaohongshu.com' },
  douyin: { label: '抖音', host: 'douyin.com' },
  wechat: { label: '微信公众号', host: 'mp.weixin.qq.com' },
  x: { label: 'X / Twitter', host: 'x.com' },
  facebook: { label: 'Facebook', host: 'facebook.com' },
  tiktok: { label: 'TikTok', host: 'tiktok.com' },
} as const
export const researchMetrics = { views: '播放或阅读', likes: '点赞', comments: '评论', saves: '收藏' } as const
export type ResearchPlatform = keyof typeof researchPlatforms
export type ResearchMetric = keyof typeof researchMetrics

export interface ResearchItem {
  url: string
  title: string
  observation: string
  count?: number
  proof?: string
  date?: string
}

export interface ResearchAsset {
  id: string
  platform: ResearchPlatform
  niche: string
  metric: ResearchMetric
  version: number
  previousId?: string
  createdAt: number
  method: 'search' | 'import' | 'official'
  queries?: string[]
  items: ResearchItem[]
  top: ResearchItem[]
  candidates: ResearchItem[]
  background?: ResearchItem[]
  fingerprint: string
}

export interface ContentAsset {
  id: string
  runId: string
  title: string
  producer: string
  kind: 'draft' | 'delivery'
  target: string
  createdAt: number
  output: Record<string, unknown>
}
