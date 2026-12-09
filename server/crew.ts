import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { CONTENT_STYLES, resolveContentStyle } from '../shared/contentStyles.ts'
import { profileFor, withBuiltinProfile } from '../shared/personas.ts'
import { type CrewAssignment, type CrewPlan, type Graph, type Link, type SavedAgent, type Step, type Usage, type Workflow } from '../shared/workbench.ts'
import { textCompletion } from './providers.ts'
import type { Store } from './store.ts'
import { AppError, crewAssignment, type crewPlanInput, validateGraph } from './validation.ts'

const response = z.object({
  title: z.string().trim().min(1).max(100),
  assignments: z.array(crewAssignment).min(2).max(6),
  reviewer: z.string(), reviser: z.string(),
})

export async function planCrew(input: z.infer<typeof crewPlanInput>, store: Store): Promise<CrewPlan> {
  const ids = [...new Set(input.agentIds)]
  const members = ids.map(id => store.get<SavedAgent>('agents', id)).filter((item): item is SavedAgent => Boolean(item)).map(withBuiltinProfile)
  if (members.length < 2 || members.length !== ids.length) throw new AppError('请选择至少两位可用的 Agent。')
  const writers = members.filter(member => member.config.format !== 'image' && member.config.provider !== 'seedream' && !member.config.tools.includes('image'))
  if (writers.length < 2) throw new AppError('请选两位可以产出文本的成员，分别负责交付和审稿。')
  const usage: Usage[] = []
  let plan: z.infer<typeof response>
  if (input.mode === 'sample') {
    const reviser = writers.find(member => member.config.avatar === 'pen') ?? writers[0]
    const reviewer = writers.find(member => member.id !== reviser.id && member.config.avatar === 'layout') ?? writers.find(member => member.id !== reviser.id)!
    const delegates = members.filter(member => member.id !== reviewer.id)
    const primary = delegates.find(member => member.config.avatar === 'search')
    const assignments = delegates.map((member, index): CrewAssignment => {
      const id = 'task-' + (index + 1)
      const profile = profileFor(member.config, member.name)
      return {
        id, agentId: member.id, title: ({
          search: '找可核对的选题证据', pen: '拟定第一版文案', image: '准备主视觉', headset: '拟定退换货回复', layout: '核对交付标准',
        } as Record<string, string>)[member.config.avatar] ?? '完成' + (member.config.role || member.name),
        task: `${profile.specialty}\n围绕以下任务交付结果。\n${input.brief}`.slice(0, 2500),
        dependsOn: primary && primary.id !== member.id ? ['task-' + (delegates.indexOf(primary) + 1)] : [],
      }
    })
    // A two-member team gives the reviewer a distinct checklist before the final review.
    if (assignments.length === 1) {
      assignments.unshift({ id: 'criteria', agentId: reviewer.id, title: '整理验收标准', task: '把用户需求整理成三条可检查的交付标准。', dependsOn: [] })
      assignments[1].dependsOn = ['criteria']
    }
    const subject = input.brief.match(/主题(?:是|为|[：:])\s*([^。！？!?\n]{2,42})/)?.[1].trim()
    const title = subject?.slice(0, 30) || (members.some(member => member.config.avatar === 'headset') ? '客服回复与政策复核' :
      input.brief.replace(/\s+/g, ' ').split(/[，,。！？!?]/)[0].slice(0, 26))
    plan = { title, assignments, reviewer: reviewer.id, reviser: reviser.id }
  } else {
    const styleHint = input.contentStyle ? `\n本次指定的内容风格为「${CONTENT_STYLES[input.contentStyle].label}」（${CONTENT_STYLES[input.contentStyle].summary}），请在写作与视觉分工要求中体现该语态风格。` : ''
    const answer = await textCompletion({
      provider: input.provider, maxOutput: 5000, json: true,
      instructions: [
        '你是团队协调员。返回单个 JSON 对象，有 title、assignments、reviewer、reviser。',
        'assignments 有 2 至 6 项，每项 id、agentId、title、task、dependsOn（这些都是任务 id），必须是无环依赖。',
        '只允许使用给定成员的 agentId。负责人 reviser 要负责至少一项交付任务。reviewer 与 reviser 必须不同，且都是 textEligible=true 的人。能并行的任务不添加依赖。',
        '每项任务说明交付格式。限制在内容、研究、写作、客服和分析等常规工作。不得安排外部发布、发送消息、调用未配置工具或绕过人工确认。' + styleHint,
      ].join('\n'),
      input: JSON.stringify({
        brief: input.brief,
        ...(input.contentStyle && { contentStyle: CONTENT_STYLES[input.contentStyle].label }),
        ...(input.targetPlatform && { targetPlatform: input.targetPlatform }),
        members: members.map(member => ({ id: member.id, role: member.config.role, ...profileFor(member.config, member.name), textEligible: writers.includes(member), skills: member.config.skills.map(skill => skill.name) })),
      }),
      onUsage: call => usage.push(call),
    })
    let parsed: ReturnType<typeof response.safeParse>
    try { parsed = response.safeParse(JSON.parse(answer.text)) }
    catch { throw new AppError('队长返回的分工不是可读取的 JSON。', 422) }
    if (!parsed.success) throw new AppError('队长返回的分工缺少字段。请简化目标后重试。', 422)
    plan = parsed.data
  }
  const result: CrewPlan = {
    id: randomUUID(),
    brief: input.brief,
    mode: input.mode,
    contentStyle: input.contentStyle,
    enableTrendGate: input.enableTrendGate,
    targetPlatform: input.targetPlatform,
    members,
    usage,
    ...plan,
  }
  compileCrew(result)
  store.put('crew-plans', result.id, result)
  return result
}

export function compileCrew(plan: CrewPlan): Workflow {
  const members = new Map(plan.members.map(member => [member.id, member]))
  const byId = new Map(plan.assignments.map(task => [task.id, task]))
  if (byId.size !== plan.assignments.length || plan.reviewer === plan.reviser || !plan.assignments.some(task => task.agentId === plan.reviser) ||
      plan.assignments.some(task => task.id.startsWith('crew-') || task.dependsOn.some(id => !byId.has(id)))) {
    throw new AppError('分工中需要不同的审稿与返修成员，任务依赖也必须有效。', 422)
  }
  const reviewer = members.get(plan.reviewer)
  const reviser = members.get(plan.reviser)
  if (!reviewer || !reviser || [reviewer, reviser].some(member => member.config.provider === 'seedream' || member.config.format === 'image' || member.config.tools.includes('image'))) {
    throw new AppError('审稿和返修成员需要可用的文本模型。', 422)
  }
  const nodes: Step[] = []
  const edges: Link[] = []
  const link = (from: string, to: string, branch?: Link['branch']) => edges.push({ id: `crew-edge-${edges.length + 1}`, from, to, branch })
  const place = (x: number, y = 0) => ({ x, y })
  const styleProfile = resolveContentStyle(plan.contentStyle, plan.brief)
  nodes.push({ id: 'crew-brief', kind: 'trigger', name: '接收任务', description: '你确认的任务目标和分工', position: place(0, 130) })
  let rootParent = 'crew-brief'
  let offsetX = 0
  if (plan.enableTrendGate) {
    offsetX = 420
    nodes.push(
      {
        id: 'crew-trend-gate',
        kind: 'output',
        name: '多平台热点雷达',
        description: '调用 Last30Days 评估近 30 天趋势信号与争议簇。',
        position: place(195, 130),
        sampleTask: 'trend-gate',
        contract: { id: 'crew-tg', platform: plan.targetPlatform ?? 'generic', validators: ['trend-gate'], maxRetries: 1, onExhausted: 'human_review', minSignal: 'low' },
      },
      {
        id: 'crew-gap-reader',
        kind: 'output',
        name: '跨平台缺口深读',
        description: '调用 Agent-Reach 补采一手正文与高赞评论痛点。',
        position: place(390, 130),
        sampleTask: 'gap-reader',
        contract: { id: 'crew-gr', platform: plan.targetPlatform ?? 'xiaohongshu', validators: ['raw-evidence'], maxRetries: 1, onExhausted: 'human_review' },
      },
    )
    link('crew-brief', 'crew-trend-gate')
    link('crew-trend-gate', 'crew-gap-reader')
    rootParent = 'crew-gap-reader'
  }
  for (const [index, task] of plan.assignments.entries()) {
    const member = members.get(task.agentId)
    if (!member) throw new AppError('分工里有未选择的 Agent。', 422)
    nodes.push({
      id: task.id, kind: 'agent', name: task.title, description: task.task, agentId: member.id,
      position: place(offsetX + 220 + (index % 2) * 215, 20 + Math.floor(index / 2) * 143), sampleTask: 'crew-work',
      agent: { ...member.config, inputs: [], instructions: `${member.config.instructions}\n\n本次任务：${task.task}` },
    })
    for (const parent of task.dependsOn.length ? task.dependsOn : [rootParent]) link(parent, task.id)
  }
  const reviewerName = profileFor(reviewer.config, reviewer.name).name
  const reviserName = profileFor(reviser.config, reviser.name).name
  const reviseContract = plan.mode === 'live' && (plan.contentStyle || plan.enableTrendGate)
    ? {
      id: 'crew-copy-gate',
      platform: plan.targetPlatform ?? 'generic',
      validators: ['cn-ai-score' as const],
      maxRetries: 1,
      onExhausted: 'human_review' as const,
      aiScoreThreshold: styleProfile?.aiScoreAdjustment.minThreshold ?? 35,
    }
    : undefined
  nodes.push(
    { id: 'crew-review', kind: 'agent', name: '团队审稿', description: `${reviewerName} 检查交付是否满足任务。`, position: place(offsetX + 660, 100), sampleTask: 'crew-review', agentId: reviewer.id,
      agent: { ...reviewer.config, format: 'json', tools: reviewer.config.tools.filter(tool => tool !== 'image'), inputs: [],
        instructions: `${reviewer.config.instructions}\n审查交付成果（核对事实边界、去 AI 套话及风格契合度）。仅输出 JSON：{"decision":"approve" 或 "revise","feedback":"清楚的理由与修改建议"}。` } },
    { id: 'crew-route', kind: 'rule', name: '处理审稿意见', description: '只安排一次返修', position: place(offsetX + 880, 100), rule: { field: 'decision', keywords: ['revise'], template: '' } },
    { id: 'crew-revise', kind: 'agent', name: '按意见返修', description: `${reviserName} 根据审稿意见提交新版。`, position: place(offsetX + 1100, 228), sampleTask: 'crew-revise', agentId: reviser.id,
      ...(reviseContract ? { contract: reviseContract } : {}),
      agent: { ...reviser.config, format: 'text', inputs: [], instructions: `${reviser.config.instructions}\n根据审稿意见修改最贴合用户目标的产物，保留已经核实的信息，去除 AI 套话，提交完整新版。` } },
    { id: 'crew-accept', kind: 'approval', name: '验收交付', description: '看过所有结果，再确认交付。', position: place(offsetX + 1315, 100) },
    { id: 'crew-finish', kind: 'output', name: '整理最终产物', description: '把确认后的结果保存在本次任务。', position: place(offsetX + 1530, 100) },
  )
  for (const task of plan.assignments) link(task.id, 'crew-review')
  link('crew-review', 'crew-route')
  link('crew-route', 'crew-revise', 'match')
  link('crew-route', 'crew-accept', 'other')
  link('crew-revise', 'crew-accept')
  link('crew-accept', 'crew-finish')
  const graph: Graph = { nodes, edges }
  validateGraph(graph, true)
  return { id: 'crew', name: plan.title, description: plan.brief, graph, revision: 1, published: null, updatedAt: Date.now() }
}
