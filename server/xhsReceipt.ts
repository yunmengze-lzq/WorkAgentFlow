import { AppError } from './validation.ts'

const noteHost = 'www.xiaohongshu.com'
const shortHost = 'xhslink.com'
const maxHeadSize = 192_000

// Keep share parameters out of the stored record. The temporary fetch URL may
// carry the public share token needed to open a note from its share link.
export function xhsNoteLink(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) {
      const note = /^\/(?:explore|discovery\/item)\/([a-f\d]{24})\/?$/i.exec(url.pathname)
      if (note && [noteHost, 'xiaohongshu.com'].includes(url.hostname)) {
        const canonical = `https://${noteHost}/explore/${note[1].toLowerCase()}`
        const address = new URL(canonical)
        const token = url.searchParams.get('xsec_token')
        if (token && /^[A-Za-z0-9_.=-]{1,600}$/.test(token)) {
          address.searchParams.set('xsec_token', token)
          address.searchParams.set('xsec_source', 'app_share')
        }
        return { canonical, address, isShort: false }
      }
      if (url.hostname === shortHost && /^\/(?:a\/)?[a-z\d]{4,40}\/?$/i.test(url.pathname)) {
        const canonical = url.origin + url.pathname.replace(/\/$/, '')
        return { canonical, address: new URL(canonical), isShort: true }
      }
    }
  } catch { /* Use the same validation message for malformed addresses. */ }
  throw new AppError('请粘贴一篇小红书笔记的 HTTPS 地址或官方分享短链接。', 422)
}

function comparableTitle(title: string) {
  return title.normalize('NFKC').replace(/\s*[-|｜]\s*小红书\s*$/, '').replace(/[\p{P}\s]/gu, '').toLowerCase()
}

async function pageTitle(response: Response) {
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html') || !response.body) {
    await response.body?.cancel()
    return
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let head = ''
  try {
    for (let size = 0; size < maxHeadSize;) {
      const { done, value } = await reader.read()
      if (done) break
      head += decoder.decode(value.subarray(0, maxHeadSize - size), { stream: true })
      size += value.byteLength
      const end = head.toLowerCase().indexOf('</head')
      if (end >= 0) { head = head.slice(0, end); break }
    }
  } finally { void reader.cancel().catch(() => undefined) }
  for (const tag of head.matchAll(/<meta\s+[^>]*>/gi)) {
    const attributes = new Map(Array.from(tag[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
      match => [match[1].toLowerCase(), match[2] ?? match[3]]))
    const title = attributes.get('content')
    if (attributes.get('property') === 'og:title' && title) return title.replaceAll('&amp;', '&').replaceAll('&quot;', '"').trim()
  }
}

export async function checkXhsNote(link: ReturnType<typeof xhsNoteLink>, title: string) {
  const signal = AbortSignal.timeout(6500)
  try {
    const request = (address: URL) => fetch(address, { headers: { Accept: 'text/html' }, redirect: 'manual', signal })
    if (link.isShort) {
      const redirect = await request(link.address)
      const location = redirect.status >= 300 && redirect.status < 400 ? redirect.headers.get('location') : undefined
      await redirect.body?.cancel()
      if (!location) return { status: 'unavailable' as const }
      link = xhsNoteLink(new URL(location, link.address).href)
      if (link.isShort) return { status: 'unavailable' as const }
    }
    const actual = await pageTitle(await request(link.address))
    const expected = comparableTitle(title)
    // Generic, login, moderation and error pages can also expose og:title.
    if (!actual || !expected || ['小红书', '访问受限', '页面不存在', '登录'].includes(comparableTitle(actual))) {
      return { status: 'unavailable' as const }
    }
    return { status: comparableTitle(actual) === expected ? 'matched' as const : 'mismatch' as const }
  } catch { return { status: 'unavailable' as const } }
}
