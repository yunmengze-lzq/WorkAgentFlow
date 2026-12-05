import { attemptOf, phases, statuses, type Attempt, type NodeState, type Run, type RunEvent, type RunSummary, type Step, type Usage } from './workbench.ts'
import { addCost, type UsageCost } from './usageCost.ts'

export const metrics = ['total', 'input', 'output', 'cached', 'images'] as const
export type Metric = typeof metrics[number]
export interface UsageTotals {
  calls: number
  failed: number
  amounts: Record<Metric, number | null>
  missing: Record<Metric, number>
  cost: UsageCost
}

export function sumUsage(calls: Iterable<Usage>): UsageTotals {
  const totals: UsageTotals = {
    calls: 0, failed: 0,
    amounts: { total: null, input: null, output: null, cached: null, images: null },
    missing: { total: 0, input: 0, output: 0, cached: 0, images: 0 },
    cost: { currencies: {}, unknown: 0 },
  }
  addUsage(totals, calls)
  return totals
}

export function addUsage(totals: UsageTotals, calls: Iterable<Usage>) {
  for (const call of calls) {
    totals.calls++
    addCost(totals.cost, call)
    if (call.failed) totals.failed++
    for (const metric of metrics) {
      const value = call[metric]
      if (value == null) totals.missing[metric]++
      else totals.amounts[metric] = (totals.amounts[metric] ?? 0) + value
    }
  }
}

export function runCalls(run: Run): Usage[] {
  return [...(run.crew?.usage ?? []), ...Object.values(run.nodes).flatMap(node => node.attempts.flatMap(attempt => attempt.usage))]
}

export function stateLabel(state?: NodeState) {
  if (!state) return '待命'
  const attempt = attemptOf(state)
  if (state.status === 'running') return attempt?.phase ? phases[attempt.phase] : attempt?.activity || statuses.running
  if (state.status === 'idle' && state.reason === '等待重试') return '等待重试'
  if (state.status === 'skipped' && state.reason?.startsWith('上游执行失败')) return '上游阻塞'
  if (state.status === 'skipped' && state.reason === '用户拒绝审批') return '审批拒绝'
  if (state.status === 'success' && state.reason === '人工修改后通过') return '修改后通过'
  return statuses[state.status]
}

export function eventActor(run: Run, event: RunEvent) {
  const edge = run.graph.edges.find(item => item.id === event.edgeId)
  return run.graph.nodes.find(item => item.id === (edge?.from ?? event.nodeId))
}

export function attemptEvents(events: RunEvent[], step: Step, attempt: Attempt) {
  return events.filter(event => event.kind !== 'edge' && event.nodeId === step.id &&
    (event.attemptNumber ?? attemptOf(event.node)?.number) === attempt.number)
}

export interface HistoryRow extends RunSummary {
  usage: UsageTotals
}

export interface RunHistory {
  rows: HistoryRow[]
  count: number
  statuses: Partial<Record<Run['status'], number>>
  trend: { period: string; samples: number; live: number; usage: UsageTotals }[]
  usage: UsageTotals
  models: { provider: Usage['provider']; model: string; usage: UsageTotals }[]
}
