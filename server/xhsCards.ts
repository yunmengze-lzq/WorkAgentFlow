import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import type { XhsCardImage } from '../shared/xiaohongshu.ts'

const palettes = [
  { paper: '#e8f0e6', ink: '#133c35', tint: '#bedab5', accent: '#28725c' },
  { paper: '#fcf0dd', ink: '#4d321c', tint: '#f1d2a4', accent: '#8b4d23' },
  { paper: '#edf0fb', ink: '#252d53', tint: '#cbd6f5', accent: '#475a97' },
  { paper: '#f8e9e7', ink: '#552b36', tint: '#eed0cf', accent: '#923d51' },
]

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

export async function renderXhsCards(directory: string, cards: { title: string; body: string }[], options?: { topic: string; illustration?: Buffer }): Promise<XhsCardImage[]> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const fonts = ['/System/Library/Fonts/Hiragino Sans GB.ttc', '/System/Library/Fonts/STHeiti Medium.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'].filter(existsSync)
  const names = cards.map(() => randomUUID() + '.png')
  try {
    for (const [index, card] of cards.entries()) {
      const { paper, ink, tint, accent } = palettes[index]
      const titleLines = wrap(card.title, 10)
      const bodyY = 430 + (titleLines.length - 1) * 103
      const bodyLines = wrap(card.body, 19)
      const artwork = index === 0 && options?.illustration
      const bodySpacing = artwork ? Math.min(64, (905 - bodyY) / Math.max(1, bodyLines.length - 1)) : 64
      const fontsFamily = 'Noto Sans CJK SC, Hiragino Sans GB, Heiti SC, Microsoft YaHei, SimHei, sans-serif'
      const text = (lines: string[], size: number, color: string, y: number, spacing: number, bold = false, x = 86) =>
        lines.map((line, row) => `<text x="${x}" y="${y + row * spacing}" fill="${color}" font-family="${fontsFamily}" font-size="${size}" font-weight="${bold ? 700 : 400}">${escape(line)}</text>`).join('')
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
        <rect width="1080" height="1350" fill="${paper}"/>
        <path d="M0 0h1080v17H0z" fill="${accent}"/>
        <path d="M86 170H994M86 1180H994" stroke="${ink}" stroke-opacity=".3" stroke-width="2"/>
        ${artwork ?
          `<image x="86" y="945" width="908" height="195" preserveAspectRatio="xMidYMid slice" href="data:image/png;base64,${artwork.toString('base64')}"/>` : `<circle cx="845" cy="992" r="125" fill="${tint}"/>
        <path d="M754 1030c40-80 104-101 182-75-9 66-75 110-163 82m19 13c29-26 63-46 100-59" fill="none" stroke="${accent}" stroke-width="7" stroke-linecap="round"/>
        <circle cx="745" cy="1076" r="9" fill="${accent}"/>`}
        <rect x="86" y="208" width="51" height="10" rx="5" fill="${accent}"/>
        <path d="M86 1236h${(index + 1) * 46}v6H86z" fill="${accent}"/>
        ${text([options?.topic || '生活习惯笔记'], 31, ink, 120, 0, true)}${text([`0${index + 1}  /  04`], 29, accent, 120, 0, false, 867)}
        ${text(titleLines, 79, ink, 339, 103, true)}
        ${text(bodyLines, Math.min(42, bodySpacing * .76), ink, bodyY, bodySpacing)}
        ${text([options?.topic ? '内容笔记' : '健康知识 · 日常行动'], 28, ink, 1290, 0)}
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
