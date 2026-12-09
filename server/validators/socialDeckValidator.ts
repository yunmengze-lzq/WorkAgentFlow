import type { ValidationOutcome, ValidatorViolation } from '../../shared/contracts.ts'
import type { XhsEditorialFormat } from '../../shared/xiaohongshu.ts'

export const DECK_BOARD = {
  width: 1080,
  height: 1440,
  safeX: 88,
  safeTop: 92,
  footerTopY: 1320,
  minFooterGap: 32,
  minBodyFontSize: 30,
  minMetaFontSize: 22,
  minTitleContentGap: 28,
} as const

export interface SocialCardLayoutMetrics {
  index: number
  title: string
  body: string
  titleLines: string[]
  bodyLines: string[]
  titleFontSize: number
  bodyFontSize: number
  titleTopY: number
  titleBottomY: number
  contentTopY: number
  contentBottomY: number
  artworkBox?: { x: number; y: number; width: number; height: number }
}

export function validateSocialDeck(
  cards: { title: string; body: string }[],
  metrics: SocialCardLayoutMetrics[],
  format: XhsEditorialFormat = 'guide',
): ValidationOutcome {
  const errors: ValidatorViolation[] = []
  const warnings: ValidatorViolation[] = []

  if (!cards.length || cards.length !== metrics.length) {
    return {
      validator: 'social-deck',
      passed: false,
      exitCode: 1,
      errors: [{ rule: 'R0_EMPTY_DECK', level: 'error', message: '卡片组为空或排版度量缺失' }],
      warnings: [],
      summary: '卡片版式校验失败：无有效图卡',
    }
  }

  for (const item of metrics) {
    const tag = `第 ${item.index + 1} 张卡`
    const titleChars = Array.from(item.title.trim()).length
    const bodyChars = Array.from(item.body.trim()).length

    // R1: Boundary Overflow
    if (item.contentBottomY > DECK_BOARD.height - DECK_BOARD.safeTop) {
      errors.push({
        rule: 'R1_OVERFLOW',
        level: 'error',
        message: `${tag}内容纵向溢出安全画布边界（底边 ${Math.round(item.contentBottomY)}px > ${DECK_BOARD.height - DECK_BOARD.safeTop}px）`,
        snippet: item.body.slice(0, 32),
        suggestion: `精简${tag}正文至 75 字以内，确保单卡只讲清一个核心点。`,
      })
    }

    // R2: Footer Collision
    if (item.contentBottomY > DECK_BOARD.footerTopY - DECK_BOARD.minFooterGap) {
      errors.push({
        rule: 'R2_FOOTER_COLLISION',
        level: 'error',
        message: `${tag}正文与底部页脚区发生碰撞（间距仅 ${Math.round(DECK_BOARD.footerTopY - item.contentBottomY)}px < ${DECK_BOARD.minFooterGap}px）`,
        snippet: item.body.slice(-24),
        suggestion: `缩短${tag}正文行数或减少换行，留出底部呼吸安全区。`,
      })
    }

    // R3: Cover Display Typography
    if (item.index === 0 && (titleChars < 2 || titleChars > 24)) {
      errors.push({
        rule: 'R3_SWISS_DISPLAY',
        level: 'error',
        message: `首图主标题字数（${titleChars} 字）超出封面主视觉冲击区间（2–24 字）`,
        snippet: item.title,
        suggestion: '首图大标题浓缩为 6–18 字的一句明确判断或收益。',
      })
    }

    // R4: Minimum Legible Font Size
    if (item.body.trim() && item.bodyFontSize < DECK_BOARD.minBodyFontSize) {
      errors.push({
        rule: 'R4_MIN_FONT_SIZE',
        level: 'error',
        message: `${tag}正文字号被压缩至 ${Math.round(item.bodyFontSize)}px（低于移动端可读底线 ${DECK_BOARD.minBodyFontSize}px）`,
        suggestion: `严禁靠缩小字号硬塞长文，请删减${tag}约 30% 字数。`,
      })
    }

    // R5: 4-Band Density Gaps
    if (format !== 'story' && bodyChars > 110) {
      errors.push({
        rule: 'R5_DENSITY_OVERLOAD',
        level: 'error',
        message: `${tag}单页正文高达 ${bodyChars} 字，违反社交图卡扫读密度上限（≤110 字）`,
        snippet: item.body.slice(0, 30),
        suggestion: `将${tag}长段落拆分为短句要点，每张图卡只承担一项信息任务。`,
      })
    } else if (format === 'guide' && item.index > 0 && bodyChars < 5) {
      errors.push({
        rule: 'R5_DENSITY_SPARSE',
        level: 'error',
        message: `${tag}教程内页正文仅 ${bodyChars} 字，信息密度失衡`,
        suggestion: `补充${tag}的具体执行动作或判断标准。`,
      })
    }

    // R6: Extra-large Header Line Caps
    if (item.titleLines.length > 3) {
      errors.push({
        rule: 'R6_HEADING_LINE_CAP',
        level: 'error',
        message: `${tag}标题折行达 ${item.titleLines.length} 行（上限 3 行）`,
        snippet: item.title,
        suggestion: `精简${tag}标题至 18 字以内。`,
      })
    }

    // R7: Figure / Artwork Margin Drift
    if (item.artworkBox) {
      const { x, width } = item.artworkBox
      if (format !== 'story' && (x < DECK_BOARD.safeX - 4 || x + width > DECK_BOARD.width - DECK_BOARD.safeX + 4)) {
        errors.push({
          rule: 'R7_FIGURE_MARGIN_DRIFT',
          level: 'error',
          message: `${tag}配图盒模型偏离左右网格安全对齐线`,
        })
      }
    }

    // R8: Bottom Whitespace Ratio
    const bottomWhitespaceRatio = (DECK_BOARD.footerTopY - item.contentBottomY) / DECK_BOARD.height
    if (format === 'guide' && bottomWhitespaceRatio > 0.62 && !item.artworkBox) {
      warnings.push({
        rule: 'R8_BOTTOM_WHITESPACE',
        level: 'warning',
        message: `${tag}底部留白占比 ${(bottomWhitespaceRatio * 100).toFixed(0)}% 偏空，可补充一则具体示例。`,
      })
    }

    // R9: Title-to-Content Gap
    if (item.body.trim() && item.contentTopY - item.titleBottomY < DECK_BOARD.minTitleContentGap) {
      errors.push({
        rule: 'R9_TITLE_CONTENT_GAP',
        level: 'error',
        message: `${tag}标题与正文内容区视觉间距过窄（${Math.round(item.contentTopY - item.titleBottomY)}px < ${DECK_BOARD.minTitleContentGap}px）`,
      })
    }
  }

  const passed = errors.length === 0
  return {
    validator: 'social-deck',
    passed,
    exitCode: passed ? 0 : 1,
    errors,
    warnings,
    summary: passed
      ? `小红书 1080×1440 图卡组通过 R1–R9 版式校验（共 ${cards.length} 张，0 FAIL）`
      : `小红书图卡版式校验拦截：${errors.length} 项 FAIL（${[...new Set(errors.map(e => e.rule))].join(', ')}）`,
  }
}
