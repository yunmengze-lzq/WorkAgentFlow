import { useEffect, useRef, useState } from 'react'
import { Activity, ArrowLeft, ArrowRight, ChartNoAxesColumn, ChevronRight, Clock3, FileText, GitBranch, List, ShieldCheck, UsersRound } from 'lucide-react'
import { stateLabel, sumUsage, runCalls, type RunHistory as HistoryData } from '../shared/observability.ts'
import type { ObservabilityHealth } from '../shared/contracts.ts'
import { attemptOf, formatSpan, statuses, type Approval, type Data, type RunDetail, type RunStatus, type RunSummary, type Skill } from '../shared/workbench.ts'
import { api } from './api.ts'
import { OperationReport } from './OperationReport.tsx'
import { NodeEvidence, Payload, PendingEvidence } from './NodeEvidence.tsx'
import { ExecutionChart, ModelUsageTable, TokenTrend } from './RunCharts.tsx'
import { CostSummary, CostValue, ModelCalls, TokenBars, metricValue, UsageBreakdown, usageLabel } from './RunEvidence.tsx'
import { downloadJson } from './Actions.tsx'
import { ApprovalCard } from './WorkspaceViews.tsx'
import { Badge, Empty, Glyph } from './visual.tsx'
import { XhsLearnStyle } from './XhsPlaybook.tsx'
import { WechatArticle } from './WechatProject.tsx'
import { isWechatOperation } from '../shared/wechat.ts'
import './observability.css'

const historyStatuses: RunStatus[] = ['queued', 'running', 'approval', 'success', 'halted', 'failed', 'interrupted', 'rejected']
const timestamp = (value: number) => new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' })

export interface HistoryFilters { days: string; mode: string; status: string; page: number }

export function RunHistory({ revision, filters, onFilter, onSelect }: {
  revision: RunSummary[]; filters: HistoryFilters; onFilter: (filters: HistoryFilters) => void; onSelect: (run: RunSummary) => void
}) {
  const { days, mode, status, page } = filters
  const query = new URLSearchParams({ days, page: String(page), ...(mode ? { mode } : {}), ...(status ? { status } : {}) }).toString()
  const [result, setResult] = useState<{ query: string; data?: HistoryData; error?: string }>()
  const [health, setHealth] = useState<ObservabilityHealth>()
  const [refresh, setRefresh] = useState(0)
  const [view, setView] = useState<'tasks' | 'usage' | 'quality'>('tasks')
  useEffect(() => {
    let current = true
    const timer = window.setTimeout(() => void api<HistoryData>(`/run-history?${query}`).then(
      data => { if (current) setResult({ query, data }) },
      error => { if (current) setResult({ query, error: error.message }) },
    ), 100)
    return () => { current = false; clearTimeout(timer) }
  }, [query, refresh, revision])
  useEffect(() => {
    if (view !== 'quality') return
    let current = true
    void api<ObservabilityHealth>('/observability/health').then(
      data => { if (current) setHealth(data) },
      () => {},
    )
    return () => { current = false }
  }, [view, refresh, revision])
  const visible = result?.query === query ? result : undefined
  const report = visible?.data
  return <main className="page-shell observatory">
    <div className="page-heading"><div><h1>运行记录</h1><p>追踪团队与固定流程的进度、契约质量回执、风控红线和模型用量。</p></div></div>
    <nav className="record-tabs" aria-label="运行记录视图">
      <button aria-pressed={view === 'tasks'} onClick={() => setView('tasks')}><List size={16}/>任务列表</button>
      <button aria-pressed={view === 'usage'} onClick={() => setView('usage')}><ChartNoAxesColumn size={16}/>用量分析</button>
      <button aria-pressed={view === 'quality'} onClick={() => setView('quality')}><ShieldCheck size={16}/>质量与风控看板</button>
    </nav>
    {view !== 'quality' && <div className="history-filters">
      <label>时间范围<select value={days} onChange={event => onFilter({ ...filters, days: event.target.value, page: 1 })}><option value="7">近 7 天</option><option value="30">近 30 天</option><option value="0">全部时间</option></select></label>
      <label>运行方式<select value={mode} onChange={event => onFilter({ ...filters, mode: event.target.value, page: 1 })}><option value="">全部方式</option><option value="live">真实模型</option></select></label>
      <label>运行状态<select value={status} onChange={event => onFilter({ ...filters, status: event.target.value, page: 1 })}><option value="">全部状态</option>{historyStatuses.map(value => <option key={value} value={value}>{statuses[value]}</option>)}</select></label>
    </div>}
    {view === 'quality' ? (
      !health ? <p className="history-loading muted" role="status">正在加载契约质量与风控看板…</p> :
      <div className="observatory-group">
        <section className="observatory-card">
          <div className="observatory-title"><ShieldCheck size={18}/><h2>契约节点（ContractNode）质量总览</h2><small>共 {health.totals.receipts} 份执行回执</small></div>
          <div className="report-progress">
            <span>总放行率 <strong>{health.totals.passRate}%</strong></span>
            <span>平均重跑 <strong>{health.totals.avgRetries} 次</strong></span>
            <span>趋势闸门跳过 <strong>{health.totals.haltedByTrendGate} 次</strong></span>
            <span>受控降级运行 <strong>{health.totals.degradedRuns} 次</strong></span>
          </div>
        </section>
        <section className="observatory-card">
          <div className="observatory-title"><h2>平台质量闸门明细</h2><small>纯 TS 零依赖校验器实时统计</small></div>
          <div className="report-table-scroll">
            <table className="report-table">
              <thead>
                <tr><th scope="col">质量契约</th><th scope="col">校验次数</th><th scope="col">一次/重跑后达标率</th><th scope="col">关键指标</th></tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">公众号富文本 (validate_gzh_html)</th>
                  <td>{health.platforms.wechat.totalLayouts}</td>
                  <td>{health.platforms.wechat.zeroErrorRate}%</td>
                  <td>0-ERROR 放行 {health.platforms.wechat.zeroErrorCount} 篇 · 平均重试 {health.platforms.wechat.avgRetries} 次</td>
                </tr>
                <tr>
                  <th scope="row">小红书 1080×1440 图卡 (R1–R9)</th>
                  <td>{health.platforms.xiaohongshu.totalDecks}</td>
                  <td>{health.platforms.xiaohongshu.zeroFailRate}%</td>
                  <td>0-FAIL 放行 {health.platforms.xiaohongshu.zeroFailCount} 组{Object.keys(health.platforms.xiaohongshu.failRuleDistribution).length > 0 ? ` · 拦截分布：${Object.entries(health.platforms.xiaohongshu.failRuleDistribution).map(([k, v]) => `${k}(${v})`).join(', ')}` : ''}</td>
                </tr>
                <tr>
                  <th scope="row">中文去 AI 味人味闸门 (cn_ai_score)</th>
                  <td>{health.platforms.copyGate.totalChecked}</td>
                  <td>{health.platforms.copyGate.passRate}%</td>
                  <td>平均人味得分 {health.platforms.copyGate.avgAiScore !== null ? `${health.platforms.copyGate.avgAiScore}/50` : '暂无'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <section className="observatory-card">
          <div className="observatory-title"><h2>PolicyGuard 防风控审计与复盘进化记忆</h2><small>{health.risk.scraperIsolationOk ? '采集/发布目录物理隔离正常' : '警告：采集与发布目录重叠'}</small></div>
          <div className="report-progress">
            <span>风控决策记录 <strong>{health.risk.policyEventsTotal} 条</strong></span>
            <span>拦截高危自动群发 <strong>{health.risk.blockedAutoPublish} 次</strong></span>
            <span>降级草稿箱 / fill_only <strong>{health.risk.downgradedDraftOrFill} 次</strong></span>
          </div>
          {health.risk.recentPolicyEvents.length > 0 && (
            <details className="data-details" style={{ marginTop: 10 }}>
              <summary>最近 PolicyGuard 拦截与放行记录（{health.risk.recentPolicyEvents.length} 条）</summary>
              <ul>
                {health.risk.recentPolicyEvents.map(ev => (
                  <li key={ev.id}>{timestamp(ev.at)} · [{ev.platform} / {ev.rule} / {ev.action}] {ev.detail}</li>
                ))}
              </ul>
            </details>
          )}
          {health.memories.length > 0 && (
            <details className="data-details" open style={{ marginTop: 10 }}>
              <summary>项目画像复盘进化记忆（{health.memories.length} 个项目已沉淀）</summary>
              <ul>
                {health.memories.map(mem => (
                  <li key={mem.projectId}><strong>{mem.projectId}</strong>（{mem.entriesCount} 条经验）：{mem.latestLesson}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      </div>
    ) : visible?.error ? <div role="alert"><p className="form-error">{visible.error}</p><button className="button" onClick={() => setRefresh(value => value + 1)}>重新加载</button></div> :
      !report ? <p className="history-loading muted" role="status">正在加载运行记录…</p> :
      view === 'usage' ? <div className="observatory-group">
        <section className="observatory-card">
          <div className="observatory-title"><ChartNoAxesColumn size={18}/><h2>用量概览</h2><small>{report.count.toLocaleString('zh-CN')} 次运行 · {report.usage.calls.toLocaleString('zh-CN')} 次模型调用</small></div>
          {report.usage.calls > 0 ? <><CostSummary usage={report.usage}/><UsageBreakdown usage={report.usage}/></> : <p className="muted">此范围内暂无模型用量。</p>}
        </section>
        {report.usage.calls > 0 && <TokenTrend trend={report.trend}/>}
        {report.models.length > 0 && <section className="observatory-card"><div className="observatory-title"><h2>模型明细</h2><small>缓存计入输入 Token</small></div><ModelUsageTable models={report.models}/></section>}
      </div> :
      <section className="history-list" aria-label="运行列表">
        <div className="history-list-title"><h2>最近任务</h2><small>{report.count} 次运行 · 北京时间</small></div>
          {report.rows.length ? report.rows.map(run => {
            const Icon = run.crew ? UsersRound : GitBranch
            return <button className="history-row" key={run.id} onClick={() => onSelect(run)}>
              <span className="record-icon"><Icon size={18}/></span>
              <span className="history-row-name"><strong>{run.name}</strong><small>{timestamp(run.createdAt)} · {run.mode === 'sample' ? '样例' : '真实模型'}{run.version ? ` · v${run.version}` : ''}</small></span>
              <Badge status={run.status}/><span className="history-row-usage">{run.usage.calls > 0 && <strong><span className="sr-only">预计费用 </span><CostValue usage={run.usage}/></strong>}<small>{usageLabel(run.usage)}</small></span><ChevronRight size={16}/>
            </button>
          }) : <Empty title="这个范围没有运行记录" detail="可以调整筛选，也可以从协作台发起任务。"/>}
          {(page > 1 || report.count > 20) && <nav className="history-pages" aria-label="运行列表分页">
            <button className="button" disabled={page === 1} onClick={() => onFilter({ ...filters, page: page - 1 })}><ArrowLeft size={15}/>上一页</button>
            <span>第 {page} 页 / 共 {Math.max(1, Math.ceil(report.count / 20))} 页</span>
            <button className="button" disabled={page * 20 >= report.count} onClick={() => onFilter({ ...filters, page: page + 1 })}>下一页<ArrowRight size={15}/></button>
          </nav>}
      </section>}
  </main>
}

function downloadCalendar(rows: unknown[]) {
  const headers = ['day', 'date', 'time', 'format', 'title', 'caption', 'designBrief']
  function cell(value: unknown) {
    const text = String(value ?? '')
    return '"' + (/^[=+@\-\t\r]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
  }
  const lines = [headers.join(','), ...rows.filter((row): row is Data => !!row && typeof row === 'object' && !Array.isArray(row))
    .map(row => headers.map(key => cell(row[key])).join(','))]
  const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url; link.download = '首周排期清单.csv'; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function RunReport({ detail, approvals, onDecision, onBack, backLabel = '全部运行', onOpen, onCanvas, onRetry, onSkill, onResearch, onOpenRun }: {
  detail: RunDetail; approvals: Approval[]; onDecision: Parameters<typeof ApprovalCard>[0]['onDecision']; onBack: () => void; backLabel?: string; onOpen?: () => void; onCanvas?: () => void; onRetry: (nodeId: string) => void; onSkill: (skill: Skill) => void; onResearch: (id: string) => void; onOpenRun: (id: string) => void
}) {
  const { run, events } = detail
  const packageStep = run.graph.nodes.find(step => step.sampleTask === 'ig-handoff')
  const instagramPackage = packageStep && attemptOf(run.nodes[packageStep.id])?.output
  const wechat = isWechatOperation(run.workflowId)
  const operations = !!run.uploadedArticle || run.graph.nodes.some(step => step.sampleTask === 'ig-evidence' || step.sampleTask === 'ig-research')
  const totals = sumUsage(runCalls(run))
  const usageRows = run.graph.nodes.filter(step => step.agent || run.nodes[step.id]?.attempts.some(attempt => attempt.usage.length)).map(step => ({
    id: step.id, title: step.name, usage: sumUsage(run.nodes[step.id]?.attempts.flatMap(attempt => attempt.usage) ?? []),
  }))
  if (run.crew?.usage.length) usageRows.unshift({ id: '', title: '舵手分工', usage: sumUsage(run.crew.usage) })
  const [view, setView] = useState<'results' | 'execution' | 'usage'>('results')
  const finalStep = run.graph.nodes.findLast(step => step.kind === 'output' && attemptOf(run.nodes[step.id])?.output)
  const final = finalStep && attemptOf(run.nodes[finalStep.id])?.output
  const reply = run.graph.nodes.some(node => node.sampleTask === 'xhs-reply')
  const parentId = typeof run.input.parentRunId === 'string' ? run.input.parentRunId : undefined
  const pending = approvals.filter(approval => approval.runId === run.id)
  const updatedAt = Math.max(events.at(-1)?.at ?? 0, run.updatedAt)
  const rows = useRef(new Map<string, HTMLDetailsElement>())
  const [focusUsage, setFocusUsage] = useState<string>()
  const [requestedNode, setRequestedNode] = useState<{ id: string }>()
  function inspect(id: string, showUsage = false) {
    setView('execution')
    setFocusUsage(showUsage ? id : undefined)
    setRequestedNode({ id })
  }
  useEffect(() => {
    if (view !== 'execution' || !requestedNode) return
    const target = rows.current.get(requestedNode.id)
    if (target) {
      target.open = true
      target.scrollIntoView({ block: 'start' })
      target.querySelector('summary')?.focus({ preventScroll: true })
    }
  }, [requestedNode, view])
  const { started, finished, active } = Object.values(run.nodes).reduce((totals, node) => ({
    started: totals.started + Number(node.attempts.length > 0),
    finished: totals.finished + Number(node.status === 'success'),
    active: totals.active + Number(node.status === 'running'),
  }), { started: 0, finished: 0, active: 0 })
  return <main className="page-shell observatory">
    <div className="page-heading"><div><button className="back-link" onClick={onBack}><ArrowLeft size={15}/>{backLabel}</button><h1>{run.name}</h1>
      <p>{timestamp(run.createdAt)} · {run.mode === 'sample' ? '样例运行' : '真实模型'} · {run.crew ? '协作团队' : '固定工作流'}{run.version ? ` v${run.version}` : ''}</p>
    </div><div className="row-actions">{parentId && <button className="button" onClick={() => onOpenRun(parentId)}><ArrowLeft size={15}/>返回原笔记</button>}{onOpen && <button className="button" onClick={onOpen}>查看任务现场<ArrowRight size={15}/></button>}
      {onCanvas && <button className="button" onClick={onCanvas}>查看执行画布<ArrowRight size={15}/></button>}</div></div>
    <section className="observatory-card">
      <div className="observatory-title"><Activity size={20}/><h2>本次运行</h2><Badge status={run.status}/></div>
      <div className="report-progress"><span>已完成 {finished}/{run.graph.nodes.length} 节点</span>{active > 0 && <span>{active} 并行执行中</span>}<span>{started} 个节点已开始</span><span><Clock3 size={14}/> {formatSpan(updatedAt - run.createdAt)}{['running','queued','approval'].includes(run.status) ? '（截至最近事件）' : ''}</span></div>
      <p className="usage-note">{totals.calls} 次已记录的模型调用{totals.failed > 0 ? ` · ${totals.failed} 次请求失败` : ''}{run.mode === 'sample' ? ' · 样例执行不调用模型' : ' · 缓存 Token 属于输入'}{totals.calls > 0 && <> · 预计费用 <strong><CostValue usage={totals}/></strong></>}</p>
    </section>
    <nav className="record-tabs" aria-label="本次运行视图">
      <button aria-pressed={view === 'results'} onClick={() => setView('results')}><FileText size={16}/>交付与待办{!!pending.length && <span>{pending.length}</span>}</button>
      <button aria-pressed={view === 'execution'} onClick={() => { setRequestedNode(undefined); setView('execution') }}><Activity size={16}/>执行过程</button>
      <button aria-pressed={view === 'usage'} onClick={() => setView('usage')}><ChartNoAxesColumn size={16}/>用量明细</button>
    </nav>
    {view === 'results' && <div className="observatory-group">
    {operations && <OperationReport run={run} events={events} onResearch={onResearch} onSkill={onSkill} onOpenRun={onOpenRun}
      approvalControls={pending.map(approval => <ApprovalCard key={approval.nodeId} approval={approval} onDecision={onDecision} previewAbove/>)}
      controls={instagramPackage && <>
      <button className="button button--small" onClick={() => downloadJson(instagramPackage, '首周审核交付包.json')}>下载审核交付包</button>
      {Array.isArray(instagramPackage.calendar) && <button className="button button--small" onClick={() => downloadCalendar(instagramPackage.calendar as unknown[])}>下载排期表 CSV</button>}
    </>}/>}
      {!operations && !!pending.length && <section id="run-approval" aria-label="待确认产物">{pending.map(approval => <ApprovalCard key={approval.nodeId} approval={approval} onDecision={onDecision}/>)}</section>}
      {wechat && !pending.length && final && <WechatArticle run={run} events={events} onDecide={onDecision}/>}
      {!operations && !pending.length && (!wechat || !final) && (final ? <section className="observatory-card">
        <div className="observatory-title"><FileText size={18}/><h2>{reply ? '已确认的回复稿' : '执行产物'}</h2></div>
        {reply ? <><p className="muted">回复已保存。可以复制到平台的对应{parentId ? '评论' : '会话'}。</p><ReplyCopy text={String(final.text ?? '')}/>
          {run.mode === 'live' && <XhsLearnStyle projectId={typeof run.input.operationProjectId === 'string' ? run.input.operationProjectId : undefined} kind="reply" before={String(attemptOf(run.nodes['xhs-review'])?.input.text ?? '')} after={String(final.text ?? '')}/>}</> : <Payload value={final}/>}
      </section> : <Empty title="还没有交付" detail={run.status === 'failed' ? '到执行过程查看失败原因和重试入口。' : '工作完成或等待确认时，内容会出现在这里。'}/>)}
    </div>}
    {view === 'usage' && <div className="observatory-group">
      <section className="observatory-card">
        <div className="observatory-title"><h2>本次模型用量</h2><small>{totals.calls} 次调用</small></div>
        <CostSummary usage={totals}/><UsageBreakdown usage={totals}/>
        {!!run.crew?.usage.length && <details className="data-details"><summary>舵手分工 · {usageLabel(sumUsage(run.crew.usage))}</summary><ModelCalls calls={run.crew.usage}/></details>}
      </section>
    <section className="observatory-card" id="run-usage" aria-label="节点用量统计">
      <div className="observatory-title"><ChartNoAxesColumn size={18}/><h2>节点用量统计</h2><small>合计本次运行的所有尝试</small></div>
      {totals.calls ? <TokenBars rows={usageRows.filter(row => row.usage.calls > 0).map(row => ({
        ...row, onOpen: row.id ? () => inspect(row.id, true) : undefined,
      }))}/> : <p className="muted">这次运行暂无模型调用。发起真实请求后会在这里显示 Token 分布。</p>}
      {!!usageRows.length && <div className="report-table-scroll" tabIndex={0} role="region" aria-label="每个节点的 Token 明细">
        <table className="report-table"><thead><tr><th scope="col">节点</th><th scope="col">调用</th><th scope="col">总 Token</th>
          <th scope="col">输入</th><th scope="col">输出</th><th scope="col">缓存</th><th scope="col">预计费用</th></tr></thead>
          <tbody>{usageRows.map(row => <tr key={row.id}><th scope="row">{row.id ? <button className="crew-text-button" onClick={() => inspect(row.id, true)}>{row.title}</button> : row.title}</th>
            <td>{row.usage.calls}{row.usage.failed > 0 && <small>{row.usage.failed} 次失败</small>}</td>
            {(['total', 'input', 'output', 'cached'] as const).map(metric => <td key={metric}>{metricValue(row.usage, metric)}
              {row.usage.amounts[metric] !== null && row.usage.missing[metric] > 0 && <small>{row.usage.missing[metric]} 次未知</small>}</td>)}<td><CostValue usage={row.usage}/></td></tr>)}</tbody>
        </table>
      </div>}
    </section>
    </div>}
    {view === 'execution' && <div className="observatory-group">
    <ExecutionChart run={run} updatedAt={updatedAt} onNode={inspect}/>
    <section className="observatory-card"><div className="observatory-title"><h2>节点与执行尝试</h2></div>
      <div className="history-nodes">{run.graph.nodes.map(step => {
        const state = run.nodes[step.id]
        const attempts = state?.attempts ?? []
        const current = attemptOf(state)
        const total = sumUsage(attempts.flatMap(attempt => attempt.usage))
        return <details className="report-node" key={step.id} ref={element => { if (element) rows.current.set(step.id, element); else rows.current.delete(step.id) }}><summary>
          <Glyph kind={step.kind} avatar={step.agent?.avatar} size="small"/><strong>{step.name}</strong><Badge status={state?.status ?? 'idle'}>{stateLabel(state)}</Badge>
          <small>{usageLabel(total)}</small><ChevronRight size={15}/>
        </summary><div className="report-node-body">
          {state?.reason && state.reason !== '节点进入执行队列' && state.status !== 'running' && <p className="muted">{state.reason}</p>}
          {(state?.status === 'failed' || state?.status === 'interrupted') && run.status !== 'rejected' && <button className="button button--small" onClick={() => onRetry(step.id)}>重试此步骤</button>}
          {!attempts.length && <PendingEvidence run={run} step={step} state={run.nodes[step.id]}/>}
          {attempts.toReversed().map(attempt => <details className="report-attempt" key={attempt.number} open={attempt === current}>
            <summary>尝试 {attempt.number} · {attempt.endedAt ? formatSpan(attempt.endedAt - attempt.startedAt) : timestamp(attempt.startedAt)} · {statuses[attempt.status]}</summary>
            {attempt.error && <p className="form-error">{attempt.error}</p>}
            <NodeEvidence key={focusUsage === step.id ? 'usage' : 'flow'} initialView={focusUsage === step.id ? 'usage' : 'flow'} run={run} step={step} attempt={attempt} events={events} onSkill={onSkill}/>
          </details>)}
        </div></details>
      })}</div>
    </section>
    </div>}
  </main>
}

function ReplyCopy({ text }: { text: string }) {
  const [notice, setNotice] = useState('')
  return <><blockquote className="op-bio">{text}</blockquote><div className="row-actions">
    <button className="button" onClick={() => { void navigator.clipboard.writeText(text).then(() => setNotice('已复制回复'), () => setNotice('可选择上方文字手动复制。')) }}>复制回复</button>
    <span role="status">{notice}</span>
  </div></>
}
