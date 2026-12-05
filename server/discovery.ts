import type { Store } from './store.ts'
import { previewSkill } from './assets.ts'
import type { Skill } from '../shared/workbench.ts'
import { AppError } from './validation.ts'
import { assessSkill } from '../shared/skillQuality.ts'

export interface Recommendation {
  repository: string
  stars: number
  pushed: string
  skill: Skill
}
export interface Discovery {
  items: Recommendation[]
  checkedAt?: number
  nextAt?: number
  error?: string
}
const interval = 7 * 24 * 60 * 60 * 1000
const key = 'github-skill-discovery'
export const readDiscovery = (store: Store) => store.get<Discovery>('metadata', key) ?? { items: [] }
export function skillDiscovery(store: Store) {
  let pending: Promise<Discovery> | undefined
  async function search() {
    const previous = readDiscovery(store)
    try {
      const query = new URLSearchParams({ q: 'topic:agent-skills stars:>30 is:public archived:false', sort: 'stars', per_page: '8' })
      const token = process.env.WORKBENCH_GITHUB_TOKEN?.trim()
      const response = await fetch('https://api.github.com/search/repositories?' + query, { headers: { 'User-Agent': 'agent-workbench', Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, redirect: 'error', signal: AbortSignal.timeout(12000) })
      if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`)
      const { items } = await response.json() as { items: { full_name: string; stargazers_count: number; pushed_at: string }[] }
      const accepted = new Set(store.list<Skill>('skills', -1).flatMap(item => item.upstream ? [item.upstream.repository.toLowerCase()] : []))
      const past = new Map(previous.items.map(item => [item.repository, item]))
      let scanned = 0
      for (const item of items) {
        if (scanned >= 3) break
        if (!/^[\w.-]+\/[\w.-]+$/.test(item.full_name) || accepted.has(item.full_name.toLowerCase())) continue
        scanned++
        try {
          const source = 'https://github.com/' + item.full_name
          const listing = await previewSkill({ source })
          const candidates = listing.candidates?.filter(path => /(?:^|\/)(?:doc-coauthoring|writing|research|documentation|content|internal-comms|pdf)[\w-]*\/SKILL\.md$/i.test(path)).slice(0, 3) ?? []
          let skill = listing.skill
          const qualifies = (value?: Skill): value is Skill =>
            !!value && value.kind !== 'guide' && !!value.license && assessSkill(value).filter(result => result.passed).length >= 4
          for (const candidate of candidates) {
            if (qualifies(skill)) break
            skill = (await previewSkill({ source, candidate, revision: listing.revision })).skill
          }
          if (!qualifies(skill)) continue
          past.set(item.full_name, { repository: item.full_name, stars: item.stargazers_count, pushed: item.pushed_at, skill })
        } catch (cause) {
          if (cause instanceof AppError && cause.message.includes('GitHub 请求暂时受限')) throw cause
        }
      }
      const checkedAt = Date.now()
      const value: Discovery = { items: [...past.values()].filter(item => !accepted.has(item.repository.toLowerCase())).slice(0, 10), checkedAt, nextAt: checkedAt + interval }
      store.put('metadata', key, value)
      return value
    } catch {
      const now = Date.now()
      const value: Discovery = { ...previous, nextAt: now + 3600_000, error: 'GitHub 暂时不可用，已保留上次的推荐。' }
      store.put('metadata', key, value)
      return value
    }
  }
  return (force = false) => {
    const current = readDiscovery(store)
    if (!force && (current.nextAt ?? 0) > Date.now()) return Promise.resolve(current)
    pending ??= search().finally(() => { pending = undefined })
    return pending
  }
}
