import { agentDefaults, type Data, type Skill, type Step, type Workflow } from './workbench.ts'

export const instagramId = 'instagram-first-week'

export function instagramWorkflow(skills: Skill[]): Workflow {
  const method = (...ids: string[]) => ids.flatMap(id => {
    const found = skills.find(skill => skill.id === id && skill.kind !== 'guide')
    return found ? [found] : []
  })
  function agent(id: string, name: string, person: string, avatar: string, description: string, instructions: string,
    x: number, y: number, source: Record<string, string>, skills: Skill[]): Step {
    return { id, kind: 'agent', name, description, position: { x, y }, sampleTask: id,
      agent: { ...agentDefaults(), avatar, role: name, format: 'json', maxOutput: 6500, skills,
        profile: { name: person, personality: description, specialty: description, handoff: name + '完成后提交结构化产物。' },
        instructions: '本任务准备 Instagram 运营交付。只使用提供的证据，区分观察与假设。' + instructions,
        inputs: Object.entries(source).map(([field, path]) => ({ name: field, source: 'upstream', path, required: true })) } }
  }
  const nodes: Step[] = [
    { id: 'ig-start', kind: 'trigger', name: '领域与证据', description: '接收细分领域、ViralFindr 来源及可选评论', position: { x: 0, y: 0 }, sampleTask: 'ig-evidence' },
    agent('ig-research', '细分领域调研', '阿寻', 'search', '整理 10 条帖子与 10 个页面，归纳值得测试的内容结构。',
      '根据帖子和页面的观察归纳模式。输出 text 调研摘要、angles 字符串数组（至少三个可验证方向）、sources 字符串数组（引用至少一个已提供的 Instagram 链接）。',
      255, 0, { niche: 'niche', evidenceType: 'evidenceType', posts: 'posts', accounts: 'accounts' }, method('upstream-ig-audit', 'upstream-ig-plan')),
    agent('ig-writer', '原创文案', '墨墨', 'pen', '把调研发现变成原创账号简介和首周稿件。',
      '只借鉴选题与结构。输出 text 内容策略、bio 账号简介、posts 数组。每项含 day（1 到 7）、title、caption。每天条数与 postsPerDay 一致。',
      510, -100, { niche: 'ig-start.niche', postsPerDay: 'ig-start.postsPerDay', angles: 'ig-research.angles', research: 'ig-research.text' }, method('upstream-ig-plan', 'upstream-ig-caption', 'caption-review')),
    agent('ig-community', '互动与变现复盘', '回声', 'headset', '拟定评论回复、热门帖收藏标准与变现假设。',
      '输出 text 复盘重点、replyGuidelines 字符串数组、replyDrafts 数组（每条包含原始 comment 和具体 reply，有 comments 时逐条拟稿，回复不重复，无评论则返回空数组）、watchCriteria 热门帖收藏标准字符串数组、monetization 变现方向字符串数组。只做建议。',
      510, 210, { niche: 'ig-start.niche', comments: 'ig-start.comments', angles: 'ig-research.angles' }, method('upstream-ig-human')),
    agent('ig-design', 'Canva 视觉设计', '帧帧', 'image', '按文案交付 Canva 的版式与素材说明。',
      '输出 text 设计方向、designs 数组，依次与 posts 对应。每项含 title（逐字等于输入标题）与 designBrief（尺寸、版式、视觉元素和自有素材说明）。只交付设计说明。',
      765, -170, { posts: 'posts' }, []),
    agent('ig-schedule', 'Later 排期规划', '罗盘', 'layout', '为首周内容安排建议时段和发布格式。',
      '输出 text 排期说明、slots 数组，依次与 posts 对应。每项含 title（逐字等于输入标题）、time（HH:mm，北京时间）、format（例如轮播）。交付建议时段，不声称已发布。',
      765, 0, { posts: 'posts' }, []),
    { id: 'ig-approve', kind: 'approval', name: '确认首周内容', description: '审核内容、视觉说明、排期和互动草稿', position: { x: 1020, y: 0 } },
    { id: 'ig-package', kind: 'output', name: '导出交付包', description: '保存审核产物，待交接外部工具', position: { x: 1275, y: 0 }, sampleTask: 'ig-handoff' },
  ]
  const edges = [
    ['ig-start', 'ig-research'], ['ig-start', 'ig-writer'], ['ig-start', 'ig-community'],
    ['ig-research', 'ig-writer'], ['ig-research', 'ig-community'], ['ig-writer', 'ig-design'],
    ['ig-writer', 'ig-schedule'], ['ig-writer', 'ig-approve'], ['ig-design', 'ig-approve'],
    ['ig-schedule', 'ig-approve'], ['ig-community', 'ig-approve'], ['ig-approve', 'ig-package'],
  ].map(([from, to]) => ({ id: from + '-' + to, from, to }))
  return { id: instagramId, template: 'instagram', name: '首周内容运营',
    description: '调研、文案、设计、排期和复盘，审核后交付。', graph: { nodes, edges }, revision: 1, published: null, updatedAt: Date.now() }
}

export function instagramSample(): Data {
  return {
    niche: '面向初学者的可复用内容工作流（样例）', postsPerDay: 1, startDate: '',
    posts: Array.from({ length: 10 }, (_, i) => ({ url: `https://www.instagram.com/p/demopost${i + 1}/`, title: `样例帖子 ${i + 1}`, observation: '用一个具体的前后对比展示方法' })),
    accounts: Array.from({ length: 10 }, (_, i) => ({ url: `https://www.instagram.com/demo_creator_${i + 1}/`, title: `样例页面 ${i + 1}`, observation: '简介先说明人群和价值' })),
  }
}
