import type { ResearchItem } from './research.ts'

export function rankEvidence(items: ResearchItem[]) {
  const unique = new Map<string, ResearchItem>()
  for (const item of items) {
    const existing = unique.get(item.url)
    if (!existing || existing.count === undefined && item.count !== undefined) unique.set(item.url, item)
  }
  const recorded = [...unique.values()]
  const measured = recorded.filter(item => Number.isSafeInteger(item.count) && item.count! >= 0 && !!item.proof?.trim())
  const top = measured.sort((a, b) => b.count! - a.count! || (a.url < b.url ? -1 : 1)).slice(0, 10)
  return { items: recorded, top, candidates: recorded.filter(item => !measured.includes(item)), measured: measured.length }
}
