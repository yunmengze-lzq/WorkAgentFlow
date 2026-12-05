import { useEffect, useState } from 'react'
import { ArrowRight, ArrowUpRight, Check, CircleAlert, MessageCircle, RefreshCw } from 'lucide-react'
import type { XhsCommentReply, XhsDiscussion, XhsWatchStatus } from '../shared/xiaohongshu.ts'
import { operationEndpoint } from '../shared/operations.ts'
import { api } from './api.ts'
import { projectTimestamp } from './projects.ts'
import { CommentWatch } from './CommentWatch.tsx'

type Overview = { canDraft: boolean; discussions: (XhsDiscussion & { count: number; pending: number; reviewed?: number })[]; watch: XhsWatchStatus }
const steps = ['发现留言', 'Agent 拟答', '人工审核', '平台发送', '原帖核对']

function progress(item: XhsCommentReply, reply?: XhsDiscussion['replies'][number]) {
  switch (item.delivery?.status) {
    case 'sent': return { step: 5, label: '已核对', tone: 'done' }
    case 'sending': return { step: 3, label: '发送中', tone: 'running' }
    case 'failed': return { step: 3, label: '提交前失败', tone: 'issue' }
    case 'unknown': return { step: 4, label: '等待回查', tone: 'issue' }
  }
  switch (reply?.status) {
    case 'rejected': return { step: 2, label: '已拒绝', tone: 'issue' }
    case 'approval': return { step: 2, label: '待审核', tone: 'approval' }
    case 'success': return { step: 3, label: '待发送', tone: 'running' }
    case 'failed': case 'interrupted': return { step: 1, label: '拟答出错', tone: 'issue' }
    default: return { step: 1, label: reply ? '正在拟答' : item.runId ? '正在同步' : '等待拟答', tone: 'running' }
  }
}

export function ProjectDiscussion({ onOpen, onApprove, onSettings, onModels, parentId, projectId, compact = false }: {
  onOpen: (id: string) => void; onApprove: (id: string) => void; onSettings: () => void; onModels: () => void; parentId?: string; projectId: string; compact?: boolean
}) {
  const [result, setResult] = useState<{ path: string; value: Overview }>()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState('')
  const [syncError, setSyncError] = useState('')
  const [filter, setFilter] = useState<'all' | 'pending' | 'action' | 'sent'>('all')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(parentId ?? '')
  const [thread, setThread] = useState<string>()
  const [expanded, setExpanded] = useState(!compact)
  const path = operationEndpoint('discussions', projectId) + (parentId ? '&note=' + encodeURIComponent(parentId) : '') + (expanded && selected ? '&run=' + encodeURIComponent(selected) : '')
  const data = result?.path === path ? result.value : undefined
  const load = () => api<Overview>(path)
  useEffect(() => {
    let current = true
    const sync = () => void load().then(value => {
      if (current) { setResult({ path, value }); setSyncError('') }
    }, cause => { if (current) setSyncError(cause.message) })
    sync()
    const timer = setInterval(sync, 5000)
    return () => { current = false; clearInterval(timer) }
  }, [path])

  async function act(post: string, comment?: string, batch = false) {
    setBusy(batch ? 'send' : comment ?? post); setError('')
    try {
      await api(`/runs/${post}/xhs-comments/${batch ? 'send' : comment ? comment + '/retry' : 'check'}`, 'POST', {})
      setResult({ path, value: await load() })
    } catch (cause) { setError(cause instanceof Error ? cause.message : '操作未完成。') }
    finally { setBusy(undefined) }
  }

  async function sendAll() {
    setBusy('all'); setError('')
    try {
      const batch = await api<{ complete: boolean }>(operationEndpoint('comments/send-all', projectId), 'POST', {})
      setResult({ path, value: await load() })
      if (!batch.complete) setError('本批暂停在需要回查的评论。剩余的已审回复仍在队列里。')
    } catch (cause) { setError((cause as Error).message) }
    finally { setBusy(undefined) }
  }

  const posts = result?.value.discussions ?? []
  const post = posts.find(item => item.runId === (parentId ?? selected))
  const postCount = parentId ? post?.count ?? 0 : posts.reduce((total, item) => total + item.count, 0)
  const pending = parentId ? post?.pending ?? 0 : posts.reduce((total, item) => total + item.pending, 0)
  const allReviewed = parentId ? 0 : posts.reduce((total, item) => total + (item.reviewed ?? 0), 0)
  const inbox = data ? post?.inbox : undefined
  const replies = new Map((data ? post?.replies : undefined)?.map(reply => [reply.id, reply]))
  const reviewed = inbox?.comments.filter(item => !item.delivery && item.runId && replies.get(item.runId)?.status === 'success').length ?? 0
  const items = (inbox?.comments ?? []).slice().reverse().filter(item => {
    const reply = item.runId ? replies.get(item.runId) : undefined
    if (filter === 'pending') return reply?.status === 'approval'
    if (filter === 'sent') return item.delivery?.status === 'sent'
    if (filter === 'action') return !item.delivery && reply?.status === 'success' || item.delivery?.status === 'unknown' || item.delivery?.status === 'failed'
    return true
  })
  const pageCount = Math.max(1, Math.ceil(items.length / 8))
  const shownPage = Math.min(page, pageCount)
  if (compact && !expanded) return <section className="discussion-mini">
    <div><strong><MessageCircle size={17}/>评论与回复</strong><p>{data ? `${postCount} 条已记录 · ${pending} 条待审核` : '正在同步互动摘要…'}</p></div>
    <button className="button" onClick={() => setExpanded(true)}>查看评论<ArrowRight size={15}/></button>
  </section>
  return <section className="discussion-board" aria-label={parentId ? '这篇笔记的评论' : '评论收件箱'}>
    <header className="discussion-heading">
      <div><h2>{parentId ? '这篇笔记的评论' : '评论收件箱'}</h2>
        <p>{postCount} 条已记录 · {pending} 条待审核</p></div>
      {allReviewed > 0 && <button className="button button--primary" disabled={!!busy} onClick={() => void sendAll()}>
        {busy === 'all' ? '集中发送中…' : '集中发送全部已审回复 · ' + allReviewed}</button>}
      {compact && <button className="button button--quiet" onClick={() => setExpanded(false)}>收起评论</button>}
    </header>
    {!parentId && <CommentWatch compact projectId={projectId} onSettings={onSettings}/>}
    {error && <p className="discussion-warning" role="alert"><CircleAlert size={15}/>{error}</p>}
    {syncError && <p className="discussion-warning" role="status">暂时无法同步评论状态。工作台会自动重试。</p>}
    {data && !data.canDraft && <p className="discussion-warning">已读取的留言会保留，连接模型后才能拟答。 <button className="button button--small" onClick={onModels}>连接模型</button></p>}
    {!data && !syncError && <p className="muted" role="status">正在同步评论状态…</p>}
    {data && !posts.length && <p className="discussion-empty">原帖核对通过后，这里会显示实际评论和回复进度。</p>}
    {!parentId && posts.length > 0 && <div className="discussion-post-picker"><label>选择原帖<select value={selected} onChange={event => {
      setSelected(event.target.value); setPage(1); setThread(undefined)
    }}><option value="">选择要处理的笔记</option>{posts.map(item => <option key={item.runId} value={item.runId}>{item.title} · {item.count} 条{item.pending ? ` · ${item.pending} 待审核` : ''}</option>)}</select></label>
      {!selected && <button className="button" onClick={() => setSelected((posts.find(item => item.pending) ?? posts[0]).runId)}>打开优先处理的原帖<ArrowRight size={15}/></button>}</div>}
    {post && data && <article className="discussion-post" key={post.runId}>
        <header><div><h3>{post.title}</h3>
          <p>{post.inbox?.checkedAt ? `上次检查 ${projectTimestamp.format(post.inbox.checkedAt)}` : '等待首次检查'}</p></div>
          <div className="row-actions"><a className="button button--quiet" href={`/api/runs/${post.runId}/xhs-original`} target="_blank" rel="noreferrer">原帖<ArrowUpRight size={14}/></a>
            <button className="button" disabled={!!busy} onClick={() => void act(post.runId)}><RefreshCw size={15}/>{busy === post.runId ? '检查中…' : '立即读取'}</button>{reviewed > 0 && <button className="button button--primary" disabled={!!busy} onClick={() => void act(post.runId, undefined, true)}>{busy === 'send' ? '正在发送…' : '集中发送已审回复 · ' + reviewed}</button>}</div></header>
        <div className="discussion-filters" role="group" aria-label="评论筛选">
          {([{ id: 'all', label: '全部' }, { id: 'pending', label: `待审核 ${post.pending}` }, { id: 'action', label: '待发送 / 回查' }, { id: 'sent', label: '已回复' }] as const).map(item =>
            <button key={item.id} className="button button--quiet" aria-pressed={filter === item.id} onClick={() => {
              setFilter(item.id); setPage(1); setThread(undefined)
            }}>{item.label}</button>)}
        </div>
        {post.inbox?.error && <p className="discussion-warning" role="status"><CircleAlert size={16}/>{post.inbox.error}</p>}
        {!items.length && !post.inbox?.error && <p className="discussion-empty">{filter !== 'all' ? '当前筛选下没有评论。' : post.inbox?.checkedAt ? '暂未读取到可处理的读者留言。' : '点「立即读取」读取原帖。'}</p>}
        {items.slice((shownPage - 1) * 8, shownPage * 8).map(item => {
          const reply = item.runId ? replies.get(item.runId) : undefined
          const held = !item.delivery && reply?.status === 'success' 
          const state = held ? { step: 3, label: '待集中发送', tone: 'approval' } : progress(item, reply)
          const open = thread === item.id
          return <div className="discussion-thread" key={item.id}>
            <button type="button" className="discussion-thread-summary" aria-expanded={open} onClick={() => setThread(open ? undefined : item.id)}>
              <span><strong>{item.author}</strong><small>{item.text}</small></span><span className="discussion-state" data-tone={state.tone}>{state.label}</span><ArrowRight size={15}/>
            </button>
            {open && <div className="discussion-thread-body">
            <time dateTime={new Date(item.at).toISOString()}>发现于 {projectTimestamp.format(item.at)}</time>
            <dl><div><dt>评论原文</dt><dd>{item.text}</dd></div><div><dt>{item.delivery?.status === 'sent' ? '已发回复' : reply?.status === 'success' ? '已审核回复' : 'Agent 拟答'}</dt><dd>{reply?.text ?? (state.tone === 'issue' ? '可打开回复详情查看原因。' : '等待回复内容')}</dd></div></dl>
            <ol className="discussion-steps" aria-label="回复进度">{steps.map((label, index) => <li key={label} data-state={index < state.step ? 'done' : index === state.step ? state.tone : 'waiting'} aria-current={index === state.step ? 'step' : undefined}><span>{index < state.step ? <Check size={12}/> : index + 1}</span>{label}</li>)}</ol>
            {item.delivery && <p className="muted">{item.delivery.message} · {projectTimestamp.format(item.delivery.at)}</p>}
            <div className="row-actions">
              {reply?.status === 'approval' && <button className="button button--primary" onClick={() => onApprove(reply.id)}>审核回复<ArrowRight size={15}/></button>}
              {item.runId && <button className="button button--quiet" onClick={() => onOpen(item.runId!)}>回复详情<ArrowRight size={15}/></button>}
              {held && <button className="button" disabled={!!busy} onClick={() => void act(post.runId, item.id)}>发送已审回复</button>}
              {(item.delivery?.status === 'failed' || item.delivery?.status === 'unknown') && <button className="button" disabled={!!busy} onClick={() => void act(post.runId, item.id)}>{item.delivery.status === 'failed' ? '重试发送' : '立即回查'}</button>}
            </div>
            </div>}
          </div>
        })}
        {pageCount > 1 && <div className="discussion-pagination" aria-label="评论分页">
          <button className="button" disabled={shownPage <= 1} onClick={() => { setPage(shownPage - 1); setThread(undefined) }}>上一页</button>
          <span>第 {shownPage} / {pageCount} 页</span>
          <button className="button" disabled={shownPage >= pageCount} onClick={() => { setPage(shownPage + 1); setThread(undefined) }}>下一页</button>
        </div>}
      </article>}
  </section>
}
