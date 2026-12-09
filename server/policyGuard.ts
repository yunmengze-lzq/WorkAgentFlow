import { createHash, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { z } from 'zod'
import { defaultPolicySettings, type PolicyAction, type PolicyEventRecord, type PolicyMode, type PolicySettings } from '../shared/policy.ts'
import { attemptOf, type Run } from '../shared/workbench.ts'
import type { Store } from './store.ts'
import { AppError } from './validation.ts'

export const policySettingsInput = z.object({
  mode: z.enum(['strict', 'confirm']),
  jitterMinutes: z.number().int().min(0).max(60).default(15),
  commentIntervalSeconds: z.number().int().min(0).max(120).default(18),
  isolateScraperAccount: z.boolean().default(true),
})

const globalPolicyKey = 'policy-guard/global'
const projectPolicyKey = (projectId: string) => `policy-guard/project/${projectId}`

export function readPolicy(store: Store, projectId?: string): PolicySettings {
  const globalConfig = store.get<PolicySettings>('metadata', globalPolicyKey) ?? defaultPolicySettings
  if (!projectId || projectId === 'global') return { ...defaultPolicySettings, ...globalConfig }
  const projectConfig = store.get<PolicySettings>('metadata', projectPolicyKey(projectId))
  return { ...defaultPolicySettings, ...globalConfig, ...(projectConfig ?? {}) }
}

export function savePolicy(store: Store, projectId: string, input: z.infer<typeof policySettingsInput>): PolicySettings {
  const saved: PolicySettings = { ...input, updatedAt: Date.now() }
  const key = !projectId || projectId === 'global' ? globalPolicyKey : projectPolicyKey(projectId)
  store.transaction(() => {
    store.put('metadata', key, saved, saved.updatedAt)
    store.event()
  })
  return readPolicy(store, projectId)
}

export function logPolicyDecision(
  store: Store,
  params: {
    projectId: string
    runId?: string
    platform: string
    rule: PolicyEventRecord['rule']
    mode: PolicyMode
    action: PolicyAction
    detail: string
  },
): PolicyEventRecord {
  const record: PolicyEventRecord = {
    id: randomUUID(),
    projectId: params.projectId,
    runId: params.runId,
    platform: params.platform,
    rule: params.rule,
    mode: params.mode,
    action: params.action,
    detail: params.detail,
    at: Date.now(),
  }
  store.transaction(() => {
    store.recordPolicyEvent(record)
    if (params.runId) {
      store.event({
        runId: params.runId,
        at: record.at,
        kind: 'activity',
        phase: 'delivery',
        message: `[PolicyGuard · ${params.mode === 'strict' ? '严格红线' : '人工确认'}] ${params.detail}`,
        output: { policyGuard: record },
      })
    }
  })
  return record
}

export function enforceWechatApiPublish(store: Store, run: Run): void {
  const policy = readPolicy(store, run.workflowId)
  const approved = attemptOf(run.nodes['wechat-review'])?.status === 'success' || attemptOf(run.nodes['ig-approve'])?.status === 'success'
  if (!approved) {
    logPolicyDecision(store, {
      projectId: run.workflowId,
      runId: run.id,
      platform: 'wechat',
      rule: 'draft_only',
      mode: policy.mode,
      action: 'blocked',
      detail: '缺少人工审批通过回执，已拦截公众号发布请求。',
    })
    throw new AppError('发布前必须完成人工审批确认。', 403)
  }
  if (policy.mode === 'strict') {
    logPolicyDecision(store, {
      projectId: run.workflowId,
      runId: run.id,
      platform: 'wechat',
      rule: 'draft_only',
      mode: 'strict',
      action: 'blocked',
      detail: '当前处于严格安全红线（只存草稿模式），已拦截公众号开发接口直接群发/发布。请仅保存草稿后由真人在公众号后台确认群发，或在安全策略中切换为人工确认提交模式。',
    })
    throw new AppError('严格安全策略仅允许保存公众号草稿，禁止接口自动发布。请在公众号后台草稿箱人工确认发表，或切换项目安全策略级别。', 403)
  }
  logPolicyDecision(store, {
    projectId: run.workflowId,
    runId: run.id,
    platform: 'wechat',
    rule: 'draft_only',
    mode: 'confirm',
    action: 'allowed',
    detail: '已核对人工审批回执，按人工确认模式允许提交公众号发布接口。',
  })
}

export function resolveWechatBrowserPolicy(
  store: Store,
  run: Run,
  options: { fromDraft?: boolean; saveFirst?: boolean; onlyDraft?: boolean },
): { fromDraft?: boolean; saveFirst?: boolean; onlyDraft: boolean } {
  const policy = readPolicy(store, run.workflowId)
  if (policy.mode === 'strict' && !options.onlyDraft) {
    logPolicyDecision(store, {
      projectId: run.workflowId,
      runId: run.id,
      platform: 'wechat',
      rule: 'draft_only',
      mode: 'strict',
      action: 'downgraded_draft_only',
      detail: '严格安全红线生效：公众号网页操作已收敛为「仅录入并保存草稿」，不自动点击发表按钮。',
    })
    return { ...options, saveFirst: true, onlyDraft: true }
  }
  return { ...options, onlyDraft: Boolean(options.onlyDraft) }
}

export function enforceXhsAutoPublishToggle(store: Store, projectId: string, enabled: boolean): void {
  if (!enabled) return
  const policy = readPolicy(store, projectId)
  if (policy.mode === 'strict') {
    logPolicyDecision(store, {
      projectId,
      platform: 'xiaohongshu',
      rule: 'no_auto_publish',
      mode: 'strict',
      action: 'blocked',
      detail: '严格安全红线已拦截开启「审核后后台自动无人发布」。',
    })
    throw new AppError('严格安全策略禁止启用小红书后台自动无人发布。请使用真实浏览器填充后由人工点击发布，或先在安全策略中切换级别。', 403)
  }
}

export function isXhsAutoPublishAllowed(store: Store, projectId: string): boolean {
  return readPolicy(store, projectId).mode !== 'strict'
}

export function resolveXhsBrowserPublishPolicy(
  store: Store,
  run: Run,
  projectId: string,
  requestedCheckOnly: boolean,
): { fillOnly: boolean; policyMode: PolicyMode } {
  const policy = readPolicy(store, projectId)
  if (policy.mode === 'strict' && !requestedCheckOnly) {
    logPolicyDecision(store, {
      projectId,
      runId: run.id,
      platform: 'xiaohongshu',
      rule: 'fill_only',
      mode: 'strict',
      action: 'downgraded_fill_only',
      detail: '严格安全红线生效：小红书网页执行器已锁定为 fill_only（上传图卡并填入审核文案后立即停止并断开控制，保留窗口由真人点击发布）。',
    })
    return { fillOnly: true, policyMode: 'strict' }
  }
  return { fillOnly: requestedCheckOnly, policyMode: policy.mode }
}

export function deterministicScheduleJitterMs(
  store: Store,
  projectId: string,
  scheduleKey: string,
  baseTimestamp: number,
  mode: 'sample' | 'live',
): number {
  if (mode === 'sample') return 0
  const policy = readPolicy(store, projectId)
  if (policy.jitterMinutes <= 0) return 0
  const digest = createHash('sha256').update(`${scheduleKey}:${baseTimestamp}`).digest()
  const maxSeconds = policy.jitterMinutes * 60
  const offsetSeconds = 15 + (digest.readUInt32BE(0) % Math.max(16, maxSeconds - 14))
  return offsetSeconds * 1000
}

export function verifyScraperIsolation(
  creatorDirs: string[],
  scraperPaths: string[],
): { ok: boolean; detail: string } {
  const normalizedCreators = creatorDirs.filter(Boolean).map(dir => resolve(dir))
  for (const candidate of scraperPaths.filter(Boolean)) {
    const target = resolve(candidate)
    const conflict = normalizedCreators.find(creator => target === creator || target.startsWith(creator + '/') || creator.startsWith(target + '/'))
    if (conflict) {
      return {
        ok: false,
        detail: `检测到研究采集路径 (${target}) 与创作者发布浏览器目录 (${conflict}) 重叠，存在串号限流风险！`,
      }
    }
  }
  return {
    ok: true,
    detail: '采集工具配置目录与工作台创作者发布浏览器会话物理隔离。',
  }
}
