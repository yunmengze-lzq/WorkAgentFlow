// Uses components from isjiamu/gzh-design-skill, AGPL-3.0-or-later.
// See skill-library/gzh-design-skill/LICENSE, README.md, and the original component sources.
import { readFileSync } from 'node:fs'
import { wechatLayout, wechatReadingBlocks, wechatListItems, wechatEmphasisParts, wechatPlainText, type WechatLayout, type WechatLayoutPlan } from '../shared/wechatEditorial.ts'
import { AppError } from './validation.ts'

const library = new URL('./skill-library/gzh-design-skill/', import.meta.url)
const read = (name: string) => readFileSync(new URL(name + '.md', library), 'utf8')
const files = {
  guide: { file: 'theme-moyu-green', name: '摸鱼绿', heading: 4, paragraph: 5, quote: '9a.', lead: '9b.', takeaway: '10d.', warning: '10c.', media: '12a.', mark: '#A7F3D0', accent: '#196047' },
  analysis: { file: 'theme-red-white', name: '红白色系', heading: 5, paragraph: 6, quote: '8c.', lead: '8a.', takeaway: '8d.', warning: '9a.', media: 14, mark: '#FECACA', accent: '#991B1B' },
  column: { file: 'theme-zen-whitespace', name: '留白禅意', heading: 5, paragraph: 6, quote: '8b.', lead: '8a.', takeaway: 11, warning: 9, media: 10, mark: '#B5C8BC', accent: '#4A5D52' },
} as const

function snippet(text: string, label: number | string) {
  const prefix = typeof label === 'number' ? '组件 ' + label + ' ' : label
  const source = text.split(/^#{2,3} /m).slice(1).find(section => section.startsWith(prefix))
  const html = source?.match(/```html\n([\s\S]*?)\n```/)?.[1]
  if (!html) throw new Error('公众号组件库缺少 ' + prefix)
  return html.replace(/<!--[^]*?-->/g, '').replace(/\n\s*/g, '').trim()
}

const commonSubtitle = snippet(read('common-components'), '3a.')

const themes = Object.fromEntries(Object.entries(files).map(([key, spec]) => {
  const original = read(spec.file)
  return [key, {
    ...spec, wrapper: snippet(original, 1), headingHtml: snippet(original, spec.heading),
    paragraphHtml: snippet(original, spec.paragraph), quoteHtml: snippet(original, spec.quote),
    mediaHtml: snippet(original, spec.media), toc: snippet(original, 3),
    leadHtml: snippet(original, spec.lead), takeawayHtml: snippet(original, spec.takeaway), warningHtml: snippet(original, spec.warning),
    recipe: original.split(/^## /m).find(section => section.startsWith('文章类型 → 组件组合配方'))?.trim() ?? '',
  }]
})) as Record<WechatLayout, typeof files[WechatLayout] & {
  wrapper: string; headingHtml: string; paragraphHtml: string; quoteHtml: string; mediaHtml: string; toc: string
  leadHtml: string; takeawayHtml: string; warningHtml: string; recipe: string
}>

export const gzhThemeName = (layout: unknown) => themes[wechatLayout(layout)].name
export const gzhThemeRecipe = (layout: unknown) => {
  const theme = themes[wechatLayout(layout)]
  return { name: theme.name, source: theme.file + '.md', text: theme.recipe }
}

export const escapeHTML = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const leaf = (text: string) => `<span leaf="">${escapeHTML(text).replace(/\r?\n/g, '<br/>')}</span>`
const leafPattern = /<span leaf="">[^<]*<\/span>/g
const replaceLeaves = (html: string, parts: (string | null)[]) => {
  let index = 0
  return html.replace(leafPattern, matched => {
    if (index >= parts.length) return matched
    const value = parts[index++]
    return value === null ? '' : leaf(value)
  })
}
const indexLabel = (index: number) => String(index).padStart(2, '0')

type GzhArticle = { layout?: WechatLayout; layoutPlan?: WechatLayoutPlan; inlineArt?: string; illustration?: boolean }
export type GzhSource = { id: number; title: string; url: string }
const localImage = /^\/api\/artifacts\/[a-f\d-]{36}\.png$/
const publicImage = /^https:\/\/[a-z0-9.-]+\.qpic\.cn\//i

export function gzhRichText(caption: string, article: GzhArticle, image?: string, sources: GzhSource[] = []) {
  const layout = wechatLayout(article.layout)
  const theme = themes[layout]
  const blocks = wechatReadingBlocks(caption, article.layoutPlan)
  const headings = blocks.filter(block => block.kind === 'heading' && !block.subheading)
  const inline = (value: string) => wechatEmphasisParts(value).map((part, index) =>
    index % 2 ? `<span style="border-bottom:2px solid ${theme.mark};font-weight:600;"><strong>${leaf(part)}</strong></span>` :
      part ? leaf(part) : '').join('')
  const contents = headings.slice(0, 3).map(heading => wechatPlainText(heading.text))
  const navigation = article.layoutPlan?.navigation ?? layout !== 'column'
  let toc = ''
  if (navigation && contents.length === 3 && layout !== 'guide') {
    const marker = layout === 'analysis' ? ['{{看点一}}', '{{看点二}}', '{{看点三}}'] : ['第一个要点', '第二个要点', '第三个要点']
    toc = marker.reduce((html, token, index) => html.replace(escapeHTML(token), () => escapeHTML(contents[index])), theme.toc)
  }
  if (navigation && contents.length === 3 && layout === 'guide') {
    toc = replaceLeaves(theme.toc, ['本文导航', null, '01', contents[0], null, '02', contents[1], null, '03', contents[2], null])
  }
  const imageAlt = article.layoutPlan?.inline?.diagram ? article.layoutPlan.inline.diagram.labels.join('、') :
    article.layoutPlan?.inline?.purpose || '正文配图'
  const inlineImage = image && (localImage.test(image) || publicImage.test(image) || /^data:image\/png;base64,[A-Za-z\d+/=]+$/.test(image)) ?
    `<span leaf=""><img style="display:block;width:100%;height:auto" src="${escapeHTML(image)}" alt="${escapeHTML(imageAlt)}"/></span>` : ''
  let media = ''
  if (inlineImage) {
    media = layout === 'guide' ? theme.mediaHtml.replace('</section>', () => inlineImage + '</section>') :
      theme.mediaHtml.replace(/<span leaf=""><img[^>]+><\/span>/, () => inlineImage)
  }
  const imageBlock = article.inlineArt ? article.layoutPlan?.inline?.block ?? 0 : 0
  const chunks: string[] = []
  let chapter = 0
  const chapterTitle = (heading: string) => {
    const normalized = wechatPlainText(heading)
    const numbered = /^第[一二三四五六七八九十\d]+[步节项]/u.test(normalized)
    const type = /总结|最后|结语/.test(normalized) ? '核对' : /例|对比|案例/.test(normalized) ? '示例' : '正文'
    const number = indexLabel(++chapter)
    if (layout === 'guide') return replaceLeaves(theme.headingHtml, [numbered ? '—' : number, '小节', normalized, null])
    if (layout === 'analysis') return replaceLeaves(theme.headingHtml, [numbered ? '—' : number, type, normalized])
    return replaceLeaves(theme.headingHtml, [numbered ? type : number + ' · ' + type, normalized])
  }
  const paragraph = (value: string) => theme.paragraphHtml.replace(leafPattern, () => inline(value))
  const styledBlock = (html: string, value: string, kind: 'lead' | 'quote' | 'takeaway' | 'warning') => {
    const content = inline(value)
    if (html.includes('{{引用内容')) return html.replace(/\{\{引用内容[^}]*\}\}/, () => content)
    if (html.includes('{{信息内容}}')) return html.replace('{{信息内容}}', () => content)
    if (layout === 'column' && kind === 'warning') {
      let label = true
      return html.replace(leafPattern, () => {
        if (!label) return content
        label = false
        return leaf('提示')
      })
    }
    return html.replace(leafPattern, () => content)
  }
  const usedSources = new Set<number>()
  for (const [index, block] of blocks.entries()) {
    const accent = article.layoutPlan?.accents?.find(item => item.block === index)?.kind
    if (block.kind === 'heading') {
      const subtitle = commonSubtitle.replace('#DC2626', theme.mark).replaceAll(/<(\/?)(?:p)(?=[> ])/g, '<$1h4')
      chunks.push(block.subheading ? subtitle.replace(leafPattern, () => inline(block.text)) : chapterTitle(block.text))
    } else if (block.kind === 'list') {
      const tag = block.ordered ? 'ol' : 'ul'
      chunks.push(`<${tag} style="background:#f8f8f5;border-left:2px solid ${theme.mark};padding:12px 14px 12px 31px;margin:0 0 19px;font-size:14px;line-height:1.8">${wechatListItems(block.text).map(item => `<li style="margin:0 0 3px;">${inline(item)}</li>`).join('')}</${tag}>`)
    } else if (index === article.layoutPlan?.lead) {
      chunks.push(styledBlock(theme.leadHtml, block.text, 'lead'))
    } else if (accent) {
      chunks.push(styledBlock(accent === 'warning' ? theme.warningHtml : theme.takeawayHtml, block.text, accent))
    } else if (block.kind === 'quote') {
      chunks.push(styledBlock(theme.quoteHtml, block.text, 'quote'))
    } else {
      chunks.push(paragraph(block.text))
    }
    if (index === imageBlock && media) chunks.push(media)
    for (const citation of article.layoutPlan?.citations ?? []) {
      if (citation.block !== index || usedSources.has(citation.source)) continue
      const source = sources.find(item => item.id === citation.source)
      if (!source) continue
      usedSources.add(source.id)
      chunks.push(`<p style="margin:-5px 0 20px;padding-left:9px;border-left:2px solid ${theme.mark};color:${theme.accent};font-size:12px;line-height:1.65;">${leaf('出处 · ' + source.title)}</p>`)
    }
    if (index === 0 && toc) chunks.push(toc)
  }
  const body = theme.wrapper.replace('</section>', () => chunks.join('') + '</section>')
  // Upstream's compatible HTML subset. User and model text has already been escaped.
  if (/<\/?(?:style|script|div|link)\b|\s(?:class|id|on\w+)\s*=|(?:position\s*:\s*(?:fixed|absolute|sticky)|display\s*:\s*grid|(?:linear|radial|conic)-gradient|@(?:media|import|keyframes))/i.test(body.replace(/>[^<]*</g, '><')) || !body.startsWith('<section') || !body.endsWith('</section>')) {
    throw new AppError('公众号主题富文本未通过兼容检查。', 422)
  }
  return body
}
