import type { Page } from 'playwright'
import type { XhsMetric } from '../shared/xiaohongshu.ts'
import { humanDelay } from './realBrowser.ts'
import { AppError } from './validation.ts'
import { xhsNoteLink } from './xhsReceipt.ts'

export const xhsCreator = 'https://creator.xiaohongshu.com'
export const xhsRecipe = {
  name: '小红书', editor: xhsCreator + '/publish/publish?target=image', login: xhsCreator + '/',
  title: 'input[placeholder*="填写标题"]', body: '#post-textarea[contenteditable="true"],.tiptap[contenteditable="true"],.ProseMirror[contenteditable="true"]',
  images: 'input[type="file"][accept*="image"],input[type="file"][accept*="png"]', submit: 'button:text-is("发布")',
  receipt: 'a[href*="/explore/"],a[href*="/discovery/item/"]', receiptTitle: '#detail-title', receiptPath: '/explore/',
}

export function xhsResource(url: URL, navigation: boolean) {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false
  if ([xhsCreator, 'https://www.xiaohongshu.com'].includes(url.origin)) return true
  return !navigation && /(?:^|\.)(?:xiaohongshu\.com|xhscdn\.com)$/.test(url.hostname)
}

export async function xhsEditor(page: Page, files: string[]) {
  const login = page.getByText(/扫码登录|手机号登录|验证码登录|请先登录|手机扫码/).first()
  const blocked = page.getByText(/安全验证|完成验证|访问受限/).first()
  const imageTab = page.getByText('上传图文', { exact: true }).first()
  const file = page.locator(xhsRecipe.images + ',input[type="file"][multiple]:not([accept*="video"])').first()
  const title = page.locator(xhsRecipe.title)
  if (new URL(page.url()).pathname.includes('/login')) return 'login'
  const ready = await Promise.any([
    page.waitForURL(url => url.pathname.includes('/login'), { timeout: 15_000 }).then(() => 'login' as const),
    login.waitFor({ state: 'visible', timeout: 15_000 }).then(() => 'login' as const),
    blocked.waitFor({ state: 'visible', timeout: 15_000 }).then(() => 'verification' as const),
    imageTab.waitFor({ state: 'visible', timeout: 15_000 }).then(() => 'editor' as const),
    file.waitFor({ state: 'attached', timeout: 15_000 }).then(() => 'editor' as const),
  ]).catch(() => {
    throw new AppError('未识别到小红书的图文上传入口或登录页面。', 422)
  })
  if (new URL(page.url()).pathname.includes('/login') || await login.isVisible()) return 'login'
  if (await blocked.isVisible()) return 'verification'
  if (ready !== 'editor') return ready
  if (await imageTab.isVisible() && !await file.count()) {
    await imageTab.click().catch(() => {
      throw new AppError('找到「上传图文」，但页面没有切换到图文上传。', 422)
    })
  }
  if (await title.isVisible()) throw new AppError('编辑器已有图文，请先处理已有草稿，再从工作台重试。', 409)
  await file.setInputFiles(files).catch(() => {
    throw new AppError('找到小红书图文入口，但未能把图卡交给上传控件。', 422)
  })
  await title.waitFor({ state: 'visible', timeout: 18_000 }).catch(() => {
    throw new AppError('已选择图卡，小红书尚未显示可填写标题的图文编辑器。', 422)
  })
  return 'ready'
}

export async function markXhsGenerated(page: Page) {
  const entry = page.getByText('添加内容类型声明', { exact: true }).filter({ visible: true })
  const selected = xhsDisclosure(page)
  await entry.click().catch(() => {
    throw new AppError('无法打开小红书的「添加内容类型声明」菜单。', 422)
  })
  await selected.click().catch(() => {
    throw new AppError('未能选择小红书的「笔记含 AI 合成内容」。', 422)
  })
  const confirm = page.getByRole('button', { name: /^(确定|确认|完成)$/ }).filter({ visible: true })
  if (await confirm.count() === 1) {
    await confirm.click().catch(() => { throw new AppError('小红书声明确认按钮未能保存选择。', 422) })
  }
  await entry.first().waitFor({ state: 'hidden', timeout: 3500 }).catch(() => {
    throw new AppError('选择 AI 内容声明后，编辑器仍显示「添加内容类型声明」。', 422)
  })
  await selected.first().waitFor({ state: 'visible', timeout: 3500 }).catch(() => {
    throw new AppError('已选择 AI 内容声明，但编辑器未显示保存结果。', 422)
  })
}

function xhsDisclosure(page: Page) {
  const label = /^(?:笔记含\s*AI\s*合成内容)$/
  return page.getByText(label).filter({ visible: true })
}

const sameCaption = (actual: string, expected: string) => actual.replace(/\s+/g, '') === expected.replace(/\s+/g, '')

export async function fillXhsCaption(page: Page, caption: string, fastMode = false) {
  const body = page.locator(xhsRecipe.body).filter({ visible: true })
  await body.click({ timeout: 5000 }).catch(() => {})
  await body.fill('')
  await humanDelay(60, 160, fastMode)
  const lines = caption.replace(/\r\n?/g, '\n').split('\n')
  for (const [index, line] of lines.entries()) {
    if (index) {
      await page.keyboard.press('Enter')
      await humanDelay(35, 95, fastMode)
    }
    if (line) {
      await page.keyboard.insertText(line)
      await humanDelay(45, 130, fastMode)
    }
  }
  if (!sameCaption(await body.innerText(), caption)) throw new AppError('小红书编辑器中的正文与审核稿不同，尚未提交。', 422)
}

export async function verifyXhsEditor(page: Page, note: { title: string; caption: string }, declaration: 'ai' | 'original' = 'ai') {
  const title = page.locator(xhsRecipe.title)
  const body = page.locator(xhsRecipe.body).filter({ visible: true })
  if (await title.inputValue() !== note.title) throw new AppError('核对时，编辑页的标题与审核稿不同，尚未提交。', 422)
  if (!sameCaption(await body.innerText(), note.caption)) throw new AppError('核对时，编辑页的正文与审核稿不同，尚未提交。', 422)
  const aiShown = await xhsDisclosure(page).first().isVisible()
  if (declaration === 'original' && aiShown) throw new AppError('编辑器仍显示 AI 声明，请先核对稿件来源。', 422)
  if (declaration === 'ai' && (await page.getByText('添加内容类型声明', { exact: true }).filter({ visible: true }).count() || !aiShown)) {
    throw new AppError('核对时，编辑页没有显示已保存的 AI 内容声明，尚未提交。', 422)
  }
}

export async function readyXhsFillOnly(page: Page) {
  // Verify the publish footer is rendered and enabled without opening a CDP session or probing AXTree.
  const host = page.locator('.publish-page-content xhs-publish-btn[submit-text="发布"][save-text="暂存离开"]')
  await host.waitFor({ state: 'visible', timeout: 18_000 }).catch(() => {
    throw new AppError('编辑器未显示底部「暂存离开 / 发布」操作区。', 422)
  })
  const box = await host.boundingBox()
  if (!box || await host.getAttribute('submit-disabled') !== 'false' || await host.getAttribute('submit-loading') !== 'false') {
    throw new AppError('底部「发布」仍不可用，请等图片上传完成。', 422)
  }
}

export async function readyXhsSubmit(page: Page) {
  // The footer is a closed web component. Chrome exposes both rendered buttons
  // in its accessibility tree even though Playwright DOM locators cannot see them.
  const host = page.locator('.publish-page-content xhs-publish-btn[submit-text="发布"][save-text="暂存离开"]')
  await host.waitFor({ state: 'visible', timeout: 18_000 }).catch(() => {
    throw new AppError('编辑器未显示底部「暂存离开 / 发布」操作区。', 422)
  })
  async function point() {
    const box = await host.boundingBox()
    if (!box || await host.getAttribute('submit-disabled') !== 'false' || await host.getAttribute('submit-loading') !== 'false') {
      throw new AppError('底部「发布」仍不可用，请等图片上传完成。', 422)
    }
    const cdp = await page.context().newCDPSession(page)
    try {
      const { nodes } = await cdp.send('Accessibility.getFullAXTree')
      const buttons = nodes.filter(node => !node.ignored && node.role?.value === 'button' &&
        ['发布', '暂存离开'].includes(node.name?.value))
      if (buttons.length !== 2 || new Set(buttons.map(node => node.name?.value)).size !== 2 ||
          buttons.some(node => !node.backendDOMNodeId || node.properties?.some(property => property.name === 'disabled' && property.value.value))) {
        throw new AppError('无法确认底部两个发布操作的实际控件。', 422)
      }
      const centers = await Promise.all(buttons.map(async node => {
        const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: node.backendDOMNodeId })
        const [left, top, , , right, bottom] = model.border
        return { name: node.name?.value, x: (left + right) / 2, y: (top + bottom) / 2 }
      }))
      if (centers.some(({ x, y }) => x <= box.x || x >= box.x + box.width || y <= box.y || y >= box.y + box.height ||
          Math.abs(centers[0].y - centers[1].y) > 20) || centers[0].x === centers[1].x) {
        throw new AppError('发布控件的位置与编辑器底部不一致。', 422)
      }
      const { x, y } = centers.find(center => center.name === '发布')!
      if (!await host.evaluate((element, { x, y }) => document.elementFromPoint(x, y) === element, { x, y })) {
        throw new AppError('底部「发布」按钮被其他界面遮挡。', 422)
      }
      return { x, y }
    } finally { await cdp.detach().catch(() => {}) }
  }
  await point()
  return { evaluate: host.evaluate.bind(host), click: async () => {
    const { x, y } = await point()
    await page.mouse.click(x, y)
  } }
}

export async function waitForXhsSubmission(page: Page) {
  const accepted = page.getByText(/^(?:笔记)?(?:发布成功|提交成功|提交审核成功|已提交审核)[！!。]?$/).first()
  const rejected = page.getByText(/^(?:笔记)?(?:发布失败|提交失败|请完成安全验证|请先同意.+)[！!。]?$/).first()
  const draft = page.getByText(/^(?:笔记)?(?:草稿已保存|已保存为草稿|已存草稿)[！!。]?$/).first()
  return Promise.any([
    accepted.waitFor({ timeout: 10_000 }).then(() => ({ accepted: true, message: '平台显示已接受提交，正在核对原帖。' })),
    rejected.waitFor({ timeout: 10_000 }).then(async () => ({ accepted: false, message: '平台提示「' + await rejected.innerText() + '」。' })),
    page.waitForURL(url => ['/new/note-manager', '/new/home'].includes(url.pathname), { timeout: 10_000 })
      .then(() => ({ accepted: false, message: '小红书离开编辑器，正在核对原帖。' })),
  ]).catch(async () => ({ accepted: false, message: await draft.isVisible() ?
    '平台显示草稿已保存，尚未收到发布确认。' : '点击后未收到小红书的确认提示，正在查询笔记管理。' }))
}

export async function inspectXhsDrafts(page: Page) {
  await page.goto(xhsRecipe.editor, { waitUntil: 'domcontentloaded' })
  const drafts = page.getByText(/^草稿箱\s*[（(]\d+[）)]$/).filter({ visible: true })
  await drafts.waitFor({ state: 'visible' })
  await drafts.click()
  const empty = page.getByText('暂无草稿', { exact: true }).filter({ visible: true })
  await empty.waitFor({ state: 'visible', timeout: 4500 }).catch(() => {})
  return /[（(]0[）)]$/.test((await drafts.innerText()).trim()) && await empty.isVisible()
}

export async function verifyXhsPublication(page: Page, title: string, body: string, imageCount: number, editorPage = page, onReadAddress?: (url: string) => void) {
  const normalize = (text: string) => text.normalize('NFKC').replace(/\s+/g, '')
  let candidates = await editorPage.locator(xhsRecipe.receipt).evaluateAll((links, expected) => links
    .filter(link => link.getAttribute('title') === expected || link.closest('article,li')?.textContent?.includes(expected))
    .map(link => (link as HTMLAnchorElement).href), title)
  if (!candidates.length) {
    if (page !== editorPage || new URL(page.url()).pathname !== '/new/note-manager') {
      await page.goto(xhsCreator + '/new/note-manager', { waitUntil: 'domcontentloaded' })
    }
    if (new URL(page.url()).pathname.includes('/login')) throw new AppError('工作台需要重新扫码登录，以便回查本次提交。', 409)
    if (new URL(page.url()).pathname !== '/new/note-manager') throw new AppError('工作台未能进入小红书笔记管理。', 422)
    const match = page.getByText(title, { exact: true }).filter({ visible: true })
    await match.first().waitFor({ state: 'visible', timeout: 10_000 }).catch(async () => {
      if (await page.getByText(/^全部\s*\d+$/).filter({ visible: true }).count()) {
        throw new AppError('小红书笔记管理未找到这篇笔记，尚无平台接收或发布的证据。', 404)
      }
      throw new AppError('小红书笔记管理未加载出可核对的笔记列表。', 422)
    })
    if (await match.count() !== 1) throw new AppError('小红书笔记管理有多条同名笔记，待人工核对。', 422)
    const row = match.locator('xpath=ancestor::*[contains(concat(" ",normalize-space(@class)," ")," note-card ") or self::article or self::li][1]')
    candidates = await row.locator(xhsRecipe.receipt).evaluateAll(links => links.map(link => (link as HTMLAnchorElement).href))
    if (!candidates.length) {
      const status = await match.evaluate((element) => {
        const row = element.closest('.note-card,article,li')
        return [...(row?.querySelectorAll('span,div,p') ?? [])].find(item =>
          !item.children.length && /^(审核中|待审核|发布中|发布失败|仅自己可见|草稿|已发布|未通过)$/.test(item.textContent?.trim() ?? ''))?.textContent?.trim()
      })
      if (status && status !== '已发布') throw new AppError(`小红书笔记管理显示「${status}」，暂未取得可核对的原帖链接。`, 422)
      const cover = row.locator('.note-card__cover').filter({ visible: true })
      if (await cover.count() === 1) {
        const popupWait = page.waitForEvent('popup', { timeout: 5500 }).catch(() => undefined)
        await cover.click({ timeout: 4500 }).catch(() => {})
        const popup = await popupWait
        if (popup) {
          try {
            await popup.waitForURL(url => url.hostname === 'www.xiaohongshu.com' && /^\/(explore|discovery\/item)\//.test(url.pathname), { timeout: 5500 })
            candidates.push(popup.url())
          } finally { await popup.close().catch(() => {}) }
        }
      }
      if (!candidates.length) throw new AppError('找到同名笔记，笔记管理暂未返回可核对的原帖链接。', 422)
    }
  }
  const notes = new Map<string, ReturnType<typeof xhsNoteLink>>()
  for (const href of candidates) {
    try { const note = xhsNoteLink(href); if (!note.isShort) notes.set(note.canonical, note) } catch { /* Ignore unrelated links. */ }
  }
  if (notes.size !== 1) throw new AppError('后台未返回唯一的原帖地址。', 422)
  const note = [...notes.values()][0]
  const result = await page.goto(note.address.href, { waitUntil: 'domcontentloaded' })
  if (!result?.ok() || xhsNoteLink(page.url()).canonical !== note.canonical) throw new AppError('已取得原帖入口，但原帖暂不可访问。', 422)
  const actualTitle = await page.locator(xhsRecipe.receiptTitle).innerText().catch(() => {
    throw new AppError('已取得原帖入口，但页面未显示原帖标题。', 422)
  })
  const actualBody = await page.locator('#detail-desc').innerText().catch(() => {
    throw new AppError('已取得原帖入口，但页面未显示原帖正文。', 422)
  })
  const slides = page.locator('.media-container .swiper-slide:not(.swiper-slide-duplicate)')
  await slides.first().waitFor({ state: 'attached' }).catch(() => {})
  const pagination = page.locator('.pagination-media-container .pagination-list .pagination-item')
  const pictures = await pagination.count() || await slides.count()
  if (normalize(actualTitle) !== normalize(title) || normalize(actualBody) !== normalize(body) || pictures !== imageCount) {
    throw new AppError(`原帖图文和审核稿未核对一致（标题${normalize(actualTitle) === normalize(title) ? '相符' : '不同'}、正文${normalize(actualBody) === normalize(body) ? '相符' : '不同'}、图卡 ${pictures}/${imageCount}）。`, 422)
  }
  onReadAddress?.(note.address.href)
  return note.canonical
}

export async function readXhsPublicMetrics(page: Page, url: string, title: string) {
  const note = xhsNoteLink(url)
  if (note.isShort) throw new AppError('自动采集需要已核对的原帖地址。', 422)
  const response = await page.goto(note.address.href, { waitUntil: 'domcontentloaded' })
  if (!response?.ok() || xhsNoteLink(page.url()).canonical !== note.canonical ||
      (await page.locator(xhsRecipe.receiptTitle).innerText({ timeout: 8000 })).trim() !== title.trim()) {
    throw new AppError('暂时无法核对原帖，未记录指标。', 422)
  }
  const selectors = { likes: '.like-wrapper', saves: '.collect-wrapper', comments: '.chat-wrapper' } as const
  const counts: Partial<Record<XhsMetric, number>> = {}
  for (const [key, selector] of Object.entries(selectors) as Array<[keyof typeof selectors, string]>) {
    const entries = await page.locator(`.engage-bar-container ${selector} .count:visible`).allTextContents()
    const values = [...new Set(entries.map(entry => entry.trim().replaceAll(',', '')))]
    if (values.length === 1 && /^\d{1,9}$/.test(values[0])) counts[key] = Number(values[0])
  }
  if (!Object.keys(counts).length) throw new AppError('原帖未显示可读取的精确互动数，保留已有记录。', 422)
  return counts
}
