import { z } from 'zod'
import type { ValidationOutcome, ValidatorViolation } from '../../shared/contracts.ts'

export const trendGateSchema = z.object({
  recommendation: z.enum(['do', 'skip', 'observe']),
  signal_strength: z.enum(['high', 'medium', 'low']),
  trend: z.enum(['rising', 'flat', 'declining']),
  controversy_clusters: z.array(z.string().min(1).max(240)).max(10),
  top_questions: z.array(z.string().min(1).max(240)).max(8).default([]),
  source_coverage: z.record(z.string(), z.enum(['ok', 'no-results', 'partial', 'skipped-unconfigured', 'error'])),
  engine: z.enum(['last30days-cn', 'last30days', 'builtin-fallback']),
  degraded: z.boolean(),
  degraded_reason: z.string().max(300).optional(),
})

export const rawEvidenceItemSchema = z.object({
  platform: z.enum([
    'xiaohongshu', 'bilibili', 'wechat', 'youtube', 'reddit', 'x',
    'v2ex', 'xiaoyuzhou', 'github', 'hackernews', 'douyin', 'instagram', 'tiktok', 'facebook', 'web',
  ]),
  title: z.string().max(240),
  content_excerpt: z.string().max(3000),
  top_comments: z.array(z.string().max(350)).max(10).default([]),
  metrics: z.record(z.string(), z.number().nonnegative()).optional(),
  published_at: z.string().max(50).optional(),
  source_url: z.url({ protocol: /^https$/ }),
})

export const gapReaderSchema = z.object({
  triggered: z.boolean(),
  trigger_reason: z.string().max(260),
  channels_used: z.array(z.string().max(60)).max(12),
  degraded: z.boolean(),
  raw_evidence: z.array(rawEvidenceItemSchema).max(20),
})

export function validateTrendGateOutput(candidate: unknown): ValidationOutcome {
  const parsed = trendGateSchema.safeParse(candidate)
  if (!parsed.success) {
    const errors: ValidatorViolation[] = parsed.error.issues.map(issue => ({
      rule: 'trend-gate-schema',
      level: 'error',
      message: `trend_gate 字段 ${issue.path.join('.') || 'root'} 不符合契约：${issue.message}`,
    }))
    return {
      validator: 'trend-gate',
      passed: false,
      exitCode: 1,
      errors,
      warnings: [],
      summary: `趋势闸门输出契约校验失败（${errors.length} 项字段违规）`,
    }
  }
  const warnings: ValidatorViolation[] = []
  if (parsed.data.degraded) {
    warnings.push({
      rule: 'trend-gate-degraded',
      level: 'warning',
      message: parsed.data.degraded_reason ?? '本次未连接外部近30天趋势引擎，已使用内置检索降级并强制附加降级标记。',
    })
  }
  return {
    validator: 'trend-gate',
    passed: true,
    exitCode: 0,
    errors: [],
    warnings,
    summary: `趋势闸门契约通过（引擎: ${parsed.data.engine}, 建议: ${parsed.data.recommendation}, 强度: ${parsed.data.signal_strength}${parsed.data.degraded ? ', 已标记降级' : ''}）`,
  }
}

export function validateRawEvidenceOutput(candidate: unknown): ValidationOutcome {
  const parsed = gapReaderSchema.safeParse(candidate)
  if (!parsed.success) {
    const errors: ValidatorViolation[] = parsed.error.issues.map(issue => ({
      rule: 'raw-evidence-schema',
      level: 'error',
      message: `raw_evidence 字段 ${issue.path.join('.') || 'root'} 不符合契约：${issue.message}`,
    }))
    return {
      validator: 'raw-evidence',
      passed: false,
      exitCode: 1,
      errors,
      warnings: [],
      summary: `缺口深读输出契约校验失败（${errors.length} 项字段违规）`,
    }
  }
  return {
    validator: 'raw-evidence',
    passed: true,
    exitCode: 0,
    errors: [],
    warnings: parsed.data.degraded
      ? [{ rule: 'raw-evidence-degraded', level: 'warning', message: 'Agent-Reach 外部渠道未启用，使用公开深度检索兜底。' }]
      : [],
    summary: `缺口深读契约通过（共 ${parsed.data.raw_evidence.length} 条一手结构化语料，渠道: ${parsed.data.channels_used.join('、') || '无'}）`,
  }
}
