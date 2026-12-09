import type { ValidationOutcome, ValidatorViolation } from '../../shared/contracts.ts'

const FORBIDDEN: Array<{ rx: RegExp; rule: string; msg: string }> = [
  { rx: /<style[\s>]/gi, rule: 'no-style-tag', msg: '<style> 标签会被公众号过滤，样式必须全部内联' },
  { rx: /<script[\s>]/gi, rule: 'no-script-tag', msg: '<script> 标签会被过滤' },
  { rx: /<\/?div[\s>]/gi, rule: 'no-div-tag', msg: '<div> 会被公众号编辑器改写，请统一使用 <section>' },
  { rx: /<link[\s>]/gi, rule: 'no-link-tag', msg: '外部 <link>（CSS/字体）会被过滤' },
  { rx: /\sclass\s*=/gi, rule: 'no-class-attr', msg: 'class 属性会被剥离，请用内联 style' },
  { rx: /\sid\s*=/gi, rule: 'no-id-attr', msg: 'id 属性会被剥离' },
  { rx: /position\s*:\s*(?:fixed|absolute|sticky)/gi, rule: 'no-positioned-layout', msg: 'position fixed/absolute/sticky 不被公众号支持' },
  { rx: /float\s*:/gi, rule: 'no-float', msg: 'float 浮动布局不被支持' },
  { rx: /@media/gi, rule: 'no-media-query', msg: '@media 媒体查询不被支持' },
  { rx: /@keyframes/gi, rule: 'no-keyframes', msg: '@keyframes 动画不被支持' },
  { rx: /@import/gi, rule: 'no-css-import', msg: '@import 不被支持' },
  { rx: /display\s*:\s*grid/gi, rule: 'no-css-grid', msg: 'display:grid 不被公众号支持，请用 flex 或流式块' },
  { rx: /var\s*\(\s*--/gi, rule: 'no-css-variables', msg: 'CSS 变量 var(--x) 不被支持，请直接写死色值' },
  { rx: /url\s*\(\s*['"]?https?:\/\/[^)]*\.(?:woff2?|ttf|otf|eot)/gi, rule: 'no-external-font', msg: '外部字体文件不被支持' },
]

const CJK = /[\u4e00-\u9fff\u3400-\u4dbf]/
const SKIP_TAGS = new Set(['head', 'title', 'style', 'script'])
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
const HALF_PUNCT = /[\u4e00-\u9fff\u3400-\u4dbf][,;!?]/
const ASCII_QUOTE = /["']/
const CODE_STYLE = /monospace|white-space\s*:\s*pre|courier|consolas|sf mono/i
const CSS_NON_FUNCTION = /\/\*[\s\S]*?\*\/|url\(\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:\\.|[^)])*)\s*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gi
const GRADIENT_BACKGROUND = /(?:^|;)\s*background(?:-image)?\s*:[^;]*\b(?:repeating-)?(?:linear|radial|conic)-gradient\s*\(/i

function decodeEntities(raw: string): string {
  return raw
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const pattern = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(attrText)) !== null) {
    const name = match[1].toLowerCase()
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    attrs[name] = value
  }
  return attrs
}

export function validateGzhHtml(html: string): ValidationOutcome {
  const errors: ValidatorViolation[] = []
  const warnings: ValidatorViolation[] = []

  const strippedTextOnly = html.replace(/>[^<]*</g, '><')
  for (const { rx, rule, msg } of FORBIDDEN) {
    rx.lastIndex = 0
    const hits = strippedTextOnly.match(rx)?.length ?? 0
    if (hits > 0) {
      errors.push({ rule, level: 'error', message: `${msg}（命中 ${hits} 处）` })
    }
  }

  const trimmed = html.trim()
  if (!trimmed.startsWith('<section') || !trimmed.endsWith('</section>')) {
    errors.push({
      rule: 'root-section-wrapper',
      level: 'error',
      message: '公众号富文本根节点必须以 <section ...> 包裹并以 </section> 结束',
    })
  }

  const stack: Array<{ tag: string; isLeaf: boolean; isCode: boolean }> = []
  let leafDepth = 0
  let codeDepth = 0
  let spanLeafCount = 0
  const unwrapped: Array<{ snippet: string; parent: string }> = []
  const halfPunct: string[] = []
  const gradientTags: string[] = []

  const tokenPattern = /<!--[\s\S]*?-->|<\/?([a-zA-Z][\w:-]*)([^>]*?)(\/?)>|([^<]+)/g
  let token: RegExpExecArray | null
  while ((token = tokenPattern.exec(html)) !== null) {
    const full = token[0]
    if (full.startsWith('<!--')) continue
    if (token[1]) {
      const tag = token[1].toLowerCase()
      const attrRaw = token[2] ?? ''
      const selfClosing = token[3] === '/' || VOID_TAGS.has(tag) || /\s\/$/.test(attrRaw)
      if (full.startsWith('</')) {
        for (let i = stack.length - 1; i >= 0; i--) {
          if (stack[i].tag === tag) {
            for (let j = i; j < stack.length; j++) {
              if (stack[j].isLeaf) leafDepth--
              if (stack[j].isCode) codeDepth--
            }
            stack.splice(i)
            break
          }
        }
      } else {
        const attrs = parseAttributes(attrRaw)
        const style = attrs.style ?? ''
        const inSkip = SKIP_TAGS.has(tag) || stack.some(item => SKIP_TAGS.has(item.tag))
        if (!inSkip && GRADIENT_BACKGROUND.test(style.replace(CSS_NON_FUNCTION, ''))) {
          gradientTags.push(`<${tag}>`)
        }
        const isLeaf = tag === 'span' && Object.prototype.hasOwnProperty.call(attrs, 'leaf')
        const isCode = CODE_STYLE.test(style) || tag === 'code' || tag === 'pre'
        if (isLeaf) spanLeafCount++
        if (!selfClosing) {
          if (isLeaf) leafDepth++
          if (isCode) codeDepth++
          stack.push({ tag, isLeaf, isCode })
        }
      }
    } else if (token[4]) {
      const decoded = decodeEntities(token[4]).trim()
      if (!decoded || !CJK.test(decoded)) continue
      if (stack.some(item => SKIP_TAGS.has(item.tag))) continue
      const snippet = decoded.length > 24 ? decoded.slice(0, 24) + '…' : decoded
      if (leafDepth === 0) {
        const parent = stack.at(-1)?.tag ?? '(root)'
        unwrapped.push({ snippet, parent })
      }
      if (codeDepth === 0 && (HALF_PUNCT.test(decoded) || ASCII_QUOTE.test(decoded))) {
        halfPunct.push(snippet)
      }
    }
  }

  const hasCjk = CJK.test(html)
  if (hasCjk && spanLeafCount === 0) {
    errors.push({
      rule: 'span-leaf-missing',
      level: 'error',
      message: '全文没有任何 <span leaf=""> 包裹——粘贴到公众号后样式会大面积丢失',
    })
  } else if (unwrapped.length > 0) {
    const sample = unwrapped.slice(0, 4).map(item => `「${item.snippet}」(在 <${item.parent}> 内)`).join('；')
    errors.push({
      rule: 'span-leaf-unwrapped',
      level: 'error',
      message: `${unwrapped.length} 处中文文本未被 <span leaf=""> 包裹，粘贴后样式会丢失：${sample}`,
      snippet: sample,
      suggestion: '确保所有非空中文文本节点均包裹在 <span leaf="">...</span> 内。',
    })
  }

  if (gradientTags.length > 0) {
    warnings.push({
      rule: 'darkmode-no-gradient',
      level: 'warning',
      message: `${gradientTags.length} 处内联渐变背景（${gradientTags.slice(0, 4).join(', ')}），暗黑模式下可能触发反白异常，建议改用主题纯色。`,
    })
  }

  if (halfPunct.length > 0) {
    warnings.push({
      rule: 'fullwidth-punctuation',
      level: 'warning',
      message: `${halfPunct.length} 处中文后紧跟半角标点或直引号（如「${halfPunct.slice(0, 3).join('」「')}」），建议统一为中文全角标点。`,
    })
  }

  const passed = errors.length === 0
  return {
    validator: 'gzh-html',
    passed,
    exitCode: passed ? 0 : 1,
    errors,
    warnings,
    summary: passed
      ? `公众号 HTML 合规校验通过（span leaf 包裹 ${spanLeafCount} 处，0 ERROR，${warnings.length} WARNING）`
      : `公众号 HTML 校验未通过：${errors.length} 项 ERROR（${errors.map(e => e.rule).join(', ')}）`,
  }
}
