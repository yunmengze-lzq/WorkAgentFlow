import type { RobotLook } from './avatar.ts'
import type { ContentStyleId } from './contentStyles.ts'
import type { ExecutionReceipt, NodeContract } from './contracts.ts'
import type { SkillCategoryId, SkillIconId } from './skillIcons.ts'

export type Data = Record<string, unknown>
export type NodeKind = 'trigger' | 'agent' | 'rule' | 'join' | 'approval' | 'output'
export type Provider = 'openai' | 'deepseek' | 'seedream'
export type Tool = 'materials' | 'web' | 'image'
export type OutputFormat = 'text' | 'json' | 'image'
export type Mode = 'sample' | 'live'
export type Status = 'idle' | 'queued' | 'running' | 'approval' | 'success' | 'failed' | 'interrupted' | 'skipped' | 'halted'
export type RunStatus = Exclude<Status, 'idle' | 'skipped'> | 'rejected'

export interface Material {
  name: string
  text: string
  share: boolean
}

export interface Skill {
  id: string
  version: number
  name: string
  description: string
  instructions: string
  references: { name: string; text: string }[]
  source?: string
  revision?: string
  license?: string
  kind?: 'document' | 'guide'
  icon?: SkillIconId
  category?: SkillCategoryId
  integration?: string
  analysis?: { category: string; summary: string; useCases: string[]; prerequisites: string[]; method: 'model' | 'catalog' }
  upstream?: { path: string; repository: string }
  share?: boolean
  protocol?: { input: string; output: string; checks: string[] }
}

export interface InputMapping {
  name: string
  source: 'input' | 'upstream'
  path: string
  required: boolean
}

export interface AgentProfile {
  name: string
  personality: string
  specialty: string
  handoff: string
}

export interface AgentConfig {
  avatar: string
  look?: RobotLook
  role: string
  instructions: string
  provider: Provider
  model: string
  maxOutput: number
  format: OutputFormat
  tools: Tool[]
  skills: Skill[]
  materials: Material[]
  inputs: InputMapping[]
  profile?: AgentProfile
}

export interface Step {
  id: string
  kind: NodeKind
  name: string
  description: string
  position: { x: number; y: number }
  agent?: AgentConfig
  rule?: { field: string; keywords: string[]; template: string }
  target?: string
  sampleTask?: string
  agentId?: string
  contract?: NodeContract
}

export interface Link {
  id: string
  from: string
  to: string
  branch?: 'match' | 'other'
}

export interface Graph {
  nodes: Step[]
  edges: Link[]
}

export interface Workflow {
  id: string
  appearance?: import('./workflowAppearance.ts').WorkflowAppearance
  name: string
  description: string
  graph: Graph
  template?: 'support' | 'content' | 'instagram'
  revision: number
  published: number | null
  publishedRevision?: number
  archivedAt?: number
  updatedAt: number
  sample?: Data
}

export interface SavedAgent {
  id: string
  name: string
  description: string
  config: AgentConfig
}

export interface Usage {
  provider: Provider
  model: string
  input: number | null
  output: number | null
  total: number | null
  cached: number | null
  images: number | null
  elapsed: number
  failed?: boolean
}

export const phases = {
  input: '读取输入', skill: '加载 Skill', materials: '查阅资料', research: '公开检索',
  model: '等待文本模型', draft: '正在生成草稿', image: '生成配图', sample: '制作样例', review: '审阅产物',
  revision: '根据反馈返修', checks: '执行 Skill 检查', join: '汇合与整理', delivery: '保存交付',
} as const
export type Phase = keyof typeof phases

export interface Attempt {
  number: number
  startedAt: number
  endedAt?: number
  input: Data
  inputState?: 'reading' | 'ready' | 'invalid'
  output?: Data
  usage: Usage[]
  activity: string
  phase?: Phase
  error?: string
  status: Status
  receipt?: ExecutionReceipt
}

export interface NodeState {
  status: Status
  attempts: Attempt[]
  reason?: string
}

export interface Run {
  uploadedArticle?: { aiAssisted: boolean }
  id: string
  workflowId: string
  name: string
  version: number | null
  graph: Graph
  mode: Mode
  status: RunStatus
  input: Data
  nodes: Record<string, NodeState>
  activeEdges: string[]
  createdAt: number
  updatedAt: number
  isolatedNode?: string
  scheduleId?: string
  crew?: CrewContext
}

export interface CrewAssignment {
  id: string
  agentId: string
  title: string
  task: string
  dependsOn: string[]
}

export interface CrewPlan {
  id: string
  brief: string
  title: string
  mode: Mode
  contentStyle?: ContentStyleId
  enableTrendGate?: boolean
  targetPlatform?: string
  assignments: CrewAssignment[]
  members: SavedAgent[]
  reviewer: string
  reviser: string
  usage: Usage[]
}

export interface CrewContext {
  title: string
  brief: string
  planId: string
  usage: Usage[]
}

export interface RunEvent {
  id: number
  runId: string
  at: number
  kind: 'run' | 'node' | 'activity' | 'edge'
  message: string
  nodeId?: string
  edgeId?: string
  attemptNumber?: number
  status?: Status | 'rejected'
  node?: NodeState
  output?: Data
  phase?: Phase
}

export interface Approval {
  runId: string
  workflowId: string
  workflowName: string
  operationProjectId?: string
  title?: string
  nodeId: string
  nodeName: string
  target?: string
  publish?: { account: string; format: 'text' | 'photo'; posts: { title: string; date?: string; time?: string }[] }
  next: string[]
  output: Data
  createdAt: number
}

export interface Schedule {
  id: string
  workflowId: string
  version: number
  mode: Mode
  frequency: 'daily' | 'weekly'
  weekday: number
  time: string
  timezone: string
  input: Data
  enabled: boolean
  nextAt: number
}

export interface ScheduleEntry {
  at: number
  reason: string
  runId?: string
}

export const kinds: Record<NodeKind, string> = {
  trigger: '触发器', agent: 'Agent', rule: '规则分支', join: '汇合', approval: '人工审批', output: '输出',
}

export const statuses: Record<Status | 'rejected', string> = {
  idle: '等待上游', queued: '排队中', running: '运行中', approval: '待审批',
  success: '已完成', failed: '失败', interrupted: '已中断', skipped: '已跳过', halted: '闸门跳过', rejected: '已拒绝',
}

export const providers: Record<Provider, string> = {
  openai: 'OpenAI', deepseek: 'DeepSeek', seedream: 'Seedream',
}

export const modelDefaults = {
  openai: 'gpt-5-mini', deepseek: 'deepseek-flash', seedream: 'doubao-seedream-5-5-261028',
  openaiImage: 'gpt-image-2.6-flare',
}

export function agentDefaults(): AgentConfig {
  return {
    avatar: 'spark', role: '', instructions: '', provider: 'deepseek', model: '',
    maxOutput: 1200, format: 'text', tools: [], skills: [], materials: [], inputs: [],
  }
}

export function newStep(id: string, kind: NodeKind, position: Step['position']): Step {
  const defaults: Record<NodeKind, string> = {
    trigger: '接收工作流输入', agent: '生成或分析内容', rule: '按关键词选择分支',
    join: '收集各分支产物', approval: '确认产物后继续', output: '保存流程产物',
  }
  return {
    id, kind, position, name: kind === 'agent' ? '新 Agent' : kinds[kind], description: defaults[kind],
    ...(kind === 'agent' ? { agent: agentDefaults() } : {}),
    ...(kind === 'rule' ? { rule: { field: 'message', keywords: ['关键词'], template: '' } } : {}),
  }
}

export function attemptOf(state?: NodeState): Attempt | undefined {
  return state?.attempts.at(-1)
}

export function formatSpan(ms: number) {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} 秒`
  return `${Math.floor(ms / 60000)} 分 ${Math.floor(ms / 1000) % 60} 秒`
}

export function approvalFor(run: Run, step: Step): Approval | undefined {
  const attempt = attemptOf(run.nodes[step.id])
  if (step.kind !== 'approval' || attempt?.status !== 'approval') return
  const posts = attempt.input.posts
  const title = Array.isArray(posts) && posts.length === 1 && typeof posts[0]?.title === 'string' ? posts[0].title : step.id === 'wechat-review' && typeof attempt.input.title === 'string' ? attempt.input.title : undefined
  return {
    runId: run.id, workflowId: run.workflowId, workflowName: run.name, operationProjectId: typeof run.input.operationProjectId === 'string' ? run.input.operationProjectId : undefined, nodeId: step.id, nodeName: step.name,
    title,
    target: step.id === 'wechat-review' && typeof run.input.account === 'string' ? `微信公众号 · ${run.input.account}` : step.target, next: run.graph.edges.filter(edge => edge.from === step.id)
      .map(edge => run.graph.nodes.find(node => node.id === edge.to)?.name ?? edge.to),
    output: attempt.input, createdAt: attempt.startedAt,
  }
}

export type RunSummary = Pick<Run, 'id' | 'workflowId' | 'name' | 'version' | 'mode' | 'status' | 'createdAt' | 'updatedAt' | 'crew' | 'isolatedNode'> & { parentRunId?: string; operationProjectId?: string }

export interface Workspace {
  flows: Workflow[]
  agents: SavedAgent[]
  skills: Skill[]
  runs: RunSummary[]
  approvals: Approval[]
  connections: Record<Provider, boolean>
  instagramConnected?: boolean
}

export interface RunDetail { run: Run; events: RunEvent[]; trashedAt?: number }
