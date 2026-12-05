import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, ArrowUpRight, ClipboardCheck, MessageCircle } from 'lucide-react'
import { xhsMetrics, type XhsCommentInbox, type XhsFollowup, type XhsMetric } from '../shared/xiaohongshu.ts'
import { statuses, type Mode, type RunDetail, type RunStatus } from '../shared/workbench.ts'
import { api } from './api.ts'
import { BrowserPublication } from './BrowserPublication.tsx'
import { PublicationSteps, type OperationView } from './OperationRun.tsx'

const metrics = Object.entries(xhsMetrics) as Array<[XhsMetric, string]>
const observedTime = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short', hour12: false })
const countFormat = new Intl.NumberFormat('zh-CN')

type Related = { id: string; kind: 'reply' | 'review'; status: RunStatus; mode: Mode; updatedAt: number; text?: string; commentId?: string }
const deliveryLabels = { sending: '正在提交', sent: '已在原帖核对', failed: '提交前失败', unknown: '等待回查' }

export function XhsPublication({ runId, projectId, sample, portal, eventCount, onOpenRun, handoff, browser, separateDiscussion, view }: {
  runId: string; projectId?: string; sample: boolean; portal: string; eventCount: number; onOpenRun: (id: string) => void; handoff: ReactNode
  browser?: boolean; separateDiscussion?: boolean; view?: OperationView
}) {
  const path = `/runs/${runId}/xhs-followup`
  const [record, setRecord] = useState<XhsFollowup | null>()
  const [open, setOpen] = useState<'publication' | 'snapshot'>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [refresh, setRefresh] = useState(0)
  const [related, setRelated] = useState<Related[]>([])
  const [inbox, setInbox] = useState<XhsCommentInbox | null>()
  const [replyOpen, setReplyOpen] = useState(false)
  // Archived sample runs remain readable without interactive platform controls.
  const showPublication = !view || view === 'publication'
  const showMetrics = !sample && (!view || view === 'metrics')
  const showComments = !sample && (!view || view === 'comments') && !separateDiscussion
  useEffect(() => {
    let current = true
    void api<XhsFollowup | null>(path).then(value => { if (current) setRecord(value) }, cause => {
      if (current) setError(cause instanceof Error ? cause.message : '暂时无法读取发布记录。')
    })
    return () => { current = false }
  }, [path, eventCount, refresh])
  useEffect(() => {
    if (!record || !showMetrics && !showComments) return
    let current = true
    const load = () => {
      void api<Related[]>(`/runs/${runId}/xhs-related`).then(value => { if (current) setRelated(value) }, cause => { if (current) setError(cause.message) })
      if (!sample && showComments) void api<XhsCommentInbox | null>(`/runs/${runId}/xhs-comments`).then(value => { if (current) setInbox(value) }, cause => { if (current) setError(cause.message) })
    }
    load()
    const timer = setInterval(load, 5000)
    return () => { current = false; clearInterval(timer) }
  }, [runId, !!record, sample, showComments, showMetrics])

  async function checkComments() {
    setBusy(true); setError('')
    try { setInbox(await api<XhsCommentInbox>(`/runs/${runId}/xhs-comments/check`, 'POST', {})) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '评论读取未完成。') }
    finally { setBusy(false) }
  }

  async function openRelated(kind: Related['kind'], message = '') {
    setBusy(true); setError('')
    try {
      const detail = kind === 'reply' ? await api<RunDetail>('/xiaohongshu/reply', 'POST', { parentRunId: runId, message, context: '', live: !sample }) :
        await api<RunDetail>(`/runs/${runId}/xhs-review`, 'POST')
      onOpenRun(detail.run.id)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '启动未完成。') }
    finally { setBusy(false) }
  }

  async function collectMetrics() {
    setBusy(true); setError('')
    try { setRecord(await api<XhsFollowup>(path + '/collect', 'POST', {})) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '暂时无法采集原帖指标。') }
    finally { setBusy(false) }
  }

  async function save(action: 'publication' | 'snapshot', event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const counts = Object.fromEntries(metrics.flatMap(([key]) => value(key) === '' ? [] : [[key, Number(value(key))]]))
    if (action === 'snapshot' && !Object.keys(counts).length) { setError('至少填写一项数据。确认为零时可填写 0。'); return }
    const body = action === 'publication' ? { action, url: value('url'), publishedOn: value('publishedOn') } :
      { action, id: requestId, url: record?.url, publishedOn: record?.publishedOn, counts, nextExperiment: value('nextExperiment') }
    setBusy(true); setError('')
    try {
      setRecord(await api<XhsFollowup>(path, 'POST', body))
      setRequestId(crypto.randomUUID()); setOpen(undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败，请重试。')
    } finally { setBusy(false) }
  }

  const snapshots = record?.snapshots ?? []
  const matched = record?.verification?.status === 'matched'
  const receiptStatus = record === undefined ? (error ? '读取失败' : '读取中') : !record ? '等原帖链接' : sample ? '样例已登记' :
    record.verification?.scope === 'title-text-image-count' ? '标题、正文和图卡数量已核对' : matched ? '公开标题已核对' : '已登记 · 待核对'
  const shownMetrics = metrics.filter(([key]) => snapshots.some(item => item.counts[key] !== undefined))
  const nextExperiment = snapshots.findLast(item => item.nextExperiment)?.nextExperiment
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10)
  return <section className="xhs-publication" aria-label="发布与复盘">
    {showPublication && <div className="op-handoff xhs-release">
      <div className="observatory-title"><ClipboardCheck size={17}/><h3>发布与原帖回执</h3></div>
      <PublicationSteps submitted={!!record} verified={matched || !!record && sample} receipt={receiptStatus}
        submission={sample ? '样例交接' : record ? '已登记发布' : '小红书 · 待提交'}/>
      {browser && <BrowserPublication runId={runId} eventCount={eventCount} projectId={projectId} xhs recorded={!!record}/>}
      {record === null && !sample && <>
        <div className="row-actions">
          {open !== 'publication' && <button type="button" className="button" onClick={() => { setError(''); setOpen('publication') }}>粘贴原帖链接</button>}
        </div>
        <details className="xhs-release-tools"><summary>查看发布素材</summary>{handoff}
          <a className="button button--small" href={portal} target="_blank" rel="noreferrer">打开创作后台<ArrowUpRight size={14}/></a>
        </details>
      </>}
      {record && <>
        <p className="muted">{record.publishedOn} 发布 · {snapshots.length ? `已记录 ${snapshots.length} 次观测` : '等待第一条数据记录'}</p>
        {!sample && !matched && <p className="muted">{record.verification ? '工作台暂时读不到公开标题，可打开原帖确认，或稍后重新核对。' : '这条历史记录已登记，可以补做公开标题核对。'}</p>}
        <div className="row-actions">
          {!sample && <a className="button button--small" href={`/api/runs/${runId}/xhs-original`} target="_blank" rel="noreferrer">打开笔记原帖<ArrowUpRight size={14}/></a>}
          {!sample && open !== 'publication' && (!snapshots.length || !matched) && <button type="button" className="button button--quiet"
            onClick={() => { setError(''); setOpen('publication') }}>{!matched ? '重新核对原帖' : '修改原帖登记'}</button>}
        </div>
        <details className="xhs-release-tools"><summary>查看发布素材</summary>{handoff}</details>
      </>}
      {browser && record === null && <BrowserPublication runId={runId} eventCount={eventCount}/>}
    </div>}
    {error && <p role="alert" className="form-error">{error}{record === undefined && <> <button type="button" className="button button--small" onClick={() => { setError(''); setRefresh(value => value + 1) }}>重试读取</button></>}</p>}
    {!sample && showPublication && open === 'publication' && <form className="form-stack inset-group" onSubmit={event => void save('publication', event)}>
      <label>小红书笔记地址<input name="url" type="url" autoFocus required readOnly={!!snapshots.length} defaultValue={record?.url ?? ''} placeholder="粘贴笔记链接或分享短链接"/></label>
      <label>实际发布日期（北京时间）<input name="publishedOn" type="date" required readOnly={!!snapshots.length} max={today} defaultValue={record?.publishedOn ?? today}/></label>
      <div className="row-actions"><button className="button button--primary" disabled={busy}>{busy ? '正在核对…' : '核对并保存原帖'}</button>
        <button className="button button--quiet" type="button" disabled={busy} onClick={() => setOpen(undefined)}>取消</button></div>
    </form>}
    {view && !showPublication && !record && <p className="operation-empty">{record === undefined ? '正在读取原帖回执…' : '核对发布回执后，可查看原帖互动和数据。'}</p>}
    {showMetrics && record && <div className="op-handoff xhs-release">
      <h3>原帖指标</h3>
      {record.publishedAt && <p className="muted">发布后 24 小时和 7 天会尝试采集可见互动。</p>}
      {record.collection && <p className="muted" role="status">最近采集 {observedTime.format(record.collection.at)} · {record.collection.error ?? '已记录可见数据'}</p>}
      <div className="row-actions">
        {!sample && matched && <button type="button" className="button" disabled={busy} onClick={() => void collectMetrics()}>采集原帖指标</button>}
        {open !== 'snapshot' && <button type="button" className="button" onClick={() => { setError(''); setOpen('snapshot') }}>填写复盘数据</button>}
        {!!snapshots.length && <button type="button" className="button" disabled={busy} onClick={() => void openRelated('review')}>生成复盘建议</button>}
      </div>
    </div>}
    {showMetrics && open === 'snapshot' && <form className="form-stack inset-group" onSubmit={event => void save('snapshot', event)}>
      <p className="muted">填入创作后台当前显示的累计数。看不到的指标留空，确认是零时填 0。</p>
      <div className="xhs-metric-fields">{metrics.map(([key, title], index) => <label key={key}>{title}<input name={key} type="number" inputMode="numeric" autoFocus={index === 0} min={0} max={1_000_000_000} step={1}/></label>)}</div>
      <label>下一篇准备调整什么（选填）<textarea name="nextExperiment" rows={2} maxLength={300} placeholder="例如保留同一主题，下篇用首图直接示范最终效果"/></label>
      <div className="row-actions"><button className="button" disabled={busy}>{busy ? '保存中…' : '保存本次复盘'}</button>
        <button className="button button--quiet" type="button" disabled={busy} onClick={() => setOpen(undefined)}>取消</button></div>
    </form>}
    {showMetrics && !!snapshots.length && <div className="report-table-scroll" role="region" aria-label="笔记数据记录" tabIndex={0}>
      <table className="report-table"><thead><tr><th scope="col">记录时间（北京时间）</th><th scope="col">来源</th>{shownMetrics.map(([key, title]) => <th scope="col" key={key}>{title}</th>)}</tr></thead>
        <tbody>{[...snapshots].reverse().map(item => <tr key={item.id}><th scope="row">{observedTime.format(item.at)}</th>
          <td>{item.source === 'public-page' ? item.milestone === '24h' ? '原帖 · 24 小时' : item.milestone === '7d' ? '原帖 · 7 天' : '原帖' : '手动登记'}</td>
          {shownMetrics.map(([key]) => <td key={key}>{item.counts[key] === undefined ? '—' : countFormat.format(item.counts[key]!)}</td>)}</tr>)}</tbody>
      </table>
    </div>}
    {showMetrics && nextExperiment && <dl className="op-note-plan"><div><dt>下一篇准备调整</dt><dd>{nextExperiment}</dd></div></dl>}
    {record && showComments && <section className="xhs-panel xhs-post-followups" aria-label="原帖评论">
      <div className="xhs-panel-title"><div><h3>原帖评论</h3><p>{!sample && matched ? '回复审核通过后，工作台会发送并回查原评论。' : '可粘贴评论生成待审回复。'}</p></div><MessageCircle size={18}/></div>
      <div className="row-actions">
        {!separateDiscussion && !sample && matched && <button type="button" className="button" disabled={busy} onClick={() => void checkComments()}>检查原帖评论</button>}
        <button type="button" className="button button--quiet" onClick={() => setReplyOpen(!replyOpen)}>{replyOpen ? '收起评论输入' : '手动拟答'}</button></div>
      {!separateDiscussion && !sample && matched && <p className="muted" role="status">{inbox?.checkedAt ? `最近检查 ${observedTime.format(inbox.checkedAt)} · ${inbox.error ??
        (inbox.comments.length ? `已记录 ${inbox.comments.length} 条评论` : '当前没有发现可处理的新评论')}` : '等待后台首次检查评论。'}</p>}
      {!separateDiscussion && inbox?.comments.slice().reverse().map(item => {
        const run = related.find(entry => entry.id === item.runId)
        const status = item.delivery ? deliveryLabels[item.delivery.status] : run?.status === 'success' ? '已确认 · 等发送' : run ? statuses[run.status] :
          item.runId ? '正在同步回复任务' : '等待拟答'
        const open = () => { if (item.runId) onOpenRun(item.runId) }
        return <div className="xhs-related" key={item.id}>
          {item.runId ? <button type="button" className="xhs-note-row" onClick={open}>
            <span><strong>{item.author}</strong><small>{status} · {observedTime.format(item.at)}</small></span><ArrowRight size={16}/>
          </button> : <p><strong>{item.author}</strong> <span className="muted">{status}</span></p>}
          <p className="artifact-text">{item.text}</p>
          {item.delivery && <p className="muted">{item.delivery.message}</p>}
          {run?.text && <details className="data-details"><summary>查看审核后的回复</summary><p className="artifact-text">{run.text}</p></details>}
        </div>
      })}
      {replyOpen && <form className="form-stack inset-group" onSubmit={event => {
        event.preventDefault()
        void openRelated('reply', String(new FormData(event.currentTarget).get('comment') ?? ''))
      }}><label>评论内容<textarea name="comment" rows={3} required minLength={2} maxLength={800}
        placeholder="粘贴一条已去掉姓名、联系方式和个人健康细节的评论"/></label>
        <button className="button button--primary" disabled={busy}>生成待审回复</button>
      </form>}
    </section>}
    {record && related.filter(item => !item.commentId && (item.kind === 'review' ? showMetrics : showComments)).map(item => <div className="xhs-related" key={item.id}><button className="xhs-note-row" onClick={() => onOpenRun(item.id)}>
        <span><strong>{item.kind === 'reply' ? '评论回复' : '复盘建议'}</strong><small>{statuses[item.status]} · {observedTime.format(item.updatedAt)}</small></span><ArrowRight size={16}/></button>
        {item.kind === 'review' && item.text && <details className="data-details"><summary>查看建议</summary><p className="artifact-text">{item.text}</p></details>}
    </div>)}
  </section>
}
