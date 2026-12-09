import { randomUUID } from 'node:crypto'
import type { Run, Schedule, Workflow } from '../shared/workbench.ts'
import { operationDate } from '../shared/operations.ts'
import { assignEditorialRun, editorialItems, editorialRunInput } from './operationProjects.ts'
import { isXhsOperation } from '../shared/xiaohongshu.ts'
import type { Engine } from './engine.ts'
import { deterministicScheduleJitterMs } from './policyGuard.ts'
import type { Store } from './store.ts'
import { AppError, type scheduleInput } from './validation.ts'

const minute = 60_000
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
type Pattern = Pick<Schedule, 'frequency' | 'weekday' | 'time' | 'timezone'>

export function nextTrigger(schedule: Pattern, after: number) {
  let formatter: Intl.DateTimeFormat
  try { formatter = new Intl.DateTimeFormat('en-US', { timeZone: schedule.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }) }
  catch { throw new AppError('无法识别这个时区。') }

  for (let timestamp = Math.floor(after / minute) * minute + minute; timestamp <= after + 8 * 24 * 60 * minute; timestamp += minute) {
    const local = formatter.formatToParts(timestamp)
    const hour = local.find(part => part.type === 'hour')?.value
    const min = local.find(part => part.type === 'minute')?.value
    const day = local.find(part => part.type === 'weekday')?.value
    if (`${hour}:${min}` === schedule.time && (schedule.frequency === 'daily' || weekdays[schedule.weekday] === day)) return timestamp
  }
  throw new AppError('找不到下一次触发时间。')
}

export function publishedVersion(store: Store, workflowId: string, version: number): Workflow {
  const value = store.get<Workflow>('versions', `${workflowId}/${version}`)
  if (!value) throw new AppError('找不到这个已发布版本。', 404)
  return value
}

export function nextScheduledAt(store: Store, workflowId: string, scheduleId: string, config: Pattern & { mode: Schedule['mode'] }, after: number) {
  const base = nextTrigger(config, after)
  const jitter = deterministicScheduleJitterMs(store, workflowId, scheduleId, base, config.mode)
  return base + jitter
}

export function createSchedule(store: Store, workflow: Workflow, config: ReturnType<typeof scheduleInput.parse>) {
  if (!workflow.published) throw new AppError('请先发布工作流。')
  const id = randomUUID()
  const schedule: Schedule = { id, workflowId: workflow.id, version: workflow.published, enabled: true, ...config, nextAt: nextScheduledAt(store, workflow.id, id, config, Date.now()) }
  store.transaction(() => { store.put('schedules', schedule.id, schedule); store.event() })
  return schedule
}

export function runSchedules(store: Store, engine: Engine, now = Date.now(), startup = false) {
  for (const candidate of store.list<Schedule>('schedules')) {
    if (!candidate.enabled || candidate.nextAt > now) continue
    store.transaction(() => {
      const schedule = store.get<Schedule>('schedules', candidate.id)!
      while (schedule.nextAt <= now) {
        const at = schedule.nextAt
        const version = store.get<Workflow>('versions', `${schedule.workflowId}/${schedule.version}`)
        const operation = isXhsOperation(schedule.workflowId) && schedule.input.pilot === true && schedule.mode === 'live'
        const item = operation ? editorialItems(store, schedule.workflowId).find(row => !row.runId && row.date <= operationDate(at)) : undefined
        const active = store.runsWith(['queued', 'running', 'approval']).some(id => {
          const run = store.get<Run>('runs', id)
          return run?.scheduleId === schedule.id || operation && run?.workflowId === schedule.workflowId && run.mode === schedule.mode && !run.isolatedNode
        })
        const missed = startup || now - at >= 90_000
        const reason = missed ? '跳过：服务停机或错过时点' : active ? '跳过：上一次运行尚未结束' : !version ? '跳过：找不到发布版本' : operation && !item ? '跳过：没有到期的排期选题' : ''
        if (reason) store.markSchedule(schedule.id, schedule.workflowId, at, reason)
        else if (version && store.markSchedule(schedule.id, schedule.workflowId, at, '已启动')) {
          const input = item ? { ...schedule.input, ...editorialRunInput(store, schedule.workflowId, item.topic, false, item.angle) } : schedule.input
          const run = engine.start(version, { input, version: schedule.version, mode: schedule.mode, scheduleId: schedule.id })
          if (item) assignEditorialRun(store, schedule.workflowId, item.id, run.id)
          store.recordScheduleRun(schedule.id, at, run.id)
        }
        schedule.nextAt = nextScheduledAt(store, schedule.workflowId, schedule.id, schedule, at)
      }
      store.put('schedules', schedule.id, schedule, now)
      store.event()
    })
  }
}
