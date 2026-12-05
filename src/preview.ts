import { customerInput, sampleReply, templates } from '../shared/templates.ts'
import { approvalFor, type Attempt, type NodeState, type Run, type RunEvent } from '../shared/workbench.ts'

const origin = Date.now() - 86_000
const draft = templates[0]
const info = { message: customerInput.message, channel: customerInput.channel }
const reply = { text: sampleReply, sources: ['售后政策 · 示例'] }
const steps: Record<string, [NodeState['status'], number, string, Attempt['input'], Attempt['output']?]> = {
  receive: ['success', 42, '接收示例消息', info, info],
  keyword: ['success', 14, '无匹配关键词，交给客服 Agent', info, { ...info, branch: 'other' }],
  standard: ['skipped', 0, '当前消息未命中固定模板', {}],
  reply: ['success', 2840, '查阅资料并生成回复', info, reply],
  merge: ['success', 26, '整理选中的回复', reply, reply],
  review: ['approval', 0, '等待确认回复内容', reply],
  send: ['idle', 0, '等待「回复审批」通过', {}],
}
export const previewRun: Run = {
  id: 'preview', workflowId: draft.id, name: draft.name, version: null, graph: draft.graph,
  mode: 'sample', status: 'approval', input: info,
  createdAt: origin, updatedAt: origin + 3500,
  activeEdges: ['receive-keyword', 'keyword-reply', 'reply-merge', 'merge-review'],
  nodes: Object.fromEntries(Object.entries(steps).map(([id, [status, elapsed, activity, input, output]], index) => [
    id, { status, reason: activity, attempts: status === 'idle' || status === 'skipped' ? [] : [{
      number: 1, startedAt: origin + index * 120, endedAt: status === 'approval' ? undefined : origin + index * 120 + elapsed,
      input, output, status, activity, usage: [],
    }] },
  ])),
}
export const previewEvents: RunEvent[] = [
  { id: 1, runId: previewRun.id, at: origin, kind: 'run', message: '启动示例运行', status: 'running' },
  ...['receive', 'keyword', 'reply', 'merge', 'review'].map((id, index): RunEvent => ({
    id: index + 2, runId: previewRun.id, at: origin + [42, 57, 2910, 2936, 2980][index],
    kind: 'node', message: steps[id][2], status: steps[id][0], nodeId: id, node: previewRun.nodes[id],
  })),
]
export const previewApproval = approvalFor(previewRun, draft.graph.nodes.find(n => n.id === 'review')!)!
