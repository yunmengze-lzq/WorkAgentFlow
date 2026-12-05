import { useEffect, useState } from 'react'
import { ArrowUpRight, Globe, Send } from 'lucide-react'
import type { BrowserPublication as Publication, BrowserPublishJob } from '../shared/browserPublishing.ts'
import { operationEndpoint } from '../shared/operations.ts'
import { api } from './api.ts'

const labels: Record<BrowserPublishJob['status'], string> = {
  running: '正在操作网页', 'needs-login': '等待登录', failed: '提交前失败', unknown: '提交结果待核对', published: '已发布 · 标题已核对',
  checked: '提交前检查通过', cancelled: '已取消发布',
}
const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'medium', hour12: false })

export function BrowserPublication({ runId, eventCount, xhs, recorded, projectId }: { runId: string; eventCount: number; xhs?: boolean; recorded?: boolean; projectId?: string }) {
  const path = `/runs/${runId}/${xhs ? 'xhs-' : ''}browser-publication`
  const [state, setState] = useState<Publication>()
  const [busy, setBusy] = useState<'publish' | 'check' | 'login' | 'automatic' | 'cancel' | 'reconcile' | 'recover'>()
  const [now, setNow] = useState(Date.now)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [declaration, setDeclaration] = useState<'ai' | 'original'>()

  useEffect(() => {
    let current = true
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const next = await api<Publication>(path)
        if (!current) return
        setState(next)
        if (next.job?.status === 'running') timer = setTimeout(() => void refresh(), 1500)
      } catch {
        if (current) timer = setTimeout(() => void refresh(), 5000)
      }
    }
    void refresh()
    return () => { current = false; clearTimeout(timer) }
  }, [path, eventCount, state?.job?.status])

  const target = state?.target
  const job = state?.job
  const deadline = job?.status === 'running' ? job.submitAfter : undefined
  useEffect(() => {
    if (!deadline) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [deadline])

  if (!state || (!target && !job)) return null
  async function act(kind: 'publish' | 'check' | 'login' | 'cancel' | 'reconcile' | 'recover') {
    if (!target) return
    setBusy(kind); setError(''); setNotice('')
    try {
      if (kind === 'login') {
        await api(path + '/login', 'POST', { targetId: target.id })
        setNotice(xhs && job?.status === 'needs-login' ? '扫码进入创作首页后，工作台会继续这次发布。' :
          '已在工作台主机打开独立浏览器。登录网站后，可在这里开始或重试。')
      } else if (kind === 'cancel') {
        await api(path + '/cancel', 'POST', {})
        setNotice('取消请求已收到。')
      } else if (kind === 'reconcile' || kind === 'recover') {
        const updated = await api<BrowserPublishJob>(path + '/' + kind, 'POST', {})
        setState(current => current && { ...current, job: updated })
      } else {
        const updated = await api<BrowserPublishJob>(path, 'POST', { targetId: target.id, ...(kind === 'check' && { checkOnly: true }),
          ...(xhs && { disclosure: declaration ?? state?.disclosure }) })
        setState(current => current && { ...current, job: updated })
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '网页操作未能启动。')
    } finally { setBusy(undefined) }
  }

  async function toggleAutomatic() {
    setBusy('automatic'); setError('')
    try {
      const { automatic } = await api<{ automatic: boolean }>(operationEndpoint('browser-automation', projectId), 'PUT', { enabled: !state?.automatic })
      setState(current => current && { ...current, automatic })
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法更新自动发布设置。') }
    finally { setBusy(undefined) }
  }
  const canStart = !!target && !recorded && (!job || !['running', 'unknown', 'published'].includes(job.status))
  const canReconcile = xhs && !recorded && job?.status === 'unknown' && !!job.submittedAt
  const destination = job?.target ?? target
  const preview = destination?.preview
  const content = <section className="browser-publication" aria-label={xhs ? '小红书自动发布' : '网页发布'}>
    {!xhs && destination && <p className="muted"><strong>{destination.name}</strong> · {preview ? '仅工作台可见' : new URL(destination.origin).host}</p>}
    {job && <div className="browser-publication-status" role="status">
      <strong>{deadline ? '即将提交到小红书' : job.status === 'published' && xhs ? '小红书原帖已核对' : preview && job.status === 'published' ? '已在本机试发 · 标题已核对' :
        xhs && job.status === 'unknown' && job.platformAccepted ? '小红书已接收 · 等原帖' : labels[job.status]}</strong>
      <p>{job.message}</p>
      <small><time dateTime={new Date(job.updatedAt).toISOString()}>{time.format(job.updatedAt)}</time>（北京时间）</small>
    </div>}
    {!job && target && !recorded && <p>{xhs ? '首次使用请在工作台的独立浏览器扫码。' : '点击发布后，工作台会提交本次确认的图文。'}</p>}
    {xhs && canStart && (state.disclosure === 'original' ? <label>内容声明<select value={declaration ?? 'original'} disabled={!!busy} onChange={event => setDeclaration(event.target.value as 'ai' | 'original')}>
      <option value="original">自有图文 · 未使用 AI 创作</option><option value="ai">包含 AI 创作内容</option>
    </select></label> : <p className="muted">内容声明 · 包含 AI 创作内容</p>)}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {deadline && <div className="row-actions">
      <button className="button" type="button" disabled={!!busy} onClick={() => void act('cancel')}>取消本次发布</button>
      <span className="muted" role="timer">{Math.max(0, Math.min(20, Math.ceil((deadline - now) / 1000)))} 秒</span>
    </div>}
    {(canStart || canReconcile || job?.url) && <div className="row-actions">
      {canReconcile && <button type="button" className="button button--primary" disabled={!!busy} onClick={() => void act('reconcile')}>
        {busy === 'reconcile' ? '正在启动…' : '回查发布结果'}
      </button>}
      {canReconcile && !job?.recovery && !job?.platformAccepted && job?.clickObserved === undefined &&
        <button type="button" className="button" disabled={!!busy} onClick={() => void act('recover')}>检查后重新提交旧稿</button>}
      {canStart && target && <button type="button" className="button button--primary" disabled={!!busy} onClick={() => void act('publish')}>
        <Send size={15} aria-hidden="true"/>{busy === 'publish' ? '正在启动…' : target.preview ? (job ? '重试本机试发' : '开始本机试发') :
          job?.status === 'failed' || job?.status === 'needs-login' ? `重试发布到${target.name}` : `发布到${target.name}`}
      </button>}
      {canStart && xhs && <button type="button" className="button" disabled={!!busy} onClick={() => void act('check')}>
        {busy === 'check' ? '正在启动…' : '只检查，不发布'}
      </button>}
      {(canStart || canReconcile) && target?.canOpenLogin && <button type="button" className="button" disabled={!!busy} onClick={() => void act('login')}>
        {busy === 'login' ? '正在打开…' : xhs ? '打开小红书扫码窗口' : '打开网站登录窗口'}
      </button>}
      {job?.url && !recorded && <a className="button button--primary" href={xhs ? `/api/runs/${runId}/xhs-original` : job.url} target="_blank" rel="noreferrer">{preview ? '打开试发文章' : '打开网站原文'}<ArrowUpRight size={15} aria-hidden="true"/></a>}
    </div>}
    {!!job?.steps?.length && <details className="browser-publish-log" open={job.status === 'running' || undefined}>
      <summary>网页操作记录 · {job.steps.length} 步</summary>
      <ol>{job.steps.map((step, index) => <li key={index}>
        <time dateTime={new Date(step.at).toISOString()}>{time.format(step.at)}</time><span>{step.message}</span>
      </li>)}</ol>
    </details>}
    {xhs && target && <label className="check-row"><input type="checkbox" checked={!!state.automatic} disabled={!!busy}
      onChange={() => void toggleAutomatic()}/>后续实稿审核通过后自动发布</label>}
  </section>
  return xhs ? content : <details className="browser-publication-fold">
    <summary><Globe size={16} aria-hidden="true"/><span>{preview ? '本机试发' : '网页发布'}</span>
      {job && <small>{preview && job.status === 'published' ? '已试发' : labels[job.status]}</small>}</summary>
    {content}
  </details>
}
