import { existsSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { z } from 'zod'
import { wechatBlocks, wechatEmphasisParts, wechatLayout, wechatLayouts, wechatListItems, wechatPlainText, wechatReadingBlocks } from '../shared/wechatEditorial.ts'
import { diagramSchema } from './editorialVisuals.ts'
import { gzhRichText } from './gzhLayout.ts'
import { AppError } from './validation.ts'

const visualBrief = z.object({ scene: z.string().trim().min(12).max(360), purpose: z.string().trim().min(4).max(140), anchor: z.string().trim().min(3).max(40).optional() })
const layoutPlan = z.object({
  edition: z.literal('gzh-components').optional(),
  lead: z.literal(0).optional(),
  emphasis: z.array(z.object({ block: z.number().int().nonnegative(), phrase: z.string().trim().min(2).max(26) })).max(18).optional(),
  accents: z.array(z.object({ block: z.number().int().nonnegative(), kind: z.enum(['takeaway', 'warning', 'stat']) })).max(3).optional(),
  citations: z.array(z.object({ block: z.number().int().nonnegative(), source: z.number().int().positive(),
    phrase: z.string().trim().min(3).max(42) })).max(8).optional(),
  navigation: z.boolean().optional(),
  cover: visualBrief.optional(),
  inline: visualBrief.extend({ block: z.number().int().nonnegative(), diagram: diagramSchema.optional() }).optional(),
})

export function checkedWechatLayout(caption: string, candidate: unknown, sources: number[] = [], title = '') {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return undefined
  const fields = candidate as Record<string, unknown>
  const blocks = wechatBlocks(caption)
  const lead = layoutPlan.shape.lead.safeParse(fields.lead).data
  const emphasis = Array.isArray(fields.emphasis) ? fields.emphasis.flatMap(item =>
    layoutPlan.shape.emphasis.unwrap().element.safeParse(item).data ?? []).slice(0, 18) : undefined
  const rawInline = fields.inline && typeof fields.inline === 'object' ? fields.inline as Record<string, unknown> : undefined
  const inline = layoutPlan.shape.inline.safeParse(rawInline && { ...rawInline, diagram: diagramSchema.safeParse(rawInline.diagram).data }).data
  const cover = layoutPlan.shape.cover.safeParse(fields.cover).data
  const leadBlock = lead === 0 && ['paragraph', 'quote'].includes(blocks[0]?.kind) && blocks[0].text.length <= 155
  const marked = emphasis?.filter(({ block, phrase }) =>
    ['paragraph', 'quote'].includes(blocks[block]?.kind) && wechatPlainText(blocks[block].text).includes(phrase) && !phrase.includes('*'))
    .filter((item, index, entries) => entries.findIndex(other => other.block === item.block) === index)
  const exact = (block: number, phrase: string) => !!blocks[block] && wechatPlainText(blocks[block].text).includes(phrase)
  const accents = layoutPlan.shape.accents.safeParse(fields.accents).data?.filter(({ block }, index, items) =>
    block > 0 && ['paragraph', 'quote'].includes(blocks[block]?.kind) && blocks[block].text.length <= 100 &&
    items.findIndex(item => item.block === block) === index)
  const citations = layoutPlan.shape.citations.safeParse(fields.citations).data?.filter(({ block, phrase, source }, index, items) =>
    ['paragraph', 'quote', 'list'].includes(blocks[block]?.kind) && exact(block, phrase) && sources.includes(source) &&
    items.findIndex(item => item.source === source) === index)
  return {
    ...(fields.edition === 'gzh-components' && { edition: 'gzh-components' as const }),
    ...(leadBlock && { lead }),
    ...(marked?.length && { emphasis: marked }),
    ...(accents?.length && { accents }),
    ...(citations?.length && { citations }),
    ...(typeof fields.navigation === 'boolean' && { navigation: fields.navigation }),
    ...(cover && (!cover.anchor || wechatPlainText(caption).includes(cover.anchor) || title.includes(cover.anchor)) && { cover }),
    ...(inline && inline.block > 0 && ['paragraph', 'list'].includes(blocks[inline.block]?.kind) &&
      (!inline.anchor || exact(inline.block, inline.anchor)) && { inline }),
  }
}

export const wechatArticle = z.object({
  title: z.string().trim().min(1).max(32),
  digest: z.string().trim().min(1).max(120),
  caption: z.string().trim().min(1).max(14000),
  titles: z.array(z.string().trim().min(1).max(32)).max(4).optional(),
  layout: z.enum(['guide', 'analysis', 'column']).optional(),
  column: z.string().trim().min(1).max(36).optional(),
  illustration: z.boolean().optional(),
  layoutPlan: layoutPlan.optional(),
  useAiCover: z.boolean().optional(),
  coverArt: z.string().regex(/^\/api\/artifacts\/[a-f\d-]{36}\.png$/).optional(),
  inlineArt: z.string().regex(/^\/api\/artifacts\/[a-f\d-]{36}\.png$/).optional(),
  checks: z.array(z.string().trim().min(1).max(180)).max(6).optional(),
  sources: z.array(z.number().int().positive().max(30)).max(12).optional(),
})

export function checkedWechatArticle(value: unknown) {
  const article = wechatArticle.safeParse(value)
  if (!article.success) throw new AppError('请核对标题（最多 32 字）、摘要（最多 120 字）和正文。', 422)
  if (/[�]/u.test([article.data.title, article.data.digest, article.data.caption, ...(article.data.titles ?? [])].join(''))) {
    throw new AppError('文章有无法识别的字符，请改写相应内容。', 422)
  }
  return { ...article.data, ...(article.data.layoutPlan && { layoutPlan: checkedWechatLayout(article.data.caption, article.data.layoutPlan, article.data.sources, article.data.title) }) }
}

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
type Article = z.infer<typeof wechatArticle>

export function wechatBody(caption: string, article?: Article, insertedImage?: string, sources: { id: number; title: string; url: string }[] = []) {
  if (!article) {
    const text = caption.split(/\n\s*\n/).filter(Boolean).map(value => '<p>' + escape(value.trim()).replace(/\r?\n/g, '<br>') + '</p>').join('')
    if (Buffer.byteLength(text) > 20_000) throw new AppError('公众号文章排版后正文过长。', 422)
    return text
  }
  if (article.layoutPlan?.edition === 'gzh-components') {
    const html = gzhRichText(caption, article, insertedImage, sources)
    if (Buffer.byteLength(html.replace(/data:image\/png;base64,[A-Za-z\d+/=]+/g, '')) > 20_000) {
      throw new AppError('公众号文章排版后正文过长，请缩短后重新送审。', 422)
    }
    return html
  }
  const layout = wechatLayout(article.layout)
  const { accent, paper, ink } = wechatLayouts[layout]
  const prose = `font-size:16px;line-height:${layout === 'column' ? 1.95 : 1.85};color:#252825`
  const leaf = (text: string) => `<span leaf="">${escape(text).replace(/\r?\n/g, '<br/>')}</span>`
  const inline = (text: string) => wechatEmphasisParts(text).map((part, index) => index % 2 ?
    `<strong style="color:${ink};border-bottom:2px solid ${paper}">${leaf(part)}</strong>` : part ? leaf(part) : '').join('')
  const headingFrame = layout === 'analysis' ? `border-left:3px solid ${accent};padding-left:10px;` : layout === 'column' ?
    `border-top:1px solid ${paper};padding-top:12px;` : `border-bottom:1px solid ${paper};padding-bottom:8px;`
  let heading = 0
  const inlineIndex = article.inlineArt ? article.layoutPlan?.inline?.block ?? 0 : 0
  const blocks = wechatReadingBlocks(caption, article.layoutPlan)
  const numberedByAuthor = blocks.some(block => block.kind === 'heading' && /^第[一二三四五六七八九十\d]+[步节项]/u.test(block.text))
  const html = blocks.map(({ kind, text, subheading, ordered }, index) => {
    const value = inline(text)
    const listTag = ordered ? 'ol' : 'ul'
    const block = kind === 'heading' ? subheading ? `<h3 style="margin:18px 0 9px;color:${ink};font-size:17px;line-height:1.5">${value}</h3>` :
      `<h2 style="margin:28px 0 12px;${headingFrame}color:${ink};font-size:21px;line-height:1.4">${layout === 'guide' && !numberedByAuthor ? `<span style="color:${accent};font-size:14px">${leaf(String(++heading).padStart(2, '0') + '  /  ')}</span>` : ''}${value}</h2>` :
      kind === 'quote' ? `<blockquote style="margin:20px 0;padding:${index === 0 ? '17px 18px' : '13px 16px'};background:${paper};border-left:3px solid ${accent};color:${ink};font-size:${index === 0 ? 17 : 16}px;line-height:1.75">${value}</blockquote>` :
        kind === 'list' ? `<${listTag} style="margin:0 0 16px;padding-left:24px;${prose}">` + wechatListItems(text).map(item => `<li style="margin-bottom:6px">${inline(item)}</li>`).join('') + `</${listTag}>` :
        `<p style="margin:0 0 16px;${prose}">${value}</p>`
    return block + (index === inlineIndex && insertedImage ? `<p><img style="display:block;width:100%;height:auto" src="${escape(insertedImage)}" alt="${escape(article.inlineArt ? article.layoutPlan?.inline?.purpose ?? '文章主题插图' : '本文导航')}"/></p>` : '')
  }).join('')
  const refs = sources.length ? `<h2 style="margin:30px 0 12px;padding-top:12px;border-top:1px solid ${paper};color:${ink};font-size:16px">${leaf('资料来源')}</h2>` + sources.map(source =>
    `<p style="margin:0 0 9px;color:#495450;font-size:13px;line-height:1.6;word-break:break-all">${leaf(`[${source.id}] ${source.title}`)}<br/>${leaf(source.url)}</p>`).join('') : ''
  const body = `<section style="${prose}">${html}${refs}</section>`
  if (Buffer.byteLength(body) > 20_000) throw new AppError('公众号文章排版后正文过长，请缩短后重新送审。', 422)
  return body
}

export async function wechatSizedImage(directory: string, source: string, kind: 'cover' | 'inline' | 'portrait') {
  const file = /^\/api\/artifacts\/([a-f\d-]{36}\.(png|jpeg))$/.exec(source)
  if (!file) throw new AppError('公众号图片模型需要返回 PNG 或 JPEG。', 502)
  const bytes = await readFile(join(directory, file[1]))
  const width = kind === 'cover' ? 960 : 640
  const height = kind === 'cover' ? 420 : kind === 'portrait' ? 800 : 360
  let image: Buffer
  try {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="white"/><image width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice" href="data:image/${file[2]};base64,${bytes.toString('base64')}"/></svg>`
    image = new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng()
  } catch { throw new AppError('图片已生成，尺寸转换失败。', 502) }
  const name = randomUUID() + '.png'
  await writeFile(join(directory, name), image, { mode: 0o600, flag: 'wx' })
  return '/api/artifacts/' + name
}

export async function readWechatArt(directory: string, url: string) {
  const file = /^\/api\/artifacts\/([a-f\d-]{36}\.png)$/.exec(url)
  if (!file) throw new AppError('图片地址无效。', 422)
  const bytes = await readFile(join(directory, file[1])).catch(() => undefined)
  if (!bytes || bytes.length > 2_097_152) throw new AppError('图片缺失或超过 2 MB，请更换图片。', 422)
  return bytes
}

export async function savedWechatGraphic(directory: string, runId: string, article: Article, kind: 'cover' | 'outline') {
  const hash = createHash('sha256').update(JSON.stringify([runId, kind, article.title, article.caption, article.layout, article.column])).digest('hex')
  const path = join(directory, '.wechat-art-' + hash + '.png')
  try { return await readFile(path) }
  catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause
  }
  const image = wechatGraphic(article, kind)
  if (image) {
    const temporary = path + '.' + randomUUID()
    try {
      await writeFile(temporary, image, { mode: 0o600, flag: 'wx' })
      await rename(temporary, path)
    } finally {
      await rm(temporary, { force: true })
    }
  }
  return image
}

export function wechatGraphic(article: Article, kind: 'cover' | 'outline') {
  const { ink, paper, accent } = wechatLayouts[wechatLayout(article.layout)]
  const outline = wechatBlocks(article.caption).filter(block => block.kind === 'heading').slice(0, 5)
  const title = Array.from(article.title)
  const lines = kind === 'cover' ? [title.slice(0, 17).join(''), title.slice(17).join('')].filter(Boolean) :
    outline.map(({text}, i) => String(i + 1).padStart(2, '0') + '   ' + Array.from(wechatPlainText(text)).slice(0, 22).join(''))
  if (!lines.length) return undefined
  const height = kind === 'cover' ? 420 : 160 + lines.length * 68
  const fontFiles = ['/System/Library/Fonts/Hiragino Sans GB.ttc', '/System/Library/Fonts/STHeiti Medium.ttc', '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'].filter(existsSync)
  const family = 'Noto Sans CJK SC,Hiragino Sans GB,Heiti SC,Microsoft YaHei,SimHei,sans-serif'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="${height}">
    <rect width="960" height="100%" fill="${paper}"/><path d="M0 0H960V10H0z" fill="${accent}"/>
    <circle cx="880" cy="77" r="120" fill="${accent}" opacity=".10"/><circle cx="880" cy="77" r="76" fill="none" stroke="${accent}" opacity=".17" stroke-width="2"/>
    <text x="58" y="83" fill="${accent}" font-family="${family}" font-size="27">${escape(Array.from(kind === 'cover' ? article.column ?? '微信公众号' : '本文导航').slice(0, 26).join(''))}</text>
    <path d="M58 108H902" stroke="${accent}" opacity=".26"/>
    ${lines.map((line, i) => `<text x="58" y="${(kind === 'cover' ? 206 : 161) + i * (kind === 'cover' ? 82 : 68)}" fill="${ink}" font-family="${family}" font-size="${kind === 'cover' ? 48 : 30}">${escape(line)}</text>`).join('')}
  </svg>`
  return new Resvg(svg, { font: { fontFiles, loadSystemFonts: !fontFiles.length } }).render().asPng()
}
