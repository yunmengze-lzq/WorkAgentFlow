import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { z } from 'zod'
import { type EditorialDiagram, type WechatLayout, wechatLayouts } from '../shared/wechatEditorial.ts'

export const diagramSchema = z.object({
  kind: z.enum(['compare', 'flow']),
  labels: z.array(z.string().trim().min(3).max(15)).min(2).max(3),
}).refine(({ kind, labels }) => (kind === 'flow' || labels.length === 2) && new Set(labels).size === labels.length)

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const fonts = ['/System/Library/Fonts/Hiragino Sans GB.ttc', '/System/Library/Fonts/STHeiti Medium.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'].filter(existsSync)
const family = 'Noto Sans CJK SC,Hiragino Sans GB,Microsoft YaHei,SimHei,sans-serif'

export async function renderEditorialDiagram(directory: string, diagram: EditorialDiagram, layout: WechatLayout = 'guide') {
  const { paper, ink, accent } = wechatLayouts[layout]
  const horizontal = diagram.labels.length === 2
  const cells = diagram.labels.map((label, index) => {
    const x = horizontal ? 35 + index * 330 : 125
    const y = horizontal ? 103 : 39 + index * 100
    const width = horizontal ? 240 : 390
    const height = horizontal ? 150 : 74
    const number = diagram.kind === 'compare' ? (index === 0 ? 'A' : 'B') : String(index + 1).padStart(2, '0')
    const chars = Array.from(label)
    const lines = horizontal && chars.length > 8 ? [chars.slice(0, 8).join(''), chars.slice(8).join('')] : [label]
    return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="15" fill="#fff"/>
      <text x="${x + 22}" y="${y + (horizontal ? 35 : 45)}" font-family="${family}" font-size="19" font-weight="700" fill="${accent}">${number}</text>
      ${lines.map((line, row) => `<text x="${x + (horizontal ? 22 : 80)}" y="${y + (horizontal ? 79 : 47) + row * 33}"
        font-family="${family}" font-size="${horizontal ? 23 : 21}" font-weight="700" fill="${ink}">${escape(line)}</text>`).join('')}`
  })
  const connector = diagram.kind === 'compare' ? '<path d="M320 138v80" opacity=".35"/>' :
    horizontal ? '<path d="M293 177h51m-12-9 12 9-12 9"/>' : '<path d="M320 115v18m-6-7 6 7 6-7M320 215v18m-6-7 6 7 6-7"/>'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
    <rect width="640" height="360" fill="${paper}"/>
    <path d="M0 0h640v7H0z" fill="${accent}"/>
    ${cells.join('')}
    <g fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${connector}</g>
  </svg>`
  const png = new Resvg(svg, { font: { fontFiles: fonts, loadSystemFonts: !fonts.length } }).render().asPng()
  const name = randomUUID() + '.png'
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await writeFile(join(directory, name), png, { flag: 'wx', mode: 0o600 })
  return '/api/artifacts/' + name
}
