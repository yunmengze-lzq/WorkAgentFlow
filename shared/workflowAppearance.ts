export const workflowIcons = {
  workflow: '流程', camera: '相机', article: '文章', checklist: '清单', layers: '素材',
  globe: '多平台', chat: '评论', chart: '数据', calendar: '日历', sparkles: '灵感',
} as const

export const workflowColors = {
  neutral: '石墨灰', xhs: '玫瑰红', wechat: '翡翠绿', support: '海蓝色',
  content: '紫罗兰', social: '琥珀色',
} as const

export interface WorkflowAppearance {
  icon: keyof typeof workflowIcons
  color: keyof typeof workflowColors
}

export function defaultWorkflowAppearance(id: string): WorkflowAppearance {
  switch (id) {
    case 'xhs-account-operation': return { icon: 'camera', color: 'xhs' }
    case 'xiaohongshu-reply-desk': return { icon: 'chat', color: 'xhs' }
    case 'xhs-account-review': return { icon: 'chart', color: 'xhs' }
    case 'wechat-account-operation': return { icon: 'article', color: 'wechat' }
    case 'customer-support': return { icon: 'checklist', color: 'support' }
    case 'content-operations': return { icon: 'layers', color: 'content' }
    case 'instagram-first-week': return { icon: 'globe', color: 'social' }
    default: return { icon: 'workflow', color: 'neutral' }
  }
}
