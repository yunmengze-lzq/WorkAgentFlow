import { useEffect, useState } from 'react'
import { Clock3, Pause, Radio } from 'lucide-react'
import { operationEndpoint, replyStyles, type ReplyStyle } from '../shared/operations.ts'
import type { XhsWatchStatus } from '../shared/xiaohongshu.ts'
import { ReplyTimes } from './ReplyTimes.tsx'
import { api } from './api.ts'
import { projectTimestamp } from './projects.ts'

const labels = { paused: '定时读取已暂停', expired: '安排已到期', scheduled: '等待定时读取', checking: '正在读取评论', unavailable: '仅手动读取', waiting: '等待定时读取' }
type Status = { commentWatch: XhsWatchStatus }

export function CommentWatch({ compact = false, projectId, onSettings }: { compact?: boolean; projectId?: string; onSettings?: () => void }) {
  const [watch, setWatch] = useState<XhsWatchStatus>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState<{ times: string[]; style: ReplyStyle }>()
  const base = operationEndpoint('workspace', projectId)
  useEffect(() => {
    let current = true
    const refresh = () => void api<Status>(base).then(value => { if (current) setWatch(value.commentWatch) }, () => {
      if (current) setError('暂时无法读取评论安排。')
    })
    refresh()
    const timer = setInterval(refresh, 15_000)
    return () => { current = false; clearInterval(timer) }
  }, [base])

  const draft = form ?? { times: watch?.settings.times ?? [], style: watch?.settings.style ?? 'account' }
  async function save(enabled: boolean) {
    setBusy(true); setError('')
    try {
      const value = await api<Status>(operationEndpoint('comments/settings', projectId), 'PUT', { ...draft, enabled })
      setWatch(value.commentWatch); setForm(undefined)
    } catch (cause) { setError((cause as Error).message) }
    finally { setBusy(false) }
  }
  return <section className="watch-controls" aria-label="评论读取安排">
    <div className="watch-head"><strong role="status"><Radio size={16}/>{watch ? labels[watch.state] : '正在读取互动安排'}</strong>
      {watch?.nextAt && <span><Clock3 size={14}/>下次读取 {projectTimestamp.format(watch.nextAt)}</span>}</div>
    {!compact && watch && <form className="operation-watch-form" onSubmit={event => { event.preventDefault(); void save(draft.times.some(Boolean)) }}>
      <ReplyTimes times={draft.times} onChange={times => setForm({ ...draft, times })}/>
      <div className="operation-form-grid">
        <label>回复风格<select value={draft.style} onChange={event => setForm({ ...draft, style: event.target.value as ReplyStyle })}>
          {Object.entries(replyStyles).map(([value, style]) => <option value={value} key={value}>{style.name}</option>)}
        </select></label>
      </div>
      <div className="row-actions">
        <button className="button button--primary" disabled={busy}>保存读取安排</button>
      </div>
    </form>}
    {watch && <div className="watch-summary">
      <p>{watch.lastCheckedAt ? `上次读取 ${projectTimestamp.format(watch.lastCheckedAt)}` : '尚无读取记录'}{compact && ` · ${replyStyles[draft.style].name}`}</p>
      <div className="row-actions">
        {watch.settings.enabled && <button className="button" disabled={busy} onClick={() => void save(false)}><Pause size={15}/>暂停定时读取</button>}
        {compact && onSettings && <button className="button" onClick={onSettings}>设置读取时间与风格</button>}
      </div>
    </div>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </section>
}
