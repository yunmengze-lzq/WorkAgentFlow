import { randomUUID } from 'node:crypto'
import { resolveContentStyle, type ContentStyleId } from '../shared/contentStyles.ts'
import type { ExecutionReceipt, ValidationOutcome } from '../shared/contracts.ts'
import { resolveSkillPresentation } from '../shared/skillIcons.ts'
import type { Mode, Provider, Skill, Usage } from '../shared/workbench.ts'
import { connections, imageCompletion, requireConnection, textCompletion } from './providers.ts'
import { buildExecutionReceipt } from './receipts.ts'
import { checkSkillOutput } from './skillChecks.ts'
import type { Store } from './store.ts'
import { AppError } from './validation.ts'
import { evaluateCnAiScore, validateGzhHtml } from './validators/index.ts'
import { compileVisualPrompt } from './visualPromptCompiler.ts'
import { checkedWechatArticle, wechatBody } from './wechatArticle.ts'
import { inspectSocialDeck } from './xhsCards.ts'

export interface SkillInvokeInput {
  prompt: string
  mode?: Mode
  provider?: Provider
  contentStyle?: ContentStyleId
  targetPlatform?: 'wechat' | 'xiaohongshu' | 'douyin' | 'x' | 'generic'
  generateImage?: boolean
}

export interface SkillInvokeResult {
  skillId: string
  skillName: string
  skillVersion: number
  mode: Mode
  contentStyle?: ContentStyleId
  targetPlatform: string
  outputText: string
  compiledVisualPrompt?: string
  previewImageUrl?: string
  renderedHtmlPreview?: string
  protocolChecks: Array<{ skillId: string; skill: string; version: number; passed: boolean; detail: string }>
  aiScore?: ValidationOutcome
  platformValidation?: ValidationOutcome
  receipt: ExecutionReceipt
  usage: Usage[]
  elapsedMs: number
}

export async function invokeSkillSandbox(
  store: Store,
  artifactDirectory: string,
  skill: Skill,
  input: SkillInvokeInput,
): Promise<SkillInvokeResult> {
  if (skill.kind === 'guide') {
    throw new AppError('该条目为外部运行时工具指南（只读参考文档），请在「设置 → 平台接入 → 研究工具」调试或选择可执行文档 Skill。', 422)
  }
  const startedAt = Date.now()
  const prompt = input.prompt.trim()
  if (!prompt) throw new AppError('请输入用于验证 Skill 效果的测试主题或素材。', 422)

  const avail = connections()
  const mode: Mode = input.mode ?? (avail.deepseek || avail.openai ? 'live' : 'sample')
  const targetPlatform = input.targetPlatform ?? 'generic'
  const presentation = resolveSkillPresentation(skill)
  const styleProfile = resolveContentStyle(input.contentStyle, `${skill.name} ${prompt}`)
  const usage: Usage[] = []

  let outputText = ''
  let compiledVisualPrompt: string | undefined
  let previewImageUrl: string | undefined

  if (presentation.category === 'visual') {
    const compiled = compileVisualPrompt({
      frame: targetPlatform === 'wechat'
        ? '公众号横幅封面 960×420。以画面中央为视觉重心，让主体在方形缩略图也容易识别。'
        : '小红书 3:4 竖版主视觉首图。单一清晰主体，顶部或底部预留干净呼吸安全区。',
      role: 'cover',
      brief: {
        scene: prompt.slice(0, 320),
        purpose: `直观传达「${prompt.slice(0, 48)}」的核心主题与真实情境质感`,
        anchor: prompt.slice(0, 28),
      },
      contentStyle: styleProfile?.id,
      contextText: prompt,
      methods: [skill],
    })
    compiledVisualPrompt = compiled.prompt

    if (mode === 'live' && input.generateImage && (avail.seedream || avail.openai)) {
      const imgProvider = input.provider === 'seedream' || input.provider === 'openai'
        ? input.provider
        : avail.seedream ? 'seedream' : 'openai'
      requireConnection(imgProvider, skill.name)
      const img = await imageCompletion({
        provider: imgProvider,
        prompt: compiled.prompt,
        landscape: targetPlatform === 'wechat',
        portrait: targetPlatform !== 'wechat',
        directory: artifactDirectory,
        onUsage: u => usage.push(u),
      })
      previewImageUrl = img.url
    }

    outputText = [
      `【视觉导演风格路由】${compiled.styleLabel}`,
      previewImageUrl ? `【实测生图结果】已生成无字封面图：${previewImageUrl}` : '【提示词编译完成】已按去 AI 塑料感规范生成完整导演级生图提示词。',
      '',
      '--- 编译后的完整生图 Prompt ---',
      compiled.prompt,
    ].join('\n')
  } else if (mode === 'sample') {
    const sampleByStyle = styleProfile?.id === 'meme_abstract'
      ? `周一早八打开电脑的那一刻，人还在工位，魂已经在工位下面躺平了。\n\n围绕「${prompt.slice(0, 36)}」，很多人以为缺的是全套方法论，其实缺的只是一个“先花三分钟把最烦那一步糊弄过去”的启动开关。\n\n别一上来就立宏大计划。先把今天唯一不能拖的一件小事挑出来做完，剩下的随缘——毕竟能准时关电脑就已经赢过 80% 的精神内耗了。\n\n参考来源：工作台 Skill 沙盒测试样例`
      : styleProfile?.id === 'deep_dive'
        ? `很多人讨论「${prompt.slice(0, 36)}」时只盯着表面热度，却忽略了真正决定成败的隐性成本账。\n\n## 一、表象背后的真实约束\n\n从公开可查的一手样本来看，凡是能长期跑通的方案，都在第一步主动砍掉了非核心动作，把精力集中在唯一可复验的指标上。\n\n## 二、可执行的结构性判断\n\n与其盲目堆砌工具，不如先核对输入条件与交付边界：明确哪一步必须人工把关，哪一步可以标准化复用。\n\n下一步建议：挑一个最近刚做过的真实案例，按上述两项标准做一次十分钟复盘。\n\n参考来源：工作台 Skill 沙盒测试样例`
        : `遇到「${prompt.slice(0, 36)}」卡壳时，最省力的办法不是重头学一遍理论，而是先拿一张清单核对三个关键动作。\n\n## 核心实操三步\n\n1. 先划定适用前提：确认当前手头已有的真实素材与目标受众。\n2. 用一个具体例子跑通最小闭环，记录耗时最长的卡点。\n3. 对照验收标准删去套话与无效装饰。\n\n今天就可以选一件手头重复发生的小任务，按这三步试跑一次。\n\n参考来源：工作台 Skill 沙盒测试样例（https://support.apple.com/zh-cn）`
    outputText = sampleByStyle
  } else {
    const textProvider: 'deepseek' | 'openai' = input.provider === 'openai' && avail.openai
      ? 'openai'
      : avail.deepseek ? 'deepseek' : 'openai'
    requireConnection(textProvider, skill.name)

    const protocolBlock = skill.protocol
      ? [
        `期望输入：${skill.protocol.input}`,
        `期望交付：${skill.protocol.output}`,
        ...(skill.protocol.checks.length ? [`必须满足的检查项：\n- ${skill.protocol.checks.join('\n- ')}`] : []),
      ].join('\n')
      : ''

    const platformBlock = targetPlatform === 'wechat'
      ? '目标平台为【微信公众号】：使用清爽的自然段、有信息增量的 ## 小标题与重点短句，禁止社媒标签堆砌。'
      : targetPlatform === 'xiaohongshu'
        ? '目标平台为【小红书】：首行直击具体处境或反差观点，段落短促好扫读，结尾不硬求三连。'
        : targetPlatform === 'douyin'
          ? '目标平台为【短视频口播/分镜】：给出前 3 秒画面钩子 + 自然上口的短句口播词。'
          : targetPlatform === 'x'
            ? '目标平台为【X / 独立短帖】：125 字以内独立成篇，首句亮判断并给一个具体例子。'
            : ''

    const instructions = [
      `你正在显式执行并验证 Skill「${skill.name}」（v${skill.version}）。严格遵循以下 Skill 方法论与交付协议产出成品正文，不要输出任何“好的，以下是…”等解释性寒暄：`,
      skill.instructions,
      ...skill.references.slice(0, 3).map(ref => `参考文档（${ref.name}）：\n${ref.text.slice(0, 6000)}`),
      protocolBlock,
      styleProfile?.copyDirective,
      platformBlock,
      '通用红线：严禁使用“在当今快节奏的时代/总而言之/综上所述/赋能/抓手/闭环”等 AI 套话；未经输入明确提供个人经历时，不编造“我亲测/我的粉丝”。若输入包含来源则在文末或句中自然保留真实出处说明。',
    ].filter(Boolean).join('\n\n')

    const generated = await textCompletion({
      provider: textProvider,
      instructions,
      input: prompt,
      maxOutput: 2400,
      onUsage: u => usage.push(u),
    })
    outputText = generated.text.trim()
  }

  const syntheticData = {
    text: outputText,
    caption: outputText,
    sources: ['Skill 显式验证沙盒'],
    decision: 'approve',
    feedback: outputText.slice(0, 120),
    ...(previewImageUrl ? { image: { url: previewImageUrl } } : {}),
  }

  const protocolChecks = checkSkillOutput([skill], syntheticData)
  const outcomes: ValidationOutcome[] = []

  let aiScore: ValidationOutcome | undefined
  if (presentation.category !== 'visual') {
    aiScore = evaluateCnAiScore(outputText, {
      threshold: styleProfile?.aiScoreAdjustment.minThreshold ?? 36,
      burstinessExempt: styleProfile?.aiScoreAdjustment.burstinessExempt,
    })
    outcomes.push(aiScore)
  }

  let platformValidation: ValidationOutcome | undefined
  let renderedHtmlPreview: string | undefined
  if (targetPlatform === 'wechat' && presentation.category !== 'visual') {
    const article = checkedWechatArticle({
      title: prompt.slice(0, 24) || skill.name.slice(0, 24),
      digest: outputText.replace(/\s+/g, ' ').slice(0, 80),
      caption: outputText,
      layout: styleProfile?.id === 'deep_dive' ? 'analysis' : styleProfile?.id === 'warm_narrative' ? 'column' : 'guide',
    })
    renderedHtmlPreview = wechatBody(article.caption, article)
    platformValidation = validateGzhHtml(renderedHtmlPreview)
    outcomes.push(platformValidation)
  } else if (targetPlatform === 'xiaohongshu' && presentation.category === 'layout') {
    const paragraphs = outputText.split(/\n{2,}/).map(s => s.trim()).filter(Boolean).slice(0, 4)
    const cards = (paragraphs.length ? paragraphs : [outputText]).map((p, idx) => ({
      title: (idx === 0 ? prompt : `要点 ${idx}`).slice(0, 16),
      body: p.replace(/^#+\s*/, '').slice(0, 95),
    }))
    platformValidation = inspectSocialDeck(cards, { format: cards.length === 4 ? 'guide' : 'opinion' }).validation
    outcomes.push(platformValidation)
  }

  if (protocolChecks.some(c => !c.passed)) {
    outcomes.push({
      validator: 'skill-protocol',
      passed: false,
      exitCode: 1,
      errors: protocolChecks.filter(c => !c.passed).map(c => ({
        rule: c.skillId,
        level: 'error' as const,
        message: `${c.skill} 协议检查未满足：${c.detail}`,
      })),
      warnings: [],
      summary: 'Skill 协议检查存在未达标项',
    })
  } else if (!outcomes.length) {
    outcomes.push({
      validator: 'skill-protocol',
      passed: true,
      exitCode: 0,
      errors: [],
      warnings: [],
      summary: `Skill「${skill.name}」显式调用与协议检查通过`,
    })
  }

  const runId = `skill-sandbox-${randomUUID()}`
  const receipt = buildExecutionReceipt({
    runId,
    nodeId: `sandbox:${skill.id}`,
    attemptNumber: 1,
    platform: targetPlatform,
    skillId: skill.id,
    skillVersion: skill.version,
    invoked: true,
    retryCount: 0,
    outcomes,
    artifacts: previewImageUrl ? [previewImageUrl] : [],
  })
  store.recordReceipt(receipt)

  return {
    skillId: skill.id,
    skillName: skill.name,
    skillVersion: skill.version,
    mode,
    contentStyle: styleProfile?.id,
    targetPlatform,
    outputText,
    compiledVisualPrompt,
    previewImageUrl,
    renderedHtmlPreview,
    protocolChecks,
    aiScore,
    platformValidation,
    receipt,
    usage,
    elapsedMs: Date.now() - startedAt,
  }
}
