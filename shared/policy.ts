export type PolicyMode = 'strict' | 'confirm'

export interface PolicySettings {
  mode: PolicyMode
  jitterMinutes: number
  commentIntervalSeconds: number
  isolateScraperAccount: boolean
  updatedAt?: number
}

export const defaultPolicySettings: PolicySettings = {
  mode: 'strict',
  jitterMinutes: 15,
  commentIntervalSeconds: 18,
  isolateScraperAccount: true,
}

export type PolicyAction = 'allowed' | 'blocked' | 'downgraded_fill_only' | 'downgraded_draft_only' | 'jitter_applied'

export interface PolicyEventRecord {
  id: string
  projectId: string
  runId?: string
  platform: string
  rule: 'draft_only' | 'fill_only' | 'no_auto_publish' | 'scraper_isolation' | 'schedule_jitter' | 'real_browser'
  mode: PolicyMode
  action: PolicyAction
  detail: string
  at: number
}
