import { useId } from 'react'
import { ChartNoAxesColumn, Clock3 } from 'lucide-react'
import { stateLabel, sumUsage, type RunHistory } from '../shared/observability.ts'
import { formatSpan, providers, type Run } from '../shared/workbench.ts'
import { CostValue, metricValue, usageLabel } from './RunEvidence.tsx'
import { Badge } from './visual.tsx'

export function TokenTrend({ trend }: { trend: RunHistory['trend'] }) {
  const id = useId()
  const number = new Intl.NumberFormat('zh-CN')
  if (!trend.some(point => point.usage.calls)) return <section className="observatory-card">
    <div className="observatory-title"><ChartNoAxesColumn size={18}/><h2>Token 消耗趋势</h2></div>
    <p className="muted">筛选范围内暂无模型调用。</p>
  </section>
  const max = Math.max(1, ...trend.map(({ usage: { amounts } }) => Math.max(amounts.total ?? 0, (amounts.input ?? 0) + (amounts.output ?? 0))))
  const spacing = Math.max(28, Math.floor(470 / Math.max(trend.length, 1)))
  const width = 76 + trend.length * spacing
  const baseline = 144
  const y = (tokens: number) => baseline - tokens / max * 116
  const points = trend.map(({ usage }, index) => ({
    x: 64 + spacing * (index + .5), total: usage.amounts.total ?? (usage.calls ? null : 0),
    input: usage.amounts.input ?? 0, output: usage.amounts.output ?? 0,
  }))
  return <section className="observatory-card">
    <div className="observatory-title"><ChartNoAxesColumn size={18}/><h2>Token 消耗趋势</h2><small>按启动日期 · 北京时间</small></div>
    <div className="token-legend"><span data-token="input">输入</span><span data-token="output">输出</span><span data-token="total">总 Token</span></div>
    <div className="trend-scroll token-trend-scroll" role="region" aria-label="Token 趋势图，可横向滚动" tabIndex={0}>
      <svg className="token-trend" viewBox={`0 0 ${width} 173`} style={{ minWidth: Math.min(width, 980) }} role="img" aria-labelledby={id}>
        <title id={id}>Token 消耗折线和输入输出堆叠柱状图，具体数值可在下方数据表查看</title>
        {[0, .5, 1].map(tick => <g key={tick}>
          <line x1={61} x2={width - 12} y1={y(max * tick)} y2={y(max * tick)} className="token-gridline"/>
          <text x={54} y={y(max * tick) + 4} textAnchor="end">{number.format(Math.round(max * tick))}</text>
        </g>)}
        {points.map((point, index) => {
          const period = trend[index].period
          const previous = points[index - 1]
          const barWidth = Math.min(22, spacing * .55)
          return <g key={period}>
            <title>{period} · {usageLabel(trend[index].usage)}</title>
            {point.input > 0 && <rect data-token="input" x={point.x - barWidth / 2} width={barWidth} y={y(point.input)} height={baseline - y(point.input)}/>}
            {point.output > 0 && <rect data-token="output" x={point.x - barWidth / 2} width={barWidth} y={y(point.input + point.output)} height={y(point.input) - y(point.input + point.output)}/>}
            {point.total !== null && previous?.total != null && <line className="token-total-line" x1={previous.x} y1={y(previous.total)} x2={point.x} y2={y(point.total)}/>}
            {point.total !== null && <circle className="token-total-dot" cx={point.x} cy={y(point.total)} r={3}/>}
            {(index === 0 || index === trend.length - 1 || index % Math.max(1, Math.ceil(55 / spacing)) === 0) &&
              <text x={point.x} y={165} textAnchor="middle">{period.length === 10 ? period.slice(5) : period}</text>}
          </g>
        })}
      </svg>
    </div>
    <p className="usage-note">用量由供应商回传。缺失的总量在折线中留空，部分回传时显示已知用量。</p>
    <details className="data-details"><summary>查看逐期 Token 数据</summary>
      <div className="report-table-scroll"><table className="report-table"><thead><tr><th scope="col">日期</th><th scope="col">总 Token</th><th scope="col">输入</th><th scope="col">输出</th><th scope="col">缓存</th></tr></thead>
        <tbody>{trend.map(({ period, usage }) => <tr key={period}><th scope="row">{period}</th>
          {(['total', 'input', 'output', 'cached'] as const).map(key => <td key={key}>{metricValue(usage, key)}{usage.amounts[key] !== null && usage.missing[key] > 0 && <small>{usage.missing[key]} 次未知</small>}</td>)}
        </tr>)}</tbody>
      </table></div>
    </details>
  </section>
}

export function ModelUsageTable({ models }: { models: RunHistory['models'] }) {
  return <div className="report-table-scroll" tabIndex={0} role="region" aria-label="按模型统计">
    <table className="report-table report-table--models">
      <thead><tr><th scope="col">供应商与模型</th><th scope="col">调用</th><th scope="col">总 Token</th><th scope="col">输入</th><th scope="col">输出</th><th scope="col">缓存</th><th scope="col">图片</th><th scope="col">预计费用</th></tr></thead>
      <tbody>{models.map(({ provider, model, usage }) => <tr key={JSON.stringify([provider, model])}><th scope="row">{providers[provider]}<small>{model}</small></th>
        <td>{usage.calls}{usage.failed > 0 && <small>{usage.failed} 次失败</small>}</td>
        <td>{metricValue(usage, 'total')}{usage.amounts.total !== null && usage.missing.total > 0 && <small>{usage.missing.total} 次未回传</small>}</td>
        {(['input', 'output', 'cached', 'images'] as const).map(metric => <td key={metric}>{metricValue(usage, metric)}{usage.amounts[metric] !== null && usage.missing[metric] > 0 && <small>{usage.missing[metric]} 次未回传</small>}</td>)}<td><CostValue usage={usage}/></td></tr>)}</tbody>
    </table>
  </div>
}

export function ExecutionChart({ run, updatedAt, onNode }: { run: Run; updatedAt: number; onNode: (id: string) => void }) {
  const span = Math.max(1, updatedAt - run.createdAt)
  return <section className="observatory-card execution-chart" id="execution-chart" tabIndex={-1}>
    <div className="observatory-title"><Clock3 size={18}/><h2>执行时序</h2><small>相对启动时间 · 点击节点查看数据</small></div>
    <div className="execution-axis"><span>启动</span><span>{formatSpan(span / 2)}</span><span>{formatSpan(span)}</span></div>
    {run.graph.nodes.map(step => {
      const state = run.nodes[step.id]
      return <button key={step.id} className="execution-row" onClick={() => onNode(step.id)}>
        <strong title={step.name}>{step.name}</strong>
        <span className="execution-track" aria-hidden="true">{state.attempts.map(attempt =>
          <i key={attempt.number} data-state={attempt.status} style={{
            insetInlineStart: `${Math.max(0, (attempt.startedAt - run.createdAt) / span * 100)}%`,
            width: `${Math.max(0, ((attempt.endedAt ?? updatedAt) - attempt.startedAt) / span * 100)}%`,
          }}/>)}</span>
        <Badge status={state.status}>{stateLabel(state)}</Badge>
        <small>{usageLabel(sumUsage(state.attempts.flatMap(attempt => attempt.usage)))}</small>
      </button>
    })}
  </section>
}
