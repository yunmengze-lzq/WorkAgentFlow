import type { Page } from 'playwright'
import type { XhsComment } from '../shared/xiaohongshu.ts'
import { AppError } from './validation.ts'
import { xhsNoteLink } from './xhsReceipt.ts'

const accountLink = '.user.side-bar-component a[href*="/user/profile/"]'
const authorLink = '#noteContainer .author-container a.name[href*="/user/profile/"], #noteContainer > .author a.name[href*="/user/profile/"]'
const comments = '#noteContainer .comments-container .comment-item:not(.comment-item-sub)[id^="comment-"]'
const author = '.author-wrapper .author a.name[href*="/user/profile/"], .author-wrapper a.author[href*="/user/profile/"]'
const commentResult = comments + ', #noteContainer .no-comments'

export async function xhsPublicAccount(page: Page) {
  const link = page.locator(accountLink)
  await link.first().waitFor({ state: 'attached', timeout: 8000 }).catch(() => {})
  const accounts = await link.evaluateAll(links => links.flatMap(link => {
    const address = new URL((link as HTMLAnchorElement).href)
    const id = address.origin === location.origin && /^\/user\/profile\/([a-f0-9]{24})\/?$/i.exec(address.pathname)?.[1]
    const name = (link as HTMLAnchorElement).innerText.trim().replace(/\s+/g, ' ').slice(0, 80)
    return id ? [{ id, name: name || '小红书账号 · ' + id.slice(-6) }] : []
  }))
  const unique = [...new Map(accounts.map(account => [account.id, account])).values()]
  if (unique.length !== 1) throw new AppError('暂未识别到已登录账号。请在工作台打开的浏览器里完成扫码后再验证。', 409)
  return unique[0]
}

export async function openXhsDiscussion(page: Page, url: string, title: string) {
  const note = xhsNoteLink(url)
  if (note.isShort) throw new AppError('评论监听需要已核对的原帖地址。', 422)
  const response = await page.goto(note.address.href, { waitUntil: 'domcontentloaded' })
  if (!response?.ok() || xhsNoteLink(page.url()).canonical !== note.canonical ||
      (await page.locator('#detail-title').innerText({ timeout: 8000 })).trim() !== title.trim()) {
    throw new AppError('暂时无法核对原帖标题。', 422)
  }
  const ids = async (selector: string) => page.locator(selector).evaluateAll(links =>
    [...new Set(links.flatMap(link => {
      const address = new URL((link as HTMLAnchorElement).href)
      return address.origin === location.origin ? /^\/user\/profile\/([a-f0-9]{24})\/?$/i.exec(address.pathname)?.slice(1) ?? [] : []
    }))])
  await page.locator(authorLink).first().waitFor({ state: 'attached', timeout: 6000 })
  const [current, owner] = await Promise.all([ids(accountLink), ids(authorLink)])
  if (current.length !== 1 || owner.length !== 1 || current[0] !== owner[0]) {
    throw new AppError('工作台浏览器当前登录账号与原帖作者不一致，或无法核对账号。', 403)
  }
  // An empty wrapper is also rendered while the platform is loading comments.
  const loaded = page.locator(commentResult).filter({ visible: true }).first()
  if (!await loaded.isVisible()) {
    const region = page.locator('#noteContainer .comments-container, #noteContainer .interactions, #noteContainer #detail-desc').filter({ visible: true }).first()
    if (await region.count()) await region.scrollIntoViewIfNeeded({ timeout: 2500 }).catch(() => {})
  }
  await loaded.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {
    throw new AppError('原帖评论区暂未加载。', 422)
  })
  return owner[0]
}

export async function readXhsComments(page: Page, owner: string): Promise<XhsComment[]> {
  const checklist = await page.locator(comments).evaluateAll((items, selector) => items.map(item => {
    const identity = item.querySelector<HTMLAnchorElement>(selector)
    return {
      id: item.id.slice('comment-'.length),
      authorId: identity?.origin === location.origin ? identity.pathname.match(/^\/user\/profile\/([a-f0-9]{24})\/?$/i)?.[1] ?? '' : '',
      author: (identity?.innerText ?? '').trim().slice(0, 80),
      text: (item.querySelector<HTMLElement>('.content .note-text')?.innerText ?? '').trim(),
    }
  }), author)
  return checklist.filter(item => /^[a-f0-9]{24}$/i.test(item.id) && item.authorId !== owner && item.authorId &&
    item.author && item.text && item.text.length <= 800 && checklist.filter(other => other.id === item.id).length === 1).slice(0, 30)
}

export async function prepareXhsCommentReply(page: Page, comment: XhsComment, text: string) {
  const row = page.locator(comments + '[id="comment-' + comment.id + '"]')
  await row.locator('.reply').click({ timeout: 5000 })
  const bar = page.locator('#noteContainer .engage-bar.active')
  const field = bar.locator('#content-textarea[contenteditable="true"]')
  const recipient = bar.locator('.reply-content .reply').filter({ visible: true })
  const to = (value: string) => value.trim().replace(/^回复\s*[@＠]?\s*/, '').replace(/[:：]\s*$/, '').trim()
  if (to(await recipient.innerText({ timeout: 5000 })) !== comment.author) {
    throw new AppError('编辑框没有显示这条评论的回复对象，尚未发送。', 422)
  }
  await field.fill(text)
  const send = bar.getByRole('button', { name: '发送', exact: true })
  await send.click({ trial: true, timeout: 5000 })
  if ((await field.innerText()).trim() !== text || to(await recipient.innerText()) !== comment.author) {
    throw new AppError('回复内容或对象与审核记录不同，尚未发送。', 422)
  }
  return send
}

export async function xhsReplyVisible(page: Page, comment: XhsComment, owner: string, text: string, waitForReply = false) {
  const thread = page.locator('.parent-comment').filter({ has: page.locator('[id="comment-' + comment.id + '"]') })
  if (await thread.count() !== 1) return false
  const entries = thread.locator('.comment-item-sub').filter({ has: page.getByText(text, { exact: true }) })
  if (waitForReply) await entries.first().waitFor({ state: 'visible', timeout: 2500 }).catch(() => {})
  return await entries.evaluateAll((rows, expected) => rows.some(row =>
    row.querySelector<HTMLAnchorElement>(expected.selector)?.pathname === '/user/profile/' + expected.owner &&
    row.querySelector<HTMLElement>('.content .note-text')?.innerText.trim() === expected.text), { selector: author, owner, text })
}
