import type { Run, Data } from '../shared/workbench.ts'
import { attemptOf } from '../shared/workbench.ts'
import type { AccountSnapshot } from '../shared/platformAccounts.ts'
import { wechatOfficial, wechatPilot } from '../shared/wechatEditorial.ts'
import { clean, publicURL, searchPublicWeb, searchTopic } from './instagramSources.ts'
import type { Store } from './store.ts'

const governmentOrAcademic = (host: string) =>
  /(?:^|\.)(?:gov\.cn|ncss\.cn|edu\.cn|ac\.cn|org\.cn|gov|edu|int|who\.int|nih\.gov|arxiv\.org|nature\.com)$/i.test(host)
const authoritativeDocumentation = new Set([
  'support.apple.com', 'developer.apple.com', 'support.google.com', 'support.microsoft.com',
  'learn.microsoft.com', 'developer.android.com', 'developer.mozilla.org', 'docs.python.org',
  'nodejs.org', 'docs.github.com', 'www.w3.org', 'w3.org', 'www.xinhuanet.com', 'news.cn',
  'www.people.com.cn', 'people.com.cn', 'pubmed.ncbi.nlm.nih.gov', 'www.ncbi.nlm.nih.gov',
])
export const editorialOfficialHost = (host: string) => governmentOrAcademic(host) || authoritativeDocumentation.has(host.toLowerCase())
export const evidenceForWechat = (run: Run) => (attemptOf(run.nodes['wechat-research'])?.output?.evidence ?? []) as {
  id: number; kind: string; title: string; url: string; observation: string; date?: string
}[]

export async function wechatResearch(store: Store, run: Run, input: Data) {
  const topic = String(input.topic ?? wechatPilot)
  const pilot = /考公|公务员/.test(topic)
  const rows = pilot ? [wechatOfficial] : []
  let scope = run.mode === 'sample' ? '样例模式使用预置资料。' : '已查询公开摘要；稿件涉及的政策和时效仍需核对原文。'
  if (run.mode === 'live') {
    const query = searchTopic(topic)
    try {
      const primary = pilot ? `site:gov.cn ${query}` : `${query} 官方帮助 使用说明`
      for (const result of (await searchPublicWeb([primary, `${query} 近期 讨论`])).flat()) {
        const url = publicURL(result.url)
        const title = clean(result.title, 170)
        const observation = clean(result.summary ?? result.snippet, 480).replaceAll('�', '')
        if (!url || url.protocol !== 'https:' || !title || !observation || rows.some(row => row.url === url.href)) continue
        const official = editorialOfficialHost(url.hostname)
        if (rows.filter(row => row.kind === (official ? '官方来源摘要' : '公开讨论摘要')).length >= 4) continue
        rows.push({ url: url.href, title, observation, date: clean(result.date, 45), kind: official ? '官方来源摘要' : '公开讨论摘要' })
      }
    } catch (cause) {
      scope = '公开检索未完成。' + (cause instanceof Error ? cause.message : '') + (rows.length ? '将使用已有官方资料。' : '将使用通用示例，需补证的事实不写入正文。')
    }
  }
  const account = run.mode === 'live' ? store.get<AccountSnapshot>('account-snapshots', 'wechat') : undefined
  return { ...input, scope, evidence: rows.map((row, index) => ({ ...row, id: index + 1 })), accountArticles: account?.rows.map(row => row.title).slice(0, 8) ?? [] }
}

export const wechatSample = {
  title: '考公岗位太多？先用这三步缩小范围',
  titles: ['第一次看职位表，先问自己这三件事', '别急着看招几人，先把岗位表筛一遍', '考公岗位太多？先用这三步缩小范围'],
  digest: '从资格、工作地点和长期偏好入手，把一张职位表变成一份能核对、能取舍的清单。',
  caption: '第一次打开职位表，最容易盯着「招几人」看很久。先做一张自己的筛选表，你需要回答的其实只有三个问题。\n\n## 先筛我能报的\n\n把学历、专业、基层工作经历和其他条件单独记下来。遇到专业归类拿不准的岗位，标成「待确认」，对照当年度招考简章或向招录机关咨询。\n\n## 再筛我愿意去的\n\n同类岗位也可能在不同地区，日常工作不一样。举个例子，如果你不愿意长期异地生活，就先把工作地点列成硬条件，再比较其他因素。\n\n> 给「待核实」留一列，比凭印象做决定更省时间。\n\n## 最后只留下几项比较\n\n把每个备选岗位放进同一张表：限制条件、工作地点、你在意的事项。最后写下「为什么留下它」和「下一步问谁」，就能从比较走到行动。\n\n- 这一篇用来练习筛选方法。具体报名条件与时间，以你打算报考的年度和地区的公告为准。',
  sources: [1],
}

export function wechatSourceIds(value: unknown, evidence: unknown) {
  return Array.isArray(value) && Array.isArray(evidence) ? [...new Set(value.filter(id =>
    Number.isInteger(id) && id > 0 && id <= evidence.length))].slice(0, 12) : []
}
