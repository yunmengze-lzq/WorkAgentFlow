import type { PolicyAction, PolicyMode } from './policy.ts'

export type ValidatorId = 'gzh-html' | 'cn-ai-score' | 'social-deck' | 'trend-gate' | 'raw-evidence' | 'skill-protocol'

export interface NodeContract {
  id: string
  platform?: string
  executor?: 'llm' | 'tool' | 'hybrid'
  requiredSkillId?: string
  lockedSkill?: { id: string; minVersion?: number }
  validators: ValidatorId[]
  aiScoreThreshold?: number
  minSignal?: 'low' | 'medium' | 'high'
  trendEngine?: 'auto' | 'last30days-cn' | 'last30days'
  channels?: string[]
  thresholds?: {
    aiScoreMin?: number
    maxErrors?: number
    minSignal?: 'low' | 'medium' | 'high'
  }
  params?: Record<string, string | number | boolean>
  maxRetries?: number
  onExhausted?: 'block' | 'human_review'
  degradedTemplate?: string
}

export interface ValidatorViolation {
  rule: string
  level: 'error' | 'warning'
  message: string
  snippet?: string
  suggestion?: string
}

export interface ValidationOutcome {
  validator: ValidatorId
  passed: boolean
  exitCode: 0 | 1
  score?: number
  maxScore?: number
  errors: ValidatorViolation[]
  warnings: ValidatorViolation[]
  summary: string
}

export interface ExecutionReceipt {
  id: string
  runId: string
  nodeId: string
  attemptNumber: number
  platform: string
  skillId?: string
  skillVersion?: number
  invoked: boolean
  passed: boolean
  retryCount: number
  aiScore?: number
  degraded?: boolean
  policyMode?: PolicyMode
  policyAction?: PolicyAction
  validators: {
    name: string
    exitCode: 0 | 1
    passed: boolean
    summary: string
    score?: number
  }[]
  artifacts: string[]
  errors: string[]
  warnings: string[]
  createdAt: number
}

export interface TrendGateOutput {
  recommendation: 'do' | 'skip' | 'observe'
  signal_strength: 'high' | 'medium' | 'low'
  trend: 'rising' | 'flat' | 'declining'
  controversy_clusters: string[]
  top_questions: string[]
  source_coverage: Record<string, 'ok' | 'no-results' | 'partial' | 'skipped-unconfigured' | 'error'>
  engine: 'last30days-cn' | 'last30days' | 'builtin-fallback'
  degraded: boolean
  degraded_reason?: string
}

export type RawEvidencePlatform =
  | 'xiaohongshu'
  | 'bilibili'
  | 'wechat'
  | 'youtube'
  | 'reddit'
  | 'x'
  | 'v2ex'
  | 'xiaoyuzhou'
  | 'github'
  | 'hackernews'
  | 'douyin'
  | 'instagram'
  | 'tiktok'
  | 'facebook'
  | 'web'

export interface RawEvidenceItem {
  platform: RawEvidencePlatform
  title: string
  content_excerpt: string
  top_comments: string[]
  metrics?: Record<string, number>
  published_at?: string
  source_url: string
}

export interface GapReaderOutput {
  triggered: boolean
  trigger_reason: string
  channels_used: string[]
  degraded: boolean
  raw_evidence: RawEvidenceItem[]
}

export interface ObservabilityHealth {
  generatedAt: number
  totals: {
    receipts: number
    passedReceipts: number
    passRate: number
    totalRetries: number
    avgRetries: number
    degradedRuns: number
    haltedByTrendGate: number
  }
  platforms: {
    wechat: {
      totalLayouts: number
      zeroErrorCount: number
      zeroErrorRate: number
      avgRetries: number
    }
    xiaohongshu: {
      totalDecks: number
      zeroFailCount: number
      zeroFailRate: number
      failRuleDistribution: Record<string, number>
    }
    copyGate: {
      totalChecked: number
      passedCount: number
      passRate: number
      avgAiScore: number | null
    }
  }
  risk: {
    policyEventsTotal: number
    blockedAutoPublish: number
    downgradedDraftOrFill: number
    scraperIsolationOk: boolean
    recentPolicyEvents: {
      id: string
      projectId: string
      platform: string
      rule: string
      action: PolicyAction
      detail: string
      at: number
    }[]
  }
  memories: {
    projectId: string
    updatedAt: number
    entriesCount: number
    latestLesson?: string
  }[]
}
