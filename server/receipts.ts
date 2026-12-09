import { randomUUID } from 'node:crypto'
import type { ExecutionReceipt, ObservabilityHealth, ValidationOutcome } from '../shared/contracts.ts'
import type { PolicyAction, PolicyMode } from '../shared/policy.ts'
import type { Store } from './store.ts'

export interface ProjectMemoryEntry {
  id: string
  runId: string
  topic: string
  platform: string
  visualTheme?: string
  aiScore?: number
  lesson: string
  recordedAt: number
}

export interface ProjectMemoryArchive {
  projectId: string
  updatedAt: number
  entries: ProjectMemoryEntry[]
}

const memoryKey = (projectId: string) => `project-memory/${projectId}`

export function readProjectMemory(store: Store, projectId: string): ProjectMemoryArchive {
  return store.get<ProjectMemoryArchive>('metadata', memoryKey(projectId)) ?? {
    projectId,
    updatedAt: 0,
    entries: [],
  }
}

export function appendProjectMemory(
  store: Store,
  projectId: string,
  entry: Omit<ProjectMemoryEntry, 'id' | 'recordedAt'>,
): ProjectMemoryArchive {
  const cleanLesson = entry.lesson.trim().slice(0, 450)
  if (!cleanLesson) return readProjectMemory(store, projectId)
  const now = Date.now()
  return store.transaction(() => {
    const archive = readProjectMemory(store, projectId)
    if (archive.entries.some(existing => existing.runId === entry.runId && existing.lesson === cleanLesson)) {
      return archive
    }
    const next: ProjectMemoryArchive = {
      projectId,
      updatedAt: now,
      entries: [
        { ...entry, lesson: cleanLesson, id: randomUUID(), recordedAt: now },
        ...archive.entries,
      ].slice(0, 20),
    }
    store.put('metadata', memoryKey(projectId), next, now)
    store.event({
      runId: entry.runId,
      at: now,
      kind: 'activity',
      phase: 'delivery',
      message: '已将复盘验证结论回写项目画像记忆，下一轮创作自动注入。',
      output: { memoryUpdated: { projectId, lesson: cleanLesson } },
    })
    return next
  })
}

export function formatMemoryPromptContext(store: Store, projectId?: string): string | undefined {
  if (!projectId) return undefined
  const archive = readProjectMemory(store, projectId)
  if (!archive.entries.length) return undefined
  const recent = archive.entries.slice(0, 5)
  return '账号历史复盘进化记忆（来自真实发布与数据反馈，本轮创作优先吸收）：\n' +
    recent.map((item, idx) => `${idx + 1}. [${item.topic}] ${item.lesson}`).join('\n')
}

export function buildExecutionReceipt(params: {
  runId: string
  nodeId: string
  attemptNumber: number
  platform: string
  skillId?: string
  skillVersion?: number
  invoked?: boolean
  retryCount?: number
  degraded?: boolean
  policyMode?: PolicyMode
  policyAction?: PolicyAction
  outcomes: ValidationOutcome[]
  artifacts?: string[]
  extraWarnings?: string[]
}): ExecutionReceipt {
  const outcomes = params.outcomes
  const passed = outcomes.every(item => item.passed)
  const aiScoreOutcome = outcomes.find(item => item.validator === 'cn-ai-score' && typeof item.score === 'number')
  return {
    id: `${params.runId}:${params.nodeId}:${params.attemptNumber}`,
    runId: params.runId,
    nodeId: params.nodeId,
    attemptNumber: params.attemptNumber,
    platform: params.platform,
    skillId: params.skillId,
    skillVersion: params.skillVersion,
    invoked: params.invoked ?? true,
    passed,
    retryCount: params.retryCount ?? 0,
    aiScore: aiScoreOutcome?.score,
    degraded: params.degraded,
    policyMode: params.policyMode,
    policyAction: params.policyAction,
    validators: outcomes.map(item => ({
      name: item.validator,
      exitCode: item.exitCode,
      passed: item.passed,
      summary: item.summary,
      ...(typeof item.score === 'number' && { score: item.score }),
    })),
    artifacts: params.artifacts ?? [],
    errors: outcomes.flatMap(item => item.errors.map(err => `[${item.validator}:${err.rule}] ${err.message}`)),
    warnings: [
      ...outcomes.flatMap(item => item.warnings.map(warn => `[${item.validator}:${warn.rule}] ${warn.message}`)),
      ...(params.extraWarnings ?? []),
    ],
    createdAt: Date.now(),
  }
}

export function computeObservabilityHealth(store: Store, scraperIsolationOk = true): ObservabilityHealth {
  const receipts = store.listReceipts(1000)
  const policyEvents = store.listPolicyEvents(100)
  const passedReceipts = receipts.filter(r => r.passed).length
  const totalRetries = receipts.reduce((sum, r) => sum + (r.retryCount || 0), 0)

  const wechatLayouts = receipts.filter(r => r.validators.some(v => v.name === 'gzh-html'))
  const wechatZeroError = wechatLayouts.filter(r => r.validators.find(v => v.name === 'gzh-html')?.passed).length
  const wechatRetries = wechatLayouts.reduce((sum, r) => sum + (r.retryCount || 0), 0)

  const xhsDecks = receipts.filter(r => r.validators.some(v => v.name === 'social-deck'))
  const xhsZeroFail = xhsDecks.filter(r => r.validators.find(v => v.name === 'social-deck')?.passed).length
  const failRuleDistribution: Record<string, number> = {}
  for (const r of xhsDecks) {
    for (const err of r.errors) {
      const rule = /^\[social-deck:([^\]]+)\]/.exec(err)?.[1]
      if (rule) failRuleDistribution[rule] = (failRuleDistribution[rule] ?? 0) + 1
    }
  }

  const copyReceipts = receipts.filter(r => r.validators.some(v => v.name === 'cn-ai-score'))
  const copyPassed = copyReceipts.filter(r => r.validators.find(v => v.name === 'cn-ai-score')?.passed).length
  const scores = copyReceipts.flatMap(r => typeof r.aiScore === 'number' ? [r.aiScore] : [])
  const avgAiScore = scores.length ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)) : null

  const workflows = store.list<{ id: string }>('workflows', 120)
  const memories = workflows
    .map(flow => readProjectMemory(store, flow.id))
    .filter(m => m.entries.length > 0)
    .map(m => ({
      projectId: m.projectId,
      updatedAt: m.updatedAt,
      entriesCount: m.entries.length,
      latestLesson: m.entries[0]?.lesson,
    }))

  return {
    generatedAt: Date.now(),
    totals: {
      receipts: receipts.length,
      passedReceipts,
      passRate: receipts.length ? Number(((passedReceipts / receipts.length) * 100).toFixed(1)) : 100,
      totalRetries,
      avgRetries: receipts.length ? Number((totalRetries / receipts.length).toFixed(2)) : 0,
      degradedRuns: store.countDegradedRuns(),
      haltedByTrendGate: store.countRunsByStatus('halted'),
    },
    platforms: {
      wechat: {
        totalLayouts: wechatLayouts.length,
        zeroErrorCount: wechatZeroError,
        zeroErrorRate: wechatLayouts.length ? Number(((wechatZeroError / wechatLayouts.length) * 100).toFixed(1)) : 100,
        avgRetries: wechatLayouts.length ? Number((wechatRetries / wechatLayouts.length).toFixed(2)) : 0,
      },
      xiaohongshu: {
        totalDecks: xhsDecks.length,
        zeroFailCount: xhsZeroFail,
        zeroFailRate: xhsDecks.length ? Number(((xhsZeroFail / xhsDecks.length) * 100).toFixed(1)) : 100,
        failRuleDistribution,
      },
      copyGate: {
        totalChecked: copyReceipts.length,
        passedCount: copyPassed,
        passRate: copyReceipts.length ? Number(((copyPassed / copyReceipts.length) * 100).toFixed(1)) : 100,
        avgAiScore,
      },
    },
    risk: {
      policyEventsTotal: policyEvents.length,
      blockedAutoPublish: policyEvents.filter(e => e.action === 'blocked').length,
      downgradedDraftOrFill: policyEvents.filter(e => e.action === 'downgraded_draft_only' || e.action === 'downgraded_fill_only').length,
      scraperIsolationOk,
      recentPolicyEvents: policyEvents.slice(0, 15).map(({ id, projectId, platform, rule, action, detail, at }) => ({
        id, projectId, platform, rule, action, detail, at,
      })),
    },
    memories,
  }
}
