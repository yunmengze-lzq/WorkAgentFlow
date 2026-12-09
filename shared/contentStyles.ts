export type ContentStyleId =
  | 'knowledge'
  | 'deep_dive'
  | 'entertainment'
  | 'meme_abstract'
  | 'sharp_opinion'
  | 'warm_narrative'

export type VisualAestheticId =
  | 'clean-editorial-photo'
  | 'cinematic-documentary'
  | 'film-snapshot-contrast'
  | 'indie-risograph-meme'
  | 'swiss-minimal-grid'
  | 'warm-35mm-lifestyle'

export interface ContentStyleProfile {
  id: ContentStyleId
  label: string
  badge: string
  summary: string
  copyDirective: string
  aiScoreAdjustment: {
    minThreshold: number
    burstinessExempt?: boolean
    allowColloquialFragments?: boolean
  }
  defaultVisualAesthetic: VisualAestheticId
  xhsVisualSystem: 'swiss-editorial' | 'warm-magazine' | 'clean-tech' | 'story-cinema'
}

export const CONTENT_STYLES: Record<ContentStyleId, ContentStyleProfile> = {
  knowledge: {
    id: 'knowledge',
    label: '知识干货 · 清单实操',
    badge: '知识分享',
    summary: '把复杂概念拆成“适用前提 + 三步动作 + 避坑对照”，高收藏导向。',
    copyDirective: [
      '【风格契约：知识干货 · 清单实操】',
      '1. 首句直接亮出读者能拿走的具体工具、步骤或省时结果，零寒暄铺垫。',
      '2. 用“前置条件 → 核心步骤 → 常见踩坑正反例”推进，每个要点绑定一个可验证的真实细节。',
      '3. 删除空洞方法论黑话（赋能、抓手、闭环），所有动词换成手头可立刻执行的动作。',
    ].join('\n'),
    aiScoreAdjustment: { minThreshold: 38 },
    defaultVisualAesthetic: 'clean-editorial-photo',
    xhsVisualSystem: 'clean-tech',
  },
  deep_dive: {
    id: 'deep_dive',
    label: '深度剖析 · 底层洞察',
    badge: '深度剖析',
    summary: '剥离热闹表象，拆解机制、成本账与利益结构，克制冷峻的编辑部判断。',
    copyDirective: [
      '【风格契约：深度剖析 · 底层洞察】',
      '1. 以一个反常现象或矛盾切口进入，迅速提出核心追问：真正的约束条件或利益账在哪里？',
      '2. 严格区分“一手可核实事实”与“作者推演判断”，用对比结构、成本/效率拆解支撑论点，不靠感叹号煽情。',
      '3. 语言克制锋利，像资深行业主笔给同行写内参：删掉公文套话与万能排比，结尾停在最具启发性的结构性判断上。',
    ].join('\n'),
    aiScoreAdjustment: { minThreshold: 40 },
    defaultVisualAesthetic: 'cinematic-documentary',
    xhsVisualSystem: 'swiss-editorial',
  },
  entertainment: {
    id: 'entertainment',
    label: '娱乐故事 · 反差吐槽',
    badge: '娱乐内容',
    summary: '第一句进冲突名场面，靠人物原话对白、细节和戏剧反转推进，笑点落地即停。',
    copyDirective: [
      '【风格契约：娱乐故事 · 反差吐槽】',
      '1. 第一句直接切入最有戏剧张力或最好笑的一幕现场，不交代漫长背景。',
      '2. 多用动作白描、原话式短对白与一本正经的反差细节带出节奏，句子长短错落。',
      '3. 严禁在故事结尾强行升华人生哲理、上价值、列教程或求三连；反转或槽点落地的瞬间干脆收尾。',
    ].join('\n'),
    aiScoreAdjustment: { minThreshold: 35, burstinessExempt: true, allowColloquialFragments: true },
    defaultVisualAesthetic: 'film-snapshot-contrast',
    xhsVisualSystem: 'story-cinema',
  },
  meme_abstract: {
    id: 'meme_abstract',
    label: '抽象玩梗 · 网感嘴替',
    badge: '抽象玩梗',
    summary: '年轻态互联网嘴替，精准生活痛点夸张化、冷幽默神转折，拒绝爹味说教与尬梗。',
    copyDirective: [
      '【风格契约：抽象玩梗 · 网感嘴替】',
      '1. 做读者的“互联网嘴替”：精准捕捉当代人精神状态与荒诞日常切片，用平静的语气说出最离谱却最真实的反差。',
      '2. 允许冷幽默留白、神转折短句、自嘲式解构（如“表面稳如老狗，内心已经提交辞呈草稿”式生活化比喻），但严禁堆砌过时老梗、烂俗谐音或强行装年轻。',
      '3. 绝对禁止 AI 播音腔、爹味说教、“总而言之”式总结或正能量鸡汤收尾；留一句值得截图发给朋友的吐槽或共鸣即可。',
    ].join('\n'),
    aiScoreAdjustment: { minThreshold: 34, burstinessExempt: true, allowColloquialFragments: true },
    defaultVisualAesthetic: 'indie-risograph-meme',
    xhsVisualSystem: 'story-cinema',
  },
  sharp_opinion: {
    id: 'sharp_opinion',
    label: '犀利观点 · 反共识思辨',
    badge: '犀利观点',
    summary: '开篇亮出鲜明取舍，用一个高频真实反例击穿流行套路，边界清晰。',
    copyDirective: [
      '【风格契约：犀利观点 · 反共识思辨】',
      '1. 前两句亮出作者明确的主观判断或取舍（「我更看重……」「与其……不如直接……」），不和稀泥。',
      '2. 给出一处具体的反例或边界条件，说明为什么流行做法在真实场景下会失效。',
      '3. 观点鲜明但不极端武断，涉及客观数据与规则依然严守证据边界。',
    ].join('\n'),
    aiScoreAdjustment: { minThreshold: 38 },
    defaultVisualAesthetic: 'swiss-minimal-grid',
    xhsVisualSystem: 'swiss-editorial',
  },
  warm_narrative: {
    id: 'warm_narrative',
    label: '质感随笔 · 情绪共鸣',
    badge: '质感随笔',
    summary: '从一处日常微光切片进入，舒缓留白，像深夜与老友交谈的呼吸感。',
    copyDirective: [
      '【风格契约：质感随笔 · 情绪共鸣】',
      '1. 从一个带感官细节的日常画面（光线、声音、手头小动作）自然切入，不喊口号。',
      '2. 保持温和诚实的叙述呼吸感，多留白、少形容词堆砌，不用编号清单打断情绪流。',
      '3. 结尾轻轻落回开篇的具体物件或心境，不强加行动号召。',
    ].join('\n'),
    aiScoreAdjustment: { minThreshold: 38 },
    defaultVisualAesthetic: 'warm-35mm-lifestyle',
    xhsVisualSystem: 'warm-magazine',
  },
}

export const CONTENT_STYLE_LIST: ContentStyleProfile[] = Object.values(CONTENT_STYLES)

export function isContentStyleId(value: unknown): value is ContentStyleId {
  return typeof value === 'string' && Object.hasOwn(CONTENT_STYLES, value)
}

export function resolveContentStyle(explicitStyle?: unknown, contextText = ''): ContentStyleProfile | undefined {
  if (isContentStyleId(explicitStyle)) return CONTENT_STYLES[explicitStyle]
  const text = contextText.trim()
  if (!text) return undefined
  if (/抽象|玩梗|热梗|嘴替|发疯|精神状态|搞笑梗图/u.test(text)) return CONTENT_STYLES.meme_abstract
  if (/娱乐|吃瓜|吐槽|搞笑|反转故事|段子/u.test(text)) return CONTENT_STYLES.entertainment
  if (/深度剖析|底层逻辑|深度解读|商业拆解|行业洞察|机制分析/u.test(text)) return CONTENT_STYLES.deep_dive
  if (/犀利观点|反共识|思辨|锐评/u.test(text)) return CONTENT_STYLES.sharp_opinion
  if (/随笔|治愈|共鸣|夜读|散文/u.test(text)) return CONTENT_STYLES.warm_narrative
  if (/知识分享|干货|实操清单|保姆级|步骤教程|科普/u.test(text)) return CONTENT_STYLES.knowledge
  return undefined
}
