import { resolveContentStyle, type ContentStyleId, type VisualAestheticId } from '../shared/contentStyles.ts'
import type { Skill } from '../shared/workbench.ts'

const AESTHETIC_RECIPES: Record<VisualAestheticId, {
  styleName: string
  mediumAndLens: string
  lightingAndTexture: string
  compositionRule: string
}> = {
  'clean-editorial-photo': {
    styleName: '知识干货 · 自然光编辑纪实与清爽质感',
    mediumAndLens: '50mm 标准定焦自然视角或干净的编辑部平面手绘插画，真实桌面器物与纸本肌理，色彩克制清透。',
    lightingAndTexture: '柔和北向漫射窗光，哑光纸张与自然木纹/织物表面，真实微弱阴影过渡，零塑料反光。',
    compositionRule: '三分法或黄金焦点构图，前景主体动作清晰可辨，预留 30% 干净呼吸留白作为封面视觉安全区。',
  },
  'cinematic-documentary': {
    styleName: '深度剖析 · 电影感纪实与纽约客式观念构图',
    mediumAndLens: '35mm 人文纪实镜头或《纽约客》风格高阶编辑部观念插画，建筑几何纵深感与克制低饱和色板。',
    lightingAndTexture: '克制的明暗对比自然侧逆光（Chiaroscuro），胶片微颗粒与真实环境空间肌理，沉稳冷静。',
    compositionRule: '利用空间纵深与大小尺度对比呈现结构性张力，单一核心视觉隐喻，拒绝杂乱堆砌。',
  },
  'film-snapshot-contrast': {
    styleName: '娱乐故事 · 35mm 胶片生活抓拍与戏剧反差',
    mediumAndLens: '35mm 便携胶片机抓拍质感（生活现场即兴感），捕捉人物/宠物生动微表情与肢体动作停顿瞬间。',
    lightingAndTexture: '真实室内暖调生活环境光或街角自然日光，保留细微胶片颗粒与真实生活气息。',
    compositionRule: '前景与背景形成戏剧或喜剧反差，视线焦点集中在关键动作或道具结果上，画面讲故事。',
  },
  'indie-risograph-meme': {
    styleName: '抽象玩梗 · 独立孔版插画与冷幽默荒诞反差',
    mediumAndLens: '独立杂志 Risograph 孔版套色手绘插画或冷幽默纪实抓拍，线条松弛灵动，造型带一本正经的荒诞感。',
    lightingAndTexture: '版画纸张油墨噪点肌理或干净单色反差背景，撞色明快但不过饱和。',
    compositionRule: '极简背景衬托夸张主体姿态（“精神状态特写”），一眼看懂笑点与情绪共鸣，大块干净留白。',
  },
  'swiss-minimal-grid': {
    styleName: '犀利观点 · 高对比极简静物与编辑隐喻',
    mediumAndLens: '85mm 中长焦静物编辑摄影或包豪斯极简几何插画，焦点锐利，色彩以高级灰白配单一强调色。',
    lightingAndTexture: '精准轮廓光与干净投影，真实金属、玻璃、纸张物理折射质感。',
    compositionRule: '强视觉中心或左右鲜明对照构图，留出充足负空间强化判断力度。',
  },
  'warm-35mm-lifestyle': {
    styleName: '质感随笔 · 柔和胶片光影与日常呼吸感',
    mediumAndLens: 'Kodak Portra 400 暖调胶片质感或淡彩水粉手绘，温柔记录日常角落、光斑与手边器物。',
    lightingAndTexture: '傍晚黄金时刻斜射阳光或台灯暖光，柔和树影与空气微尘感，温润不刺眼。',
    compositionRule: '松弛不对称构图，留出安静的视觉停顿与情绪呼吸区。',
  },
}

const ANTI_AI_PLASTIC_GUARD = [
  '去 AI 塑料感强制审美红线：严禁赛博朋克霓虹紫蓝光污染、严禁悬浮发光大脑/全息齿轮/发光箭头等廉价科技素材、严禁蜡像般光滑塑料皮肤与僵硬对称假笑摆拍、严禁高饱和廉价渐变背景。',
  '输出一幅完整出版用图片，主角和动作必须具体可辨。画面没有标题、标签、标志或仿真 UI。避免无关装饰、样板桌面、泛用背景和模糊填充。只交付无字插画。',
].join('\n')

function formatSkillGuidance(skill: Skill): string {
  const protocol = skill.protocol
  return [
    `Skill ${skill.name}：${skill.instructions}`,
    protocol?.input && `期望输入：${protocol.input}`,
    protocol?.output && `交付要求：${protocol.output}`,
    ...(protocol?.checks.map(check => `检查：${check}`) ?? []),
    ...skill.references.map(item => item.text),
  ].filter(Boolean).join('\n')
}

export interface CompileVisualPromptInput {
  frame: string
  role: 'cover' | 'inline' | 'social'
  brief: { scene: string; purpose: string; anchor?: string }
  contentStyle?: ContentStyleId | unknown
  contextText?: string
  methods?: Skill[]
  directions?: (string | undefined)[]
  maxChars?: number
}

export function compileVisualPrompt(input: CompileVisualPromptInput): {
  prompt: string
  aesthetic: VisualAestheticId
  styleLabel: string
  skills: Array<{
    id: string
    name: string
    version: number
    characters: number
    mode: 'live'
    references: string[]
    truncated: boolean
  }>
} {
  const styleProfile = resolveContentStyle(
    input.contentStyle,
    [input.contextText, input.brief.scene, input.brief.purpose, ...(input.directions ?? [])].filter(Boolean).join(' '),
  )
  const aesthetic: VisualAestheticId = styleProfile?.defaultVisualAesthetic ?? 'clean-editorial-photo'
  const recipe = AESTHETIC_RECIPES[aesthetic]
  const roleDirective = input.role === 'cover'
    ? '版位职责【主封面】：第一眼在手机双列/列表缩略图中抓人眼球，突出唯一核心视觉主体，边缘留出干净构图安全区。'
    : input.role === 'inline'
      ? '版位职责【正文关键解释图】：紧扣上下文难点，用清晰可见的前后动作、结构关系或正反状态对比帮读者一眼看懂。'
      : '版位职责【社媒独立主视觉】：主体鲜明、生活气息真实，适配移动端信息流停留。'

  const sections = [
    input.frame,
    roleDirective,
    `动态视觉导演风格【${recipe.styleName}】：\n- 媒介与镜头：${recipe.mediumAndLens}\n- 光影与材质：${recipe.lightingAndTexture}\n- 构图法则：${recipe.compositionRule}`,
    `必须看得到的场景：${input.brief.scene}`,
    `画面要让读者理解：${input.brief.purpose}`,
    input.brief.anchor && `原文编辑锚点（只用于理解，不绘制文字）：${input.brief.anchor}`,
    ANTI_AI_PLASTIC_GUARD,
    ...(input.directions ?? []).filter(Boolean).map(direction => `账号或 Agent 的视觉要求：${direction!.slice(0, 1400)}`),
  ].filter((x): x is string => Boolean(x))

  const budget = input.maxChars ?? 11_500
  let remaining = budget - sections.join('\n\n').length
  const methods = (input.methods ?? []).filter(skill => skill.kind !== 'guide')
  const skills = methods.flatMap((skill, index, applicable) => {
    const guidance = formatSkillGuidance(skill)
    const content = guidance.slice(0, Math.max(0, Math.floor(remaining / (applicable.length - index)) - 2))
    if (!content) return []
    remaining -= content.length + 2
    sections.push(content)
    return [{
      id: skill.id,
      name: skill.name,
      version: skill.version,
      characters: content.length,
      mode: 'live' as const,
      references: skill.references.filter(ref => content.includes(ref.text)).map(ref => ref.name),
      truncated: content.length < guidance.length,
    }]
  })

  return {
    prompt: sections.join('\n\n'),
    aesthetic,
    styleLabel: recipe.styleName,
    skills,
  }
}
