import { createHash } from 'node:crypto'
import type { BrowserContext, Page, Locator } from 'playwright'
import { AppError } from './validation.ts'
import { wechatArticleLink, type WechatDraftReceipt } from '../shared/platformAccounts.ts'
import { wechatBlocks, wechatListItems, wechatPlainText } from '../shared/wechatEditorial.ts'

type Article = { runId?: string; title: string; digest: string; caption: string; html: string; cover: Buffer; coverName?: string; inline?: Buffer; inlineAnchor?: string; account?: string }
type Result = { url?: string; pending?: boolean; attention?: 'verify' | 'confirm' | 'editor'; message: string }
export type WechatClickStage = NonNullable<NonNullable<WechatDraftReceipt['publication']>['browserStep']>
type Progress = (message: string, step?: WechatClickStage | 'editor' | 'draft-saving') => void
type EditorState = { page: Page; runId?: string; draftId?: string; body?: string; inline?: boolean; cover?: boolean }

const official = (page: Page) => new URL(page.url()).origin === 'https://mp.weixin.qq.com'
const visibleText = (page: Page, label: string | RegExp) => page.getByText(label, { exact: true }).filter({ visible: true })
const editors = new WeakMap<BrowserContext, Map<string, EditorState>>()
const submissions = new WeakMap<BrowserContext, Map<string, Page>>()
const titleField = '.ProseMirror[contenteditable="true"][data-placeholder*="输入标题"]:visible, textarea#title:visible'
const dialogContainer = '[role="dialog"]:visible, .weui-desktop-dialog:visible'
const dialogs = (page: Page) => page.locator(dialogContainer).filter({ hasNot: page.locator(dialogContainer) })
const previewPause = 750
const readable = (value: string) => value.replace(/\s+/g, '')
type ArticleIdentity = Pick<Article, 'title' | 'digest'>
const file = (buffer: Buffer, name: string) => ({
  name: buffer[0] === 255 && buffer[1] === 216 ? name + '.jpg' : name + '.png',
  mimeType: buffer[0] === 255 && buffer[1] === 216 ? 'image/jpeg' : 'image/png', buffer,
})

async function action(target: Locator, label: string) {
  const control = target.first()
  await control.waitFor({ state: 'visible', timeout: 12_000 }).catch(() => { throw new AppError(label, 422) })
  if (await target.count() !== 1) throw new AppError(label, 422)
  return control
}

async function matchesEditor(page: Page, article: ArticleIdentity) {
  if (!official(page) || new URL(page.url()).pathname !== '/cgi-bin/appmsg') return false
  const title = page.locator(titleField).last()
  const digest = page.locator('textarea#js_description:visible')
  if (!await title.isVisible() || !await digest.isVisible()) return false
  const value = await title.evaluate(el => el instanceof HTMLTextAreaElement ? el.value : el.textContent).catch(() => '')
  return value?.trim() === article.title && await digest.inputValue({ timeout: 1500 }).catch(() => '') === article.digest
}

async function prepareClick(page: Page, button: Locator, label: '发表' | '仅发表', progress: Progress) {
  if (await button.click({ trial: true, timeout: 1500 }).then(() => true, () => false)) return
  const blocking = dialogs(page).filter({ has: page.getByRole('heading') })
  const promotion = blocking.filter({ has: page.getByRole('heading', { name: /^(广告|推广|功能推荐|活动推荐|新功能介绍|新功能提示)$/ }) })
  if (await promotion.count() === 1) {
    const close = promotion.getByRole('button', { name: /^(关闭|稍后再说|暂不|我知道了)$/ }).filter({ visible: true })
    if (await close.count() === 1) {
      await close.click({ timeout: 4000 }).catch(() => { throw new AppError('公众号推荐弹窗无法关闭，请检查原窗口。', 422) })
      await promotion.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => { throw new AppError('公众号推荐弹窗仍在显示，请检查原窗口。', 422) })
      progress('已关闭公众号推荐弹窗，继续使用当前编辑器。')
    }
  }
  await button.click({ trial: true, timeout: 4000 }).catch(async () => {
    const modal = blocking.filter({ hasNot: button })
    const title = await modal.getByRole('heading').first().textContent({ timeout: 500 }).catch(() => undefined)
    throw new AppError(title ? `公众号弹窗「${title.trim().slice(0, 50)}」挡住了「${label}」。请在原窗口核对。` :
      `公众号「${label}」当前无法点击，请在原窗口检查遮挡或必填项。`, 422)
  })
}

async function verifyAccount(home: Page, article: Pick<Article, 'account'>) {
  if (!official(home)) throw new AppError('公众号编辑任务只能在已登录的官方后台运行。', 409)
  const account = home.locator('.weui-desktop-account__nickname:visible, .weui-desktop-account__name:visible').first()
  if (article.account && (!await account.count() || readable(await account.innerText()) !== readable(article.account))) {
    throw new AppError('网页账号与审核稿的目标账号不同，请核对登录。', 409)
  }
}

export async function submitWechatArticle(home: Page, article: Article, progress: Progress, saveFirst = false, onlyDraft = false): Promise<Result> {
  await verifyAccount(home, article)
  return writeAndSubmit(home.context(), article, progress, home, saveFirst || onlyDraft, onlyDraft)
}

export function resumeWechatArticle(context: BrowserContext, article: Article, progress: Progress, onlyDraft = false) {
  return writeAndSubmit(context, article, progress, undefined, onlyDraft, onlyDraft)
}

async function openManagement(home: Page, label: '草稿箱' | '发表记录') {
  const title = home.getByRole('heading', { name: label, exact: true }).or(
    home.locator('main, [role="main"], .weui-desktop-layout__main').getByText(label, { exact: true })).filter({ visible: true })
  if (await title.count() !== 1) {
    const navigation = home.locator('nav, aside, [role="navigation"], .weui-desktop-menu, .weui-desktop-layout__side')
    const menu = navigation.getByText(label, { exact: true }).filter({ visible: true })
    if (await menu.count() !== 1) return false
    await menu.click({ timeout: 5_000 })
  }
  return await title.waitFor({ state: 'visible', timeout: 8_000 }).then(() => official(home), () => false)
}

async function readPublicationRecords(home: Page, article: Pick<Article, 'title' | 'account'>) {
  await verifyAccount(home, article)
  if (!await openManagement(home, '发表记录')) return { ready: false }
  const rows = await home.getByRole('link', { name: article.title, exact: true }).filter({ visible: true }).all()
  if (!rows.length) {
    const listReady = await home.getByText(/^(暂无发表记录|没有发表记录|暂未发表|共发表了\s*\d+\s*次)/).filter({ visible: true }).count() > 0
    return { ready: listReady && !await visibleText(home, article.title).count() }
  }
  if (rows.length !== 1) return { ready: false }
  const href = await rows[0].getAttribute('href', { timeout: 2_000 })
  const url = href ? wechatArticleLink(new URL(href, home.url()).href) : undefined
  return { ready: !!url, url }
}

export async function findWechatPublication(home: Page, article: Pick<Article, 'title' | 'account'>) {
  return (await readPublicationRecords(home, article)).url
}

export async function submitSavedWechatArticle(home: Page, article: Article, progress: Progress): Promise<Result> {
  await verifyAccount(home, article)
  const records = await readPublicationRecords(home, article)
  if (records.url) return { url: records.url, message: '已从发表记录核对原文链接。' }
  if (!records.ready) throw new AppError('暂时无法核对发表记录，已保留草稿。', 409)
  if (!await openManagement(home, '草稿箱')) throw new AppError('未找到公众号草稿箱，审核稿和配图已保留。', 409)
  const title = await action(visibleText(home, article.title), '草稿箱没有唯一匹配的审核稿。')
  const card = home.locator('article, li, [role="listitem"], .weui-desktop-card, .weui-desktop-appmsg, .weui-desktop-appmsg__item')
    .filter({ has: title })
  const button = (root: Locator) => root.getByRole('button', { name: '发表', exact: true }).or(root.getByRole('link', { name: '发表', exact: true }))
  const candidates = card.filter({ has: home.getByText('发表', { exact: true }) })
    .filter({ hasNot: card.filter({ has: home.getByText('发表', { exact: true }) }) })
  let publish: Locator | undefined
  if (await candidates.count() === 1) {
    await candidates.hover({ timeout: 5000 })
    const controls = button(candidates).filter({ visible: true })
    if (await controls.count() > 1) throw new AppError('同一草稿卡片有多个「发表」按钮，已保留草稿。', 409)
    if (await controls.count() === 1) publish = controls
  }
  const context = home.context()
  if (publish) {
    progress('草稿卡片已匹配，准备打开它的「发表」。')
    await new Promise(resolve => setTimeout(resolve, previewPause))
    await publish.click({ trial: true, timeout: 5000 })
  }
  const popup = home.waitForEvent('popup', { timeout: 3_000 }).catch(() => undefined)
  if (publish) {
    progress('已找到对应草稿卡片，正在打开卡片的「发表」。', 'opening')
    await publish.click({ timeout: 8000 })
    progress('已点击草稿卡片「发表」，正在核对页面和原稿。', 'opened')
  } else await title.click({ timeout: 8_000 })
  const page = await popup ?? home
  const editor = page.locator('.ProseMirror[contenteditable="true"]:not([data-placeholder*="输入标题"]):visible').last()
  await editor.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => { throw new AppError('打开原草稿后没有找到正文编辑器。', 409) })
  const expected = await editor.evaluate((_, html) => new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '', article.html)
  const cover = page.locator('.js_cover_preview_new:visible, .select-cover img[src*="qpic.cn"]:visible')
  const inline = editor.locator('img[src*="qpic.cn"], img[data-src*="qpic.cn"]')
  if (!await matchesEditor(page, article) || readable(expected) !== readable(await editor.innerText()) || !await cover.first().isVisible() ||
      article.inline && await inline.count() !== 1) {
    throw new AppError('草稿箱中的标题、摘要、正文或图片与审核稿不符，已保留原草稿。', 409)
  }
  progress('已从草稿箱打开并核对原稿，继续使用已保存的图文。', 'editor')
  if (publish) {
    trackSubmission(context, page, article)
    const options = dialogs(page).filter({ hasText: /发表|安全验证|身份验证|扫码|扫一扫/ })
    if (await options.first().waitFor({ state: 'visible', timeout: 3500 }).then(() => true, () => false)) {
      return publicationResult(page, article, progress, true)
    }
    return { attention: 'editor', message: '草稿卡片已打开编辑器，暂未看到可确认的发表弹窗。请在原窗口核对。' }
  }
  return clickEditorPublish(context, page, article, progress)
}

async function writeAndSubmit(context: BrowserContext, article: Article, progress: Progress, home?: Page, saveFirst = false, onlyDraft = false): Promise<Result> {
  const key = createHash('sha256').update(JSON.stringify([article.coverName, article.title, article.digest, article.html, article.inlineAnchor]))
    .update(article.cover).update(article.inline ?? '').digest('hex')
  const project = editors.get(context) ?? new Map<string, EditorState>()
  editors.set(context, project)
  let state = project.get(key)
  if (!state || state.page.isClosed()) {
    if (!home) throw new AppError('本次编辑器已不可用。请在公众号草稿箱核对这篇文章，工作台已保留审核稿。', 409)
    progress('正在打开公众号文章编辑器。')
    const entry = await action(visibleText(home, '文章'), '未找到公众号首页的「文章」创作入口。')
    const popup = context.waitForEvent('page', { timeout: 15_000 }).catch(() => undefined)
    await entry.click({ timeout: 10_000 })
    state = { page: await popup ?? home, runId: article.runId }
    project.set(key, state)
    progress('本次编辑器已打开。', 'editor')
  }
  const { page } = state
  const title = page.locator(titleField).last()
  await title.waitFor({ state: 'visible', timeout: 25_000 }).catch(() => { throw new AppError('公众号编辑器未加载到标题栏。已保留页面供核对。', 422) })
  const editorUrl = new URL(page.url())
  if (!official(page) || editorUrl.pathname !== '/cgi-bin/appmsg') throw new AppError('浏览器离开了公众号编辑器。', 409)
  const draftId = editorUrl.searchParams.get('appmsgid') || undefined
  if (state.draftId && state.draftId !== draftId) throw new AppError('编辑窗口已切换到其他稿件。请先核对本次原草稿。', 409)
  state.draftId = draftId
  const editor = page.locator('.ProseMirror[contenteditable="true"]:not([data-placeholder*="输入标题"]):visible').last()
  await editor.waitFor({ state: 'visible', timeout: 15_000 }).catch(() => { throw new AppError('公众号正文编辑区未加载。', 422) })
  const digest = page.locator('textarea#js_description:visible')
  if (!await digest.isVisible()) {
    const settings = visibleText(page, /^(?:摘要|文章设置|更多设置)$/)
    if (await settings.count() === 1) await settings.click({ timeout: 6_000 })
  }
  const titleText = async () => (await title.evaluate(el => el instanceof HTMLTextAreaElement ? el.value : el.textContent) ?? '').trim()
  const expected = wechatBlocks(article.caption).flatMap(block => block.kind === 'list' ? wechatListItems(block.text) : [block.text])
    .map(text => readable(wechatPlainText(text)))
  const readBody = async () => readable(await editor.innerText({ timeout: 10_000 }))
  if (!home && state.body && (state.body !== await readBody() || !await matchesEditor(page, article))) {
    throw new AppError('保留的编辑器与审核稿不同。请先核对当前内容，工作台已保留原稿。', 409)
  }
  if (await titleText() !== article.title) {
    progress('正在录入审核后的标题。')
    await title.fill(article.title, { timeout: 10_000 })
    await title.press('Tab')
  }
  if (!await digest.isVisible() || await digest.inputValue() !== article.digest) {
    await digest.fill(article.digest, { timeout: 7_000 }).catch(() => { throw new AppError('公众号摘要字段未就绪。已保留编辑器。', 422) })
    await digest.press('Tab')
  }
  if (!state.body || state.body !== await readBody()) {
    progress('正在录入审核后的正文。')
    state.inline = false
    await editor.click({ timeout: 10_000 })
    await editor.press('ControlOrMeta+a')
    await editor.evaluate((element, html) => {
      const clipboard = new DataTransfer()
      clipboard.setData('text/html', html)
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }))
    }, article.html)
    const actual = await readBody()
    if (expected.some(text => !actual.includes(text))) throw new AppError('公众号正文回读与审核稿不同。已保留页面。', 422)
    state.body = actual
  }

  const inlineImage = editor.locator('img[src*="qpic.cn"], img[data-src*="qpic.cn"]')
  if (article.inline && !(state.inline && await inlineImage.count() === 1)) {
    progress('正在通过公众号编辑器上传正文配图。')
    if (article.inlineAnchor) {
      const placed = await editor.evaluate((root, anchor) => {
        const expectedAnchor = anchor.replace(/\s+/g, '')
        const matches = [...root.querySelectorAll('p, ol, ul, blockquote, div')]
          .filter(block => (block.textContent ?? '').replace(/\s+/g, '') === expectedAnchor)
        const target = matches.filter(block => !matches.some(other => block !== other && block.contains(other)))
        if (target.length !== 1) return false
        if (root instanceof HTMLElement) root.focus()
        const range = root.ownerDocument.createRange()
        range.selectNodeContents(target[0])
        range.collapse(false)
        const selection = root.ownerDocument.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
        return !!selection
      }, article.inlineAnchor)
      if (!placed) throw new AppError('未能定位已审核的正文插图段落，已保留编辑器。', 422)
    } else {
      await editor.press('ControlOrMeta+Home')
      await editor.press('End')
    }
    const imageButton = await action(visibleText(page, /^(图片|插入图片)$/), '未找到正文图片上传入口，编辑器已保留。')
    await imageButton.click({ timeout: 8_000 })
    const upload = page.locator('.js_img_dropdown_menu input[type="file"]')
    await upload.waitFor({ state: 'attached', timeout: 10_000 }).catch(() => { throw new AppError('未找到正文图片的本地上传字段。', 422) })
    if (await upload.count() !== 1) throw new AppError('正文图片上传字段不唯一。', 422)
    await upload.setInputFiles(file(article.inline, 'illustration'), { timeout: 10_000 })
    await inlineImage.first().waitFor({ state: 'attached', timeout: 25_000 })
      .catch(() => { throw new AppError('正文配图未确认上传完成，页面已保留。', 422) })
    state.inline = true
  }

  const coverImage = page.locator('.js_cover_preview_new:visible, .select-cover img[src*="qpic.cn"]:visible')
  if (!(state.cover && await coverImage.first().isVisible())) {
    progress('正在上传封面并核对发布入口。')
    const cover = await action(page.locator('.js_share_type_none_image:visible').filter({ hasText: /选择封面/ }), '未找到公众号的封面入口。')
    await cover.click({ timeout: 10_000 }).catch(() => { throw new AppError('编辑器的「拖拽或选择封面」控件被遮挡或不可操作。', 422) })
    const library = await action(visibleText(page, '从图片库选择'), '公众号封面菜单未打开图片库入口。')
    await library.click({ timeout: 10_000 })
    const picker = page.locator('.weui-desktop-dialog_img-picker:visible')
    await picker.waitFor({ state: 'visible', timeout: 12_000 }).catch(() => { throw new AppError('公众号图片库未打开。', 422) })
    const imageFile = file(article.cover, article.coverName ?? 'workbench-cover')
    const imageName = new RegExp('^' + (article.coverName ?? 'workbench-cover') + '(?:\\.png|\\.jpg)?$')
    const listed = picker.getByText(imageName).filter({ visible: true }).or(picker.getByTitle(imageName))
    if (!await listed.first().isVisible()) {
      const fileInput = picker.locator('.js_upload_btn_container input[type="file"]')
      await fileInput.waitFor({ state: 'attached', timeout: 10_000 }).catch(() => { throw new AppError('公众号图片库没有可用的上传字段。', 422) })
      await fileInput.setInputFiles(imageFile, { timeout: 10_000 }).catch(() => { throw new AppError('图片库上传字段未接受本次封面。', 422) })
    }
    const choose = picker.getByRole('button', { name: '下一步', exact: true })
    const readyToChoose = picker.locator('button:not([disabled]):not(.weui-desktop-btn_disabled)').filter({ hasText: /^下一步$/ })
    await readyToChoose.or(listed.first()).first().waitFor({ state: 'visible', timeout: 20_000 })
      .catch(() => { throw new AppError('公众号图片库没有显示本次封面，编辑器已保留。', 422) })
    if (!await readyToChoose.count() && await listed.first().isVisible()) await listed.first().click({ timeout: 10_000 })
    await choose.click({ timeout: 10_000 }).catch(() => { throw new AppError('公众号图片库未确认已选封面。', 422) })
    const crop = page.locator('.cover-edit-dialog:visible').getByRole('button', { name: '确认', exact: true })
    await crop.or(coverImage.first()).first().waitFor({ state: 'visible', timeout: 18_000 })
      .catch(() => { throw new AppError('已选中图片，平台未打开封面裁切或预览。', 422) })
    if (await crop.isVisible()) {
      await crop.click({ timeout: 10_000 }).catch(() => { throw new AppError('公众号封面裁切未确认。', 422) })
      await crop.waitFor({ state: 'hidden', timeout: 12_000 })
    }
    await coverImage.first().waitFor({ state: 'visible', timeout: 15_000 }).catch(() => { throw new AppError('公众号未显示封面就绪。已保留编辑器。', 422) })
    state.cover = true
  }
  const readableText = readable(await editor.innerText({ timeout: 10_000 }))
  if (expected.some(text => !readableText.includes(text)) || await titleText() !== article.title ||
      await digest.inputValue() !== article.digest || article.inline && await inlineImage.count() !== 1) {
    throw new AppError('提交前回读发现图文与审核稿不同。', 422)
  }
  if (saveFirst && (home || onlyDraft)) {
    const save = await action(page.getByRole('button', { name: /^(保存为草稿|保存草稿)$/ }).filter({ visible: true }), '未找到「保存为草稿」按钮，已保留编辑器。')
    progress(onlyDraft ? '正在按只存草稿安全策略保存至公众号草稿箱。' : '正在保存公众号草稿，保存后会从草稿箱核对。', 'draft-saving')
    await save.click({ timeout: 8_000 })
    if (onlyDraft) {
      await visibleText(page, /^(?:草稿保存成功|保存成功|已保存)$/).first().waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {})
      await page.bringToFront().catch(() => {})
      return { attention: 'editor', message: '已按严格安全策略保存至公众号草稿箱，未触发自动发表。请由真人在公众号后台确认群发或发表。' }
    }
    // A draft is only treated as saved when the same title appears in the draft box and its editor content matches.
    if (!home || page === home) throw new AppError('已请求保存。请从草稿箱核对并继续，工作台会沿用原稿。', 409)
    await visibleText(page, /^(?:草稿保存成功|保存成功|已保存)$/).first().waitFor({ state: 'visible', timeout: 4_000 }).catch(() => {})
    await home.bringToFront()
    progress('已返回公众号后台，正在核对发表记录和草稿箱。')
    return submitSavedWechatArticle(home, article, progress)
  }
  const result = await clickEditorPublish(context, page, article, progress)
  if (result.url) project.delete(key)
  return result
}

async function clickEditorPublish(context: BrowserContext, page: Page, article: Article, progress: Progress) {
  const publish = await action(page.getByRole('button', { name: '发表', exact: true }).filter({ visible: true }), '未找到文章编辑器底部的「发表」按钮。')
  await prepareClick(page, publish, '发表', progress)
  if (!await matchesEditor(page, article)) throw new AppError('当前编辑器已切换，标题或摘要与审核稿不同。', 409)
  trackSubmission(context, page, article)
  progress('已核对审核稿，准备点击编辑器「发表」。')
  // Let the progress state remain readable before the external action.
  await new Promise(resolve => setTimeout(resolve, previewPause))
  if (!await matchesEditor(page, article)) throw new AppError('发表前编辑器内容已变更。', 409)
  progress('正在提交编辑器「发表」操作。', 'opening')
  await publish.click({ timeout: 10_000 })
  progress('浏览器已点击「发表」，正在检查公众号的页面反馈。', 'opened')
  const result = await publicationResult(page, article, progress, true)
  if (result.url && article.runId) submissions.get(context)?.delete(article.runId)
  return result
}

function trackSubmission(context: BrowserContext, page: Page, article: Article) {
  if (!article.runId) return
  const pages = submissions.get(context) ?? new Map<string, Page>()
  pages.set(article.runId, page)
  submissions.set(context, pages)
}

export async function continueWechatArticle(context: BrowserContext, article: ArticleIdentity & { runId: string }, finalAttempted: boolean, progress: Progress): Promise<Result> {
  const tracked = submissions.get(context)?.get(article.runId)
  if (tracked && !tracked.isClosed() && official(tracked)) {
    const result = await publicationResult(tracked, article, progress, !finalAttempted)
    if (result.url) submissions.get(context)?.delete(article.runId)
    return result
  }

  const editor = await findEditor(context, article)
  if (editor) return publicationResult(editor, article, progress, false)
  return { attention: 'editor', message: '当前窗口无法唯一对应本次提交。请在公众号发表记录核对标题后登记原文链接。' }
}

async function findEditor(context: BrowserContext, article: ArticleIdentity) {
  // An older run or a restored tab can only be identified by what is still visible.
  const matches = (await Promise.all(context.pages().map(async page =>
    await matchesEditor(page, article).catch(() => false) ? page : undefined))).filter(Boolean)
  return matches.length === 1 ? matches[0] : undefined
}

export async function focusWechatEditor(context: BrowserContext, article: ArticleIdentity & { runId: string }) {
  const tracked = submissions.get(context)?.get(article.runId) ??
    [...(editors.get(context)?.values() ?? [])].find(state => state.runId === article.runId && !state.page.isClosed())?.page
  const page = tracked && !tracked.isClosed() && official(tracked) ? tracked : await findEditor(context, article)
  if (!page) throw new AppError('没有找到能对应这篇稿件的保留窗口。请检查工作台主机原有的编辑器。', 409)
  await page.bringToFront()
}

async function publicationOption(dialog: Locator, label: '群发通知' | '定时发表' | '分组通知') {
  const caption = dialog.getByText(label, { exact: true }).filter({ visible: true })
  if (await caption.count() !== 1) return 'unknown'
  return caption.evaluate((element, others) => {
    for (let row: Element | null = element; row instanceof HTMLElement && !others.some(other => row!.textContent?.includes(other)); row = row.parentElement) {
      if (row.matches('[role="dialog"], .weui-desktop-dialog')) break
      const native = row.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
      if (native.length === 1 && !native[0].indeterminate) return native[0].checked ? 'on' : 'off'
      const switches = row.querySelectorAll('[role="switch"], [role="checkbox"], [aria-checked]')
      if (switches.length === 1) {
        const checked = switches[0].getAttribute('aria-checked')
        if (checked === 'true' || checked === 'false') return checked === 'true' ? 'on' : 'off'
      }
      if (native.length || switches.length) break
    }
    return 'unknown'
  }, ['群发通知', '定时发表', '分组通知'].filter(option => option !== label))
}

async function publicationResult(page: Page, article: ArticleIdentity, progress: Progress, mayConfirm: boolean): Promise<Result> {
  const success = visibleText(page, /^(发表成功|发布成功|发表申请已提交|发表审核中|正在审核)$/)
  const original = page.getByRole('link', { name: /^(查看原文|查看文章|打开文章|阅读原文)$/ }).filter({ visible: true })
  const dialog = dialogs(page).filter({ hasText: /发表|发布成功|安全验证|身份验证|扫码|扫一扫|原文链接/ })
  const receipt = async () => {
    if (!official(page)) return undefined
    const direct = wechatArticleLink(page.url())
    if (direct && await page.getByRole('heading', { name: article.title, exact: true }).filter({ visible: true }).count() === 1) return direct
    const href = await success.count() && await original.count() === 1 ? await original.getAttribute('href', { timeout: 2000 }) : null
    if (href) {
      const url = wechatArticleLink(new URL(href, page.url()).href)
      if (url) return url
    }
    // Only read a displayed URL from a platform success panel.
    const result = dialog.filter({ hasText: /发表成功|发布成功/ })
    if (await result.count() !== 1) return undefined
    const field = result.locator('input[readonly]:visible, textarea[readonly]:visible')
    if (await field.count() === 1) return wechatArticleLink(await field.inputValue({ timeout: 2000 }))
    return undefined
  }
  const waitForResult = (signals: Locator) => signals.first().waitFor({ state: 'visible', timeout: 12_000 }).catch(() => {})
  await waitForResult(success.or(original).or(dialog))
  if (!official(page)) return { attention: 'editor', message: '提交窗口已离开公众号后台，结果待核对。' }
  const first = await receipt()
  if (first) return { url: first, message: '已登记公众号返回的原文链接。' }

  if (await success.count()) return { pending: true, message: '平台显示已收件，等待原文链接。' }
  if (await dialog.count() === 1) {
    const detail = await dialog.innerText()
    if (/扫码|扫一扫|验证|验证码/.test(detail)) {
      await page.bringToFront().catch(() => {})
      return { attention: 'verify', message: '公众号等待账号持有人微信扫码。原窗口已保留，扫码后核对原文。' }
    }
    if (/已开启群发通知/.test(detail) && await dialog.getByRole('button', { name: '继续发表', exact: true }).count() === 1) {
      return { attention: 'confirm', message: '这一步「继续发表」会群发通知。请在原窗口确认群发，或返回关闭通知后继续普通发表。' }
    }
    const onlyPublish = dialog.getByRole('button', { name: '仅发表', exact: true }).filter({ visible: true })
    const publish = dialog.getByRole('button', { name: '发表', exact: true }).filter({ visible: true })
    const hasOptions = /群发通知/.test(detail) && /定时发表/.test(detail)
    const legacy = await onlyPublish.count() === 1
    if (mayConfirm && (legacy || hasOptions && await publish.count() === 1)) {
      const [label, button] = legacy ? ['仅发表', onlyPublish] as const : ['发表', publish] as const
      await prepareClick(page, button, label, progress)
      if (!await matchesEditor(page, article)) return { attention: 'editor', message: '确认时无法核对当前编辑器的标题和摘要，请查看原窗口。' }
      if (hasOptions) {
        const [notify, scheduled, groups] = await Promise.all([publicationOption(dialog, '群发通知'), publicationOption(dialog, '定时发表'),
          /分组通知/.test(detail) ? publicationOption(dialog, '分组通知') : 'off'])
        if ([notify, scheduled, groups].some(option => option !== 'off')) {
          return { attention: 'confirm', message: [notify, scheduled, groups].includes('on') ?
            '公众号的群发通知、分组通知或定时发表仍开启。请在原窗口选择发表方式。' : '无法核实发表选项均已关闭。已保留发表弹窗。' }
        }
      }
      progress(hasOptions ? '已确认群发通知和定时发表均关闭，准备点击弹窗内的「发表」。' : '已识别「仅发表」，准备确认本次发表。', 'confirming')
      await button.click({ timeout: 8000 })
      progress(`浏览器已点击弹窗内的「${label}」，正在核对平台回执。`, 'confirmed')
      await button.waitFor({ state: 'hidden', timeout: 2500 }).catch(() => {})
      return publicationResult(page, article, progress, false)
    }
    return { attention: 'confirm', message: '公众号仍显示发表选项。请核对原窗口，本次记录不会再次点击发表。' }
  }
  return { attention: 'editor', message: '本次提交尚无可核对回执。请保留当前页面，以公众号发表记录为准。' }
}
