import type { ValidationOutcome, ValidatorViolation } from '../../shared/contracts.ts'

const AI_CLICHES: Array<{ phrase: string; suggestion: string }> = [
  { phrase: '在当今', suggestion: '删去宏大时代背景铺垫，直接从具体读者的动作或问题开场' },
  { phrase: '快节奏的', suggestion: '用具体的日常时刻（如下班后、临考前两周）替代空泛形容' },
  { phrase: '总而言之', suggestion: '直接给出最后一条具体判断或动作，无需套话收尾' },
  { phrase: '综上所述', suggestion: '删去公文式总结连接词' },
  { phrase: '不难发现', suggestion: '直接写出观察到的具体事实，不必替读者下结论' },
  { phrase: '值得注意的是', suggestion: '直接陈述该注意事项及其后果' },
  { phrase: '需要指出的是', suggestion: '直接写出核心限定条件' },
  { phrase: '毫无疑问', suggestion: '去掉绝对化修饰词，用证据支撑判断' },
  { phrase: '众所周知', suggestion: '删去空洞共识铺垫' },
  { phrase: '赋能', suggestion: '改用具体动词：帮谁省了哪一步、解决了什么问题' },
  { phrase: '抓手', suggestion: '改用具体对象：哪张表、哪个指标、哪一步动作' },
  { phrase: '闭环', suggestion: '直接说明做完后怎么检查结果' },
  { phrase: '底层逻辑', suggestion: '直接写出背后的具体原因或机制' },
  { phrase: '不仅如此', suggestion: '自然衔接下一条事实，减少机械递进词' },
  { phrase: '与此同时', suggestion: '减少书面连接词堆砌' },
  { phrase: '不容错过', suggestion: '去掉营销感口号，改写具体收益' },
  { phrase: '全面提升', suggestion: '说明具体改善哪一个细节' },
  { phrase: '深度解析', suggestion: '直接亮出核心拆解点' },
  { phrase: '让我们一起来看看', suggestion: '删去导游式过渡句，直接进入正文' },
  { phrase: '希望对你有所帮助', suggestion: '删去客套结语，停在具体动作或场景处' },
  { phrase: '欢迎在评论区留言', suggestion: '若需互动，改问一个与正文细节相关的具体小问题，或直接收尾' },
  { phrase: '点赞收藏关注', suggestion: '去掉硬性求三连话术' },
  { phrase: '事半功倍', suggestion: '用省下多少步骤或避开什么坑替代成语套话' },
  { phrase: '至关重要', suggestion: '直接说明不做这一步会出什么问题' },
]

// Generalized ungrounded first-person experiential assertion detector
// (replaces legacy specimen-overfitted photo-album regexes!)
const UNGROUNDED_FIRST_PERSON = /(?:我|我们|笔者|博主)(?:自己)?(?:亲测|实测|亲自试过|试用了[一二三四五六七八九十百\d]+|前几天遇到|上周刚经历|昨天刚试|用下来发现)|我的(?:粉丝|读者)(?:群|后台|私信)里经常/u

export interface AiScoreOptions {
  threshold?: number
  forbidFabricatedExperience?: boolean
  allowFirstPersonExperience?: boolean
  burstinessExempt?: boolean
}

export function evaluateCnAiScore(text: string, options: AiScoreOptions = {}): ValidationOutcome {
  const threshold = options.threshold ?? 45
  const cleanText = text.trim()
  let score = 50
  const errors: ValidatorViolation[] = []
  const warnings: ValidatorViolation[] = []

  if (!cleanText) {
    return {
      validator: 'cn-ai-score',
      passed: false,
      exitCode: 1,
      score: 0,
      maxScore: 50,
      errors: [{ rule: 'empty-copy', level: 'error', message: '待检文案为空' }],
      warnings: [],
      summary: '文案为空，人味评分 0/50',
    }
  }

  // 1. AI Cliche scan
  let clichePenalty = 0
  for (const { phrase, suggestion } of AI_CLICHES) {
    if (cleanText.includes(phrase)) {
      clichePenalty = Math.min(18, clichePenalty + 3)
      warnings.push({
        rule: 'ai-cliche',
        level: 'warning',
        message: `检测到典型 AI 套话「${phrase}」`,
        snippet: phrase,
        suggestion,
      })
    }
  }
  score -= clichePenalty

  // 2. Formulaic contrast & mechanical triplet structures
  const notButMatches = [...cleanText.matchAll(/不是[^，。！？\n]{1,28}[，,]?\s*而是/gu)]
  if (notButMatches.length >= 2) {
    score -= Math.min(10, notButMatches.length * 3)
    warnings.push({
      rule: 'formula-not-but',
      level: 'warning',
      message: `全文重复使用 ${notButMatches.length} 次「不是……而是……」公式化对立句式`,
      snippet: notButMatches[0][0],
      suggestion: '保留最关键的一处判断，其余改为直接陈述具体做法或事实。',
    })
  }

  if (/首先[，,][\s\S]{4,240}其次[，,][\s\S]{4,240}最后[，,]/u.test(cleanText)) {
    score -= 4
    warnings.push({
      rule: 'formula-triplet',
      level: 'warning',
      message: '检测到「首先…其次…最后…」八股三段式连接',
      suggestion: '用具体动作或场景推进段落，删掉机械顺序词。',
    })
  }

  // 3. Sentence length variance (Burstiness check)
  const sentences = cleanText
    .replace(/^#{1,4}\s+.*$/gm, '')
    .split(/[。！？!?]+/)
    .map(s => s.replace(/\s+/g, '').trim())
    .filter(s => s.length >= 4)

  if (!options.burstinessExempt && cleanText.length >= 160 && sentences.length >= 6) {
    const lengths = sentences.map(s => Array.from(s).length)
    const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length
    const variance = lengths.reduce((acc, len) => acc + (len - mean) ** 2, 0) / lengths.length
    const stdDev = Math.sqrt(variance)
    if (stdDev < 5.2) {
      score -= 4
      warnings.push({
        rule: 'low-burstiness',
        level: 'warning',
        message: `句长变化度偏低（标准差 ${stdDev.toFixed(1)}），句式节奏过于整齐机械`,
        suggestion: '穿插 6–10 字的短句停顿或直接判断，打破等长长句。',
      })
    }
  }

  // 4. Ungrounded first-person experiential fabrication
  if (options.forbidFabricatedExperience !== false && !options.allowFirstPersonExperience) {
    const hit = UNGROUNDED_FIRST_PERSON.exec(cleanText)
    if (hit) {
      score -= 10
      errors.push({
        rule: 'unverified-first-person',
        level: 'error',
        message: `检测到未经资料证实的第一人称亲身经历断言：「${hit[0]}」`,
        snippet: hit[0],
        suggestion: '不要虚构「亲测/实测/粉丝私信」经历；改为明确标示的假设场景，或使用「我更看重/我倾向于」表达主观取舍。',
      })
    }
  }

  // 5. Mechanical quote / exclamation density
  const quoteHits = (cleanText.match(/[“”「」]/g)?.length ?? 0) / 2
  const charCount = Math.max(1, Array.from(cleanText).length)
  if (quoteHits > 8 && quoteHits / (charCount / 300) > 7) {
    score -= 2
    warnings.push({
      rule: 'excessive-quotes',
      level: 'warning',
      message: `引号包裹词汇过密（共 ${Math.round(quoteHits)} 处），有明显大模型强调腔`,
      suggestion: '只保留真正需要专名界定或直接引语的引号，普通词语直接裸写。',
    })
  }

  const finalScore = Math.max(0, Math.min(50, Math.round(score)))
  if (finalScore < threshold) {
    errors.push({
      rule: 'ai-score-below-threshold',
      level: 'error',
      message: `文案人味评分 ${finalScore}/50 低于放行阈值 ${threshold}/50`,
      suggestion: warnings.slice(0, 4).map(w => `${w.message}（${w.suggestion ?? '请改写'}）`).join('；'),
    })
  }

  const passed = errors.length === 0 && finalScore >= threshold
  return {
    validator: 'cn-ai-score',
    passed,
    exitCode: passed ? 0 : 1,
    score: finalScore,
    maxScore: 50,
    errors,
    warnings,
    summary: `文案人味 Gate 评分 ${finalScore}/50（阈值 ${threshold}/50，${passed ? '通过' : '需改写去 AI 味'}）`,
  }
}
