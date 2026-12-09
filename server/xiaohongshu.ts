import { replyStyles, type ReplyStyle } from '../shared/operations.ts'
import { z } from 'zod'
import { xhsMethodSlots, xhsMetrics, xhsOperationId, xhsPlaybookDefault, xhsReplyId, xhsReviewId, type XhsFollowup, type XhsMethodSlot, type XhsPlaybook, type XhsWatch } from '../shared/xiaohongshu.ts'
import { agentDefaults, attemptOf, type Run, type Skill, type Workflow } from '../shared/workbench.ts'
import type { ResearchAsset } from '../shared/research.ts'
import { normalizeNiche, saveResearch, searchResearch } from './research.ts'
import { appendProjectMemory } from './receipts.ts'
import type { Store } from './store.ts'
import { AppError } from './validation.ts'
import { checkXhsNote, xhsNoteLink } from './xhsReceipt.ts'

const key = 'xiaohongshu-public-watch'
const interval = 12 * 3_600_000

const playbookKey = 'xhs-playbook'
const bookFor = (id: string) => id === xhsOperationId ? playbookKey : playbookKey + '/' + id
const slots = Object.keys(xhsMethodSlots) as XhsMethodSlot[]
export const xhsPlaybookInput = z.object({
  revision: z.number().int().positive(), content: z.string().trim().min(1).max(2200), reply: z.string().trim().min(1).max(2200),
  visual: z.string().trim().min(1).max(2200).default(xhsPlaybookDefault.visual),
  methods: z.object({ research: z.string().max(100), writing: z.string().max(100).default(xhsPlaybookDefault.methods.writing),
    design: z.string().max(100), reply: z.string().max(100), review: z.string().max(100) }),
})
const upgradePlaybook = (stored: XhsPlaybook) => ({ ...xhsPlaybookDefault, ...stored, methods: { ...xhsPlaybookDefault.methods, ...stored.methods } })

export function xhsPlaybook(store: Store, id = xhsOperationId) {
  const key = bookFor(id)
  const current = upgradePlaybook(store.get<XhsPlaybook>('metadata', key) ?? xhsPlaybookDefault)
  const revisions = (store.get<XhsPlaybook[]>('metadata', key + '/history') ?? [xhsPlaybookDefault]).map(upgradePlaybook)
  const skills = store.list<Skill>('skills', -1)
  const choices = Object.fromEntries(slots.map(slot => {
    const method = xhsMethodSlots[slot]
    const defaultIds: string[] = [method.skill, ...('alternate' in method ? [method.alternate] : [])]
    return [slot, skills.filter(skill => skill.kind !== 'guide' && (defaultIds.includes(skill.id) ||
      !skill.id.startsWith('xhs-method-') && !skill.id.startsWith('wechat-method-')))
      .map(({ id, version, name, description }) => ({ id, version, name, description }))]
  })) as Record<XhsMethodSlot, Pick<Skill, 'id' | 'version' | 'name' | 'description'>[]>
  return { current, revisions, choices }
}

export function saveXhsPlaybook(store: Store, value: XhsPlaybook, id = xhsOperationId) {
  const key = bookFor(id)
  return store.transaction(() => {
    const { current, revisions, choices } = xhsPlaybook(store, id)
    if (value.revision !== current.revision) throw new AppError('运营手册已有更新，请刷新再保存。', 409)
    for (const slot of slots) if (value.methods[slot] && !choices[slot].some(skill => skill.id === value.methods[slot])) {
      throw new AppError(`「${xhsMethodSlots[slot].title}」所选 Skill 不可用。`, 422)
    }
    const saved = { ...value, revision: current.revision + 1 }
    store.put('metadata', key, saved)
    store.put('metadata', key + '/history', [saved, ...revisions].slice(0, 20))
    store.event()
    return { current: saved, revisions: [saved, ...revisions].slice(0, 20), choices }
  })
}

export function xhsRuntimeWorkflow(store: Store, workflow: Workflow, id = xhsOperationId, replyStyle: ReplyStyle = 'account') {
  const key = bookFor(id)
  const playbook = upgradePlaybook(store.get<XhsPlaybook>('metadata', key) ?? xhsPlaybookDefault)
  const graph = { ...workflow.graph, nodes: workflow.graph.nodes.map(step => {
    if (!step.agent) return step
    const slot = slots.find(slot => xhsMethodSlots[slot].node === step.id)
    const skillId = slot && playbook.methods[slot]
    const selected = skillId ? step.agent.skills.find(skill => skill.id === skillId) ?? store.get<Skill>('skills', skillId) : undefined
    if (skillId && (!selected || selected.kind === 'guide')) throw new AppError('运营手册有一个 Skill 已不可用，请更换后重试。', 422)
    const style = step.id === 'ig-writer' ? playbook.content : step.id === 'ig-design' ? playbook.visual : step.id === 'xhs-draft' ? (replyStyles[replyStyle].prompt || playbook.reply) : undefined
    const visualMethods = step.id === 'ig-design' ? ['image-prompt-method', 'image-edit-method'].flatMap(id =>
      step.agent?.skills.find(skill => skill.id === id) ?? store.get<Skill>('skills', id) ?? []) : []
    const methods = [
      ...(selected ? [selected] : []),
      ...step.agent.skills.filter(skill => skill.id !== selected?.id),
      ...visualMethods.filter(skill => !step.agent?.skills.some(bound => bound.id === skill.id)),
    ]
    const instructions = step.agent.instructions === '完成一篇面向成年读者的原创科普笔记。' ?
      '按选题和账号口吻创作，决定采用教程、观点分享或娱乐故事。' : step.agent.instructions
    return { ...step, agent: { ...step.agent, skills: methods,
      instructions: style ? `${instructions}\n\n账号风格 v${playbook.revision}：${style}` : instructions } }
  }) }
  return { flow: { ...workflow, graph }, playbookRevision: playbook.revision }
}

export function xhsReviewWorkflow(): Workflow {
  return {
    id: xhsReviewId, name: '小红书 · 原帖复盘', description: '根据实际数据和发布时间提出下一篇可验证的内容假设。',
    revision: 1, published: null, updatedAt: Date.now(),
    graph: { nodes: [
      { id: 'xhs-review-input', kind: 'trigger', name: '读取原帖数据', description: '使用记录的真实数据和已发布笔记。', position: { x: 0, y: 0 } },
      { id: 'xhs-post-review', kind: 'agent', name: '复盘观察', description: '提出一个下一篇可以验证的改动。', position: { x: 260, y: 0 },
        agent: { ...agentDefaults(), instructions: '根据输入的已确认文案和数据快照写 2–3 条观察及一个下一篇可验证的改动。标明可用样本和数据缺口。回复中文。', maxOutput: 1000 } },
      { id: 'xhs-review-output', kind: 'output', name: '保存复盘建议', description: '保留建议供创作者采纳。', position: { x: 520, y: 0 } },
    ], edges: [
      { id: 'input-review', from: 'xhs-review-input', to: 'xhs-post-review' },
      { id: 'review-output', from: 'xhs-post-review', to: 'xhs-review-output' },
    ] },
  }
}

export function xhsAccountRuns(store: Store, id = xhsOperationId, limit = 20) {
  return store.workflowRuns([id], limit).filter(run => !run.isolatedNode).map(run => {
    const record = store.get<XhsFollowup>('xhs-followups', run.id)
    const approval = attemptOf(run.nodes['ig-approve'])
    const title = approval?.output?.posts ?? approval?.input.posts ?? attemptOf(run.nodes['ig-writer'])?.output?.posts
    return { id: run.id, name: Array.isArray(title) && typeof title[0]?.title === 'string' ? title[0].title : run.name,
      status: run.status, mode: run.mode, published: !!record, verification: record?.verification?.status, createdAt: run.createdAt, updatedAt: run.updatedAt,
      active: run.graph.nodes.filter(step => ['running', 'queued', 'approval'].includes(run.nodes[step.id]?.status)).map(step => step.name) }
  })
}

export function xhsRelatedRuns(store: Store, runId: string) {
  return store.workflowRuns([xhsReplyId, xhsReviewId], -1, runId).map(run => ({
    id: run.id, kind: run.workflowId === xhsReplyId ? 'reply' : 'review', status: run.status, mode: run.mode, updatedAt: run.updatedAt,
    text: attemptOf(run.nodes[run.workflowId === xhsReplyId ? 'xhs-ready' : 'xhs-review-output'])?.output?.text,
    ...(typeof run.input.commentId === 'string' && { commentId: run.input.commentId }),
  }))
}

export function readWatch(store: Store) { return store.get<XhsWatch>('metadata', key) }

function save(store: Store, watch: XhsWatch) {
  store.transaction(() => { store.put('metadata', key, watch); store.event() })
  return watch
}

export function configureWatch(store: Store, topic: string, enabled: boolean, now = Date.now()) {
  const previous = readWatch(store)
  const same = previous && normalizeNiche(previous.topic) === normalizeNiche(topic)
  return save(store, { ...(same ? previous : {}), topic, enabled, nextAt: enabled && same && previous.enabled ? previous.nextAt : now })
}

export function xhsMonitor(store: Store) {
  let checking: Promise<XhsWatch | undefined> | undefined
  const check = (manual = false, now = Date.now()) => {
    const current = readWatch(store)
    if (!current?.enabled) {
      if (manual) throw new AppError('请先设置领域并启用公开选题监听。', 422)
      return
    }
    if (checking) return manual ? checking : undefined
    if (!manual && current.nextAt > now) return
    const previous = current.assetId ? store.get<ResearchAsset>('research-assets', current.assetId) : undefined
    const attempt = { ...current, nextAt: now + interval }
    save(store, attempt)
    const stillCurrent = () => {
      const latest = readWatch(store)
      return latest?.enabled && latest.nextAt === attempt.nextAt && normalizeNiche(latest.topic) === normalizeNiche(attempt.topic)
    }
    checking = (async () => {
      try {
        const input = { platform: 'xiaohongshu', niche: current.topic, metric: 'likes' } as const
        const result = await searchResearch(input)
        if (!stillCurrent()) return readWatch(store)
        const asset = saveResearch(store, input, result.items, 'search', result.queries, result.background)
        const existing = new Set(previous ? previous.items.map(item => item.url) : [])
        return save(store, { ...attempt, checkedAt: Date.now(), previousId: current.assetId, assetId: asset.id,
          matched: asset.items.length, added: asset.items.filter(item => !existing.has(item.url)).length, ranked: asset.top.length, error: undefined })
      } catch (cause) {
        return stillCurrent() ? save(store, { ...attempt, checkedAt: Date.now(),
          error: cause instanceof AppError ? cause.message : '公开来源暂时无法检查。' }) : readWatch(store)
      } finally { checking = undefined }
    })()
    return checking
  }

  return { check, isChecking: () => !!checking, pending: () => checking }
}

export const xhsFollowupInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('publication'), url: z.string().trim().max(1600), publishedOn: z.iso.date() }),
  z.object({ action: z.literal('snapshot'), id: z.uuid(), url: z.string().max(1600), publishedOn: z.iso.date(),
    counts: z.partialRecord(z.enum(Object.keys(xhsMetrics) as [keyof typeof xhsMetrics, ...(keyof typeof xhsMetrics)[]]), z.number().int().min(0).max(1_000_000_000))
      .refine(counts => Object.keys(counts).length > 0, '请至少填写一项看到的数据。'),
    nextExperiment: z.string().trim().max(300).optional() }),
])

export async function saveXhsFollowup(store: Store, run: Run, value: z.infer<typeof xhsFollowupInput>) {
  const evidence = attemptOf(run.nodes['ig-start'])?.output
  const delivery = attemptOf(run.nodes['ig-package'])?.output?.delivery
  const approval = attemptOf(run.nodes['ig-approve'])
  if (run.status !== 'success' || run.isolatedNode || evidence?.targetPlatform !== 'xiaohongshu' || evidence.pilot !== true ||
    approval?.status !== 'success' || !delivery || typeof delivery !== 'object' || !('kind' in delivery) || delivery.kind !== 'manual') {
    throw new AppError('请先完成小红书单篇试发的稿件审批。', 409)
  }
  const at = Date.now()
  if (value.action === 'publication') {
    const link = xhsNoteLink(value.url)
    const url = link.canonical
    const today = new Date(at + 8 * 3_600_000).toISOString().slice(0, 10)
    if (value.publishedOn > today) throw new AppError('请选择今天或更早的实际发布日期。', 422)
    const before = store.get<XhsFollowup>('xhs-followups', run.id)
    const matches = (record?: XhsFollowup) => !!record && record.url === url && record.publishedOn === value.publishedOn
    if (before && matches(before) && (run.mode === 'sample' || before.verification?.status === 'matched')) return before
    if (!matches(before) && before?.snapshots.length) throw new AppError('这篇笔记已有复盘数据，原帖和发布日期已锁定。', 409)
    const posts = approval.output?.posts
    const title = Array.isArray(posts) && typeof posts[0]?.title === 'string' ? posts[0].title : ''
    const verification = run.mode === 'live' ? (await checkXhsNote(link, title)).status : undefined
    if (verification === 'mismatch') throw new AppError('公开原帖的标题与本次确认稿不同。请核对是否贴了这篇笔记的链接。', 422)
    return store.transaction(() => {
      const current = store.get<XhsFollowup>('xhs-followups', run.id)
      const same = current && matches(current)
      if (same && current.verification?.status === 'matched') return current
      if (!same && (current?.url !== before?.url || current?.publishedOn !== before?.publishedOn || current?.snapshots.length)) {
        throw new AppError('原帖记录已有更新，请核对后再保存。', 409)
      }
      const record: XhsFollowup = { url, publishedOn: value.publishedOn, snapshots: same ? current.snapshots : [],
        ...(verification ? { verification: { status: verification, at: Date.now() } } : {}) }
      store.put('xhs-followups', run.id, record, at)
      store.event({ runId: run.id, at, kind: 'activity', phase: 'delivery', message: verification === 'matched' ? '已核对小红书公开原帖标题' :
        run.mode === 'sample' ? '登记样例原帖' : '已记录小红书原帖，公开页面暂未核对' })
      return record
    })
  }
  return store.transaction(() => {
    const record = store.get<XhsFollowup>('xhs-followups', run.id)
    if (!record) throw new AppError('请先登记已经发布的笔记。', 409)
    if (value.url !== record.url || value.publishedOn !== record.publishedOn) throw new AppError('原帖记录已有更新，请核对后再保存。', 409)
    if (record.snapshots.some(item => item.id === value.id)) return record
    record.snapshots.push({ id: value.id, at, counts: value.counts, nextExperiment: value.nextExperiment || undefined })
    store.put('xhs-followups', run.id, record, at)
    store.event({ runId: run.id, at, kind: 'activity', phase: 'delivery', message: (run.mode === 'sample' ? '样例 · ' : '') + '已保存创作者填入的复盘数据' })
    if (value.nextExperiment?.trim()) {
      appendProjectMemory(store, run.workflowId, {
        runId: run.id,
        topic: String(run.input.niche ?? run.name),
        platform: 'xiaohongshu',
        lesson: value.nextExperiment.trim(),
      })
    }
    return record
  })
}
