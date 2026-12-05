import { useEffect, useState } from 'react'
import { BarChart3, Clock3, MessageCircle, RefreshCw } from 'lucide-react'
import { wechatManualFields, type WechatComment, type WechatFollowup } from '../shared/wechatEditorial.ts'
import { projectTimestamp } from './projects.ts'
import { api } from './api.ts'

const labels: Record<WechatComment['status'], string> = {
  new: '待处理', draft: '待审核', approved: '待发送', sending: '发送中', submitted: '待回查', unknown: '待核对', confirmed: '平台已核对', failed: '发送失败', skipped: '已跳过',
}
export function WechatEngagement({ runId, view }: { runId: string; view: 'comments' | 'metrics' }) {
  const path = '/runs/' + runId + '/wechat-followup'
  const [state, setState] = useState<WechatFollowup>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<'all' | 'pending' | 'answered'>('all')
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState('')
  const [text, setText] = useState('')
  useEffect(() => {
    let alive = true
    const refresh = () => {
      void api<WechatFollowup>(path).then(data => { if (alive) setState(data) }).catch(cause => { if (alive) setError(cause.message) })
    }
    refresh()
    const timer = setInterval(refresh, 8000)
    return () => { clearInterval(timer); alive = false }
  }, [path])
  async function action(body: object) {
    setBusy(true); setError('')
    try {
      const result = await api<WechatFollowup>(path, 'POST', body)
      setState(result)
      if ('action' in body && body.action === 'draft') setText(result.comments.find(row => row.id === open)?.draft ?? '')
    } catch (cause) { setError((cause as Error).message) }
    finally { setBusy(false) }
  }
  if (!state?.published) return <section className="wechat-pane"><h3>{view === 'metrics' ? '数据复盘' : '留言收件箱'}</h3>
    <p className="muted">{error || '文章获得公众号原文链接后，这里会出现运营记录。'}</p></section>
  const next = state.scanAt ?? state.nextCheck
  const batch = state.comments.filter(row => row.status === 'approved' && !!row.approved)
  const comments = state.comments.filter(row => filter === 'all' || (filter === 'answered' ? row.status === 'confirmed' : !['confirmed', 'skipped'].includes(row.status)))
  const maxPage = Math.max(0, Math.ceil(comments.length / 8) - 1)
  const activePage = Math.min(maxPage, page)
  return <section className="wechat-pane">
    {view === 'comments' ? <>
      <div className="wechat-pane-head"><div><h3><MessageCircle size={18}/>留言收件箱</h3><p className="muted">{state.apiTracked ? '逐条看过回复后，把确认稿加入待发送，再一次提交。' : '可以打开原文集中处理留言，并在数据复盘记录本批回复数。'}</p></div>
        {state.apiTracked ? <button className="button" disabled={busy} onClick={() => void action({ action: 'check' })}><RefreshCw size={15}/>同步留言</button> :
          state.originalUrl && <a className="button" target="_blank" rel="noreferrer" href={state.originalUrl}>打开原文</a>}</div>
      <div className="watch-controls">
        <div className="watch-head"><strong><Clock3 size={15}/>{next ? state.apiTracked ? '等待定时读取' : '已安排人工处理' : '读取安排未开启'}</strong>
          {next && <span>{state.apiTracked ? '下次读取' : '下次处理'} {projectTimestamp.format(next)}</span>}</div>
        <p>{state.lastCheck ? `最近读取 ${projectTimestamp.format(state.lastCheck)} · ` : ''}{state.commentMessage ?? (state.apiTracked ? '在「运营设置」自定第一批和第二批的读取时点。' : '此原文通过链接登记，可在公众号处理留言。')}</p>
        {batch.length > 0 && <button className="button button--primary" disabled={busy} onClick={() => void action({ action: 'send-batch' })}>
          {busy ? '正在处理…' : '集中发送已审回复 · ' + batch.length}</button>}
      </div>
      {state.apiTracked && <><nav className="record-tabs project-view-tabs" aria-label="筛选留言">{([['all', '全部'], ['pending', '待处理'], ['answered', '已回复']] as const).map(([id, label]) =>
        <button key={id} aria-pressed={id === filter} onClick={() => { setFilter(id); setPage(0); setOpen('') }}>{label}</button>)}</nav>
      {comments.length ? comments.slice(activePage * 8, activePage * 8 + 8).map(row => <div className="wechat-comment" key={row.id}>
        <button className="wechat-comment-summary" aria-expanded={open === row.id} onClick={() => { setOpen(open === row.id ? '' : row.id); setText((row.status === 'approved' ? row.approved : row.draft) ?? '') }}>
          <span>{row.text}</span><small>{labels[row.status]}</small></button>
        {open === row.id && <div className="wechat-comment-detail"><time>{projectTimestamp.format(row.createdAt)}</time><p>{row.text}</p>
          {row.reply && <blockquote>{row.reply}</blockquote>}{row.message && <p className="muted">{row.message}</p>}
          {row.usage && <small className="muted">拟答 Token {row.usage.total?.toLocaleString() ?? '未知'}</small>}
          {!['confirmed', 'unknown', 'sending', 'submitted', 'skipped'].includes(row.status) && <>
            <label>核对或编辑回复<textarea value={text} rows={3} maxLength={200} onChange={event => setText(event.target.value)}/></label>
            <div className="row-actions"><button className="button" disabled={busy} onClick={() => void action({ action: 'draft', id: row.id })}>请 Agent 拟答</button>
              <button className="button button--quiet" disabled={busy} onClick={() => void action({ action: 'skip', id: row.id })}>跳过</button>
              <button className="button button--primary" disabled={busy || !text.trim()} onClick={() => void action({ action: 'approve', id: row.id, text })}>{row.status === 'approved' && row.approved === text.trim() ? '已加入待发送' : '确认并加入待发送'}</button>
              {row.status === 'approved' && <button className="button button--quiet" onClick={() => void action({ action: 'unapprove', id: row.id })}>移出待发送</button>}</div></>}
        </div>}
      </div>) : <p className="wechat-blank">此筛选下暂无留言。</p>}
      {maxPage > 0 && <div className="row-actions"><button className="button" disabled={!activePage} onClick={() => setPage(activePage - 1)}>上一页</button><span>{activePage + 1} / {maxPage + 1}</span><button className="button" disabled={activePage === maxPage} onClick={() => setPage(activePage + 1)}>下一页</button></div>}</>}
    </> : <>
      <div className="wechat-pane-head"><div><h3><BarChart3 size={19}/>数据复盘</h3><p className="muted">{state.apiTracked ? '微信接口按日统计，人工记录单独标明。' : '从公众号后台复制实际指标。记录会注明人工回收和时间。'}</p></div>
        {state.apiTracked && <button className="button" disabled={busy} onClick={() => void action({ action: 'collect' })}><RefreshCw size={15}/>立即采集</button>}</div>
      <details className="data-details" open={!state.apiTracked || undefined}><summary>登记本次回收数据</summary>
        <form className="form-stack" onSubmit={event => {
          event.preventDefault()
          const fields = new FormData(event.currentTarget)
          const counts = Object.fromEntries(Object.keys(wechatManualFields).flatMap(key => {
            const value = fields.get(key)
            return typeof value === 'string' && value.trim() ? [[key, Number(value)]] : []
          }))
          void action({ action: 'record-metrics', counts })
        }}>
          <div className="operation-form-grid">{Object.entries(wechatManualFields).map(([key, label]) =>
            <label key={key}>{label}<input name={key} type="number" min="0" max={Number.MAX_SAFE_INTEGER} step="1"/></label>)}</div>
          <button className="button" disabled={busy}>保存实际数据</button>
        </form>
      </details>
      {state.apiTracked && <div className="wechat-metric-slots">{(['即时', '24 小时', '7 天'] as const).map(slot => {
        const row = state.metrics.find(item => item.slot === slot)
        return <div key={slot}><strong>{slot}</strong><span>{row?.status === 'available' ? '已取数' : row?.status === 'unavailable' ? '采集受阻' : row ? '等平台数据' : '待采集'}</span></div>
      })}</div>}
      {state.metrics.length ? <div className="wechat-metrics-log">{[...state.metrics].sort((a, b) => b.at - a.at).map((row, index) => <div key={row.slot + row.at + index}>
        <strong>{row.source === 'operator' ? '人工登记' : row.slot + '采集'}</strong><time>{projectTimestamp.format(row.at)}</time>{row.date && <small>数据截至 {row.date}</small>}
        {row.message && <p className="muted">{row.message}</p>}
        {row.values && <dl>{Object.entries(row.values).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value.toLocaleString('zh-CN')}</dd></div>)}</dl>}
      </div>)}</div> : <p className="wechat-blank">{state.apiTracked ? '工作台会在发布后即时、24 小时和 7 天尝试采集。' : '还没有登记运营数据。'}</p>}
    </>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </section>
}
