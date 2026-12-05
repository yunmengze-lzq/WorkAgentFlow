import { useId, useState } from 'react'
import { ArrowRight, CalendarDays, CircleCheck, ClipboardCheck, Folder } from 'lucide-react'
import type { Approval, Workspace } from '../shared/workbench.ts'
import { api } from './api.ts'
import { adHocProject, projectDate, projectForWorkflow, projectName, projectTimestamp } from './projects.ts'
import { Badge, Empty } from './visual.tsx'
import { ApprovalCard } from './WorkspaceViews.tsx'

const keyOf = (item: Approval) => `${item.runId}/${item.nodeId}/${item.createdAt}`
type Result = { runId: string; nodeId: string; createdAt: number; ok: boolean; error?: string }

export function ReviewInbox({ workspace, initialProject, initialItem, onDecision, onRefresh, onOpen }: {
  workspace: Workspace; initialProject?: string; initialItem?: string
  onDecision: Parameters<typeof ApprovalCard>[0]['onDecision']; onRefresh: () => Promise<void>; onOpen: (item: Approval) => void
}) {
  const id = useId()
  const [project, setProject] = useState(initialProject ?? '')
  const [date, setDate] = useState('')
  const [open, setOpen] = useState(initialItem)
  const [selected, setSelected] = useState<string[]>([])
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const entries = [...workspace.approvals].sort((a, b) => b.createdAt - a.createdAt).map(item => {
    const run = workspace.runs.find(run => run.id === item.runId)
    const projectId = run?.crew ? adHocProject : item.operationProjectId ?? projectForWorkflow(item.workflowId, workspace.flows)
    return { item, projectId, name: projectName(projectId, workspace, item.workflowName) }
  })
  const projects = new Map(entries.map(entry => [entry.projectId, entry.name]))
  if (initialProject && !projects.has(initialProject)) projects.set(initialProject, projectName(initialProject, workspace, initialProject))
  const visible = entries.filter(({ item, projectId }) => (!project || projectId === project) && (!date || projectDate(item.createdAt) === date))
  const eligible = visible.filter(({ item }) => !item.publish)
  const checked = eligible.filter(({ item }) => selected.includes(keyOf(item)))
  const all = eligible.length > 0 && checked.length === eligible.length
  const limit = 30

  function filter(reset: () => void) {
    reset(); setSelected([]); setConfirm(false)
  }
  async function approve() {
    setBusy(true); setFeedback(''); setErrors([])
    try {
      const items = checked.map(({ item }) => ({ runId: item.runId, nodeId: item.nodeId, createdAt: item.createdAt }))
      const results = await api<Result[]>('/approvals/batch', 'POST', { items })
      const count = results.filter(result => result.ok).length
      const failures = results.flatMap((result, index) => result.ok ? [] : [`${checked[index].item.title ?? checked[index].item.nodeName}：${result.error}`])
      setFeedback(`已通过 ${count} 项${failures.length ? `，${failures.length} 项未通过` : ''}。`)
      setErrors(failures); setConfirm(false)
      setSelected(results.filter(result => !result.ok).map(result => `${result.runId}/${result.nodeId}/${result.createdAt}`))
      await onRefresh()
    } catch (cause) { setErrors([cause instanceof Error ? cause.message : '批量提交失败，请刷新核对。']) }
    finally { setBusy(false) }
  }

  return <div className="review-inbox">
    <div className="review-filters">
      <label htmlFor={id + '-project'}>项目<select id={id + '-project'} value={project} disabled={busy} onChange={event => filter(() => setProject(event.target.value))}>
        <option value="">全部项目</option>{Array.from(projects, ([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      <label htmlFor={id + '-date'}>送审日期（北京时间）<input id={id + '-date'} type="date" disabled={busy} value={date} onChange={event => filter(() => setDate(event.target.value))}/></label>
      {(project || date) && <button className="button button--quiet" disabled={busy} onClick={() => filter(() => { setProject(''); setDate('') })}>清除筛选</button>}
    </div>
    {(feedback || errors.length > 0) && <div className="review-feedback"><p role="status">{feedback}</p>{errors.length > 0 && <ul role="alert">{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}</div>}
    {!!eligible.length && <div className="review-selection">
      <label><input type="checkbox" checked={all} disabled={busy} onChange={() => { setSelected(all ? [] : eligible.slice(0, limit).map(({ item }) => keyOf(item))); setConfirm(false) }}/>{eligible.length > limit ? '选择前 30 项' : '全选可批量项'}</label>
      <span aria-live="polite">已选 {checked.length} 项</span>
      <button className="button button--primary" disabled={busy || !checked.length || confirm} onClick={() => setConfirm(true)}><CircleCheck size={16}/>批量通过</button>
    </div>}
    {confirm && !!checked.length && <section className="review-confirm" aria-label="确认批量审核">
      <strong>通过这 {checked.length} 项审核？</strong><p>将按目前的内容通过，各任务会继续执行。</p>
      <ul>{checked.map(({ item, name }) => <li key={keyOf(item)}>{name} · {item.title ?? item.nodeName}</li>)}</ul>
      <div className="row-actions"><button className="button button--primary" disabled={busy} onClick={() => void approve()}>{busy ? '正在提交…' : '确认批量通过'}</button>
        <button className="button" disabled={busy} onClick={() => setConfirm(false)}>取消</button></div>
    </section>}
    {visible.length ? <div className="review-items">{visible.map(({ item, name }) => {
      const key = keyOf(item), expanded = open === `${item.runId}/${item.nodeId}`
      const selectedItem = selected.includes(key)
      return <article key={key} className="review-item">
        <div className="review-item-row">
          {item.publish ? <span className="review-item-icon"><ClipboardCheck size={17}/></span> : <label className="review-item-select"><input aria-label={`选择 ${item.title ?? item.nodeName}`} type="checkbox" checked={selectedItem}
            disabled={busy || (!selectedItem && checked.length >= limit)} onChange={() => { setSelected(current => selectedItem ? current.filter(value => value !== key) : [...current, key]); setConfirm(false) }}/></label>}
          <button className="review-item-summary" aria-expanded={expanded} onClick={() => setOpen(expanded ? undefined : `${item.runId}/${item.nodeId}`)}>
            <span><strong>{item.title ?? item.nodeName}</strong><small><Folder size={13}/>{name}<CalendarDays size={13}/><time dateTime={new Date(item.createdAt).toISOString()}>{projectTimestamp.format(item.createdAt)}</time></small></span>
            <Badge status="approval">{item.publish ? '需单独确认' : '待审核'}</Badge><ArrowRight size={16}/>
          </button>
        </div>
        {expanded && <div className="review-item-detail"><button className="button button--quiet" onClick={() => onOpen(item)}>查看任务现场<ArrowRight size={15}/></button>
          <ApprovalCard approval={item} onDecision={onDecision} project={name} disabled={busy}/>
        </div>}
      </article>
    })}</div> : <Empty title={entries.length ? '当前筛选没有待审事项' : '全部处理完了'} detail={entries.length ? '可以切换项目或送审日期。' : '工作流送审后，会在这里显示。'}/>}
  </div>
}
