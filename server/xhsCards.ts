import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import type { ValidationOutcome } from '../shared/contracts.ts'
import type { XhsCardImage, XhsEditorialFormat } from '../shared/xiaohongshu.ts'
import { DECK_BOARD, validateSocialDeck, type SocialCardLayoutMetrics } from './validators/socialDeckValidator.ts'

export type XhsVisualSystem = 'swiss-editorial' | 'warm-magazine' | 'clean-tech' | 'story-cinema'

interface ThemePalette {
  coverBg: string
  coverInk: string
  coverSub: string
  coverAccent: string
  pageBg: string
  cardSurface: string
  ink: string
  subInk: string
  accent: string
  border: string
}

const visualSystems: Record<XhsVisualSystem, ThemePalette> = {
  'swiss-editorial': {
    coverBg: '#16211c', coverInk: '#faf7f0', coverSub: '#d8e2dc', coverAccent: '#d96b43',
    pageBg: '#f6f3ec', cardSurface: '#ffffff', ink: '#181c19', subInk: '#4d564f', accent: '#c04b2c', border: '#dcd5c7',
  },
  'warm-magazine': {
    coverBg: '#27362e', coverInk: '#fff9ec', coverSub: '#ebe2cf', coverAccent: '#e08b58',
    pageBg: '#f8f3e8', cardSurface: '#fffdf8', ink: '#222722', subInk: '#545b4a', accent: '#a43825', border: '#dfd7c5',
  },
  'clean-tech': {
    coverBg: '#0f172a', coverInk: '#f8fafc', coverSub: '#cbd5e1', coverAccent: '#38bdf8',
    pageBg: '#f1f5f9', cardSurface: '#ffffff', ink: '#0f172a', subInk: '#475569', accent: '#0284c7', border: '#cbd5e1',
  },
  'story-cinema': {
    coverBg: '#1d1924', coverInk: '#fff9ed', coverSub: '#f7d980', coverAccent: '#f59e0b',
    pageBg: '#1d1924', cardSurface: '#17141d', ink: '#fff9ed', subInk: '#f7d980', accent: '#f59e0b', border: '#332c3d',
  },
}

function escape(value: string) {
  return value.replace(/[\u0000-\u001f]/g, ' ').replace(/[<>&"']/g, char => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
  })[char]!)
}

export function wrapCardLines(value: string, maxUnitsPerLine: number): string[] {
  const lines: string[] = []
  for (const segment of value.trim().split(/\n+/)) {
    let line = ''
    let length = 0
    for (const char of segment) {
      const size = /^[\x00-\xff]$/.test(char) ? 0.62 : 1
      if (length + size > maxUnitsPerLine && !/^[，。！？、；：）》」』,.!?;:)\]]$/u.test(char)) {
        if (line) lines.push(line)
        line = ''
        length = 0
      }
      line += char
      length += size
    }
    if (line) lines.push(line)
  }
  return lines
}

export interface RenderXhsCardsOptions {
  artwork?: Record<number, Buffer>
  format?: XhsEditorialFormat
  visualSystem?: XhsVisualSystem
  brandTag?: string
}

export function computeSocialDeckMetrics(
  cards: { title: string; body: string }[],
  options?: RenderXhsCardsOptions,
): SocialCardLayoutMetrics[] {
  const format = options?.format ?? 'guide'
  return cards.map((card, index) => {
    const cover = index === 0
    const hasArt = Boolean(options?.artwork?.[index])

    if (format === 'story') {
      const titleLines = wrapCardLines(card.title, 15)
      const bodyLines = card.body.trim() ? wrapCardLines(card.body, 21) : []
      const titleFontSize = 54
      const bodyFontSize = 36
      const boxTop = bodyLines.length > 1 ? 1050 : bodyLines.length ? 1100 : 1170
      const titleTopY = boxTop + 34
      const titleBottomY = titleTopY + titleLines.length * 66
      const contentTopY = bodyLines.length ? titleBottomY + 30 : titleBottomY
      const contentBottomY = bodyLines.length ? contentTopY + bodyLines.length * 46 : titleBottomY
      return {
        index,
        title: card.title,
        body: card.body,
        titleLines,
        bodyLines,
        titleFontSize,
        bodyFontSize,
        titleTopY,
        titleBottomY,
        contentTopY,
        contentBottomY,
        ...(hasArt && { artworkBox: { x: 0, y: 0, width: DECK_BOARD.width, height: DECK_BOARD.height } }),
      }
    }

    if (format === 'opinion') {
      const titleLines = wrapCardLines(card.title, 12)
      const bodyLines = card.body.trim() ? wrapCardLines(card.body, 18) : []
      const titleFontSize = 64
      const titleLineHeight = 82
      const titleTopY = hasArt ? 830 : 390
      const titleBottomY = titleTopY + titleLines.length * titleLineHeight
      const contentTopY = titleBottomY + 42
      const availableHeight = DECK_BOARD.footerTopY - 44 - contentTopY
      const rawSpacing = bodyLines.length > 1 ? Math.min(62, availableHeight / (bodyLines.length - 1)) : 60
      const bodyFontSize = Math.min(40, Math.max(24, Math.round(rawSpacing * 0.72)))
      const lineSpacing = Math.max(36, Math.round(bodyFontSize * 1.48))
      const contentBottomY = bodyLines.length ? contentTopY + bodyLines.length * lineSpacing : titleBottomY
      return {
        index,
        title: card.title,
        body: card.body,
        titleLines,
        bodyLines,
        titleFontSize,
        bodyFontSize,
        titleTopY,
        titleBottomY,
        contentTopY,
        contentBottomY,
        ...(hasArt && { artworkBox: { x: DECK_BOARD.safeX, y: 150, width: 904, height: 610 } }),
      }
    }

    // Guide / Editorial structured layout (1080 x 1440)
    let titleLines = wrapCardLines(card.title, cover ? 10 : 13)
    if (cover && titleLines.length === 2 && Array.from(titleLines[1]).length < 4) {
      const chars = Array.from(card.title.trim())
      const mid = Math.ceil(chars.length / 2)
      if (/^[\u4e00-\u9fff]+$/u.test(chars.join(''))) {
        titleLines = [chars.slice(0, mid).join(''), chars.slice(mid).join('')]
      }
    }
    const titleFontSize = cover ? 76 : 64
    const titleLineHeight = cover ? 96 : 82
    const coverArtBox = cover && hasArt ? { x: DECK_BOARD.safeX, y: 168, width: 904, height: 550 } : undefined
    const titleTopY = coverArtBox ? 770 : cover ? 380 : 230
    const titleBottomY = titleTopY + titleLines.length * titleLineHeight
    const innerArtBox = !cover && hasArt
      ? { x: DECK_BOARD.safeX, y: titleBottomY + 34, width: 904, height: 430 }
      : undefined
    const bodyLines = card.body.trim() ? wrapCardLines(card.body, !cover && !hasArt ? 17 : 18) : []
    const contentTopY = innerArtBox ? innerArtBox.y + innerArtBox.height + 44 : titleBottomY + (cover ? 46 : 56)
    const maxAllowedSpan = Math.max(60, DECK_BOARD.footerTopY - 46 - contentTopY)
    const idealLineHeight = cover ? 64 : 62
    const fittedLineHeight = bodyLines.length > 1
      ? Math.min(idealLineHeight, maxAllowedSpan / bodyLines.length)
      : idealLineHeight
    const bodyFontSize = bodyLines.length > 5 && fittedLineHeight < 46
      ? Math.max(22, Math.round(fittedLineHeight * 0.72))
      : Math.min(42, Math.max(32, Math.round(fittedLineHeight * 0.68)))
    const actualLineHeight = Math.max(Math.round(bodyFontSize * 1.45), Math.round(fittedLineHeight))
    const contentBottomY = bodyLines.length
      ? contentTopY + bodyLines.length * actualLineHeight + (!cover && !hasArt ? 36 : 0)
      : innerArtBox ? innerArtBox.y + innerArtBox.height : titleBottomY

    return {
      index,
      title: card.title,
      body: card.body,
      titleLines,
      bodyLines,
      titleFontSize,
      bodyFontSize,
      titleTopY,
      titleBottomY,
      contentTopY,
      contentBottomY,
      artworkBox: coverArtBox ?? innerArtBox,
    }
  })
}

export function inspectSocialDeck(
  cards: { title: string; body: string }[],
  options?: RenderXhsCardsOptions,
): { metrics: SocialCardLayoutMetrics[]; validation: ValidationOutcome } {
  const format = options?.format ?? 'guide'
  const metrics = computeSocialDeckMetrics(cards, options)
  const validation = validateSocialDeck(cards, metrics, format)
  return { metrics, validation }
}

export async function renderXhsCards(
  directory: string,
  cards: { title: string; body: string }[],
  options?: RenderXhsCardsOptions,
): Promise<XhsCardImage[]> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const fonts = [
    '/System/Library/Fonts/Hiragino Sans GB.ttc',
    '/System/Library/Fonts/STHeiti Medium.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
  ].filter(existsSync)

  const format = options?.format ?? 'guide'
  const system: XhsVisualSystem = options?.visualSystem ?? (format === 'story' ? 'story-cinema' : format === 'opinion' ? 'swiss-editorial' : 'warm-magazine')
  const theme = visualSystems[system]
  const metrics = computeSocialDeckMetrics(cards, options)
  const names = cards.map(() => randomUUID() + '.png')
  const fontsFamily = 'Noto Sans CJK SC, Hiragino Sans GB, Heiti SC, Microsoft YaHei, SimHei, sans-serif'

  const renderLines = (
    lines: string[],
    size: number,
    color: string,
    startBaselineY: number,
    lineHeight: number,
    bold = false,
    x: number = DECK_BOARD.safeX,
  ) =>
    lines.map((line, row) =>
      `<text x="${x}" y="${Math.round(startBaselineY + row * lineHeight)}" fill="${color}" font-family="${fontsFamily}" font-size="${size}" font-weight="${bold ? 700 : 400}">${escape(line)}</text>`,
    ).join('')

  try {
    for (const [index, card] of cards.entries()) {
      const m = metrics[index]
      const cover = index === 0
      const artwork = options?.artwork?.[index]
      const pageBadge = `${String(index + 1).padStart(2, '0')} / ${String(cards.length).padStart(2, '0')}`
      const eyebrow = cover ? (options?.brandTag || '实用笔记 · 重点拆解') : (['核心认知', '关键做法', '对照示例', '行动清单'][index] ?? `要点 0${index}`)

      let innerSvg = ''
      if (format === 'story') {
        const fullImage = artwork
          ? `<image width="${DECK_BOARD.width}" height="${DECK_BOARD.height}" preserveAspectRatio="xMidYMid slice" href="data:image/png;base64,${artwork.toString('base64')}"/>`
          : ''
        const barY = m.bodyLines.length ? 1102 : 1184
        const barH = m.bodyLines.length ? 248 : 164
        innerSvg = `
          <rect width="${DECK_BOARD.width}" height="${DECK_BOARD.height}" fill="${theme.pageBg}"/>
          ${fullImage}
          <rect x="64" y="${barY}" width="952" height="${barH}" rx="28" fill="${theme.cardSurface}" opacity="0.92" stroke="${theme.border}" stroke-width="2"/>
          ${renderLines(m.titleLines, m.titleFontSize, theme.ink, m.titleTopY + m.titleFontSize * 0.85, 66, true, 104)}
          ${m.bodyLines.length ? renderLines(m.bodyLines, m.bodyFontSize, theme.subInk, m.contentTopY + m.bodyFontSize * 0.85, 46, false, 104) : ''}
        `
      } else if (format === 'opinion') {
        const artSvg = artwork && m.artworkBox
          ? `<clipPath id="artClip${index}"><rect x="${m.artworkBox.x}" y="${m.artworkBox.y}" width="${m.artworkBox.width}" height="${m.artworkBox.height}" rx="20"/></clipPath>
             <image x="${m.artworkBox.x}" y="${m.artworkBox.y}" width="${m.artworkBox.width}" height="${m.artworkBox.height}" preserveAspectRatio="xMidYMid slice" clip-path="url(#artClip${index})" href="data:image/png;base64,${artwork.toString('base64')}"/>`
          : ''
        const bodyLH = Math.max(40, Math.round(m.bodyFontSize * 1.5))
        innerSvg = `
          <rect width="${DECK_BOARD.width}" height="${DECK_BOARD.height}" fill="${theme.pageBg}"/>
          <rect x="${DECK_BOARD.safeX}" y="78" width="904" height="6" fill="${theme.accent}"/>
          <text x="${DECK_BOARD.safeX}" y="126" fill="${theme.accent}" font-family="${fontsFamily}" font-size="26" font-weight="700">${escape(eyebrow)}</text>
          ${artSvg}
          <rect x="${DECK_BOARD.safeX}" y="${m.titleTopY - 26}" width="84" height="8" fill="${theme.accent}"/>
          ${renderLines(m.titleLines, m.titleFontSize, theme.ink, m.titleTopY + m.titleFontSize * 0.88, 82, true)}
          ${m.bodyLines.length ? renderLines(m.bodyLines, m.bodyFontSize, theme.subInk, m.contentTopY + m.bodyFontSize * 0.88, bodyLH, false) : ''}
          <line x1="${DECK_BOARD.safeX}" y1="${DECK_BOARD.footerTopY}" x2="${DECK_BOARD.width - DECK_BOARD.safeX}" y2="${DECK_BOARD.footerTopY}" stroke="${theme.border}" stroke-width="2"/>
          <text x="${DECK_BOARD.width - DECK_BOARD.safeX}" y="1372" text-anchor="end" fill="${theme.subInk}" font-family="${fontsFamily}" font-size="28" font-weight="600">${escape(pageBadge)}</text>
        `
      } else {
        // Swiss / Magazine Guide Card (1080 x 1440)
        const bg = cover ? theme.coverBg : theme.pageBg
        const titleColor = cover ? theme.coverInk : theme.ink
        const bodyColor = cover ? theme.coverSub : theme.subInk
        const accentColor = cover ? theme.coverAccent : theme.accent
        const ruleColor = cover ? '#4b5c53' : theme.border
        const titleLH = cover ? 96 : 82
        const bodyLH = Math.max(46, Math.round(m.bodyFontSize * 1.52))
        const artSvg = artwork && m.artworkBox
          ? `<clipPath id="artClip${index}"><rect x="${m.artworkBox.x}" y="${m.artworkBox.y}" width="${m.artworkBox.width}" height="${m.artworkBox.height}" rx="22"/></clipPath>
             <image x="${m.artworkBox.x}" y="${m.artworkBox.y}" width="${m.artworkBox.width}" height="${m.artworkBox.height}" preserveAspectRatio="xMidYMid ${cover ? 'slice' : 'meet'}" clip-path="url(#artClip${index})" href="data:image/png;base64,${artwork.toString('base64')}"/>`
          : ''
        const surfaceCard = !cover && !artwork && m.bodyLines.length
          ? `<rect x="${DECK_BOARD.safeX}" y="${m.contentTopY - 24}" width="904" height="${m.bodyLines.length * bodyLH + 62}" rx="22" fill="${theme.cardSurface}" stroke="${theme.border}" stroke-width="2"/>
             <rect x="${DECK_BOARD.safeX + 28}" y="${m.contentTopY + 4}" width="6" height="48" rx="3" fill="${accentColor}"/>`
          : ''
        const bodyX = !cover && !artwork ? DECK_BOARD.safeX + 56 : DECK_BOARD.safeX
        innerSvg = `
          <rect width="${DECK_BOARD.width}" height="${DECK_BOARD.height}" fill="${bg}"/>
          <rect x="0" y="0" width="${DECK_BOARD.width}" height="12" fill="${accentColor}"/>
          <rect x="${DECK_BOARD.safeX}" y="84" width="${Math.min(360, Array.from(eyebrow).length * 28 + 44)}" height="48" rx="24" fill="${cover ? 'rgba(255,255,255,0.1)' : theme.cardSurface}" stroke="${ruleColor}" stroke-width="1.5"/>
          <text x="${DECK_BOARD.safeX + 22}" y="117" fill="${accentColor}" font-family="${fontsFamily}" font-size="25" font-weight="700">${escape(eyebrow)}</text>
          ${artSvg}
          ${renderLines(m.titleLines, m.titleFontSize, titleColor, m.titleTopY + m.titleFontSize * 0.86, titleLH, true)}
          ${surfaceCard}
          ${m.bodyLines.length ? renderLines(m.bodyLines, m.bodyFontSize, !cover && !artwork ? theme.ink : bodyColor, m.contentTopY + m.bodyFontSize * 0.92, bodyLH, false, bodyX) : ''}
          <line x1="${DECK_BOARD.safeX}" y1="${DECK_BOARD.footerTopY}" x2="${DECK_BOARD.width - DECK_BOARD.safeX}" y2="${DECK_BOARD.footerTopY}" stroke="${ruleColor}" stroke-width="2"/>
          <text x="${DECK_BOARD.safeX}" y="1374" fill="${cover ? theme.coverSub : theme.subInk}" font-family="${fontsFamily}" font-size="26">SWISS GRID · 1080×1440</text>
          <text x="${DECK_BOARD.width - DECK_BOARD.safeX}" y="1374" text-anchor="end" fill="${cover ? theme.coverInk : theme.ink}" font-family="${fontsFamily}" font-size="28" font-weight="700">${escape(pageBadge)}</text>
        `
      }

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${DECK_BOARD.width}" height="${DECK_BOARD.height}" viewBox="0 0 ${DECK_BOARD.width} ${DECK_BOARD.height}">${innerSvg}</svg>`
      const defaultFontFamily = fonts[0]?.includes('noto') ? 'Noto Sans CJK SC' : process.platform === 'win32' ? 'Microsoft YaHei' : 'Hiragino Sans GB'
      const image = new Resvg(svg, { font: { fontFiles: fonts, loadSystemFonts: !fonts.length, defaultFontFamily } }).render()
      await writeFile(join(directory, names[index]), image.asPng(), { mode: 0o600 })
    }
  } catch (cause) {
    await Promise.all(names.map(name => rm(join(directory, name), { force: true })))
    throw cause
  }
  return cards.map((card, index) => ({ ...card, url: '/api/artifacts/' + names[index] }))
}
