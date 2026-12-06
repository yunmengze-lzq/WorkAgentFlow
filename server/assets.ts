import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isWechatOperation, wechatLayoutStep, wechatWorkflow } from '../shared/wechat.ts'
import { catalogAnalysis, catalogKind } from '../shared/skillSummary.ts'
import { skillSources, wechatDesignSource } from '../shared/skillSources.ts'
import { parse } from 'yaml'
import { additionalAgents, crewSkills } from '../shared/personas.ts'
import { builtinSkills, templates } from '../shared/templates.ts'
import { type SavedAgent, type Skill, type Workflow } from '../shared/workbench.ts'
import { defaultWorkflowAppearance } from '../shared/workflowAppearance.ts'
import type { Store } from './store.ts'
import { AppError, agentAsset, skill as skillSchema } from './validation.ts'

interface GitEntry { name: string; path: string; type: string; size: number }
interface GitFile extends GitEntry { encoding: string; content: string }
interface GitTree { truncated: boolean; tree: { path: string; type: string; size?: number }[] }
interface GitRepo { default_branch: string; license?: { spdx_id?: string } }

function githubPath(address: string) {
  let url: URL
  try { url = new URL(address) } catch { throw new AppError('请输入公开 GitHub 地址。') }
  const match = url.pathname.match(/^\/([a-z\d_.-]+)\/([a-z\d_.-]+?)(?:\.git)?(?:\/(blob|tree)\/([a-z\d_.-]+)(?:\/(.+))?)?\/?$/i)
  if (!match || url.origin !== 'https://github.com' || url.username || url.password) throw new AppError('请输入公开 GitHub 仓库或 SKILL.md 地址。')
  const [, owner, repo, kind, ref, path = ''] = match
  const decodedPath = decodeURIComponent(path).replace(/\/$/, '')
  if (decodedPath.split('/').some(segment => segment === '.' || segment === '..' || segment.includes('\\'))) throw new AppError('Skill 路径无效。')
  return { repo: `${owner}/${repo}`, ref, path: decodedPath, file: kind === 'blob' }
}

async function github<T>(path: string): Promise<T | undefined> {
  const token = process.env.WORKBENCH_GITHUB_TOKEN?.trim()
  let result: Response
  try {
    result = await fetch(`https://api.github.com${path}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'agent-workbench', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      redirect: 'error', signal: AbortSignal.timeout(12_000),
    })
  } catch { throw new AppError('无法连接 GitHub，请稍后重试或上传 SKILL.md。', 502) }
  if (result.status === 404) return undefined
  if (!result.ok) throw new AppError(result.status === 403 || result.status === 429 ? 'GitHub 请求暂时受限，请稍后再试。' : 'GitHub 未返回仓库内容。', 502)
  return result.json() as Promise<T>
}

function parseSkill(markdown: string, id = randomUUID() as string): Skill {
  const match = markdown.replace(/^\uFEFF/, '').match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n([\s\S]*)$/)
  if (!match) throw new AppError('SKILL.md 需要包含名为 name 和 description 的 YAML 元数据。')
  let metadata: { name?: unknown; description?: unknown; license?: unknown }
  try { metadata = parse(match[1], { maxAliasCount: 0, schema: 'failsafe' }) }
  catch { throw new AppError('无法读取 SKILL.md 的 YAML 元数据。') }
  if (!metadata || typeof metadata.name !== 'string' || typeof metadata.description !== 'string' || !match[2].trim()) throw new AppError('请补齐 Skill 的名称、描述和正文。')
  const result = skillSchema.safeParse({
    id, version: 1, name: metadata.name, description: metadata.description, instructions: match[2].trim(), references: [],
    license: typeof metadata.license === 'string' ? metadata.license : undefined,
  })
  if (!result.success) throw new AppError('Skill 正文或元数据超出支持范围。')
  return result.data
}

export async function previewSkill({ markdown, source, candidate, revision: pinned }: { markdown?: string; source?: string; candidate?: string; revision?: string }): Promise<{ skill?: Skill; candidates?: string[]; revision?: string }> {
  if (markdown?.trim()) return { skill: parseSkill(markdown) }
  if (!source) throw new AppError('请提供 SKILL.md 或公开 GitHub 地址。')
  const target = githubPath(source)
  candidate = candidate?.trim() || undefined
  if (target.repo.toLowerCase() === wechatDesignSource.repository && !target.ref && !target.path && !candidate) {
    candidate = wechatDesignSource.path
    pinned ??= wechatDesignSource.revision
  }
  const base = `/repos/${target.repo}`
  const selectedPath = target.file ? target.path : candidate
  const checkedSource = pinned && selectedPath ? skillSources.find(source => source.repository.toLowerCase() === target.repo.toLowerCase() &&
    source.revision === pinned && skillCatalog().some(entry => entry.repository === source.repository && entry.path === selectedPath)) : undefined
  let rawFallback = false
  const repo = await github<GitRepo>(base).catch(cause => {
    if (!checkedSource || !(cause instanceof AppError) || !cause.message.includes('GitHub 请求暂时受限')) throw cause
    rawFallback = true
    return { default_branch: 'main', license: { spdx_id: checkedSource === wechatDesignSource ? 'AGPL-3.0-or-later' : checkedSource.repository === 'HKUDS/CLI-Anything' ? 'Apache-2.0' : 'MIT' } }
  })
  if (!repo) throw new AppError('找不到公开仓库。')
  const heads = pinned ? undefined : await github<Array<{ sha: string }>>(`${base}/commits?sha=${encodeURIComponent(target.ref ?? repo.default_branch)}&per_page=1`)
  const revision = pinned ?? heads?.[0]?.sha
  if (!revision || !/^[a-f0-9]{40}$/i.test(revision)) throw new AppError('无法确定仓库的版本。')
  const contents = <T>(path: string) => github<T>(`${base}/contents${path ? '/' + path.split('/').map(encodeURIComponent).join('/') : ''}?ref=${revision}`)
  let path = target.path
  if (!target.file) {
    const tree = candidate && pinned ? undefined : await github<GitTree>(`${base}/git/trees/${revision}?recursive=1`)
    if (tree?.truncated) throw new AppError('仓库索引不完整，请粘贴具体的 SKILL.md 文件地址。')
    const prefix = target.path ? target.path + '/' : ''
    const paths = (tree?.tree ?? []).filter(item => item.type === 'blob' && item.path.startsWith(prefix) &&
      item.path.split('/').at(-1) === 'SKILL.md' && (item.size ?? 0) <= 145_000).map(item => item.path).sort()
    if (candidate && (tree ? !paths.includes(candidate) : !candidate.startsWith(prefix))) throw new AppError('所选 Skill 不属于这个目录。')
    if (!candidate && paths.length > 1) return { candidates: paths, revision }
    path = candidate ?? paths[0]
  }
  if (!path || path.split('/').at(-1) !== 'SKILL.md' || path.split('/').some(part => !part || part === '..' || part === '.' || part.includes('\\'))) {
    throw new AppError('请提供有效的 SKILL.md 文件地址。')
  }
  const file = rawFallback ? undefined : await contents<GitFile>(path)
  let document: string
  if (rawFallback && checkedSource) {
    const raw = await fetch(`https://raw.githubusercontent.com/${checkedSource.repository}/${revision}/${path.split('/').map(encodeURIComponent).join('/')}`, {
      redirect: 'error', signal: AbortSignal.timeout(12000),
    }).catch(() => undefined)
    if (!raw?.ok) throw new AppError('暂时无法读取固定版本的文档。', 502)
    document = await raw.text()
    if (Buffer.byteLength(document) > 145_000) throw new AppError('这份文档超出可导入大小。')
  } else {
    if (!file || file.type !== 'file' || file.encoding !== 'base64' || file.size > 145_000) throw new AppError('无法读取这个 SKILL.md。')
    document = Buffer.from(file.content, 'base64').toString('utf8')
  }
  let skill: Skill
  try { skill = parseSkill(document) }
  catch (cause) {
    if (!(cause instanceof AppError)) throw cause
    const approvedCatalogEntry = skillCatalog().find(entry => entry.repository.toLowerCase() === target.repo.toLowerCase() &&
      entry.path === path && entry.revision === revision)
    if (!approvedCatalogEntry) throw cause
    skill = skillSchema.parse({
      id: randomUUID(), version: 1, name: approvedCatalogEntry.name.slice(0, 100), description: approvedCatalogEntry.summary,
      instructions: document.trim().slice(0, 140_000), references: [], kind: 'guide',
    })
  }
  skill.source = `https://github.com/${target.repo}/blob/${revision}/${path.split('/').map(encodeURIComponent).join('/')}`
  skill.revision = revision
  skill.upstream = { repository: target.repo, path }
  skill.analysis = catalogAnalysis(skill.name, target.repo, path)
  skill.kind = skill.kind === 'guide' || catalogKind(target.repo, path) === '工具指南' ? 'guide' : 'document'
  if (skill.kind === 'guide') skill.integration = target.repo.toLowerCase() === wechatDesignSource.repository ?
    '这里保留上游原文与参考文档。需要在排版编辑 Agent 中绑定时，请选「公众号 · 长文排版」，它使用工作台自己的渲染与校验。' :
    '上游文档包含依赖独立运行时或脚本的步骤。可阅读原文，实际执行需要对应的工具接入。'
  skill.license ||= repo.license?.spdx_id === 'NOASSERTION' ? undefined : repo.license?.spdx_id
  const folder = path.slice(0, Math.max(0, path.lastIndexOf('/')))
  if (rawFallback) {
    skill.integration = [skill.integration, '当前只预览正文，GitHub 限流后可重新读取仓库参考文件。'].filter(Boolean).join(' ')
    return { skill }
  }
  const refs = await contents<GitEntry[]>(folder ? folder + '/references' : 'references')
  if (Array.isArray(refs)) {
    const allowed = refs.filter(item => item.type === 'file' && /\.(md|txt|json)$/i.test(item.name) && item.size <= 50_000).slice(0, 8)
    const files = await Promise.all(allowed.map(item => contents<GitFile>(item.path)))
    skill.references = files.flatMap(file => file?.type === 'file' && file.encoding === 'base64' ? [{ name: file.name, text: Buffer.from(file.content, 'base64').toString('utf8') }] : [])
  }
  return { skill }
}

export function seedAssets(store: Store) {
  if (store.get('metadata', 'assets-seeded')) return false
  store.transaction(() => {
    const now = Date.now()
    for (const workflow of templates) {
      store.put('workflows', workflow.id, { ...workflow, updatedAt: now }, now)
      for (const step of workflow.graph.nodes) {
        if (step.agent) store.put<SavedAgent>('agents', step.id, { id: step.id, name: step.name, description: step.description, config: step.agent }, now)
      }
    }
    for (const skill of builtinSkills) store.put('skills', skill.id, skill, now)
    store.put('metadata', 'assets-seeded', true, now)
  })
  return true
}

export function seedCrewAssets(store: Store) {
  if (store.get('metadata', 'crew-assets-seeded')) return
  store.transaction(() => {
    for (const agent of additionalAgents) if (!store.get('agents', agent.id)) store.put('agents', agent.id, agent)
    for (const skill of crewSkills) if (!store.get('skills', skill.id)) store.put('skills', skill.id, skill)
    store.put('metadata', 'crew-assets-seeded', true)
  })
}

function libraryText(path: string) {
  return readFileSync(new URL(`./skill-library/${path}`, import.meta.url), 'utf8')
}

export function skillCatalog() {
  const entries = JSON.parse(libraryText('catalog.json')) as { repository: string; revision: string; path: string; name: string; summary: string }[]
  return [...entries, { repository: wechatDesignSource.repository, revision: wechatDesignSource.revision, path: wechatDesignSource.path,
    name: 'gzh-design', summary: wechatDesignSource.detail }]
}

export function seedDocumentSkills(store: Store) {
  if (store.get('metadata', 'skill-documents-v1')) return
  const [instagram, research, cli] = skillSources
  function original(source: typeof skillSources[number], path: string, id: string, kind: 'document' | 'guide', integration: string, references: Skill['references'] = []) {
    const repo = source.repository.split('/')[1]
    const skill = parseSkill(libraryText(`${repo}/${path}`), id)
    return {
      ...skill, kind, integration, references, analysis: catalogAnalysis(skill.name, source.repository, path), source: `https://github.com/${source.repository}/blob/${source.revision}/${path}`,
      revision: source.revision, upstream: { repository: source.repository, path },
      license: source === cli ? 'Apache-2.0' : 'MIT', share: false,
    } satisfies Skill
  }
  const requiresRuntime = '本地原文可阅读。该上游流程需要独立运行时或脚本。'
  const originals = [
    original(instagram, 'skills/ig-plan/SKILL.md', 'upstream-ig-plan', 'document', '使用已提供的受众、内容证据和时间限制制作计划。跨 Skill 交接在工作流中编排。'),
    original(instagram, 'skills/ig-audit/SKILL.md', 'upstream-ig-audit', 'document', '用用户提供的数据复盘。账户数据可作为节点输入提供。'),
    original(instagram, 'skills/ig-caption/SKILL.md', 'upstream-ig-caption', 'guide', '完整上游文案指南包含 Python 检查。工作台内可以绑定「Instagram 文案 · 工作台版」。'),
    original(instagram, 'skills/ig-human/SKILL.md', 'upstream-ig-human', 'guide', requiresRuntime),
    original(research, 'skills/last30days/SKILL.md', 'upstream-last30days', 'guide', '原版研究依赖数据采集运行时。工作台内可以用「近 30 天证据摘要」处理输入和公开检索结果。',
      [{ name: 'synthesis.md', text: libraryText('last30days-skill/skills/last30days/references/synthesis.md') }]),
    original(cli, 'codex-skill/SKILL.md', 'upstream-cli-generator', 'guide', 'CLI-Anything 的生成器说明，用于把软件能力封装为可调用的工具。'),
    original(cli, 'libreoffice/agent-harness/cli_anything/libreoffice/skills/SKILL.md', 'upstream-cli-libreoffice', 'guide', 'LibreOffice 的工具接口文档。运行需要独立安装和连接该工具。'),
  ]
  function adapted(path: string, id: string, source: Skill, integration: string, protocol: Skill['protocol']): Skill {
    return {
      ...parseSkill(libraryText('workbench/' + path), id),
      version: 2, kind: 'document', source: source.source, revision: source.revision, upstream: source.upstream,
      license: '工作台适配 · 上游 MIT', share: true, integration, protocol,
    }
  }
  const adaptedSkills = [
    adapted('instagram-caption.md', 'caption-review', originals[2], '可以在文本任务中使用。工作台会检查文案长度、开头长度和标签数量。', {
      input: '受众、主题与素材', output: '一篇待审 Instagram 文案', checks: ['文案不超过 2200 字符', '第一行不超过 125 字符', '标签不超过 5 个'],
    }),
    adapted('recent-research.md', 'trend-digest', originals[4], '可使用运行表单中的资料和已配置的公开检索。证据摘要会要求保留出处。', {
      input: '带日期与出处的近期记录', output: '主题、证据与样本局限', checks: ['至少保留一条出处'],
    }),
  ]
  store.transaction(() => {
    for (const skill of [...originals, ...adaptedSkills]) {
      const existing = store.get<Skill>('skills', skill.id)
      const baseline = builtinSkills.find(item => item.id === skill.id)
      if (!existing || baseline && existing.version === baseline.version && existing.instructions === baseline.instructions) store.put('skills', skill.id, skill)
    }
    function updateBindings(skills: Skill[]) {
      return skills.map(skill => {
        const baseline = builtinSkills.find(item => item.id === skill.id)
        const replacement = adaptedSkills.find(item => item.id === skill.id)
        return replacement && baseline && skill.version === baseline.version && skill.instructions === baseline.instructions ? replacement : skill
      })
    }
    for (const agent of store.list<SavedAgent>('agents')) {
      const skills = updateBindings(agent.config.skills)
      if (skills.some((skill, index) => skill !== agent.config.skills[index])) {
        store.put('agents', agent.id, { ...agent, config: { ...agent.config, skills } })
      }
    }
    for (const template of templates) {
      const draft = store.get<Workflow>('workflows', template.id)
      if (!draft || draft.published || draft.revision !== 1 || JSON.stringify(draft.graph) !== JSON.stringify(template.graph)) continue
      const nodes = draft.graph.nodes.map(step => step.agent ? { ...step, agent: { ...step.agent, skills: updateBindings(step.agent.skills) } } : step)
      store.put('workflows', draft.id, { ...draft, graph: { ...draft.graph, nodes } }, draft.updatedAt)
    }
    store.put('metadata', 'skill-documents-v1', true)
  })
}

const copyReview = '交稿前按 ig-human 的编辑思路读一遍：删去能套到任何主题上的开头和空洞总结，改成具体对象、处境或动作。只改表达，保留已核对事实和作者口吻。'
const upstreamMethod = (skill: string, heading: string) => ({
  name: skill + ' · ' + heading,
  text: '以下为上游原文中采用的编辑方法。平台的字数、标签、步骤数量和脚本要求以当前节点约定为准。\n' +
    (libraryText(`instagram-agent-skill/skills/${skill}/SKILL.md`).split(/^## /m).find(section => section.startsWith(heading))?.trim() ?? ''),
})
const captionMethod = upstreamMethod('ig-caption', 'First, decide which job')
const editingMethod = upstreamMethod('ig-human', 'What does NOT get fixed')
const carouselMethod = upstreamMethod('ig-carousel', 'Slide copy rules')
const recentEvidenceMethod = '参考 last30days 的证据整理：近期原帖只在确有日期时标入近 30 天观察；逐条留链接、时间和能核对的指标。用两条以上独立资料印证后再提趋势。没有可比数据时用「观察到」并写清样本范围。'

export function seedXhsMethods(store: Store) {
  const source = skillSources[0]
  const methods = [
    ['research', 'ig-viral', '小红书 · 公开证据比较', '核对链接、统计口径与样本覆盖，选题可追溯。',
      '先检查证据覆盖，按实际可见的统一指标比较。只有同账号同指标且有历史基线才能判断超出平常的程度。基线缺失时直说，公开网页摘要仅用于提议选题。每条已入榜证据列观察与可验证改法，避免照搬。'],
    ['writing', 'ig-caption', '小红书 · 笔记文案', '检查开头、正文、资料出处与读者可带走的内容。',
      '首段用真实可辨的生活场景并说明读者收获。正文围绕一个观点展开，用原创例子、有依据的细节和自然段。避免套用竞品内容，避免代作者编造经历。末尾可用一句自然提问，标签少而相关。'],
    ['design', 'ig-carousel', '小红书 · 图卡编排', '规划一张封面与三张可直接阅读的内页。',
      '封面明确读者和收获，每张内页只讲一件事，顺序要能扫读。给出图卡实际要印的短标题和短正文。用原创排版与文字，不复制其他笔记的设计。'],
    ['reply', 'ig-reply', '小红书 · 评论分流拟答', '区分共鸣、具体提问、补充和需要人工处理的情况。',
      '先判断留言的意图，再回应原话中的一个细节。共鸣用简短而自然的回应。提问只回答能从原帖和已知事实确认的部分。健康个案引导读者向专业人员确认。无需迎合、套话或引流，不索取个人资料。'],
    ['review', 'ig-audit', '小红书 · 发布后复盘', '用真实观察提出下一篇可验证的改动。',
      '从已登记数据计算可比较的变化，注明观察时长、基数及缺项。只有实际记录了阅读和收藏才能讨论收藏率。一次只建议改动一个因素，写清假设和观察指标，不把相关当因果，不填补缺失值。'],
  ] as const
  const updates: Partial<Record<typeof methods[number][0], { text: string; references: Skill['references'] }>> = {
    research: { text: recentEvidenceMethod, references: [{ name: 'last30days-synthesis.md', text: '取公开原始链接作为证据。发布日期确认后再做时间分组。区分重复转发与独立验证。' }] },
    design: { text: '用图卡完成信息分工：首图让人认出本篇具体主题；下一页交代最关键的动作；再给读者可识别的例子或前后对比；末页总结可核对的判断。图片应补足文字，例如画出同一对象的正确与错误状态，而非装饰留白。明确每张图对应哪句原文。', references: [] },
    writing: { text: '参考 ig-caption 的首屏分工：若首图已说清收益，正文开头补读者处境和第一步；若正文承担主要信息，开头直接点出读者会遇到的问题。用「什么时候该做哪一步」或「读者常见的具体误区」构思两个开头，择一交稿。把真实搜索词放进自然句子，结尾只保留一个与主题有关的行动。' + copyReview,
      references: [{ name: 'ig-human-中文编辑检查.md', text: '删去「在当今快节奏的时代」「全面提升」「不容错过」等空话。示例：把「高效管理学习」改成「复盘时先圈出同一种错题」，并解释怎么做。示例仅用于说明写法。' }] },
  }
  store.transaction(() => {
    for (const [slot, upstream, name, description, instructions] of methods) {
      const path = `skills/${upstream}/SKILL.md`
      const original = libraryText(`instagram-agent-skill/${path}`)
      const sourceUrl = `https://github.com/${source.repository}/blob/${source.revision}/${path}`
      const originalId = `upstream-${upstream}`
      if (!store.get('skills', originalId)) store.put<Skill>('skills', originalId, {
        ...parseSkill(original, originalId), kind: 'guide', source: sourceUrl, revision: source.revision, license: 'MIT',
        upstream: { repository: source.repository, path }, analysis: catalogAnalysis(upstream, source.repository, path),
      })
      const id = `xhs-method-${slot}`
      const existing = store.get<Skill>('skills', id)
      const update = updates[slot]
      const adapted = update ? instructions + '\n\n' + update.text : instructions
      const upstreamReferences = slot === 'writing' ? [captionMethod, editingMethod] : slot === 'design' ? [carouselMethod] : []
      if (!existing || update && existing.version === 1 && existing.instructions === instructions ||
          upstreamReferences.length && existing.version === 2 && existing.instructions === adapted) store.put<Skill>('skills', id, {
        id, version: upstreamReferences.length ? 3 : update ? 2 : 1, name, description, instructions: adapted,
        references: [...update?.references ?? [], ...upstreamReferences], source: sourceUrl, revision: source.revision,
        kind: 'document', license: 'MIT', upstream: { repository: source.repository, path }, share: true,
        integration: '工作台的中文适配版。上游原文在 Skill 市场可查，本步骤使用工作台提供的数据和工具。',
        analysis: { category: '内容运营', summary: description, useCases: [description], prerequisites: [], method: 'catalog' },
      })
    }
  })
}

export function exportWorkflow(workflow: Workflow) {
  return {
    format: 'agent-workbench/workflow', schema: 1,
    workflow: {
      name: workflow.name, description: workflow.description, template: workflow.template,
      appearance: workflow.appearance ?? defaultWorkflowAppearance(workflow.id),
      graph: { ...workflow.graph, nodes: workflow.graph.nodes.map(node => ({
        ...node, ...(node.agent ? { agent: { ...node.agent, materials: node.agent.materials.filter(material => material.share), skills: node.agent.skills.filter(skill => skill.share) } } : {}),
      })) },
    },
  }
}

export function savedAgent(value: ReturnType<typeof agentAsset.parse>): SavedAgent { return { ...value, id: randomUUID() } }

export function seedWechatMethods(store: Store) {
  const source = skillSources[0]
  const design = wechatDesignSource
  const methods = [
    ['planning', 'ig-plan', '公众号 · 选题策划', '以读者任务和证据缺口比较选题。', '给出 2–3 个面向不同读者问题的角度，说明每个角度有什么资料可用。区分官方事实、公开讨论、账号历史标题。只有官方口径可支撑资格、政策和日期；缺原始证据的细节留空。'],
    ['writing', 'ig-caption', '公众号 · 标题与长文', '写出承诺具体的标题、可扫读的正文和真实出处。', '准备至少三个带有不同切入点的标题：读者问题、具体动作、常见误区。标题兑现于正文，不写保证、未核验数字或虚构作者经历。文章结构按选择的版式变化，优先原创例子。适配公众号长文，忽略上游的标签、字数和平台限制。'],
    ['layout', 'ig-carousel', '公众号 · 长文排版', '将视觉节奏用于段落、小标题和正文导航。', '按手机阅读组织自然段。小标题可被单独扫读；引用或重点句只标一两条。步骤指南按行动顺序，深度解读用现象、证据、判断，专栏随笔从具体场景切入。'],
    ['reply', 'ig-reply', '公众号 · 留言拟答', '按账号口吻回应留言中的具体点。', '先辨别读者是提问、补充还是分享经验，回复要引用留言中的一个具体点，只使用文章和已知事实，不套统一问候，不索取个人信息，不承诺录用或提供未经核实的政策结论。'],
  ] as const
  const edition = {
    planning: '每篇只选一个首要目标：收藏、留言、阅读完成或系列连载。看账号历史题目，再写出本篇独有的读者问题。用当期公开话题做切入口，证据按权威度、受众相关性和时间适用性排序；没有可比数据就不声称是热点排名。最后给出可延伸的下一篇方向。',
    writing: '为同一篇文章写三个可区分的标题，分别用明确问题、可执行收益、具体误区切入。前两段交代读者处境以及看完能做什么。正文至少交付一项可带走的工具，例如核对清单、判断步骤或反例。结尾只给一个与目标一致的接续动作；用自然语言包含读者会搜的主题词。',
    layout: '封面表达一个观点，优先单一主体。开头后只在确实帮助理解时放正文插图或导航，不用装饰图占位。小标题按信息层级排列，移动端用短段落和少量强调，避免多段重复总结；用文章来源支持正文中的具体判断。',
    reply: '明确答复后可以把同类问题记录为后续选题线索。读者感谢时简洁回应，补充事实时先核实，表达不满时回应具体问题；遇到个体资格、承诺或情绪敏感信息，只给可核实的公开路径。回复形式应随留言变化。',
  }
  const layoutRules = [
    '按主题选择文章结构。步骤指南用按序排列的二级章节和核对清单；深度解读分开呈现证据和判断；专栏随笔用场景导入和短段落。',
    '正文交付 Markdown，标题单独交付。用 ## 标注一级正文小节、### 标注下一级，用 **标记** 标出应保留的关键短语。连续步骤写成 1. 2. 3.，无顺序的条目使用 -。',
    '公众号富文本由工作台统一生成。保留有意义的引文、列表和小节层级。每段只标出需要强调的词句，保持清单、正文和配图衔接。',
  ].join('\n')
  const articleRecipes = [
    '一篇文章贯穿同一套视觉主题。步骤指南依次组织行动、说明和核对条目；深度解读用小节把证据、判断分开，保留需要突出展示的引文；专栏随笔从场景进入，段落留白并节制使用强调。',
    '首段如果已有概括全文的短句，可用 > 把它标为引言卡，其余引用留在原来位置。用 ##、### 分层，多个平行项目合为清单。只给值得扫读的词句加粗。避免为排版另写一段摘要或重复标题。',
    '保持核对通过的正文和顺序，出处单独随稿。交付结构化 Markdown，由工作台按主题渲染内联富文本，预览和发表使用同一结构。',
  ].join('\n')
  const additions: Partial<Record<typeof methods[number][0], { text: string; references: Skill['references'] }>> = {
    planning: { text: recentEvidenceMethod, references: [{ name: 'last30days-synthesis.md', text: '保留发布时间与来源，分别列出可复用的观察和需要人工核实的线索。' }] },
    writing: { text: '参考 ig-caption 的首屏分工：标题负责提出问题或给出具体收益，前两段交代适用读者和本篇能提供的步骤。正文先给一个示例，再把做法拆成可照着核对的步骤。正文靠实例或资料兑现标题，结尾只留一个实用的下一步。' + copyReview,
      references: [{ name: 'ig-human-中文编辑检查.md', text: '逐段检查第一句是否有可辨认的内容。例如把「报考前要综合研判」改成「先把毕业证上的专业全称与职位表逐字核对」。示例仅用于演示表达。' }] },
    layout: { text: '参考 gzh-design-skill 的公众号排版方法，按文章类型决定层级。指南用编号章节和核对清单，解读把证据与判断分段，随笔用短段落和少量引文。一级正文小节用 ##，二级用 ###；用 **标记** 突出必须看到的短语。标题另存，不在正文再写一遍。工作台根据选定版式渲染，正文交付 Markdown。',
      references: [{ name: '公众号成稿校验.md', text: '公众号成稿校验：检查小节顺序是否连贯、一段是否只讲一件事、强调是否集中在关键动作与结论。把引文与编辑判断分开，保证摘出任一小标题时仍能理解。全文只用一个版式，发布富文本由工作台生成。' }] },
  }
  const editionSix = '先提取文章类型和读者最需要看懂的段落。教程用编号、短引言和核对清单，深度文章突出证据与判断，随笔保留阅读留白。给至多五条原文短语设置重点。选择能解释一条关键步骤的正文插图，记录所对应的段落和作用。留出封面安全区。先核对结构和原文一致性，再检验手机端图文节奏。工作台根据版式方案组合内联富文本组件。'
  const editionSeven = '根据题材选择一套主题组件完成整篇排版。引言先放一个能单独读懂的结论，目录复用现有章节标题。给值得扫读的段落选择一条原文关键词，使用主题下划线。说明图只放在最难理解的一步，数字和界面文字交给可校验的排版组件。保留正文顺序。'
  const updated = new Map<string, { revision: Skill; replaces: (skill: Skill) => boolean }>()
  for (const [slot, upstream, name, description, instructions] of methods) {
    const id = 'wechat-method-' + slot
    const existing = store.get<Skill>('skills', id)
    const prior = instructions + '\n\n' + edition[slot]
    const addition = additions[slot]
    const replaces = (skill: Skill) => (skill.version === 1 && skill.instructions === instructions) ||
      !!addition && skill.version === 2 && skill.instructions === prior ||
      slot === 'writing' && skill.version === 3 && skill.instructions === prior + '\n\n' + addition?.text ||
      slot === 'layout' && (skill.version === 3 && skill.instructions === prior + '\n\n' + addition?.text ||
        skill.version === 4 && skill.instructions === layoutRules || skill.version === 5 && skill.instructions === articleRecipes ||
        skill.version === 6 && skill.instructions === editionSix || skill.version === 7 && skill.instructions === editionSeven)
    const path = 'skills/' + upstream + '/SKILL.md'
    const origin = slot === 'layout' ? design : { ...source, path }
    const revised: Skill = { id, name, description: slot === 'layout' ? '按文章题材组织小节、清单和重点，交付可在手机阅读的公众号版式。' : description,
      instructions: slot === 'layout' ? editionSeven + '\n按本次主题原版配方选择引言、提示、关键结论和目录。出处仅贴着真正使用该资料的段落展示。' : addition ? prior + '\n\n' + addition.text : prior,
      version: slot === 'layout' ? 8 : slot === 'writing' ? 4 : addition ? 3 : 2, kind: 'document',
      references: [...addition?.references ?? [], ...(slot === 'writing' ? [captionMethod, editingMethod] : [])],
      source: `https://github.com/${origin.repository}/blob/${origin.revision}/${origin.path}`,
      revision: origin.revision, ...(slot !== 'layout' && { license: 'MIT' }), upstream: { repository: origin.repository, path: origin.path }, share: true,
      integration: slot === 'layout' ? '使用 gzh-design-skill 的摸鱼绿、红白和留白禅意组件（AGPL-3.0-or-later）。排版编辑整理篇章结构后，工作台以实际主题内联富文本统一呈现预览与交付。' :
        '工作台中文适配版。用于公众号节点的工作方法，平台操作由已授权的连接器执行。',
      analysis: { category: '内容运营', summary: description, useCases: [description], prerequisites: [], method: 'catalog' } }
    if (!existing || replaces(existing)) updated.set(id, { revision: revised, replaces })
  }
  if (!updated.size) return
  store.transaction(() => {
    for (const [id, item] of updated) store.put('skills', id, item.revision)
    for (const workflow of store.list<Workflow>('workflows', -1).filter(item => isWechatOperation(item.id))) {
      let changed = false
      for (const node of workflow.graph.nodes) {
        if (!node.agent) continue
        node.agent.skills = node.agent.skills.map(bound => {
          const item = updated.get(bound.id)
          if (!item?.replaces(bound)) return bound
          changed = true
          return item.revision
        })
        if (node.id === 'wechat-check' && node.agent.instructions === wechatWorkflow().graph.nodes.find(step => step.id === 'wechat-check')?.agent?.instructions &&
            !node.agent.skills.some(skill => skill.id === 'wechat-method-writing')) {
          const writing = store.get<Skill>('skills', 'wechat-method-writing')
          if (writing) { node.agent.skills.push(writing); changed = true }
        }
      }
      if (changed) store.put('workflows', workflow.id, { ...workflow, revision: workflow.revision + 1, updatedAt: Date.now() })
    }
  })
}

export function seedWechatLayoutAgent(store: Store) {
  const skill = store.get<Skill>('skills', 'wechat-method-layout')
  if (!skill || skill.kind === 'guide') return
  const layout = wechatLayoutStep([skill])
  store.transaction(() => {
    if (!store.get<SavedAgent>('agents', layout.id)) {
      store.put<SavedAgent>('agents', layout.id, { id: layout.id, name: layout.name, description: layout.description, config: layout.agent })
    }
    for (const flow of store.list<Workflow>('workflows', -1)) {
      if (!isWechatOperation(flow.id) || flow.archivedAt) continue
      const previousLayout = flow.graph.nodes.find(node => node.id === layout.id)
      if (previousLayout) {
        if (previousLayout.agent?.instructions.startsWith('只处理已核对正文的排版。使用输入指定的 layout') &&
            previousLayout.agent.instructions.endsWith('唯一字段 caption 为排版后的 Markdown 正文。')) {
          previousLayout.agent = { ...previousLayout.agent, instructions: layout.agent.instructions, maxOutput: layout.agent.maxOutput }
          store.put('workflows', flow.id, { ...flow, revision: flow.revision + 1, updatedAt: Date.now() })
        }
        continue
      }
      const edges = flow.graph.edges
      const direct = edges.find(edge => edge.from === 'wechat-check' && edge.to === 'wechat-visual' && !edge.branch)
      const check = flow.graph.nodes.find(node => node.id === 'wechat-check' && node.sampleTask === 'wechat-check')
      const visual = flow.graph.nodes.find(node => node.id === 'wechat-visual' && node.sampleTask === 'wechat-visual')
      if (!direct || !check?.agent || !visual || edges.filter(edge => edge.to === visual.id).length !== 1) continue
      const nodes = flow.graph.nodes.map(node => {
        if (node.id !== 'wechat-write' && node.id !== check.id || !node.agent) return node
        const skills = node.agent.skills.filter(bound => bound.id !== skill.id || bound.version !== skill.version || bound.instructions !== skill.instructions)
        return { ...node, ...(node.id === check.id && node.name === '事实与版式核对' && { name: '事实核对', description: '核对稿件事实，将定稿交给排版编辑。' }),
          agent: { ...node.agent, skills } }
      })
      nodes.splice(nodes.indexOf(visual), 0, { ...layout,
        position: { x: check.position.x, y: Math.max(check.position.y, visual.position.y) + 208 },
        agent: { ...layout.agent, provider: check.agent.provider, model: check.agent.model },
      })
      const linked = edges.flatMap(edge => edge !== direct ? [edge] : [
        { id: 'wechat-check-wechat-layout', from: check.id, to: layout.id },
        { id: 'wechat-layout-wechat-visual', from: layout.id, to: visual.id },
      ])
      store.put('workflows', flow.id, { ...flow, graph: { nodes, edges: linked }, revision: flow.revision + 1, updatedAt: Date.now() })
    }
  })
}
