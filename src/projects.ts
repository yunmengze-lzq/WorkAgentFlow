import { instagramId } from '../shared/instagram.ts'
import { isXhsOperation, xhsOperationId, xhsProjectWorkflows } from '../shared/xiaohongshu.ts'
import { type RunSummary, type Workflow, type Workspace } from '../shared/workbench.ts'
import { isWechatOperation } from '../shared/wechat.ts'

export const adHocProject = 'ad-hoc'
export const projectNames: Record<string, string> = {
  [xhsOperationId]: '小红书运营', [instagramId]: '跨平台内容运营',
  'content-operations': '内容创作', 'customer-support': '客服回复', [adHocProject]: '临时派工',
}

export function projectForWorkflow(id: string, flows: Workflow[]) {
  if (isXhsOperation(id)) return id
  const flow = flows.find(item => item.id === id)
  const xhsFlow = xhsProjectWorkflows.some(workflow => workflow === id) || flow?.sample?.targetPlatform === 'xiaohongshu' ||
    flow?.graph.nodes.some(step => step.id === 'xhs-message')
  return xhsFlow ? xhsOperationId : id
}

export function projectForRun(run: Pick<RunSummary, 'workflowId' | 'crew' | 'operationProjectId'> & { input?: Record<string, unknown> }, flows: Workflow[]) {
  if (run.crew) return adHocProject
  const project = run.operationProjectId ?? run.input?.operationProjectId
  return typeof project === 'string' && isXhsOperation(project) ? project : projectForWorkflow(run.workflowId, flows)
}

export function projectsFor(workspace: Workspace) {
  return workspace.flows.filter(flow => !flow.archivedAt && !isTemplate(flow) && projectForWorkflow(flow.id, workspace.flows) === flow.id).map(flow => ({
    id: flow.id, name: projectNames[flow.id] ?? flow.name, description: flow.description, flow,
  })).sort((a, b) => Number(b.id === xhsOperationId) - Number(a.id === xhsOperationId))
}

export function projectName(id: string, workspace: Workspace, fallback: string) {
  return projectNames[id] ?? workspace.flows.find(flow => flow.id === id)?.name ?? fallback
}

export const isTemplate = (flow: Workflow) => ['customer-support', 'content-operations', instagramId].includes(flow.id) && !flow.published

export function workflowLabel(flow: Workflow, flows: Workflow[]) {
  if (flow.archivedAt) return '已归档'
  if (isXhsOperation(flow.id) || isWechatOperation(flow.id)) return '项目主流程'
  if (projectForWorkflow(flow.id, flows) === xhsOperationId) return '项目子流程'
  return isTemplate(flow) ? '入门模板' : '独立工作流'
}

export function workflowGroups(flows: Workflow[]) {
  return (['项目主流程', '项目子流程', '独立工作流', '入门模板', '已归档'] as const).flatMap(label => {
    const items = flows.filter(flow => workflowLabel(flow, flows) === label)
    return items.length ? [{ label, items }] : []
  })
}

export const projectTimestamp = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short', hour12: false,
})
export const projectDate = (at: number) => new Date(at + 8 * 3_600_000).toISOString().slice(0, 10)

