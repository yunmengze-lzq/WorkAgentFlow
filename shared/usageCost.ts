import type { Usage } from './workbench.ts'

type Currency = 'CNY' | 'USD'
type Range = { min: number; max: number }
export type UsageCost = { currencies: Partial<Record<Currency, Range>>; unknown: number }

export const pricingSources = [
  { name: 'DeepSeek', url: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/' },
  { name: 'OpenAI', url: 'https://developers.openai.com/api/docs/pricing' },
  { name: '火山方舟', url: 'https://console.volcengine.com/ark/region%3Acn-beijing/docs/model-pricing' },
]

// Standard public rates reviewed on 2026-12-04. Token rates are per million.
const deepseek: Record<string, readonly [number, number, number]> = {
  'deepseek-flash': [1, .02, 4], 'deepseek-v4-pro': [4.5, .15, 13.5],
}
const openai: Record<string, readonly [number, number, number]> = {
  'gpt-5-mini': [.25, .025, 2], 'gpt-5-nano': [.05, .005, .4], 'gpt-4.1-mini': [.4, .1, 1.6],
}
const seedream: Record<string, number> = {
  'doubao-seedream-5-0-flash': .12, 'doubao-seedream-5-0-lite': .22,
  'doubao-seedream-4-5': .25, 'doubao-seedream-4-0': .20,
}

export function estimateCall(call: Usage): { currency: Currency } & Range | undefined {
  if (call.failed) return
  if (call.provider === 'seedream') {
    const rate = Object.hasOwn(seedream, call.model) ? seedream[call.model] : undefined
    if (rate == null || call.images == null) return
    return { currency: 'CNY', min: rate * call.images, max: rate * call.images }
  }
  const { input: inputTokens, output: outputTokens } = call
  if (inputTokens == null || outputTokens == null) return
  if (call.provider === 'openai' && ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'].includes(call.model) && call.images != null) {
    // The workbench calls the direct Images API with a text prompt and no reference image.
    const cost = (inputTokens * 5 + outputTokens * 30) / 1_000_000
    return { currency: 'USD', min: cost, max: cost }
  }
  if (call.images != null) return
  const isDeepSeek = call.provider === 'deepseek'
  const model = isDeepSeek && ['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'].includes(call.model) ?
    'deepseek-flash' : call.model.replace(/-\d{4}-\d{2}-\d{2}$/, '')
  const rates = isDeepSeek ? deepseek : openai
  if (!Object.hasOwn(rates, model)) return
  const [input, cached, output] = rates[model]
  const reported = call.cached == null ? undefined : Math.min(inputTokens, call.cached)
  const cost = (hits: number) => ((inputTokens - hits) * input + hits * cached + outputTokens * output) / 1_000_000
  return { currency: isDeepSeek ? 'CNY' : 'USD', min: cost(reported ?? inputTokens), max: cost(reported ?? 0) * (isDeepSeek ? 2 : 1) }
}

export function addCost(total: UsageCost, call: Usage) {
  const estimate = estimateCall(call)
  if (!estimate) { total.unknown++; return }
  const current = total.currencies[estimate.currency] ?? { min: 0, max: 0 }
  total.currencies[estimate.currency] = { min: current.min + estimate.min, max: current.max + estimate.max }
}
