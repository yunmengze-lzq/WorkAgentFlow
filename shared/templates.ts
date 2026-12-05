import { instagramSample } from './instagram.ts'
import { agentDefaults, type AgentConfig, type Data, type Graph, type NodeKind, type Skill, type Step, type Workflow } from './workbench.ts'

export const builtinSkills: Skill[] = [
  { id: 'customer-voice', version: 1, name: '客服语气', description: '把客服回复写得清楚、友好、可核对。', instructions: '先回应客户的顾虑，再给具体处理方案。以资料为准，信息不足时明确请客户补充。', references: [], license: '内置', share: true },
  { id: 'trend-digest', version: 1, name: '近 30 天趋势摘要', description: '按日期、来源和主题组织近期信息。', instructions: '只汇总最近 30 天提供的内容。每个趋势保留日期及可用链接，按主题聚类，并明确样本限制。', references: [], source: 'https://github.com/mvanhorn/last30days-skill', license: '方法参考', share: true },
  { id: 'caption-review', version: 1, name: '社媒文案检查', description: '检查内容开头、移动端阅读节奏和行动引导。', instructions: '写出明确的开头，再补充摘要与可执行建议。删除空泛表达，检查换行，不虚构数据或案例。', references: [], source: 'https://github.com/Jakeschincariol/instagram-agent-skill', license: '方法参考', share: true },
]

function step(id: string, kind: NodeKind, name: string, description: string, x: number, y: number, config?: Partial<Step>): Step {
  return { id, kind, name, description, position: { x, y }, ...config }
}

function agent(config: Partial<AgentConfig>): AgentConfig {
  return { ...agentDefaults(), ...config }
}

function graph(nodes: Step[], pairs: Array<[string, string, ('match' | 'other')?]>): Graph {
  return { nodes, edges: pairs.map(([from, to, branch]) => ({ id: `${from}-${to}`, from, to, branch })) }
}

const support = graph([
  step('receive', 'trigger', '接收消息', '示例客服渠道', 0, 151),
  step('keyword', 'rule', '关键词分析', '固定问题或交给 Agent', 199, 151, {
    rule: { field: 'message', keywords: ['营业时间', '几点开门', '工作时间'], template: '你好！我们的客服在线时间是每天 09:00–18:00。欢迎留言，我们看到后会尽快回复。' },
  }),
  step('standard', 'output', '固定模板', '使用预设回复', 407, 38, { sampleTask: 'template' }),
  step('reply', 'agent', '客服 Agent', '查阅售后政策，拟定回复', 407, 248, {
    sampleTask: 'support',
    agent: agent({
      avatar: 'headset', role: '客服回复', instructions: '根据客户消息及售后政策拟定简短的中文回复。具体说明下一步，避免承诺政策以外的事项。',
      tools: ['materials'], skills: [builtinSkills[0]],
      materials: [{ name: '售后政策 · 示例', text: '签收后 7 天内，符合条件的未使用商品可申请退换货。请提供订单号和商品状态，由客服核实。', share: true }],
      inputs: [{ name: 'message', source: 'input', path: 'message', required: true }],
    }),
  }),
  step('merge', 'join', '整理回复', '汇总选中的回复', 615, 151),
  step('review', 'approval', '回复审批', '确认后写入模拟发件箱', 615, 283, { target: '模拟客服发件箱' }),
  step('send', 'output', '模拟发送', '保存已审批的回复', 615, 415, { target: '模拟客服发件箱' }),
], [
  ['receive', 'keyword'], ['keyword', 'standard', 'match'], ['keyword', 'reply', 'other'], ['standard', 'merge'],
  ['reply', 'merge'], ['merge', 'review'], ['review', 'send'],
])

const content = graph([
  step('source', 'trigger', '读取近 30 天', '消息或公开趋势样例', 0, 160),
  step('digest', 'agent', '趋势研究 Agent', '归纳主题和来源', 211, 160, {
    sampleTask: 'digest', agent: agent({ avatar: 'search', instructions: '从给出的近 30 天消息或趋势资料中归纳可核对的主题，建议一个适合内容运营的选题。保留来源。', skills: [builtinSkills[1]], inputs: [{ name: 'records', source: 'input', path: 'records', required: true }] }),
  }),
  step('topic', 'approval', '选题确认', '通过后生成文案和配图', 420, 160),
  step('copy', 'agent', '文案 Agent', '撰写可发布的草稿', 625, 46, {
    sampleTask: 'copy', agent: agent({ avatar: 'pen', instructions: '用获批选题写中文社媒文案。包括标题、正文、行动引导。', skills: [builtinSkills[2]] }),
  }),
  step('image', 'agent', '配图 Agent', '生成社媒封面', 625, 277, {
    sampleTask: 'image', agent: agent({ avatar: 'image', provider: 'seedream', model: 'doubao-seedream-5-5-261028', format: 'image', tools: ['image'], instructions: '根据获批选题制作现代、安静的社媒配图，避免在图片上生成文字。' }),
  }),
  step('assembly', 'join', '汇集文案和配图', '等待两个分支完成', 830, 160),
  step('layout', 'agent', '排版 Agent', '调整移动端阅读节奏', 1035, 160, {
    sampleTask: 'layout', agent: agent({ avatar: 'layout', instructions: '把草稿整理成可供审核的发布文案。保留原图和来源，删掉套话。', skills: [builtinSkills[2]] }),
  }),
  step('publish-review', 'approval', '发布审批', '确认文案、配图和目标', 1035, 297, { target: '模拟 Instagram 渠道' }),
  step('publish', 'output', '模拟发布', '保存审核后的帖子', 1035, 430, { target: '模拟 Instagram 渠道' }),
], [
  ['source', 'digest'], ['digest', 'topic'], ['topic', 'copy'], ['topic', 'image'],
  ['copy', 'assembly'], ['image', 'assembly'], ['assembly', 'layout'], ['layout', 'publish-review'], ['publish-review', 'publish'],
])

export const templates: Workflow[] = [
  { id: 'customer-support', name: '客服回复机器人', description: '将常见问题交给规则，把复杂请求交给 Agent，并在发送前确认。', graph: support, template: 'support', revision: 1, published: null, updatedAt: 0 },
  { id: 'content-operations', name: '内容运营工作流', description: '从近 30 天信息提炼选题，协同生成文案和配图，经审核后发布。', graph: content, template: 'content', revision: 1, published: null, updatedAt: 0 },
]

export const customerInput = { message: '你好，我昨天收到的商品不太合适，可以怎么申请退换货？', channel: '示例客服渠道' }
export const keywordInput = { message: '请问你们的客服工作时间是什么时候？', channel: '示例客服渠道' }

export function sampleInput(template?: Workflow['template']): Data {
  if (template === 'instagram') return instagramSample()
  if (template === 'support') return { ...customerInput }
  if (template === 'content') {
    const recent = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10)
    return { topic: '个人效率和内容工作流', records: [
      { date: recent, title: '用每周复盘减少重复决策', text: '试着先记录重复流程，再挑一个做成模板。', source: '公开趋势样例' },
      { date: recent, title: '在内容发布前加入检查点', text: '把标题、配图与发布对象一起检查。', source: '公开趋势样例' },
    ] }
  }
  return { message: '这是一条用于测试工作流的样例。' }
}

export const sampleReply = '您好，可以先帮您核实是否符合退换货条件。您昨天刚收到商品，若商品未使用且符合售后政策，可在签收后 7 天内申请。麻烦发一下订单号和商品当前状态，我会帮您确认下一步。'
