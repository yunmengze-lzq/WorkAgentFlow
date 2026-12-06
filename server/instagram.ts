import { diagramSchema } from './editorialVisuals.ts'
import { xhsEditorialFormat, type XhsEditorialFormat } from '../shared/xiaohongshu.ts'
import { z } from 'zod'
import { researchPlatforms, type ResearchAsset, type ResearchPlatform } from '../shared/research.ts'
import { researchEvidence, researchHasEvidence } from './research.ts'
import type { Data, Mode } from '../shared/workbench.ts'
import { AppError } from './validation.ts'
import { collectPublicInstagram, readOwnInstagram } from './instagramSources.ts'

const item = z.object({
  url: z.url({ protocol: /^https$/, hostname: /^(?:www\.)?instagram\.com$/i }),
  title: z.string().trim().max(160).optional(),
  observation: z.string().trim().max(1200).optional(),
  metrics: z.string().trim().max(100).optional(),
})
const intake = z.object({
  niche: z.string().trim().min(2).max(160),
  startDate: z.iso.date().or(z.literal('')).default(''),
  postsPerDay: z.union([z.literal(1), z.literal(2)]),
  evidenceSource: z.enum(['search', 'account', 'manual', 'asset']).default('manual'),
  syncAccount: z.boolean().default(false),
  researchAssetId: z.uuid().optional(),
  goal: z.string().trim().max(1200).optional(),
  targetPlatform: z.enum(Object.keys(researchPlatforms) as ResearchPlatform[]).default('instagram'),
  pilot: z.boolean().default(false),
  posts: z.array(item).max(10).default([]),
  accounts: z.array(item).max(10).default([]),
  comments: z.array(z.object({ text: z.string().trim().min(1).max(350), topic: z.string().trim().max(150).optional() })).max(20).default([]),
})

export async function evidencePack(input: Data, mode: Mode, onActivity?: (message: string, output: Data) => void, researchAsset?: ResearchAsset) {
  const parsed = intake.safeParse(input)
  if (!parsed.success) throw new AppError('请填写至少 2 字的细分领域、每天条数和有效的起始日期或证据。')
  const { posts, accounts, comments, evidenceSource, syncAccount, researchAssetId, ...brief } = parsed.data
  if (brief.pilot && brief.targetPlatform !== 'xiaohongshu') throw new AppError('单篇试发模式适用于小红书。')
  if (mode === 'live' && evidenceSource === 'asset' && (!researchAsset || !researchHasEvidence(researchAsset))) throw new AppError('请选择含可用来源的研究资料。')
  const own = mode === 'live' && (evidenceSource === 'account' || syncAccount && brief.targetPlatform === 'instagram') ? await readOwnInstagram() : undefined
  if (own) onActivity?.('Instagram 官方接口已返回账号数据', { ownPosts: own.ownPosts.length, comments: own.comments.length })
  const combined = [...new Map([...comments, ...(own?.comments ?? [])].map(item => [item.text, item])).values()].slice(0, 20)
  if (mode === 'live' && evidenceSource === 'asset') {
    if ((!researchAsset || !researchHasEvidence(researchAsset)) || researchAsset.id !== researchAssetId) throw new AppError('请选择含可用来源的研究资料。')
    const evidence = researchEvidence(researchAsset)
    onActivity?.('已载入调研资产，无需再次采集', { evidenceType: evidence.evidenceType, count: evidence.posts.length, researchAssetId, version: researchAsset.version })
    return { ...brief, ...evidence, comments: combined,
      ...(own ? { ownPosts: own.ownPosts } : {}) }
  }
  if (mode === 'live' && evidenceSource === 'account' && own) {
    if (!own.ownPosts.length) throw new AppError('授权账号还没有可用的公开帖子。可以切换为公开搜索。', 422)
    return { ...brief, posts: [], accounts: [], comments: combined, ownPosts: own.ownPosts, evidenceType: 'Instagram 官方账号读取', fetchedAt: new Date().toISOString() }
  }
  if (mode === 'live' && evidenceSource === 'search') {
    onActivity?.('正在通过 DeepSeek 搜集公开来源', { query: brief.niche })
    const evidence = await collectPublicInstagram(brief.niche)
    onActivity?.('公开搜索已返回来源', { queries: evidence.queries, posts: evidence.posts.length, accounts: evidence.accounts.length, webSources: evidence.webSources.length })
    return { ...brief, ...evidence, comments: combined, evidenceType: 'DeepSeek 公开网页搜索', ...(own ? { ownPosts: own.ownPosts } : {}), fetchedAt: new Date().toISOString() }
  }
  if (posts.length !== 10 || accounts.length !== 10) throw new AppError('手动导入需要 10 条帖子和 10 个页面。也可切换到自动搜索。')
  const postPath = /^\/(?:p|reel|tv)\/[\w-]+\/?$/i
  const pagePath = /^\/[a-z\d._]+\/?$/i
  const normalize = (url: string) => new URL(url).pathname.replace(/\/$/, '').toLowerCase()
  if (posts.some(post => !postPath.test(new URL(post.url).pathname)) || accounts.some(account => !pagePath.test(new URL(account.url).pathname))) {
    throw new AppError('请分别使用 Instagram 帖子链接和个人主页链接。')
  }
  if ([posts, accounts].some(list => new Set(list.map(entry => normalize(entry.url))).size !== 10)) throw new AppError('证据中有重复链接，请每组提供 10 个不同来源。')
  if (mode === 'live' && [...posts, ...accounts].some(entry => /^\/(?:p\/demopost|demo_creator_)/i.test(normalize(entry.url)) ||
    !entry.observation)) throw new AppError('真实运行请去掉样例，并为每条证据填写实际观察。')
  return { ...brief, evidenceType: mode === 'sample' ? '示例' : '用户提供的公开证据', posts, accounts, comments: combined, ...(own ? { ownPosts: own.ownPosts } : {}) }
}

const editorialFormat = z.enum(['guide', 'opinion', 'story'] satisfies XhsEditorialFormat[])
const noteFields = { experiment: z.string().trim().min(1).max(450).optional(), measure: z.string().trim().min(1).max(200).optional(),
  editorialFormat: editorialFormat.optional() }
const batch = z.object({
  text: z.string().min(1), bio: z.string().min(1),
  posts: z.array(z.object({
    day: z.number().int().min(1).max(7), title: z.string().min(1),
    caption: z.string().min(1), designBrief: z.string().min(1), ...noteFields,
  })).min(1).max(14),
  replyGuidelines: z.union([z.string(), z.array(z.string())]),
  replyDrafts: z.array(z.object({ comment: z.string().min(1), reply: z.string().min(1) })).max(20).default([]),
  monetization: z.union([z.string(), z.array(z.string())]),
})
export function checkedBatch(value: Data, input: Data) {
  const parsed = batch.safeParse(value)
  if (!parsed.success) throw new AppError('模型交付缺少账号简介、七天文案、设计说明、评论准则或变现思路。可重试本节点。', 422)
  checkPostDays(parsed.data.posts, input)
  const provided = new Set(Array.isArray(input.comments) ? input.comments.map(comment => comment.text) : [])
  const normalized = parsed.data.replyDrafts.map(item => item.reply.toLowerCase().replace(/[\s\p{P}]+/gu, ''))
  if (parsed.data.replyDrafts.some(item => !provided.has(item.comment)) || new Set(normalized).size !== normalized.length) {
    throw new AppError('评论草稿中包含未提供的评论或重复回复。可重试本节点。', 422)
  }
  return { ...parsed.data, posts: parsed.data.posts.sort((a,b) => a.day - b.day) }
}

export function sampleInstagramBatch(input: Data) {
  const count = input.postsPerDay === 2 ? 2 : 1
  const themes = ['明确你的内容边界', '做一次清单', '展示改动前后', '解释一个常见误区', '整理复盘问题', '分享一个实用模板', '总结验证结果']
  return {
    text: `「${String(input.niche)}」首周样例。用具体例子测试读者是否愿意保存和交流。`,
    bio: '分享可复用的内容工作方法，每周记录一个能自己试的例子。',
    posts: themes.flatMap((title, index) => Array.from({ length: count }, (_, slot) => ({
      day: index + 1, title: slot ? title + ' · 一个例子' : title,
      caption: slot ? `用一个实际例子练习「${title}」。记下改动前遇到的困难和试过之后的变化。` :
        `${title}。先挑一件反复发生的小事，记录你做过的选择和结果。今天就试一次并保存你的发现。`,
      designBrief: '用一张原创封面与三张步骤卡。保留足够边距，使用自己的素材。',
    }))),
    replyDrafts: Array.isArray(input.comments) ? input.comments.map((comment, index) => ({ comment: String(comment.text), reply: `样例草稿 ${index + 1}，请针对这条评论提供实际答复。` })) : [],
    replyGuidelines: ['根据原评论的具体问题草拟回复，核对已有回复并避免重复。'],
    monetization: ['先核对受众需求和平台资格。只记录读者感兴趣的原创内容，收入与收款设置由符合资格的账号持有人审核。'],
  }
}

const words = z.string().trim().min(1)
const anglesList = z.array(words).min(3)
const draftPost = z.object({ day: z.number().int().min(1).max(7), title: words, caption: words, ...noteFields })
const designs = z.array(z.object({ title: words, designBrief: words }))
const designStage = z.object({ text: words, designs })
const cardList = z.array(z.object({ title: z.string().trim().min(2).max(22), body: z.string().trim().max(95) })).min(1).max(4)
const xhsDesign = z.object({ text: words, cards: cardList, visualPlans: z.array(z.object({
  card: z.number().int().min(0).max(3), anchor: z.string().trim().min(2).max(35),
  scene: z.string().trim().min(12).max(360), purpose: z.string().trim().min(4).max(140), diagram: diagramSchema.optional(),
})).max(2).optional() })
const slots = z.array(z.object({ title: words, time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), format: words }))
const replies = z.array(z.object({ comment: words, reply: words }))
const stages = {
  'ig-research': z.object({ text: words, angles: anglesList, sources: z.array(words).min(1),
    reviews: z.array(z.object({ rank: z.number().int().min(1).max(10), url: z.url({ protocol: /^https$/ }), observation: words, test: words })).max(10).optional() }),
  'ig-writer': z.object({ text: words, bio: words, posts: z.array(draftPost).min(1).max(14) }),
  'ig-design': designStage,
  'ig-schedule': z.object({ text: words, slots }),
  'ig-community': z.object({ text: words, replyGuidelines: z.array(words).min(1), replyDrafts: replies, watchCriteria: z.array(words).min(1), monetization: z.array(words).min(1) }),
}
type InstagramStage = keyof typeof stages

export function isInstagramStage(task?: string): task is InstagramStage {
  return !!task && Object.hasOwn(stages, task)
}

export function instagramOutputContract(task: InstagramStage, noteCards = false) {
  const schema = z.toJSONSchema(noteCards && task === 'ig-design' ? xhsDesign : stages[task])
  return JSON.stringify({ type: schema.type, properties: schema.properties, required: schema.required })
}

function checkPostDays(posts: {day: number; title: string; caption: string; experiment?: string; measure?: string}[], input: Data) {
  if (input.pilot === true) {
    if (posts.length !== 1 || posts[0].day !== 1 || !posts[0].experiment || !posts[0].measure ||
      Array.from(posts[0].title).length > 20 || Array.from(posts[0].caption).length > 1000) {
      throw new AppError('小红书试发需提交第 1 天的一篇笔记，标题最多 20 字、正文最多 1000 字，并附验证假设及复盘指标。', 422)
    }
    if (/(?:我|我们|笔者|博主)(?:自己)?(?:第一次|试过|亲测|之前|曾经|上周|昨天|实测|翻相册|一张都没发过)|我的(?:读者|粉丝)|我会(?:按|整理|发|更新)/.test(posts[0].caption)) {
      throw new AppError('请改写无出处的真实经历或承诺。可以保留作者判断，也可以明确标为虚构场景。', 422)
    }
    return
  }
  const count = input.postsPerDay === 2 ? 2 : 1
  for (let day = 1; day <= 7; day++) if (posts.filter(item => item.day === day).length !== count) {
    throw new AppError(`第 ${day} 天的原创文案条数不符合要求。可重试本节点。`, 422)
  }
}

export function checkedInstagramStage(task: InstagramStage, value: Data, input: Data): Data {
  const result = (input.noteCards === true && task === 'ig-design' ? xhsDesign : stages[task]).safeParse(value)
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map(issue => issue.path.map(String).join('.') || '根对象'))].slice(0, 6)
    throw new AppError(`模型交付缺少字段或格式有误：${fields.join('、')}。`, 422)
  }
  const output = result.data
  if ('cards' in output) {
    const post = Array.isArray(input.posts) ? input.posts[0] : undefined
    if (typeof post?.title !== 'string') throw new AppError('制作图卡前需要一篇可读的文案。', 422)
    const format = xhsEditorialFormat(post.editorialFormat)
    const max = format === 'story' ? 2 : format === 'opinion' ? 3 : 4
    if (output.cards.length > max || format === 'guide' && (output.cards.length !== 4 || output.cards.some(card => card.body.length < 5))) {
      throw new AppError(format === 'guide' ? '教程需要四张有正文的图卡。' : `当前体裁最多 ${max} 张图。`, 422)
    }
    if (format === 'story' && (output.cards.some(card => [...card.title].length > 15 || [...card.body].length > 20) ||
        output.visualPlans?.some(plan => plan.diagram))) throw new AppError('娱乐分镜使用简短对白和整幅画面，去掉步骤图和长段文字。', 422)
    return { ...output, editorialFormat: format, designs: [{ title: post.title, designBrief: output.text }] }
  }
  if ('sources' in output) {
    const evidence = [input.posts, input.accounts, input.webSources, input.ownPosts].flatMap(value => Array.isArray(value) ? value : [])
    const urls = new Set(evidence.map(item => item?.url))
    if (output.sources.some((source: string) => !urls.has(source))) throw new AppError('调研引用应来自已提交的证据链接。', 422)
    const ranked = Array.isArray(input.posts) ? input.posts.filter(post => Number.isInteger(post.rank)) : []
    if (ranked.length && (output.reviews?.length !== ranked.length || ranked.some(post =>
      !output.reviews?.some(review => review.rank === post.rank && review.url === post.url)))) {
      throw new AppError('需要逐条分析实际入榜内容，reviews 中每个 rank 和 url 必须与输入一一对应。', 422)
    }
  }
  if ('bio' in output) {
    checkPostDays(output.posts, input)
    const captions = output.posts.map(post => post.caption.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu, ''))
    if (new Set(captions).size !== captions.length) throw new AppError('有重复文案。每条稿件需要独立的场景、例子或结论。', 422)
    if (input.healthReference && output.posts.some(post => /(?:\bBMI\b|体脂率|腰围|公斤|千卡|\bkcal\b|\d+\s*(?:kg|cm)|(?:每天|每周)\s*\d+|减肥药|断食|代餐)/iu.test(post.title + post.caption))) {
      throw new AppError('本篇是生活习惯科普，请去掉体重自测、具体数字和减重方案，只写规律饮食、舒适活动、休息和合适的求助方式。', 422)
    }
    output.posts.sort((a: {day: number}, b: {day: number}) => a.day - b.day)
  }
  if ('designs' in output || 'slots' in output) {
    const items = 'designs' in output ? output.designs : output.slots
    const posts = Array.isArray(input.posts) ? input.posts : []
    if (input.pilot === true && items.length === 1 && posts.length === 1 && typeof posts[0]?.title === 'string') {
      items[0].title = posts[0].title
    }
    if (!posts.length || items.length !== posts.length || items.some((item, i) => item.title !== posts[i]?.title)) {
      throw new AppError('交付顺序和标题需逐条对应文案。', 422)
    }
    if ('slots' in output && new Set(output.slots.map((item, i) => `${posts[i].day}/${item.time}`)).size !== items.length) {
      throw new AppError('同一天的帖子需安排在不同时间。', 422)
    }
  }
  if ('replyDrafts' in output) {
    const originals = (Array.isArray(input.comments) ? input.comments : []).map(item => item?.text).sort()
    const drafted = output.replyDrafts.map(item => item.comment).sort()
    const normalized = output.replyDrafts.map(item => item.reply.toLowerCase().replace(/[\s\p{P}]+/gu, ''))
    if (JSON.stringify(originals) !== JSON.stringify(drafted) || new Set(normalized).size !== normalized.length) {
      throw new AppError('请逐条回复已提供的评论，每条回复需不同。', 422)
    }
  }
  return output
}

export function sampleInstagramStage(task: InstagramStage, input: Data): Data {
  const posts = Array.isArray(input.posts) ? input.posts : []
  const accounts = Array.isArray(input.accounts) ? input.accounts : []
  switch (task) {
    case 'ig-research': return { text: `「${input.niche}」的样例证据显示，演示和前后对比值得测试。`, angles: ['用一个例子解释做法', '做一张前后对照卡', '为入门读者做清单'], sources: [posts[0]?.url, accounts[0]?.url].filter(Boolean) }
    case 'ig-writer': {
      if (input.pilot === true) return {
        text: '用同一张纸展示从写满到留出空格的区别。', bio: '记录我做手帐时试过的简单方法。',
        posts: [{ day: 1, title: '手帐总写不完，先只留三格', caption: '打开你手上的本子，在下一页划三格。\n\n第一格写今天非做不可的一件事，第二格记空出来的时间，第三格先留白。晚上划掉已完成的事，顺手写一句哪里最容易卡住。\n\n用自己的本子拍一张前后对照。试一天，看看哪一格最常空着。',
          experiment: '首图同时展示写满和留白，会让入门读者更快理解这套方法。', measure: '发布 24 小时后查看收藏数，记录评论里最常问的一步。' }],
      }
      const batch = sampleInstagramBatch(input)
      return { text: batch.text, bio: batch.bio, posts: batch.posts.map(({ day, title, caption }) => ({ day, title, caption })) }
    }
    case 'ig-design': return { text: '样例视觉规范：统一封面与步骤卡。', designs: posts.map(({ title }: Data) => ({ title, designBrief: `1080×1350，封面标题「${title}」，第二张展示一个对比，末卡用自制图标。` })) }
    case 'ig-schedule': return { text: '样例时段，用实际受众活跃时间复核。', slots: posts.map(({ title, day }: Data, index: number, all: Data[]) =>
      ({ title, time: day === all[index - 1]?.day ? '20:00' : '12:30', format: '轮播' })) }
    case 'ig-community': {
      const { text, replyDrafts, replyGuidelines, monetization } = sampleInstagramBatch(input)
      return { text, replyDrafts, replyGuidelines, monetization, watchCriteria: ['保存与实际选题相关且可记录互动指标的来源。'] }
    }
  }
}

const renderedCard = z.object({ title: words, body: z.string(), url: z.string().regex(/^\/api\/artifacts\/[a-f\d-]{36}\.png$/) })

export function assembleInstagramReview(input: Data, noteCards = false): Data {
  const branches = z.object({ 'ig-writer': stages['ig-writer'], 'ig-design': stages['ig-design'],
    'ig-schedule': stages['ig-schedule'], 'ig-community': noteCards ? stages['ig-community'].optional() : stages['ig-community'] }).safeParse(input.branches)
  if (!branches.success) throw new AppError('审批缺少文案、视觉、排期或互动产物。')
  const { 'ig-writer': writer, 'ig-design': design, 'ig-schedule': schedule, 'ig-community': community } = branches.data
  if (design.designs.length !== writer.posts.length || schedule.slots.length !== writer.posts.length) throw new AppError('文案、视觉和排期数量不一致。')
  const images = noteCards ? z.array(renderedCard).min(1).max(4).parse((input.branches as Record<string, Data>)['ig-design'].images) : undefined
  const rawVisuals = (input.branches as Record<string, Data>)['ig-design'].visuals
  const visuals = rawVisuals === undefined ? undefined : z.array(z.object({
    url: z.string().regex(/^\/api\/artifacts\/[a-f\d-]{36}\.(?:png|jpeg|webp)$/), alt: words,
  })).length(writer.posts.length).parse(rawVisuals)
  return { text: writer.text, bio: writer.bio, posts: writer.posts.map((post, i) => ({
    ...post, designBrief: design.designs[i].designBrief, time: schedule.slots[i].time, format: schedule.slots[i].format,
    ...(images ? { images } : {}),
    ...(visuals ? { generatedVisual: visuals[i] } : {}),
  })), replyGuidelines: community?.replyGuidelines ?? [], replyDrafts: community?.replyDrafts ?? [], watchCriteria: community?.watchCriteria ?? [], monetization: community?.monetization ?? [] }
}

export function validateInstagramReview(review: Data, evidence: Data, staged: boolean, noteCards = false) {
  checkedBatch(review, evidence)
  if (!staged) return
  checkedInstagramStage('ig-schedule', { text: review.text, slots: review.posts }, { posts: review.posts })
  if (!noteCards) checkedInstagramStage('ig-community', { ...review, text: review.text }, { comments: evidence.comments })
}

export function deliveryPack(batch: Data, evidence?: Data) {
  const startDate = typeof evidence?.startDate === 'string' && evidence.startDate ? evidence.startDate : undefined
  const calendar = Array.isArray(batch.posts) ? batch.posts.map(post => ({
    ...post, ...(startDate ? { date: new Date(Date.parse(startDate) + (Number(post.day) - 1) * 86400000).toISOString().slice(0, 10) } : {}),
  })) : []
  return { ...batch, calendar, researchEvidence: evidence, targetPlatform: evidence?.targetPlatform ?? 'instagram', delivery: { kind: 'export', status: '待交接至目标平台' } }
}
