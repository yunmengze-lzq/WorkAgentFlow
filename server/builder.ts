import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { BuilderLane, BuilderPreview } from '../shared/builder.ts'
import { instagramSample, instagramWorkflow } from '../shared/instagram.ts'
import { researchPlatforms, type ResearchPlatform } from '../shared/research.ts'
import { canSchedulePublish } from '../shared/social.ts'
import { keywordInput, templates } from '../shared/templates.ts'
import { agentDefaults, providers, type Skill, type Step, type Usage, type Workflow } from '../shared/workbench.ts'
import { xhsExample, xhsMethodSlots, xhsOperationId, xhsReplyWorkflow, type XhsMethodSlot } from '../shared/xiaohongshu.ts'
import { connections, textCompletion } from './providers.ts'
import { publishingTarget } from './social.ts'
import type { Store } from './store.ts'
import { AppError, type builderInput, graph, validateGraph } from './validation.ts'
import { projectProfile } from './operationProjects.ts'
import { saveXhsPlaybook, xhsPlaybook } from './xiaohongshu.ts'

const nodeId = z.string().regex(/^[a-zA-Z0-9_-]{1,70}$/)
const platformId = z.enum(Object.keys(researchPlatforms) as ResearchPlatform[])
const design = z.object({
  name: z.string().trim().min(1).max(100),
  understanding: z.string().trim().min(1).max(800),
  kind: z.enum(['operations', 'workflow']),
  questions: z.array(z.string().trim().min(1).max(220)).max(3).default([]),
  assumptions: z.array(z.string().trim().min(1).max(240)).max(5).default([]),
  platform: platformId.nullish(),
  topic: z.string().trim().max(100).nullish(),
  listen: z.boolean().default(false),
  publish: z.boolean().default(false),
  reply: z.boolean().default(false),
  replyInstructions: z.string().max(1600).nullish(),
  operationInstructions: z.string().max(1600).nullish(),
  bindings: z.array(z.object({ node: nodeId, skills: z.array(nodeId).max(5) })).max(25).default([]),
  guides: z.array(nodeId).max(4).default([]),
  nodes: z.array(z.object({
    id: nodeId, kind: z.enum(['trigger', 'agent', 'rule', 'join', 'approval', 'output']),
    name: z.string().trim().min(1).max(100), description: z.string().max(800).default(''),
    instructions: z.string().max(5000).default(''), format: z.enum(['text', 'json', 'image']).default('text'),
    keywords: z.array(z.string().max(120)).max(30).default([]), field: nodeId.default('message'), template: z.string().max(1500).default(''),
    inputs: z.array(z.object({ name: nodeId, source: z.enum(['input','upstream']), path: z.string().min(1).max(200), required: z.boolean() })).max(12).default([]),
  })).max(25).default([]),
  edges: z.array(z.object({ from: nodeId, to: nodeId, branch: z.enum(['match', 'other']).optional() })).max(85).default([]),
})
type Design = z.infer<typeof design>
type StoredDraft = { preview: BuilderPreview; intent: Design; workflows: Workflow[] }
const operationsIntent = /值班|(?:持续|长期|常驻|后台|一直).{0,14}(?:监听|监控|接收|值守)|监听.{0,20}(?:私信|评论|运营平台)|运营员.{0,120}回复员/s
const operationsDesign = design.omit({ nodes: true, edges: true }).extend({ kind: z.literal('operations') })
const taskSpecificSkills: Record<string, string[]> = {
  'upstream-ig-audit': ['ig-research'],
  'trend-digest': ['ig-research'],
  'source-check': ['ig-research'],
  'upstream-ig-plan': ['ig-research', 'ig-writer'],
  'caption-review': ['ig-writer'],
  'reader-first': ['ig-writer'],
  'customer-voice': ['xhs-draft', 'ig-community'],
  'xhs-method-research': ['ig-research'], 'xhs-method-writing': ['ig-writer'], 'xhs-method-design': ['ig-design'],
  'xhs-method-reply': ['xhs-draft'], 'xhs-method-review': ['xhs-post-review'],
}

function draftRecord(store: Store, id: string) {
  const record = store.get<StoredDraft>('builder-drafts', id)
  if (!record) throw new AppError('找不到上一次方案，请重新生成。', 404)
  return record
}

function example(prompt: string, previous?: Design, operations = false): Design {
  const platform = [...Object.entries(researchPlatforms).map(([id, item]) => [id, item.label]), ['x','Twitter'], ['x','推特'], ['facebook','脸书'], ['wechat','公众号']]
    .find(([, label]) => prompt.toLowerCase().includes(label.toLowerCase()))?.[0] as ResearchPlatform | undefined
  if (platform || operations || previous?.kind === 'operations') {
    return design.parse({
      kind: 'operations', name: '账号运营和值班', understanding: '后台留意公开选题和账号事件。运营员准备待审内容，回复员根据来信拟答。每次动作保留来源和处理结果。',
      platform: platform ?? previous?.platform, topic: previous?.topic ?? (/手[帐账]/.test(prompt) ? '手帐入门' : ''),
      listen: !/不用监听|取消监听|不需要监听/.test(prompt) && (previous?.listen ?? true),
      reply: !/不用回复|不需要回复|先不.{0,4}私信/.test(prompt) && (previous?.reply ?? true),
      publish: !/先只做回复|只做回复|只做私信/.test(prompt) && (previous?.publish ?? true),
      questions: platform || previous?.platform ? [] : ['先为哪个平台搭建？例如小红书或 Instagram。'],
      assumptions: ['对外发布和发送之前由你确认。', '样例只按关键词套用现有流程。可以切换到真实模型进一步澄清。'],
    })
  }
  const template = /运营|选题|文案|发布|内容|帖子|热点|文章/.test(prompt) ? templates[1] : templates[0]
  return design.parse({ kind: 'workflow', name: template.name + '草稿', understanding: prompt.slice(0, 350),
    assumptions: ['样例按关键词挑选内置流程。选择真实模型可根据上下文修改步骤。'], nodes: [], edges: [] })
}

function skillInventory(store: Store, prompt: string) {
  const terms = [...prompt.toLowerCase().matchAll(/[a-z0-9]{3,}|[\p{Script=Han}]{2}/gu)].map(match => match[0])
  const score = (skill: Skill) => {
    const text = [skill.name, skill.description, skill.analysis?.summary, ...(skill.analysis?.useCases ?? [])].join(' ').toLowerCase()
    return terms.filter(term => text.includes(term)).length
  }
  const installed = store.list<Skill>('skills', -1)
  return [...installed].sort((a, b) => score(b) - score(a)).slice(0, 55).map(skill => ({
    id: skill.id, name: skill.name, version: skill.version, kind: skill.kind ?? 'document',
    summary: (skill.analysis?.summary || skill.description).slice(0, 230), useCases: skill.analysis?.useCases, input: skill.protocol?.input,
  }))
}

export async function buildDraft(value: ReturnType<typeof builderInput.parse>, store: Store): Promise<BuilderPreview> {
  const previous = value.previousId ? draftRecord(store, value.previousId).intent : undefined
  const prompt = value.messages.filter(message => message.role === 'user').map(message => message.content).join('\n')
  if (!prompt) throw new AppError('请先描述你想解决的问题。')
  const operations = value.scope === 'operations' || previous?.kind === 'operations' || operationsIntent.test(prompt)
  const usage: Usage[] = []
  let intent: Design
  if (value.mode === 'sample') intent = example(value.messages.filter(message => message.role === 'user').at(-1)!.content, previous, operations)
  else {
    const inventory = skillInventory(store, prompt)
    const request = (correction?: string) => textCompletion({
      provider: value.provider, model: value.model, maxOutput: 6000, json: true,
      instructions: [
        '你是工作台里的搭建顾问。先复述目标、验收结果与实质性假设。信息不足时提出 1–3 个真正影响实现的问题并保留上一版需求。已知的事项直接沿用。只返回 JSON。',
        operations ? '本请求已由工作台识别为运营值班。kind 必须是 operations。分别判断 listen、publish、reply；用户说某项暂时不做时该项为 false。只规划分工和工作流配置，不自行生成通用节点。' : '',
        '公共字段 name、understanding（中文，面向用户）、kind（operations 或 workflow）、questions、assumptions、bindings、guides。questions 为空表示可以预览和保存草稿。bindings 是 {node,skills: [已安装文档 Skill ID]} 数组，guides 是用户需求确实涉及的已安装工具指南 ID，只作参考。',
        '用户需要常驻值班、按事件运营和回复时选 operations。字段 platform（xiaohongshu、instagram、x、facebook、douyin、wechat、tiktok，未知时 null）、topic、listen、publish、reply（布尔）、operationInstructions、replyInstructions。回复专属需求可以仅 reply=true，要求做运营内容可 publish=true，即准备发布链路。小红书普通账号没有私信和发布权限。后台监听由已有服务承担，本次只保存工作流草稿，需要说明发布和消息接入缺口。对外动作一律审批，不能承诺本草稿自动启用。',
        '运营方案只在目标平台未确定时提出阻塞问题。已知平台就返回 questions: []，其他偏好允许在草稿后继续调整。小红书公开选题由内置服务每 12 小时检查；普通私信暂用人工提交，发布由用户在创作后台完成。这些属于已知能力或接入条件，不需要向用户确认。不要在 understanding 中暗示这些能力已经接通。',
        'operations 的 Skill 绑定节点仅 ig-research（证据）、ig-writer（文案）、ig-design（视觉清单）、ig-community（评论样本复盘）、xhs-draft（单条私信拟答）。每个节点只推荐真正需要的已安装文档 Skill，允许零条。调研 Skill 不用于私信。上游工具指南仅推荐阅读。仅使用 inventory 中的 ID，不从名称推断有权限或运行时。',
        'workflow 时提供 nodes 与 edges。节点有 id（ASCII）、kind（trigger/agent/rule/join/approval/output）、name、description、instructions、format（text/json/image）、inputs（{name,source:input 或 upstream,path,required}）、关键词规则可填 field、keywords、template。edges 为 {from,to,branch?}。保证依赖可达且无环。先 trigger，外部动作之前有审批，输出只生成待交付记录。',
        '续聊请根据 conversation 与 previous 只修改新增要求涉及的内容。不得输出平台令牌、脚本或未经支持的连接器。',
        '严格按以下 JSON Schema 的字段和类型输出。没有对应内容就省略可选字段，空列表写为 []。不要使用嵌套的职责对象、Markdown 或额外包装。', JSON.stringify(z.toJSONSchema(operations ? operationsDesign : design)),
      ].filter(Boolean).join('\n'),
      input: JSON.stringify({ conversation: value.messages.slice(-16), previous, inventory, correction }),
      onUsage: item => { usage.push(item); store.put('assistant', randomUUID(), { at: Date.now(), feature: 'workflow-builder', ...item }) },
    })
    function parseAnswer(answer: string) {
      try {
        const parsed = design.safeParse(JSON.parse(answer))
        if (operations && parsed.success && parsed.data.kind !== 'operations') return design.safeParse({ ...parsed.data, kind: null })
        return parsed
      }
      catch { return design.safeParse(null) }
    }
    const fieldsOf = (error: z.ZodError) => [...new Set(error.issues.map(issue => issue.path.join('.') || '方案'))].slice(0, 4).join('、')
    let parsed = parseAnswer((await request()).text)
    if (!parsed.success) parsed = parseAnswer((await request('请按结构完整重新输出。上次需要修正：' + fieldsOf(parsed.error))).text)
    if (!parsed.success) {
      throw new AppError('模型方案缺少有效字段：' + fieldsOf(parsed.error) + '。请重试。', 422)
    }
    intent = parsed.data
  }
  if (intent.kind === 'operations') {
    intent.questions = intent.platform ? [] : ['先为哪个运营平台搭建？例如小红书或 Instagram。']
  }

  const installed = store.list<Skill>('skills', -1)
  const skillById = new Map(installed.map(skill => [skill.id, skill]))
  const docs = (ids: string[]) => [...new Set(ids)].flatMap(id => {
    const skill = skillById.get(id)
    return skill && skill.kind !== 'guide' ? [skill] : []
  })
  const lanes: BuilderLane[] = []
  const gaps: string[] = []
  const workflows: Workflow[] = []
  const guideIds = new Set(intent.guides)
  const platform = intent.platform ?? undefined
  const label = platform ? researchPlatforms[platform].label : '运营平台'
  const planWorkflow = (name: string, description: string, nodes: Step[], edges: Workflow['graph']['edges'], defaults?: Partial<Pick<Workflow, 'template' | 'sample'>>) => {
    const candidate = graph.parse({ nodes, edges })
    validateGraph(candidate, true)
    workflows.push({ ...defaults, id: randomUUID(), name: name.slice(0, 100), description, graph: candidate, revision: 1, published: null, updatedAt: Date.now() })
  }
  const addSkills = (nodes: Step[], recommended: Record<string, string[]> = {}) => nodes.map(node => {
    if (!node.agent) return node
    const selected = intent.bindings.filter(binding => binding.node === node.id).flatMap(binding => binding.skills)
    for (const id of selected) if (skillById.get(id)?.kind === 'guide') guideIds.add(id)
    const skills = docs([...selected, ...node.agent.skills.map(skill => skill.id), ...(recommended[node.id] ?? [])])
      .filter(skill => intent.kind !== 'operations' ||
        ((platform === 'instagram' || skill.id !== 'caption-review') && (taskSpecificSkills[skill.id]?.includes(node.id) ?? true)))
      .slice(0, 5)
    return { ...node, agent: { ...node.agent, skills } }
  })

  if (intent.kind === 'operations') {
    const publicWatch = platform === 'xiaohongshu'
    const makePosts = intent.publish || !intent.reply && !intent.listen
    if (intent.listen) {
      lanes.push({ role: '监听员', status: publicWatch && connections().deepseek ? '可配置' : '待平台接入',
        trigger: publicWatch ? '后台每 12 小时检查公开选题，可在小红书运营里填写领域并启用。' : '账号事件需通过平台获批的回调或读取接口进入工作台。',
        outcome: publicWatch ? '保存新来源、检查时间和证据版本。运营任务可复用近 7 天同主题证据。' : '登记事件来源、时间、交接和平台结果。此方案尚无常驻账号事件通道。' })
    }
    if (makePosts) {
      const canPublish = canSchedulePublish(platform)
      let linked = false
      if (canPublish) try { publishingTarget(platform); linked = true } catch { /* Shown as missing binding. */ }
      lanes.push({ role: '运营员', status: '可试跑', trigger: '从画布试跑；发布工作流后可在定时设置选择执行时间。',
        outcome: canPublish ? '从资料到审核稿。选择审批后定时发布，可以在发布队列看状态和平台回执。' : '从资料到审核稿、素材说明、排期和复盘指标。批准后交接到创作后台。' })
      if (!canPublish) gaps.push(label + '当前没有已接入的自动发布操作，审核稿需要在创作后台发布。')
      else if (!linked) gaps.push('自动发布前须在设置中为 ' + label + ' 连接有发布权限的账号。')
      if (platform === 'instagram') gaps.push('Instagram 定时发布需要在审批时为每条内容提供公开 JPEG。')
      if (!connections().deepseek) gaps.push('自动采集公开选题需要配置 DeepSeek 搜索所用密钥。')
      const flow = instagramWorkflow(installed)
      const playbook = publicWatch ? xhsPlaybook(store).current : undefined
      const nodes = addSkills(flow.graph.nodes, { 'ig-research': [playbook?.methods.research ?? 'trend-digest', 'source-check'],
        'ig-writer': ['reader-first'], 'ig-design': playbook?.methods.design ? [playbook.methods.design] : [] }).map(node => {
        if (node.id === 'ig-start') return { ...node, name: publicWatch ? '账号主题与来源' : node.name, description: '采集公开资料或读取可复用的证据版本。' }
        if (publicWatch && node.id === 'ig-research') node = { ...node, description: '按可见数据比较候选笔记，记录样本范围和缺口。' }
        if (publicWatch && node.id === 'ig-writer') node = { ...node, description: '按账号语气和确认的选题创作一篇原创笔记。' }
        if (publicWatch && node.id === 'ig-community') node = { ...node, name: '互动观察建议', description: '给出发布后值得观察的问题和互动反馈。' }
        if (publicWatch && node.id === 'ig-approve') return { ...node, name: '确认试发笔记', description: '确认笔记、视觉素材和观察指标。' }
        if (publicWatch && node.id === 'ig-package') return { ...node, name: '保存发布交接', description: '保存确认稿，发布后可登记原帖和复盘数据。' }
        if (node.id === 'ig-design') node = { ...node, name: '视觉素材方案', description: '按文案准备原创图片的制作清单。' }
        if (node.id === 'ig-schedule') node = { ...node, name: '发布排期', description: '建议发布时间与内容形式。' }
        if (!node.agent) return node
        const instruction = node.id === 'ig-writer' ? intent.operationInstructions : undefined
        let task = platform !== 'instagram' ? node.agent.instructions.replace('Instagram 运营交付', label + '运营交付')
          .replace('Instagram 链接', '证据链接').replace('Canva 的版式与素材说明', '可用的版式与素材说明') : node.agent.instructions
        if (publicWatch && node.id === 'ig-community') task += ' 本轮聚焦发布后要观察的互动。只在有实际选定的评论时拟答，其余用空数组；monetization 只写“本轮先验证内容表现”。'
        return { ...node, agent: { ...node.agent, provider: value.provider, model: value.model,
          instructions: task + (instruction ? '\n本次运营约定：' + instruction : '') } }
      })
      const sample = { ...instagramSample(), niche: intent.topic || instagramSample().niche, targetPlatform: platform ?? 'instagram',
        ...(publicWatch ? { pilot: true } : {}) }
      planWorkflow(label + ' · 内容运营', publicWatch ? '保存选题证据和确认稿。发布后在运行详情登记原帖和复盘。' :
        '从采集、创作和审核到交付。保留证据与操作记录。', nodes, flow.graph.edges, { template: 'instagram', sample })
    }
    if (intent.reply) {
      lanes.push({ role: '回复员', status: '可试跑', trigger: '由你提交测试或去标识化的来信，再由回复员拟答。', outcome: '原消息、待审回复、确认稿。通过后可复制回对应会话。' })
      const workflow = xhsReplyWorkflow()
      const nodes = addSkills(workflow.graph.nodes, { 'xhs-draft': [publicWatch ? xhsPlaybook(store).current.methods.reply : 'customer-voice'] }).map(node => node.agent ?
        { ...node, agent: { ...node.agent, provider: value.provider, model: value.model,
          instructions: node.agent.instructions.replace('小红书来信', label + '来信') + (intent.replyInstructions ? '\n回复规则：' + intent.replyInstructions : '') } } : node)
      planWorkflow(label + ' · 消息回复', '手动提交消息，拟答、审批并保存可复制回复。', nodes, workflow.graph.edges,
        { sample: { message: xhsExample, channel: '测试消息', context: '先试一天，用一个具体的小动作回答。' } })
    }
    if (intent.reply || intent.listen) gaps.push('当前草稿没有接通 ' + label + ' 账号的私信或评论收发。平台授权和消息入口需要另行接入。')
  } else {
    lanes.push({ role: '执行流程', status: '可试跑', trigger: '从画布录入任务输入。', outcome: '节点结果、执行时序及模型用量可在运行记录查看。' })
    if (value.mode === 'sample') {
      const template = /内容/.test(intent.name) ? templates[1] : templates[0]
      planWorkflow(intent.name, intent.understanding, addSkills(template.graph.nodes), template.graph.edges, { template: template.template, sample: template.sample })
    } else if (!intent.questions.length) {
      const nodes: Step[] = intent.nodes.map((node, index) => ({
        id: node.id, kind: node.kind, name: node.name, description: node.description,
        position: { x: index % 5 * 250, y: Math.floor(index / 5) * 160 },
        ...(node.kind === 'agent' ? { agent: { ...agentDefaults(), role: node.name, provider: node.format === 'image' ? 'seedream' : value.provider,
          model: node.format === 'image' ? '' : value.model, format: node.format, tools: node.format === 'image' ? ['image'] : [],
          instructions: node.instructions || node.description, inputs: node.inputs } } : {}),
        ...(node.kind === 'rule' ? { rule: { field: node.field, keywords: node.keywords, template: node.template } } : {}),
      }))
      const edges = intent.edges.map(edge => ({ ...edge, id: randomUUID() }))
      planWorkflow(intent.name, intent.understanding, addSkills(nodes), edges, { sample: { ...keywordInput } })
    }
  }
  const missingModels = new Set(workflows.flatMap(workflow => workflow.graph.nodes.flatMap(node => node.agent && !connections()[node.agent.provider] ? [node.agent.provider] : [])))
  for (const provider of missingModels) gaps.push('真实运行需要配置 ' + providers[provider] + '。')
  const preview: BuilderPreview = {
    id: randomUUID(), name: intent.name, understanding: intent.understanding, questions: intent.questions, assumptions: intent.assumptions,
    platform, topic: intent.topic || undefined, lanes, gaps, usage,
    watchAvailable: platform === 'xiaohongshu' && intent.kind === 'operations' && intent.listen,
    workflows: workflows.map(({ name, description, graph }) => ({
      name, description, nodes: graph.nodes.map(node => ({
        id: node.id, name: node.name, description: node.description, kind: node.kind,
        skills: (node.agent?.skills ?? []).map(skill => ({ name: skill.name, version: skill.version,
          purpose: skill.analysis?.summary || skill.protocol?.output || skill.description })),
      })),
    })),
    guides: [...guideIds].flatMap(id => {
      const skill = skillById.get(id)
      return skill?.kind === 'guide' ? [{ name: skill.name, note: skill.integration || '需要另外接入工具运行时。' }] : []
    }),
  }
  store.put('builder-drafts', preview.id, { preview, intent, workflows } satisfies StoredDraft)
  return preview
}

export function applyXhsBuilderPlan(store: Store, id: string) {
  const { intent, preview } = draftRecord(store, id)
  if (intent.kind !== 'operations' || intent.platform !== 'xiaohongshu' || preview.questions.length || !intent.publish) {
    throw new AppError('请先生成一份已明确主题和内容目标的小红书运营方案。', 422)
  }
  store.transaction(() => {
    if (store.get('metadata', 'xhs-builder-applied/' + id)) return
    const { current, choices } = xhsPlaybook(store)
    const methods = { ...current.methods }
    for (const slot of Object.keys(xhsMethodSlots) as XhsMethodSlot[]) {
      const binding = intent.bindings.find(item => item.node === xhsMethodSlots[slot].node)
      const selected = binding?.skills.find(skillId => choices[slot].some(skill => skill.id === skillId))
      if (selected) methods[slot] = selected
    }
    const content = intent.operationInstructions?.trim() ? `${current.content}\n${intent.operationInstructions.trim()}` : current.content
    const reply = intent.replyInstructions?.trim() ? `${current.reply}\n${intent.replyInstructions.trim()}` : current.reply
    if (content.length > 2200 || reply.length > 2200) throw new AppError('新增规则超出了运营手册长度，请先在手册里精简规则。', 422)
    if (content !== current.content || reply !== current.reply || JSON.stringify(methods) !== JSON.stringify(current.methods)) {
      saveXhsPlaybook(store, { ...current, content, reply, methods })
    }
    if (intent.topic?.trim()) {
      const topic = intent.topic.trim()
      store.put('metadata', 'xhs-operation-topic', topic)
      store.put('metadata', 'operation-profile/' + xhsOperationId, { ...projectProfile(store, xhsOperationId), topic })
    }
    store.put('metadata', 'xhs-builder-applied/' + id, true)
    store.event()
  })
  return { ok: true }
}

export function applyBuilderDraft(store: Store, id: string) {
  const draft = draftRecord(store, id)
  if (draft.preview.questions.length) throw new AppError('请回答方案里的问题后再保存工作流。', 422)
  if (!draft.workflows.length) throw new AppError('本方案没有需要保存的工作流。', 422)
  return store.transaction(() => {
    const applied = store.get<Workflow[]>('metadata', 'builder-applied/' + id)
    if (applied) return applied
    for (const workflow of draft.workflows) store.put('workflows', workflow.id, workflow, workflow.updatedAt)
    store.put('metadata', 'builder-applied/' + id, draft.workflows)
    store.event()
    return draft.workflows
  })
}
