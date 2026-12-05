import { ArrowRight, ClipboardCheck, Plus, Workflow as FlowIcon } from 'lucide-react'
import { isXhsOperation, xhsOperationId } from '../shared/xiaohongshu.ts'
import type { Workspace } from '../shared/workbench.ts'
import { adHocProject, projectForRun, projectForWorkflow, projectsFor, projectTimestamp } from './projects.ts'
import { Badge, Empty } from './visual.tsx'
import { WorkflowEmblem } from './WorkflowAppearance.tsx'

export function ProjectOverview({ workspace, onProject, onReview, onWorkflow }: {
  workspace: Workspace; onProject: (id: string) => void; onReview: () => void; onWorkflow: () => void
}) {
  const projects = projectsFor(workspace)
  return <main className="project-overview">
    <header className="project-overview-head"><div><h1>协作台</h1><p>启动运营、审核交付、跟进发布和互动。</p></div>
      <button className="button" onClick={onReview}><ClipboardCheck size={16}/>审核{workspace.approvals.length ? ` ${workspace.approvals.length} 项` : ''}</button></header>
    <section aria-label="项目列表"><div className="project-overview-label"><h2>项目</h2><button className="button button--quiet" onClick={onWorkflow}><FlowIcon size={16}/>工作流编辑器</button></div>
      {projects.length ? <div className="project-grid">{projects.map(({ id, name, description, flow }) => {
        const runs = workspace.runs.filter(run => !run.isolatedNode && !run.parentRunId && projectForRun(run, workspace.flows) === id)
        const active = runs.find(run => run.status === 'running' || run.status === 'queued' || run.status === 'approval')
        const pending = workspace.approvals.filter(item => (item.operationProjectId ?? projectForWorkflow(item.workflowId, workspace.flows)) === id).length
        const latest = active ?? runs[0]
        return <button type="button" className="project-tile" data-featured={id === xhsOperationId} key={id} onClick={() => onProject(id)}>
          <div className="project-tile-top"><WorkflowEmblem id={id} appearance={flow.appearance}/>{pending ? <Badge status="approval">{pending} 项待审核</Badge> : active ? <Badge status={active.status}/> : null}</div>
          <strong>{name}</strong><p>{id === xhsOperationId ? '调研选题、制作图文、审核发布稿，并在同一篇笔记下跟进评论和复盘。' : isXhsOperation(id) ? '小红书 · 独立活动、排期与账号登录。' : description || '启动工作流，查看交付和运行进度。'}</p>
          <span className="project-tile-foot"><small>{latest ? `最近活动 · ${projectTimestamp.format(latest.updatedAt)}` : '还没有运行'}</small><ArrowRight size={17}/></span>
        </button>
      })}</div> : <Empty title="还没有项目" detail="创建工作流后，就能在协作台启动它。"/>}
    </section>
    <button type="button" className="project-ad-hoc" onClick={() => onProject(adHocProject)}><span className="project-icon"><Plus size={20}/></span><span><strong>临时派工</strong><small>交给队长安排一次任务，确认分工后开工。</small></span><ArrowRight size={17}/></button>
  </main>
}
