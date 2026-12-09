import { z } from 'zod'
import { robotAccessories, robotBodies, robotFaces, robotPalettes, robotPresets } from '../shared/avatar.ts'
import type { Graph } from '../shared/workbench.ts'
import { workflowColors, workflowIcons } from '../shared/workflowAppearance.ts'

const id = z.string().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/)
const short = z.string().trim().min(1).max(100)
const provider = z.enum(['openai', 'deepseek', 'seedream'])
export const mode = z.enum(['sample', 'live'])
export const runHistory = z.object({
  days: z.coerce.number().int().refine(value => [0, 7, 30].includes(value)).default(7),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  mode: mode.optional(),
  status: z.enum(['queued', 'running', 'approval', 'success', 'failed', 'interrupted', 'halted', 'rejected']).optional(),
})
export const data = z.record(z.string(), z.unknown())
export const material = z.object({ name: short, text: z.string().max(70_000), share: z.boolean() })
export const skill = z.object({
  id, version: z.number().int().min(1), name: short, description: z.string().max(1024),
  instructions: z.string().min(1).max(140_000),
  references: z.array(z.object({ name: z.string().min(1).max(220), text: z.string().max(70_000) })).max(12),
  protocol: z.object({ input: z.string().max(300), output: z.string().max(300), checks: z.array(z.string().max(150)).max(6) }).optional(),
  source: z.url({ protocol: /^https$/ }).optional(), revision: z.string().max(160).optional(), license: z.string().max(200).optional(),
  analysis: z.object({ category: z.string().max(50), summary: z.string().max(320),
    useCases: z.array(z.string().max(150)).max(4), prerequisites: z.array(z.string().max(150)).max(4),
    method: z.enum(['model', 'catalog']),
  }).optional(),
  kind: z.enum(['document', 'guide']).optional(),
  icon: z.enum(['flame', 'compass', 'feather', 'sparkles', 'drama', 'brain', 'camera', 'layout', 'shield', 'message', 'layers', 'terminal', 'book']).optional(),
  category: z.enum(['research', 'writing', 'style', 'visual', 'layout', 'operations', 'review', 'guide']).optional(),
  integration: z.string().max(650).optional(),
  upstream: z.object({ path: z.string().min(1).max(800), repository: z.string().max(200) }).optional(), share: z.boolean().optional(),
})
export const skillRevision = skill.pick({ version: true, description: true, instructions: true, protocol: true, icon: true, category: true })
export const agent = z.object({
  avatar: z.enum(Object.keys(robotPresets) as (keyof typeof robotPresets)[]),
  look: z.object({ palette: z.enum(Object.keys(robotPalettes) as (keyof typeof robotPalettes)[]),
    body: z.enum(Object.keys(robotBodies) as (keyof typeof robotBodies)[]), face: z.enum(Object.keys(robotFaces) as (keyof typeof robotFaces)[]),
    accessory: z.enum(Object.keys(robotAccessories) as (keyof typeof robotAccessories)[]),
  }).optional(), role: z.string().max(250),
  instructions: z.string().max(24_000), provider,
  model: z.string().trim().max(150),
  maxOutput: z.number().int().min(1).max(32000),
  format: z.enum(['text', 'json', 'image']),
  tools: z.array(z.enum(['materials', 'web', 'image'])).max(3),
  skills: z.array(skill.refine(item => item.kind !== 'guide', '工具指南不能绑定为可执行 Skill')).max(12), materials: z.array(material).max(12),
  profile: z.object({
    name: short, personality: z.string().max(600), specialty: z.string().max(400), handoff: z.string().max(500),
  }).optional(),
  inputs: z.array(z.object({
    name: short, source: z.enum(['input', 'upstream']),
    path: z.string().min(1).max(200).regex(/^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*$/u), required: z.boolean(),
  })).max(30),
})
export const nodeContract = z.object({
  id,
  platform: z.string().max(40).optional(),
  executor: z.enum(['llm', 'tool', 'hybrid']).optional(),
  requiredSkillId: id.optional(),
  lockedSkill: z.object({ id, minVersion: z.number().int().min(1).optional() }).optional(),
  validators: z.array(z.enum(['gzh-html', 'cn-ai-score', 'social-deck', 'trend-gate', 'raw-evidence', 'skill-protocol'])).max(8),
  aiScoreThreshold: z.number().min(0).max(50).optional(),
  minSignal: z.enum(['low', 'medium', 'high']).optional(),
  trendEngine: z.enum(['auto', 'last30days-cn', 'last30days']).optional(),
  channels: z.array(z.string().max(40)).max(10).optional(),
  thresholds: z.object({
    aiScoreMin: z.number().min(0).max(50).optional(),
    maxErrors: z.number().int().min(0).max(50).optional(),
    minSignal: z.enum(['low', 'medium', 'high']).optional(),
  }).optional(),
  params: z.record(z.string(), z.union([z.string().max(400), z.number(), z.boolean()])).optional(),
  maxRetries: z.number().int().min(0).max(5).optional(),
  onExhausted: z.enum(['block', 'human_review']).optional(),
  degradedTemplate: z.string().max(300).optional(),
})
export const step = z.object({
  id, kind: z.enum(['trigger', 'agent', 'rule', 'join', 'approval', 'output']),
  name: short, description: z.string().max(1000),
  position: z.object({ x: z.number().min(-100000).max(100000), y: z.number().min(-100000).max(100000) }),
  agent: agent.optional(),
  rule: z.object({
    field: short, keywords: z.array(z.string().max(120)).max(60), template: z.string().max(12000),
  }).optional(),
  target: z.string().max(250).optional(), sampleTask: z.string().max(60).optional(), agentId: id.optional(),
  contract: nodeContract.optional(),
})
export const graph = z.object({
  nodes: z.array(step).max(80),
  edges: z.array(z.object({ id, from: id, to: id, branch: z.enum(['match', 'other']).optional() })).max(300),
})
export const workflowAppearance = z.object({
  icon: z.enum(Object.keys(workflowIcons) as (keyof typeof workflowIcons)[]),
  color: z.enum(Object.keys(workflowColors) as (keyof typeof workflowColors)[]),
}).strict()
export const workflowInput = z.object({ name: short, description: z.string().max(1000).default(''), graph: graph.optional() })
export const workflowUpdate = workflowInput.extend({ graph, revision: z.number().int().min(1) })
export const runInput = z.object({ mode, input: data, version: z.enum(['draft', 'published']).default('draft'), nodeId: id.optional(), reuseRun: id.optional() })
export const approval = z.object({ decision: z.enum(['approve', 'reject']), output: data.optional() })
export const agentAsset = z.object({ name: short, description: z.string().max(1000), config: agent })
export const contentStyleSchema = z.enum(['knowledge', 'deep_dive', 'entertainment', 'meme_abstract', 'sharp_opinion', 'warm_narrative'])

export const crewPlanInput = z.object({
  brief: z.string().trim().min(3).max(6000), mode,
  agentIds: z.array(id).min(2).max(6), provider: z.enum(['deepseek', 'openai']).default('deepseek'),
  contentStyle: contentStyleSchema.optional(),
  enableTrendGate: z.boolean().optional(),
  targetPlatform: z.string().max(40).optional(),
})
export const crewAssignment = z.object({
  id, agentId: id, title: short, task: z.string().trim().min(1).max(2500), dependsOn: z.array(id).max(6),
})
export const crewStart = z.object({ planId: id })
export const builderInput = z.object({
  mode, provider: z.enum(['openai', 'deepseek']), model: z.string().trim().max(150).default(''),
  previousId: z.uuid().optional(),
  scope: z.enum(['operations', 'auto']).default('auto'),
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(5000) })).min(1).max(20),
})
export const scheduleInput = z.object({
  frequency: z.enum(['daily', 'weekly']), weekday: z.number().int().min(0).max(6), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timezone: z.string().min(1).max(80), mode, input: data,
})
export const schedulePatch = z.object({ enabled: z.boolean().optional(), latest: z.boolean().optional() })
export const skillPreview = z.object({ source: z.string().max(300).optional(), markdown: z.string().max(150_000).optional(), candidate: z.string().max(800).optional(), revision: z.string().regex(/^[0-9a-f]{40}$/i).optional() })
export const packageOptions = z.object({ sample: data.optional() })
export const packageInput = z.object({ format: z.literal('agent-workbench/workflow'), schema: z.literal(1), workflow: workflowInput.extend({ graph, template: z.enum(['support', 'content', 'instagram']).optional(), appearance: workflowAppearance.optional() }), sample: data.optional() })

export class AppError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export function validateGraph(value: Graph, runnable: boolean) {
  const nodes = new Map(value.nodes.map(node => [node.id, node]))
  if (nodes.size !== value.nodes.length || new Set(value.edges.map(edge => edge.id)).size !== value.edges.length) throw new AppError('存在重复的节点或连线编号。')
  const edgeKeys = new Set<string>()
  for (const edge of value.edges) {
    const from = nodes.get(edge.from)
    const to = nodes.get(edge.to)
    if (!from || !to || from.id === to.id || to.kind === 'trigger' || from.kind === 'output' && from.target) throw new AppError('存在无法连接的端口。')
    if ((from.kind === 'rule') !== Boolean(edge.branch)) throw new AppError('规则节点的连线需要声明命中或未命中。')
    const key = `${edge.from}:${edge.to}:${edge.branch ?? ''}`
    if (edgeKeys.has(key)) throw new AppError('存在重复连线。')
    edgeKeys.add(key)
  }
  const visited = new Set<string>()
  const visiting = new Set<string>()
  function visit(nodeId: string) {
    if (visiting.has(nodeId)) throw new AppError('工作流不能有循环。')
    if (visited.has(nodeId)) return
    visiting.add(nodeId)
    for (const edge of value.edges) if (edge.from === nodeId) visit(edge.to)
    visiting.delete(nodeId); visited.add(nodeId)
  }
  for (const node of nodes.keys()) visit(node)
  if (!runnable) return
  if (!value.nodes.some(node => node.kind === 'trigger')) throw new AppError('请添加至少一个触发器。')
  for (const node of value.nodes) {
    const incoming = value.edges.filter(edge => edge.to === node.id)
    if (node.kind !== 'trigger' && !incoming.length) throw new AppError(`「${node.name}」缺少上游连线。`)
    if (node.kind === 'agent' && !node.agent?.instructions.trim()) throw new AppError(`请填写「${node.name}」的系统指令。`)
    if (node.kind === 'rule' && !node.rule?.keywords.some(word => word.trim())) throw new AppError(`请配置「${node.name}」的关键词。`)
    if (node.kind === 'output' && node.target && (!incoming.length || incoming.some(edge => nodes.get(edge.from)?.kind !== 'approval' || nodes.get(edge.from)?.target !== node.target))) {
      throw new AppError(`「${node.name}」必须直接连接目标一致的审批节点。`)
    }
  }
}
