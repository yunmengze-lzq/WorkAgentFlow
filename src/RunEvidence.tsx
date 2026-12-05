import { Clock3 } from 'lucide-react'
import { providers, formatSpan, type Usage } from '../shared/workbench.ts'
import { metrics, sumUsage, type Metric, type UsageTotals } from '../shared/observability.ts'
import { pricingSources } from '../shared/usageCost.ts'

const number = new Intl.NumberFormat('zh-CN')
export const metricNames: Record<Metric, string> = { total: '总计', input: '输入', output: '输出', cached: '缓存', images: '图片' }
export function metricValue(usage: UsageTotals, metric: Metric) {
  const value = usage.amounts[metric]
  return value === null ? (usage.calls ? '未知' : '—') : number.format(value)
}

export function usageLabel(usage: UsageTotals) {
  if (!usage.calls) return '暂无模型用量'
  if (usage.amounts.total === null) return 'Token 未知'
  return `${metricValue(usage, 'total')} Token${usage.missing.total ? ' · 部分未知' : ''}`
}

export function costLabel(usage: UsageTotals) {
  if (!usage.calls) return '—'
  const parts = Object.entries(usage.cost?.currencies ?? {}).map(([currency, range]) => {
    const format = new Intl.NumberFormat('zh-CN', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 6 })
    const amount = (value: number) => value > 0 && value < .000001 ? '<' + format.format(.000001) : format.format(value)
    const lower = amount(range.min), upper = amount(range.max)
    return lower === upper ? lower : `${lower}–${upper}`
  })
  return parts.length ? parts.join(' + ') : '待估'
}

export function CostValue({ usage }: { usage: UsageTotals }) {
  const label = costLabel(usage)
  return <>{label}{!!usage.cost?.unknown && label !== '待估' && <small>{usage.cost.unknown} 次待估</small>}</>
}

export function CostSummary({ usage }: { usage: UsageTotals }) {
  return <section className="usage-cost" aria-label="费用估算">
    <div><span>预计模型费用</span><strong>{usage.calls ? costLabel(usage) : '无模型调用'}</strong>
      {!!usage.cost?.unknown && <small>{usage.cost.unknown} 次调用缺少适用单价或用量</small>}</div>
    <details className="data-details"><summary>估算口径</summary>
      <p>按 2026-12-04 核对的公开价重算已记录用量。人民币与美元分别显示。DeepSeek 用峰谷价给出区间，缓存用量缺失时包含两种计价边界。金额以供应商账单为准，工具附加费和账户优惠未纳入。</p>
      <p>{pricingSources.map(source => <a key={source.name} href={source.url} target="_blank" rel="noreferrer">{source.name} 定价</a>)}</p>
    </details>
  </section>
}

export function UsageBreakdown({ usage }: { usage: UsageTotals }) {
  return <dl className="usage-metrics">{metrics.map(metric => <div key={metric}>
    <dt>{metricNames[metric]}{metric === 'images' ? ' / 张' : ' Token'}</dt>
    <dd>{metricValue(usage, metric)}</dd>
    {usage.amounts[metric] !== null && usage.missing[metric] > 0 && <small>{usage.missing[metric]} 次未回传</small>}
  </div>)}</dl>
}

export function TokenBars({ rows }: { rows: { title: string; usage: UsageTotals; onOpen?: () => void }[] }) {
  const series = ['input', 'output'] as const
  const max = Math.max(1, ...rows.map(({ usage }) => Math.max(usage.amounts.total ?? 0,
    (usage.amounts.input ?? 0) + (usage.amounts.output ?? 0))))
  return <div className="token-bars">
    <div className="token-legend"><span data-token="input">输入</span><span data-token="output">输出</span><span data-token="total">仅回传总量</span></div>
    {rows.map(({ title, usage, onOpen }) => {
      const onlyTotal = usage.amounts.input == null && usage.amounts.output == null
      const parts = onlyTotal ? ['total' as const] : series
      const description = `${title}。输入 ${metricValue(usage, 'input')}，输出 ${metricValue(usage, 'output')}，总量 ${metricValue(usage, 'total')}。`
      const children = <><span>{title}</span><span className="token-track" aria-hidden="true">
        {parts.map(metric => <i key={metric} data-token={metric} style={{ width: ((usage.amounts[metric] ?? 0) / max * 100) + '%' }}/>)}
      </span><strong>{usageLabel(usage)}</strong></>
      return onOpen ? <button type="button" key={title} className="token-row" onClick={onOpen} aria-label={description}>{children}</button>
        : <div key={title} className="token-row" title={description}>{children}</div>
    })}
  </div>
}

export function CallTable({ calls }: { calls: Usage[] }) {
  if (!calls.length) return null
  return <div className="report-table-scroll" tabIndex={0} role="region" aria-label="模型调用明细">
    <table className="report-table"><thead><tr><th scope="col">调用 / 模型</th><th scope="col">耗时</th>
      {metrics.map(metric => <th key={metric} scope="col">{metricNames[metric]}{metric === 'images' ? '（张）' : ' Token'}</th>)}<th scope="col">预计费用</th></tr></thead>
      <tbody>{calls.map((call, index) => {
        const usage = sumUsage([call])
        return <tr key={index}><th scope="row">{index + 1}. {providers[call.provider]}<small>{call.model}{call.failed ? ' · 失败' : ''}</small></th>
          <td>{formatSpan(call.elapsed)}</td>{metrics.map(metric => <td key={metric}>{metricValue(usage, metric)}</td>)}<td><CostValue usage={usage}/></td></tr>
      })}</tbody>
    </table>
  </div>
}

export function ModelCalls({ calls }: { calls: Usage[] }) {
  if (!calls.length) return <p className="muted">暂无已记录的模型调用。</p>
  return <ol className="model-calls">{calls.map((call, index) => <li key={index}>
    <div><strong>{providers[call.provider]} · {call.model}</strong><span><Clock3 size={14}/>{formatSpan(call.elapsed)}</span></div>
    {call.failed && <p className="muted">请求失败 · 用量未知</p>}
    <p className="usage-note">预计费用 <CostValue usage={sumUsage([call])}/></p>
    <UsageBreakdown usage={sumUsage([call])}/>
  </li>)}</ol>
}

