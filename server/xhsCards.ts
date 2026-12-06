import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import type { XhsCardImage, XhsEditorialFormat } from '../shared/xiaohongshu.ts'

const palette = {
  paper: '#f8f3e8', ink: '#222722', accent: '#a43825', muted: '#535a48', rule: '#d7cfbd', dark: '#24362e',
}

function escape(value: string) {
  return value.replace(/[\u0000-\u001f]/g, ' ').replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]!)
}

function wrap(value: string, width: number) {
  const lines: string[] = []
  for (const segment of value.trim().split(/\n+/)) {
    let line = '', length = 0
    for (const char of segment) {
      const size = /^[\x00-\xff]$/.test(char) ? 0.65 : 1
      if (length + size > width && !/^\p{P}$/u.test(char)) { lines.push(line); line = ''; length = 0 }
      line += char; length += size
    }
    if (line) lines.push(line)
  }
  return lines
}

export async function renderXhsCards(directory: string, cards: { title: string; body: string }[], options?: { artwork?: Record<number, Buffer>; format?: XhsEditorialFormat }): Promise<XhsCardImage[]> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const fonts = ['/System/Library/Fonts/Hiragino Sans GB.ttc', '/System/Library/Fonts/STHeiti Medium.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'].filter(existsSync)
  const names = cards.map(() => randomUUID() + '.png')
  try {
    for (const [index, card] of cards.entries()) {
      const { paper, ink, accent, muted, rule, dark } = palette
      const cover = index === 0
      const artwork = options?.artwork?.[index]
      let titleLines = wrap(card.title, cover ? 10 : 13)
      if (cover && titleLines.length === 2 && Array.from(titleLines[1]).length < 5) {
        const letters = Array.from(card.title.trim())
        const middle = Math.ceil(letters.length / 2)
        if (/^\p{Script=Han}+$/u.test(letters.join(''))) {
          titleLines = [letters.slice(0, middle).join(''), letters.slice(middle).join('')]
        }
      }
      const bodyLines = wrap(card.body, 19)
      const coverImage = cover && !!artwork
      const titleY = coverImage ? 767 : cover ? 388 : 300
      const titleSize = cover ? 81 : 70
      const titleSpacing = cover ? 98 : 89
      const imageHeight = cover ? 536 : 446
      const imageY = cover ? 126 : titleY + (titleLines.length - 1) * titleSpacing + 52
      const bodyY = cover ? titleY + titleLines.length * titleSpacing + 8 :
        artwork ? imageY + imageHeight + 67 : titleY + titleLines.length * titleSpacing + 82
      const spacing = Math.min(68, (1198 - bodyY) / Math.max(1, bodyLines.length - 1))
      const bodySize = Math.min(45, Math.max(34, spacing * .76))
      const fontsFamily = 'Noto Sans CJK SC, Hiragino Sans GB, Heiti SC, Microsoft YaHei, SimHei, sans-serif'
      const text = (lines: string[], size: number, color: string, y: number, lineHeight: number, bold = false, x = 104) =>
        lines.map((line, row) => `<text x="${x}" y="${y + row * lineHeight}" fill="${color}" font-family="${fontsFamily}" font-size="${size}" font-weight="${bold ? 700 : 400}">${escape(line)}</text>`).join('')
      const label = cover ? '' : ['', '怎么做', '看例子', '最后核对'][index]
      const headline = cover ? '#fff8e8' : ink
      const cropped = artwork ? `<image x="104" y="${imageY}" width="872" height="${imageHeight}" preserveAspectRatio="xMidYMid ${cover ? 'slice' : 'meet'}" href="data:image/png;base64,${artwork.toString('base64')}"/>` : ''
      const panel = !cover && !artwork ? `<rect x="104" y="${bodyY - 76}" width="872" height="${bodyLines.length * spacing + 87}" rx="17" fill="${index === 3 ? '#e8ede0' : '#eee6d5'}"/><path d="M136 ${bodyY - 33}v44" stroke="${accent}" stroke-width="4"/>` : ''
      const guide = `
        <rect width="1080" height="1350" fill="${cover ? dark : paper}"/>
        <path d="M104 1252H976${cover ? '' : ' M104 168H976'}" stroke="${cover ? '#899587' : rule}" stroke-width="2"/>
        ${label && text([label], 33, accent, 129, 0, true)}
        ${text([String(index + 1).padStart(2, '0') + ' / ' + String(cards.length).padStart(2, '0')], 31, cover ? '#ece4d0' : muted, 1304, 0, false, 833)}
        ${cropped}
        ${text(titleLines, titleSize, headline, titleY, titleSpacing, true)}
        ${panel}
        ${text(!cover && !artwork ? wrap(card.body, 17) : bodyLines, bodySize, cover ? '#fff2d8' : ink, bodyY, spacing, false, !cover && !artwork ? 163 : 104)}
      `
      const story = options?.format === 'story'
      const fullImage = artwork ? `<image width="1080" height="1350" preserveAspectRatio="xMidYMid slice" href="data:image/png;base64,${artwork.toString('base64')}"/>` : ''
      const opinionTitle = wrap(card.title, 12)
      const opinionBody = wrap(card.body, 19)
      const opinionBodyY = (artwork ? 937 : 557) + opinionTitle.length * 80
      const layout = story ? `
        <rect width="1080" height="1350" fill="#211d28"/>
        ${fullImage}
        <rect x="72" y="${card.body ? 1062 : 1138}" width="936" height="${card.body ? 217 : 139}" rx="26" fill="#191620" opacity=".91"/>
        ${text(wrap(card.title, 15), 57, '#fff9ed', card.body ? 1142 : 1226, 67, true, 113)}
        ${text(wrap(card.body, 21), 37, '#f7d980', 1210, 43, false, 113)}` : options?.format === 'opinion' ? `
        <rect width="1080" height="1350" fill="#ece6dc"/>
        ${fullImage}
        <rect x="81" y="${artwork ? 784 : 300}" width="918" height="${artwork ? 516 : 740}" fill="#f8f2e8"/>
        <path d="M131 ${artwork ? 856 : 405}H238" stroke="#ad543f" stroke-width="8"/>
        ${text(opinionTitle, 66, '#282222', artwork ? 931 : 551, 80, true, 131)}
        ${text(opinionBody, 36, '#4e433d', opinionBodyY, Math.min(49, (1252 - opinionBodyY) / Math.max(1, opinionBody.length - 1)), false, 131)}` : guide
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">${layout}</svg>`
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
