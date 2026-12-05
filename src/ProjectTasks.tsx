import { useEffect, useState } from 'react'
import { ArrowRight, CircleAlert, Clock3, FileText, Play, RotateCcw, Trash2 } from 'lucide-react'
import { isXhsOperation } from '../shared/xiaohongshu.ts'
import { operationEndpoint } from '../shared/operations.ts'
import type { RunSummary } from '../shared/workbench.ts'
import { api } from './api.ts'
import { projectTimestamp } from './projects.ts'
import type { XhsWorkspaceStatus } from './XiaohongshuDesk.tsx'
import { Badge } from './visual.tsx'
import { isWechatOperation } from '../shared/wechat.ts'
import { noteDeliveryLabels, noteFilters, type NoteFilter, type ProjectNote } from '../shared/projectNotes.ts'
import { Dialog } from './WorkspaceViews.tsx'

export function useXhsProject(id: string | undefined, revision: RunSummary[]) {
  const [status, setStatus] = useState<XhsWorkspaceStatus>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  useEffect(() => {
    if (!id) return
    let current = true
    void api<XhsWorkspaceStatus>(operationEndpoint('workspace', id)).then(value => {
      if (current) { setStatus(value); setError('') }
    }, cause => { if (current) setError(cause.message) })
    return () => { current = false }
  }, [id, revision, reload])
  return { status, setStatus, error, retry: () => setReload(value => value + 1) }
}

const inProgress = (status: RunSummary['status']) => ['queued', 'running', 'approval'].includes(status)

function TaskRow({ id, name, status, mode, createdAt, label, onOpen }: Pick<RunSummary, 'id' | 'name' | 'status' | 'mode' | 'createdAt'> & { label?: string; onOpen: (id: string) => void }) {
  return <button className="project-task-row" aria-label={name + (label ? ' · ' + label : '')} onClick={() => onOpen(id)}>
    <FileText size={17}/><span><strong>{name}</strong><small>{mode === 'sample' ? '样例 · ' : ''}<time dateTime={new Date(createdAt).toISOString()}>{projectTimestamp.format(createdAt)}</time></small></span><Badge status={status}>{label}</Badge><ArrowRight size={15}/>
  </button>
}

export function ProjectTasks({ id, runs, xhs, onOpen, onStart, filter, onFilter, revision, forComments = false }: {
  id: string; runs: RunSummary[]; xhs: ReturnType<typeof useXhsProject>; onOpen: (id: string) => void
  onStart: () => void
  filter: NoteFilter; onFilter: (filter: NoteFilter) => void; revision: RunSummary[]
  forComments?: boolean
}) {
  const account = isXhsOperation(id)
  const editorial = account || isWechatOperation(id)
  const noun = account ? '笔记' : '文章'
  const [page, setPage] = useState(1)
  const [notes, setNotes] = useState<ProjectNote[]>()
  const [noteError, setNoteError] = useState('')
  const [selected, setSelected] = useState<ProjectNote>()
  const [saving, setSaving] = useState(false)
  const path = '/projects/' + encodeURIComponent(id) + '/notes'
  useEffect(() => {
    if (!editorial) return
    let current = true
    void api<ProjectNote[]>(path).then(rows => { if (current) { setNotes(rows); setNoteError('') } },
      error => { if (current) setNoteError(error.message) })
    return () => { current = false }
  }, [editorial, path, revision])
  const visible = (notes ?? []).filter(note => {
    if (filter === 'trash') return !!note.trashedAt
    if (note.trashedAt) return false
    if (filter === 'all') return true
    if (filter === 'published') return note.delivery === 'published'
    if (filter === 'ready') return !!note.delivery && note.delivery !== 'published'
    return filter === 'drafts' && !note.delivery
  })
  const other = runs.find(item => inProgress(item.status))
  async function moveNote(note: ProjectNote) {
    setSaving(true); setNoteError('')
    try {
      const result = await api<{ trashedAt: number | null }>(path + '/' + note.id, note.trashedAt ? 'PUT' : 'DELETE')
      setNotes(rows => rows?.map(row => row.id === note.id ? { ...row, trashedAt: result.trashedAt ?? undefined } : row))
      setSelected(undefined)
    } catch (cause) { setNoteError((cause as Error).message) }
    finally { setSaving(false) }
  }
  return <>
    {!account && !isWechatOperation(id) && <section className="project-next" aria-labelledby="project-next-title">
      <div className="project-next-copy"><span className="project-next-label"><Clock3 size={15}/>{other ? '下一步' : '开始任务'}</span>
        <h2 id="project-next-title">{other?.name ?? '启动一次工作'}</h2>
        <p>{other ? '继续查看 Agent 的进度与交付。' : '启动后，在这个项目继续跟进执行和审核。'}</p>
      </div>
      <div className="project-next-actions">
        {other && <button className="button button--primary" onClick={() => onOpen(other.id)}>查看协作现场<ArrowRight size={16}/></button>}
        <button className={`button ${other ? '' : 'button--primary'}`} onClick={onStart}><Play size={16}/>{other ? '另开一次' : '启动任务'}</button>
      </div>
    </section>}
    {(account && xhs.error) && <div className="project-start-error form-error" role="alert"><CircleAlert size={16}/>{xhs.error}{xhs.error && <button className="button button--small" onClick={xhs.retry}>重试读取</button>}</div>}
    <section className="project-task-list" aria-label={editorial ? noun + '管理' : '项目任务'}>
      <div className="project-task-list-head"><h2>{forComments ? '评论收件箱' : editorial ? noun + '管理' : '任务'}</h2></div>
      {forComments && <p className="project-task-empty">选择已发布的文章，查看留言和回复进度。</p>}
      {editorial && !forComments && <nav className="record-tabs project-note-tabs" aria-label={noun + '状态'}>{Object.entries(noteFilters).map(([key, label]) =>
        <button key={key} aria-pressed={filter === key} onClick={() => { setPage(1); onFilter(key as NoteFilter) }}>{label}</button>)}</nav>}
      {editorial ? visible.slice(0, page * 8).map(note => <div className="project-note-row" key={note.id}>
        <TaskRow {...note} status={note.delivery === 'failed' ? 'failed' : note.delivery && note.delivery !== 'published' ? 'queued' : note.status}
          label={note.trashedAt ? '在回收站' : note.mode === 'sample' && note.delivery ? '样例已完成' : note.delivery ? noteDeliveryLabels[note.delivery] : undefined} onOpen={onOpen}/>
        {!forComments && (note.trashedAt ? <button className="button button--quiet" disabled={saving} onClick={() => void moveNote(note)}><RotateCcw size={15}/>恢复</button> :
          <button className="button button--quiet" aria-label={'删除 ' + note.name} title="移入回收站" disabled={note.status === 'queued' || note.status === 'running' || note.delivery === 'pending'} onClick={() => { setNoteError(''); setSelected(note) }}><Trash2 size={16}/></button>)}
      </div>) :
        runs.map(run => <TaskRow key={run.id} {...run} onOpen={onOpen}/>)}
      {editorial ? !visible.length && <p className="project-task-empty">{!notes ? noteError ? '暂时无法读取内容。' : '正在读取…' : filter === 'trash' ? '回收站是空的。' : '此状态下暂无内容。'}</p> : !runs.length && <p className="project-task-empty">还没有运行记录。</p>}
      {visible.length > page * 8 && <button className="button button--quiet editorial-more" onClick={() => setPage(page + 1)}>更多{noun}</button>}
      {!selected && noteError && <p className="form-error" role="alert">{noteError}</p>}
    </section>
    {selected && <Dialog title={'将' + noun + '移入回收站？'} onClose={() => { if (!saving) setSelected(undefined) }}>
      <div className="form-stack"><strong>{selected.name}</strong><p>可以在回收站恢复这条内容。已发原文、平台草稿和运行记录会保留。</p>
        {noteError && <p className="form-error" role="alert">{noteError}</p>}
        <div className="row-actions"><button className="button" disabled={saving} onClick={() => setSelected(undefined)}>取消</button>
          <button className="button button--danger" disabled={saving} onClick={() => void moveNote(selected)}><Trash2 size={15}/>{saving ? '处理中…' : '移入回收站'}</button></div>
      </div>
    </Dialog>}
    {account && runs.some(run => run.workflowId !== id) && <details className="project-member-fold">
      <summary><Clock3 size={16}/>早期任务记录</summary>
      {runs.filter(run => run.workflowId !== id).map(run => <TaskRow key={run.id} {...run} onOpen={onOpen}/>)}
    </details>}
  </>
}
