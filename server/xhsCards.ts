import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import type { XhsCardImage } from '../shared/xiaohongshu.ts'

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

export async function renderXhsCards(directory: string, cards: { title: string; body: string }[], options?: { topic: string; artwork?: Record<number, Buffer> }): Promise<XhsCardImage[]> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const fonts = ['/System/Library/Fonts/Hiragino Sans GB.ttc', '/System/Library/Fonts/STHeiti Medium.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'].filter(existsSync)
  const names = cards.map(() => randomUUID() + '.png')
  try {
    for (const [index, card] of cards.entries()) {
      const { paper, ink, accent, muted, rule, dark } = palette
      const cover = index === 0
      const artwork = options?.artwork?.[index]
      const titleLines = wrap(card.title, cover ? 10 : 13)
      const bodyLines = wrap(card.body, cover ? 19 : 20)
      const titleY = cover ? 290 : 258
      const titleSize = cover ? 81 : 67
      const titleSpacing = cover ? 101 : 86
      const imageHeight = cover ? 470 : 330
      const imageY = titleY + (titleLines.length - 1) * titleSpacing + 52
      const bodyY = artwork ? imageY + imageHeight + 68 : titleY + titleLines.length * titleSpacing + 45
      const spacing = Math.min(65, (1228 - bodyY) / Math.max(1, bodyLines.length - 1))
      const fontsFamily = 'Noto Sans CJK SC, Hiragino Sans GB, Heiti SC, Microsoft YaHei, SimHei, sans-serif'
      const text = (lines: string[], size: number, color: string, y: number, lineHeight: number, bold = false, x = 79) =>
        lines.map((line, row) => `<text x="${x}" y="${y + row * lineHeight}" fill="${color}" font-family="${fontsFamily}" font-size="${size}" font-weight="${bold ? 700 : 400}">${escape(line)}</text>`).join('')
      const label = cover ? (options?.topic || '笔记').slice(0, 16) : ['','关键动作','看个例子','最后核对'][index]
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
        <rect width="1080" height="1350" fill="${cover ? dark : paper}"/>
        <rect x="0" y="0" width="1080" height="12" fill="${cover ? '#d9c291' : accent}"/>
        <path d="M79 161H1001M79 1260H1001" stroke="${cover ? '#899587' : rule}" stroke-width="2"/>
        ${text([label], 32, cover ? '#f1d9a9' : accent, 123, 0, true)}
        ${text([String(index + 1).padStart(2, '0') + ' / 04'], 30, cover ? '#ece4d0' : muted, 123, 0, false, 878)}
        ${text(titleLines, titleSize, cover ? '#fff7e6' : ink, titleY, titleSpacing, true)}
        ${artwork ? `<image x="79" y="${imageY}" width="922" height="${imageHeight}" preserveAspectRatio="xMidYMid slice" href="data:image/png;base64,${artwork.toString('base64')}"/>` : ''}
        ${text(bodyLines, Math.min(43, spacing * .78), cover ? '#fff2d8' : ink, bodyY, spacing)}
        ${!cover && !artwork ? `<rect x="79" y="${bodyY - 36}" width="4" height="36" fill="${accent}" transform="translate(-18 0)"/>` : ''}
      </svg>`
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
