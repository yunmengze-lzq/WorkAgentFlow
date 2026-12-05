import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { operationDate, type EditorialItem, type OperationProfile } from '../shared/operations.ts'
import { defaultWorkflowAppearance } from '../shared/workflowAppearance.ts'
import { xhsOperationId, xhsOperationInput, xhsPilotTopic } from '../shared/xiaohongshu.ts'
import type { Data, Workflow } from '../shared/workbench.ts'
import type { Store } from './store.ts'
import { AppError } from './validation.ts'
import { saveXhsPlaybook, xhsPlaybook } from './xiaohongshu.ts'
import { connections } from './providers.ts'

export const projectProfileInput = z.object({
  topic: z.string().trim().min(2).max(100),
  audience: z.string().trim().max(160).default(''),
  goal: z.string().trim().max(240).default(''),
}).strict()

export const topicIdea = z.object({ topic: z.string().trim().min(2).max(100), angle: z.string().trim().max(400).default('') }).strict()
export const editorialInput = topicIdea.extend({ id: z.uuid().optional(), date: z.iso.date() }).strict()

export function projectProfile(store: Store, id: string): OperationProfile {
  return store.get<OperationProfile>('metadata', 'operation-profile/' + id) ?? {
    topic: store.get<string>('metadata', 'xhs-operation-topic') ?? xhsPilotTopic, audience: '', goal: '',
  }
}

export function editorialItems(store: Store, id: string) {
  return (store.get<EditorialItem[]>('metadata', 'operation-calendar/' + id) ?? []).sort((a, b) => a.date.localeCompare(b.date))
}

export function saveEditorial(store: Store, id: string, updates: z.infer<typeof editorialInput>[]) {
  return store.transaction(() => {
    const current = editorialItems(store, id)
    for (const item of updates) {
      const old = item.id ? current.find(row => row.id === item.id) : undefined
      if (item.id && !old) throw new AppError('这条排期已移除，请刷新。', 404)
      if (old?.runId) throw new AppError('这条排期已启动，可从笔记查看。', 409)
      const normalized = (topic: string) => topic.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu, '')
      if (current.some(row => row.id !== old?.id && normalized(row.topic) === normalized(item.topic))) {
        throw new AppError('排期里已有同名选题，请换个角度。', 409)
      }
      if (old) Object.assign(old, item)
      else current.push({ ...item, id: randomUUID() })
    }
    if (current.filter(item => !item.runId).length > 100) throw new AppError('请先完成或移除部分待做选题。', 422)
    store.put('metadata', 'operation-calendar/' + id, current)
    store.event()
    return editorialItems(store, id)
  })
}

export function copyOperationProject(store: Store, source: Workflow, name: string, topic: string) {
  const id = 'xhs-project-' + randomUUID()
  const profile = { ...projectProfile(store, source.id), topic }
  const flow: Workflow = { id, name, graph: source.graph, template: source.template, sample: source.sample,
    appearance: source.appearance ?? defaultWorkflowAppearance(xhsOperationId),
    description: '小红书内容排期、图文交付与评论互动', revision: 1, published: null, updatedAt: Date.now() }
  return store.transaction(() => {
    store.put('metadata', 'operation-profile/' + id, profile)
    saveXhsPlaybook(store, { ...xhsPlaybook(store, source.id).current, revision: 1 }, id)
    store.put('workflows', id, flow)
    store.event()
    return flow
  })
}

export function planningDates(date: string, count: number) {
  return Array.from({ length: count }, (_, index) => operationDate(Date.parse(date + 'T00:00:00+08:00') + index * 86_400_000))
}

export function editorialRunInput(store: Store, id: string, topic: string, sample: boolean, angle = ''): Data {
  const profile = projectProfile(store, id)
  const recent = store.workflowRuns([id], 40).filter(run => run.mode === 'live' && run.status === 'success' && !run.isolatedNode).slice(0, 12).map(run => run.name)
  const available = connections()
  const imageProvider = sample ? undefined : available.seedream ? 'seedream' : available.openai ? 'openai' : undefined
  return { ...xhsOperationInput(topic, sample), operationProjectId: id, ...(imageProvider && { imageProvider }), editorial: { ...profile, subject: topic, angle, recent } }
}

export function assignEditorialRun(store: Store, projectId: string, itemId: string, runId: string) {
  const items = editorialItems(store, projectId)
  const item = items.find(row => row.id === itemId)
  if (!item || item.runId) throw new AppError('这条排期已变更，请刷新。', 409)
  item.runId = runId
  store.put('metadata', 'operation-calendar/' + projectId, items)
}
