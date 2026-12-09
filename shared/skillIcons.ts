import type { Skill } from './workbench.ts'

export type SkillIconId =
  | 'flame'
  | 'compass'
  | 'feather'
  | 'sparkles'
  | 'drama'
  | 'brain'
  | 'camera'
  | 'layout'
  | 'shield'
  | 'message'
  | 'layers'
  | 'terminal'
  | 'book'

export type SkillCategoryId =
  | 'research'
  | 'writing'
  | 'style'
  | 'visual'
  | 'layout'
  | 'operations'
  | 'review'
  | 'guide'

export const SKILL_ICON_LABELS: Record<SkillIconId, string> = {
  flame: '热点火焰',
  compass: '趋势罗盘',
  sparkles: '去AI润色',
  drama: '玩梗娱乐',
  brain: '深度洞察',
  layers: '干货清单',
  feather: '主笔创作',
  camera: '视觉导演',
  layout: '版式编排',
  message: '互动拟答',
  shield: '质量审校',
  terminal: '工具接入',
  book: '通用文档',
}

export const SKILL_CATEGORIES: Record<SkillCategoryId, { label: string; badgeColor: string }> = {
  research: { label: '热点与调研', badgeColor: '#d97706' },
  writing: { label: '去AI与写作', badgeColor: '#059669' },
  style: { label: '多风格语态', badgeColor: '#7c3aed' },
  visual: { label: '视觉与封面', badgeColor: '#db2777' },
  layout: { label: '平台排版', badgeColor: '#0284c7' },
  operations: { label: '互动与运营', badgeColor: '#ea580c' },
  review: { label: '核稿与复盘', badgeColor: '#4f46e5' },
  guide: { label: '外部工具指南', badgeColor: '#64748b' },
}

export function resolveSkillPresentation(skill: Pick<Skill, 'id' | 'name' | 'description' | 'kind' | 'icon' | 'category' | 'upstream'>): {
  icon: SkillIconId
  category: SkillCategoryId
  categoryLabel: string
  accentColor: string
  displayTitle: string
} {
  const isGuide = skill.kind === 'guide'
  let category: SkillCategoryId = skill.category ?? (isGuide ? 'guide' : 'writing')
  let icon: SkillIconId = skill.icon ?? (isGuide ? 'terminal' : 'book')

  if (!skill.category || !skill.icon) {
    const hay = `${skill.id} ${skill.name} ${skill.description}`.toLowerCase()
    if (isGuide) {
      category = skill.category ?? 'guide'
      icon = skill.icon ?? (hay.includes('last30days') || hay.includes('reach') ? 'compass' : 'terminal')
    } else if (/meme|玩梗|抽象|entertainment|娱乐|吐槽/.test(hay)) {
      category = skill.category ?? 'style'
      icon = skill.icon ?? 'drama'
    } else if (/deep-dive|深度剖析|底层|洞察/.test(hay)) {
      category = skill.category ?? 'style'
      icon = skill.icon ?? 'brain'
    } else if (/knowledge|干货|清单/.test(hay)) {
      category = skill.category ?? 'style'
      icon = skill.icon ?? 'layers'
    } else if (/image|visual|生图|配图|封面|摄影|视觉/.test(hay)) {
      category = skill.category ?? 'visual'
      icon = skill.icon ?? 'camera'
    } else if (/layout|carousel|排版|图卡|gzh-design/.test(hay)) {
      category = skill.category ?? 'layout'
      icon = skill.icon ?? 'layout'
    } else if (/trend|research|viral|source-check|证据|选题|趋势|热点/.test(hay)) {
      category = skill.category ?? 'research'
      icon = skill.icon ?? (hay.includes('热点') || hay.includes('viral') ? 'flame' : 'compass')
    } else if (/reply|customer|support|community|客服|留言|评论|互动/.test(hay)) {
      category = skill.category ?? 'operations'
      icon = skill.icon ?? 'message'
    } else if (/audit|review|editorial-copy|核对|复盘|复核|校改/.test(hay)) {
      category = skill.category ?? 'review'
      icon = skill.icon ?? 'shield'
    } else if (/de-ai|polisher|人味|润色/.test(hay)) {
      category = skill.category ?? 'writing'
      icon = skill.icon ?? 'sparkles'
    } else {
      category = skill.category ?? 'writing'
      icon = skill.icon ?? 'feather'
    }
  }

  const meta = SKILL_CATEGORIES[category]
  return {
    icon,
    category,
    categoryLabel: meta.label,
    accentColor: meta.badgeColor,
    displayTitle: skill.name,
  }
}
