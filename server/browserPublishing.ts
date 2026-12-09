import { createHash, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, type BrowserContext, type Page } from 'playwright'
import { z } from 'zod'
import type { BrowserPublication, BrowserPublishJob } from '../shared/browserPublishing.ts'
import { attemptOf, type Run } from '../shared/workbench.ts'
import { xhsMilestones, xhsOperationId, type XhsFollowup, type XhsMilestone } from '../shared/xiaohongshu.ts'
import { approvedNote } from './approvedNote.ts'
import { previewArticles, previewHeader, previewPath } from './browserPreview.ts'
import { enforceXhsAutoPublishToggle, isXhsAutoPublishAllowed, resolveXhsBrowserPublishPolicy } from './policyGuard.ts'
import { humanDelay, stealthLaunchOptions } from './realBrowser.ts'
import type { Store } from './store.ts'
import { AppError } from './validation.ts'
import { xhsPublicAccount } from './xhsCommentsBrowser.ts'
import { fillXhsCaption, inspectXhsDrafts, markXhsGenerated, readXhsPublicMetrics, readyXhsFillOnly, readyXhsSubmit, verifyXhsEditor, verifyXhsPublication, waitForXhsSubmission, xhsEditor, xhsRecipe, xhsResource } from './xhsBrowser.ts'

const selector = z.string().trim().min(1).max(300)
const recipe = z.object({
  name: z.string().trim().min(1).max(60),
  editor: z.url(),
  login: z.url().optional(),
  title: selector,
  body: selector,
  images: selector,
  submit: selector,
  receipt: selector,
  receiptTitle: selector,
  receiptPath: z.string().regex(/^\/(?:[a-z0-9_-]+\/)+$/i),
}).strict()

export interface BrowserPublisherOptions {
  recipe: unknown
  profileDirectory: string
  channel?: 'chrome'
  headless?: boolean
  previewToken?: string
  xiaohongshu?: boolean
}

function site(url: URL) {
  const host = url.hostname.toLowerCase().replace(/\.+$/, '')
  return (url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(host))) &&
    !url.username && !url.password && !/(^|\.)(xiaohongshu\.com|xhslink\.com|rednote\.com|xhscdn\.com)$/.test(host)
}

const afterSubmit = (stage: BrowserPublishJob['stage']) => stage === 'submit' || stage === 'verify'
const unknownMessage = '可能已经提交。工作台未能核对原文，为避免重复发布，本次不会自动重试。'
const xhsSubmitWindow = 20_000
const xhsFailure: Partial<Record<BrowserPublishJob['stage'], string>> = {
  upload: '图文编辑器打开或图卡上传未完成。', title: '未能在小红书编辑器填入标题。',
  body: '未能在小红书编辑器填入正文。', disclosure: '未能确认小红书已保存 AI 内容声明。',
  ready: '小红书发布按钮未就绪，或页面在提交前发生变化。',
}

export function browserPublisher(store: Store, artifactDirectory: string, options?: BrowserPublisherOptions, projectId = xhsOperationId) {
  const xhs = options?.xiaohongshu === true
  const form = options && recipe.parse(xhs ? xhsRecipe : options.recipe)
  const editor = form && new URL(form.editor)
  const login = form && new URL(form.login ?? form.editor)
  if (editor && login && (!xhs && (!site(editor) || !site(login)) || editor.origin !== login.origin)) {
    throw new Error('网页发布仅支持允许自动化的站点，编辑页和登录页须处于同一个 HTTPS 来源，本地站点可以使用回环地址。')
  }
  const target = form && editor ? {
    id: createHash('sha256').update(JSON.stringify(form)).update(xhs && projectId !== xhsOperationId ? projectId : '').digest('hex'),
    name: form.name, origin: editor.origin, canOpenLogin: !options?.headless,
    ...(options?.previewToken && { preview: true }),
    ...(xhs && { platform: 'xiaohongshu' as const }),
  } : null
  const bucket = 'browser-publish-jobs'
  let session: Promise<BrowserContext> | undefined
  let loginPage: Page | undefined
  let discussionLoginPage: Page | undefined
  let pendingEditor: { runId: string; page: Page } | undefined
  let openingLogin = false
  let active: Promise<void> | undefined
  let submitWait: { runId: string; control: AbortController } | undefined
  const wait = 8_000
  const jobKey = (runId: string, destination?: BrowserPublishJob['target']) => destination?.preview ? `preview/${runId}` :
    destination?.platform === 'xiaohongshu' ? `xiaohongshu/${runId}` : runId
  const getJob = (runId: string) => store.get<BrowserPublishJob>(bucket, jobKey(runId, target ?? undefined))
  const autoKey = 'xiaohongshu-browser-auto' + (projectId === xhsOperationId ? '' : '/' + projectId)
  const autoSince = () => xhs ? store.get<number>('metadata', autoKey) : undefined
  function write(job: BrowserPublishJob) {
    job.updatedAt = Date.now()
    job.steps = [...(job.steps ?? []), { at: job.updatedAt, message: job.message }].slice(-30)
    store.transaction(() => {
      store.put(bucket, jobKey(job.runId, job.target), job, job.updatedAt)
      if (job.target.platform === 'xiaohongshu' && job.status === 'published' && job.url && job.submittedAt &&
          !store.get('xhs-followups', job.runId)) {
        store.put<XhsFollowup>('xhs-followups', job.runId, {
          url: job.url, publishedOn: new Date(job.updatedAt + 8 * 3_600_000).toISOString().slice(0, 10), publishedAt: job.updatedAt,
          snapshots: [], verification: { status: 'matched', at: job.updatedAt, scope: 'title-text-image-count' },
        })
      }
      store.event({ runId: job.runId, kind: 'activity', phase: 'delivery', message: job.message, at: job.updatedAt })
    })
  }
  for (const job of store.list<BrowserPublishJob>(bucket, -1)) {
    if (xhs !== (job.target.platform === 'xiaohongshu') || xhs && store.get<Run>('runs', job.runId)?.workflowId !== projectId) continue
    if (job.status !== 'running') continue
    if (job.target.preview && store.get('browser-preview-articles', job.runId)) {
      job.status = 'published'
      job.url = previewArticles + job.runId
      job.message = '本机文章已保存，工作台已恢复发布回执。'
      write(job)
      continue
    }
    job.status = afterSubmit(job.stage) ? 'unknown' : 'failed'
    delete job.submitAfter
    job.message = job.status === 'unknown' ? unknownMessage : '服务在提交前中断，可以重试。'
    write(job)
  }

  function context() {
    if (!options) throw new AppError('尚未配置网页发布目标。', 409)
    session ??= (async () => {
      await mkdir(options.profileDirectory, { recursive: true, mode: 0o700 })
      const browser = await chromium.launchPersistentContext(options.profileDirectory, {
        ...stealthLaunchOptions({ channel: options.channel, headless: options.headless }),
        timeout: 12_000,
      })
      browser.on('close', () => { session = undefined; loginPage = undefined; discussionLoginPage = undefined })
      browser.setDefaultTimeout(wait)
      browser.setDefaultNavigationTimeout(wait)
      // Only install strict origin routing for custom/local CMS sites; do not abort Xiaohongshu's native telemetry/beacons.
      if (!xhs) {
        await browser.route('**/*', route => {
          const url = new URL(route.request().url())
          if (url.origin !== target?.origin) return route.abort()
          if (options.previewToken && url.pathname.startsWith(previewPath + '/')) {
            return route.continue({ headers: { ...route.request().headers(), [previewHeader]: options.previewToken } })
          }
          return route.continue()
        }).catch(async error => { await browser.close(); throw error })
      }
      return browser
    })().catch(error => { session = undefined; throw error })
    return session
  }

  async function verifyBoundAccount(existing?: Page) {
    const expected = store.get<{ id: string; name: string }>('metadata', 'xhs-account/' + projectId)
    if (!expected) {
      if (projectId !== xhsOperationId) throw new AppError('请先在运营设置验证这个项目的小红书账号。', 422)
      return
    }
    const page = existing ?? await (await context()).newPage()
    try {
      await page.goto('https://www.xiaohongshu.com/explore', { waitUntil: 'domcontentloaded' })
      if ((await xhsPublicAccount(page)).id !== expected.id) throw new AppError('浏览器当前账号与项目绑定不一致，请切换到已绑定账号。', 422)
    } finally { if (!existing) await page.close().catch(() => {}) }
  }

  function withinSite(page: Page) {
    if (new URL(page.url()).origin !== target?.origin) throw new AppError('浏览器离开了配置的站点，已停止操作。', 422)
  }

  async function openLogin(targetId: string, run?: Run) {
    if (!target || targetId !== target.id || !login || !target.canOpenLogin) throw new AppError('当前目标不可打开登录窗口。', 409)
    if (active || openingLogin) throw new AppError('浏览器正在执行操作，请稍后再试。', 409)
    openingLogin = true
    try {
      const browser = await context()
      if (!loginPage || loginPage.isClosed()) {
        loginPage = browser.pages().find(page => page.url() === 'about:blank') ?? await browser.newPage()
        await loginPage.goto(login.href, { waitUntil: 'domcontentloaded' })
      }
      withinSite(loginPage)
      await loginPage.bringToFront()
      if (xhs && run && getJob(run.id)?.status === 'needs-login') {
        const page = loginPage
        void page.waitForURL(url => url.origin === target.origin && url.pathname === '/new/home', { timeout: 10 * 60_000 })
          .then(() => {
            const job = getJob(run.id)
            if (job?.status === 'needs-login') start(run, target.id, job.checkOnly, job.disclosure)
          }).catch(() => undefined)
      }
    } catch (cause) {
      if (cause instanceof AppError) throw cause
      throw new AppError('无法在工作台主机打开登录窗口，请检查已安装的桌面浏览器和站点连接。', 503)
    } finally { openingLogin = false }
  }

  async function publish(job: BrowserPublishJob, note: ReturnType<typeof approvedNote>) {
    if (!form || !editor) return
    let page: Page | undefined
    const advance = (stage: BrowserPublishJob['stage'], message: string) => {
      job.stage = stage
      job.message = message
      write(job)
    }
    try {
      const browser = await context().catch(() => { throw new AppError('网页执行器无法启动，请检查工作台主机的浏览器和桌面会话。', 503) })
      if (job.recovery) {
        const inspection = await browser.newPage()
        try {
          await verifyXhsPublication(inspection, note.title, note.caption, note.images.length)
          throw new AppError('已找到原帖。请回查发布结果。', 409)
        } catch (cause) {
          if (!(cause instanceof AppError) || cause.status !== 404) throw cause
        } finally { await inspection.close().catch(() => {}) }
        const drafts = await browser.newPage()
        try {
          if (!await inspectXhsDrafts(drafts)) throw new AppError('草稿箱并非空白，请先核对已有草稿，工作台保留了原提交记录。', 409)
        } finally { await drafts.close().catch(() => {}) }
        advance('open', '已确认笔记管理无同名笔记，草稿箱为空。正在准备重新提交。')
      }
      page = await browser.newPage()
      if (xhs) await verifyBoundAccount(page)
      const address = new URL(editor)
      if (job.target.preview) address.searchParams.set('run', job.runId)
      await page.goto(address.href, { waitUntil: 'domcontentloaded' })
      withinSite(page)
      if (xhs) {
        advance('upload', `正在打开小红书图文编辑器并上传 ${note.images.length} 张图片。`)
        const editorState = await xhsEditor(page, note.images.map(name => join(artifactDirectory, name)))
        if (editorState !== 'ready') {
          job.status = 'needs-login'
          job.message = editorState === 'verification' ? '小红书要求本人验证。请打开工作台浏览器完成验证，再重试发布。' :
            '小红书需要登录。请打开工作台浏览器扫码登录，再重试发布。'
          if (!loginPage || loginPage.isClosed() || editorState === 'verification') {
            await loginPage?.close().catch(() => {})
            loginPage = page
            page = undefined
          }
          return
        }
        const fastMode = Boolean(options?.headless)
        advance('title', '图卡已选择，正在填写审核后的标题。')
        await humanDelay(120, 280, fastMode)
        await page.locator(form.title).fill(note.title)
        await humanDelay(150, 350, fastMode)
        advance('body', '正在填写审核后的正文。')
        await fillXhsCaption(page, note.caption, fastMode)
        const declaration = job.disclosure ?? 'ai'
        if (declaration === 'ai') {
          await humanDelay(120, 260, fastMode)
          advance('disclosure', '正在添加并核对 AI 内容声明。')
          await markXhsGenerated(page)
        }
        advance('ready', '正在核对编辑器内容和发布按钮。')
        const checkedPage = page
        if (job.checkOnly) {
          withinSite(checkedPage)
          await verifyXhsEditor(checkedPage, note, declaration)
          await readyXhsFillOnly(checkedPage)
          job.status = 'checked'
          job.message = '真实浏览器已完成图文填充与内容声明核对（fill_only 安全模式），已停止自动化控制，请由真人在窗口中点击发布。'
          if (!options?.headless) {
            await pendingEditor?.page.close().catch(() => {})
            pendingEditor = { runId: job.runId, page: checkedPage }
            await checkedPage.bringToFront().catch(() => {})
            page = undefined
          }
          return
        }
        const check = async () => {
          withinSite(checkedPage)
          await verifyXhsEditor(checkedPage, note, declaration)
          const submit = await readyXhsSubmit(checkedPage)
          if (new URL(checkedPage.url()).pathname !== editor.pathname || await checkedPage.locator(form.receipt).count() || store.get('xhs-followups', job.runId)) {
            throw new AppError('已存在原帖记录或编辑器内容发生变化，尚未提交。', 409)
          }
          return submit
        }
        await check()
        const control = new AbortController()
        submitWait = { runId: job.runId, control }
        job.submitAfter = Date.now() + xhsSubmitWindow
        advance('ready', '发布准备就绪，20 秒后工作台将提交。现在可取消本次发布。')
        await delay(xhsSubmitWindow, undefined, { signal: control.signal }).catch((cause: unknown) => {
          if (!control.signal.aborted) throw cause
        })
        delete job.submitAfter
        const submit = control.signal.aborted ? undefined : await check()
        submitWait = undefined
        if (!submit || control.signal.aborted) {
          job.status = 'cancelled'
          job.message = '已取消本次发布，审核稿保留。'
          return
        }
        const requests = { sent: 0, responded: 0, failed: 0 }
        const tracked = (request: import('playwright').Request) => request.method() === 'POST' && xhsResource(new URL(request.url()), false)
        const onRequest = (request: import('playwright').Request) => { if (tracked(request)) requests.sent++ }
        const onResponse = (response: import('playwright').Response) => {
          if (tracked(response.request())) { requests.responded++; if (!response.ok()) requests.failed++ }
        }
        const onFailed = (request: import('playwright').Request) => { if (tracked(request)) requests.failed++ }
        page.on('request', onRequest).on('response', onResponse).on('requestfailed', onFailed)
        job.submittedAt = Date.now()
        advance('submit', '工作台正在操作小红书的发布控件。')
        const outcome = waitForXhsSubmission(page)
        let clickDispatched = false
        try {
          await submit.click()
          clickDispatched = true
        } finally {
          job.clickObserved = clickDispatched && requests.sent > 0
          advance('verify', clickDispatched ? '已触发发布操作，正在等待小红书反馈。' : '已尝试点击发布，正在等待小红书反馈。')
        }
        const platform = await outcome
        page.off('request', onRequest).off('response', onResponse).off('requestfailed', onFailed)
        job.platformRequests = requests
        job.platformAccepted = platform.accepted
        advance('verify', platform.message)
        advance('verify', `观察到站内 POST 请求 ${requests.sent} 次，收到 HTTP 响应 ${requests.responded} 次，失败 ${requests.failed} 次。以平台提示和原帖为发布凭据。`)
        job.url = await verifyXhsPublication(page, note.title, note.caption, note.images.length, page,
          url => store.put('metadata', 'xhs-read-address/' + job.runId, url))
        job.status = 'published'
        job.message = '已核对小红书原帖的标题、正文和图卡数量。'
        return
      }
      const title = page.locator(form.title)
      const password = page.locator('input[type=password]:visible').first()
      const redirectedToLogin = login?.pathname !== editor.pathname && new URL(page.url()).pathname === login?.pathname
      if (!redirectedToLogin) await title.or(password).first().waitFor({ state: 'visible' })
      if (redirectedToLogin || await password.isVisible()) {
        job.status = 'needs-login'
        job.message = '网站要求登录。请在工作台主机的独立浏览器登录后重试。'
        return
      }
      if (new URL(page.url()).pathname !== editor.pathname) throw new AppError('编辑页已跳转，需核对网页发布配置。', 422)
      advance('fill', '正在填入确认过的标题和正文。')
      await title.fill(note.title)
      await page.locator(form.body).fill(note.caption)
      withinSite(page)
      advance('upload', `正在上传 ${note.images.length} 张已确认的图片。`)
      await page.locator(form.images).setInputFiles(note.images.map(name => join(artifactDirectory, name)))
      const submit = page.locator(form.submit)
      await submit.click({ trial: true })
      withinSite(page)
      if (new URL(page.url()).pathname !== editor.pathname) throw new AppError('页面已离开编辑器，需核对网页发布配置。', 422)
      if (await page.locator(form.receipt).count()) throw new AppError('编辑页已有回执元素，无法识别本次新增的回执。', 422)
      advance('submit', '正在通过网页提交文章。')
      await submit.click()
      withinSite(page)
      advance('verify', '已执行提交，正在核对网页返回的原文。')
      const receipt = await page.locator(form.receipt).getAttribute('href')
      const url = new URL(receipt || '', page.url())
      if (!receipt || url.origin !== job.target.origin || !site(url) || !url.pathname.startsWith(form.receiptPath) || url.search || url.hash) {
        throw new Error('无可核对的原文地址')
      }
      const result = await page.goto(url.href, { waitUntil: 'domcontentloaded' })
      if (!result?.ok() || page.url() !== url.href) throw new Error('无法读取原文')
      const visibleTitle = page.locator(form.receiptTitle)
      await visibleTitle.waitFor({ state: 'visible' })
      if ((await visibleTitle.innerText()).trim() !== note.title.trim()) throw new Error('原文标题不同')
      job.status = 'published'
      job.url = job.target.preview ? url.pathname : url.href
      job.message = job.target.preview ? '已保存本机试发文章，工作台已打开原文核对标题。' : '网站已返回原文链接，工作台已核对标题。'
    } catch (cause) {
      job.status = afterSubmit(job.stage) || job.recovery ? 'unknown' : 'failed'
      job.message = job.status === 'unknown' ? (xhs && cause instanceof AppError ? cause.message + ' 可回查结果。' : unknownMessage) : cause instanceof AppError ? cause.message :
        (xhs ? xhsFailure[job.stage] : undefined) ??
        `网页${job.stage === 'fill' ? '录入文字' : job.stage === 'upload' ? '上传图卡或定位发布按钮' : '打开或识别'}未完成。请检查网页连接和页面配置。`
    } finally {
      submitWait = undefined
      delete job.submitAfter
      if (xhs && page && job.status === 'unknown' && afterSubmit(job.stage) && new URL(page.url()).pathname === editor.pathname) {
        await pendingEditor?.page.close().catch(() => {})
        pendingEditor = { runId: job.runId, page }
        await page.bringToFront().catch(() => {})
      } else await page?.close().catch(() => {})
      active = undefined
      write(job)
    }
  }

  function start(run: Run, targetId: string, checkOnly = false, declaration?: 'ai' | 'original') {
    if (xhs && store.get('metadata', noteTrashKey(run.id))) throw new AppError('请先从回收站恢复笔记。', 409)
    if (run.status !== 'success' || run.mode !== 'live') throw new AppError('仅已完成审核与交付的实稿可启动网页发布。', 409)
    if (xhs && projectId !== xhsOperationId && !store.get('metadata', 'xhs-account/' + projectId)) throw new AppError('请先在运营设置验证这个项目的小红书账号。', 422)
    if (!target || target.id !== targetId) throw new AppError('网页发布目标已变更，请先刷新任务。', 409)
    const note = approvedNote(run)
    const disclosure = declaration ?? (run.uploadedArticle?.aiAssisted === false ? 'original' : 'ai')
    if (disclosure === 'original' && run.uploadedArticle?.aiAssisted !== false) throw new AppError('这份稿件使用了 AI 创作，请保留 AI 声明。', 422)
    const previous = getJob(run.id)
    if (previous && ['running', 'unknown', 'published'].includes(previous.status)) return previous
    if (xhs && store.get('xhs-followups', run.id)) throw new AppError('这篇笔记已有小红书原帖记录。', 409)
    if (active || openingLogin) throw new AppError('浏览器正在执行操作，请稍后再试。', 409)
    const effectiveCheckOnly = xhs ? resolveXhsBrowserPublishPolicy(store, run, projectId, checkOnly).fillOnly : checkOnly
    const job: BrowserPublishJob = { runId: run.id, target, status: 'running', stage: 'open',
      message: effectiveCheckOnly ? '工作台开始真实浏览器填充（fill_only），完成后停在提交前交由人工发布。' :
        target.preview ? '工作台开始打开本机试发编辑页。' : '工作台开始打开发布网页。', updatedAt: Date.now(), steps: previous?.steps,
      ...(effectiveCheckOnly && { checkOnly: true }), ...(xhs && { disclosure }) }
    write(job)
    active = Promise.resolve().then(() => publish(job, note)).catch(() => {
      console.error('网页发布执行器无法保存任务结果。')
    })
    return job
  }

  function reconcile(run: Run) {
    const job = getJob(run.id)
    if (!xhs || !job?.submittedAt || job.status !== 'unknown') throw new AppError('当前没有待核对的小红书提交。', 409)
    if (active || openingLogin) throw new AppError('浏览器正在处理其他任务，请稍后回查。', 409)
    const note = approvedNote(run)
    job.status = 'running'
    job.stage = 'verify'
    job.receiptChecks = (job.receiptChecks ?? 0) + 1
    job.message = '正在回查小红书创作后台和原帖链接。'
    write(job)
    active = Promise.resolve().then(async () => {
      let page: Page | undefined
      try {
        const browser = await context()
        await verifyBoundAccount()
        page = await browser.newPage()
        job.url = await verifyXhsPublication(page, note.title, note.caption, note.images.length,
          pendingEditor?.runId === run.id && !pendingEditor.page.isClosed() ? pendingEditor.page : page,
          url => store.put('metadata', 'xhs-read-address/' + job.runId, url))
        job.status = 'published'
        job.message = '已核对小红书原帖的标题、正文和图卡数量。'
        if (pendingEditor?.runId === run.id) {
          await pendingEditor.page.close().catch(() => {})
          pendingEditor = undefined
        }
      } catch (cause) {
        job.status = 'unknown'
        job.message = cause instanceof AppError ? cause.message : '创作后台暂未返回可核对的原帖。'
      } finally {
        await page?.close().catch(() => {})
        active = undefined
        write(job)
      }
    })
    return job
  }

  function recover(run: Run) {
    const job = getJob(run.id)
    if (!xhs || !job?.submittedAt || job.status !== 'unknown' || job.platformAccepted || job.clickObserved !== undefined ||
        job.recovery || store.get('xhs-followups', run.id)) {
      throw new AppError('当前记录不能再次提交，请回查发布结果。', 409)
    }
    if (active || openingLogin || pendingEditor?.runId === run.id && !pendingEditor.page.isClosed()) {
      throw new AppError('工作台仍保留原提交页面或正在操作，请先回查。', 409)
    }
    const note = approvedNote(run)
    job.status = 'running'
    job.stage = 'open'
    job.recovery = true
    job.message = '正在核对旧提交是否已出现在笔记管理和草稿箱。'
    write(job)
    active = Promise.resolve().then(() => publish(job, note))
    return job
  }

  function collectMetrics(run: Run, milestone?: XhsMilestone) {
    if (active || openingLogin) throw new AppError('工作台浏览器正在处理其他任务。', 409)
    const original = store.get<XhsFollowup>('xhs-followups', run.id)
    if (!xhs || run.mode !== 'live' || original?.verification?.status !== 'matched') throw new AppError('请先核对已发布的真实原帖。', 409)
    const note = approvedNote(run)
    const collect = Promise.resolve().then(async () => {
      let page: Page | undefined
      let counts: Awaited<ReturnType<typeof readXhsPublicMetrics>> | undefined
      let error: string | undefined
      try {
        const browser = await context()
        await verifyBoundAccount()
        page = await browser.newPage()
        const address = store.get<string>('metadata', 'xhs-read-address/' + run.id)
        counts = await readXhsPublicMetrics(page, address ?? original.url, note.title)
      } catch (cause) {
        error = cause instanceof AppError ? cause.message : '暂时无法读取原帖指标。'
      } finally { await page?.close().catch(() => {}) }
      return store.transaction(() => {
        const current = store.get<XhsFollowup>('xhs-followups', run.id)
        if (!current || current.url !== original.url) throw new AppError('原帖记录已变更，请重新检查。', 409)
        const at = Date.now()
        current.collection = { at, error, milestone }
        if (counts && (!milestone || !current.snapshots.some(item => item.milestone === milestone))) {
          current.snapshots.push({ id: randomUUID(), at, counts, source: 'public-page', milestone })
        }
        store.put('xhs-followups', run.id, current, at)
        store.event({ runId: run.id, kind: 'activity', phase: 'delivery', message: error ?? '已采集原帖可见指标。', at })
        return current
      })
    })
    active = collect.then(() => {}, () => {}).finally(() => { active = undefined })
    return collect
  }

  function withDiscussion<T>(task: (page: Page) => Promise<T>) {
    if (!xhs || !target || active || openingLogin) throw new AppError('工作台浏览器暂不可用，稍后会继续。', 409)
    const result = Promise.resolve().then(async () => {
      const page = await (await context()).newPage()
      try { return await task(page) } finally { await page.close().catch(() => {}) }
    })
    active = result.then(() => {}, () => {}).finally(() => { active = undefined })
    return result
  }

  return {
    read(run: Pick<Run, 'id' | 'mode' | 'uploadedArticle'>): BrowserPublication {
      return { target: run.mode === 'live' ? target : null, job: getJob(run.id) ?? null, ...(xhs && { automatic: !!autoSince(),
        disclosure: run.uploadedArticle?.aiAssisted === false ? 'original' as const : 'ai' as const }) }
    },
    openLogin,
    openDiscussionLogin() {
      if (!xhs || !options || options.headless || active || openingLogin) throw new AppError('本机浏览器暂不可打开，请稍后再试。', 409)
      openingLogin = true
      return Promise.resolve().then(async () => {
        if (discussionLoginPage && !discussionLoginPage.isClosed() &&
            xhsResource(new URL(discussionLoginPage.url()), true)) {
          await discussionLoginPage.bringToFront()
          return
        }
        const page = await (await context()).newPage()
        try {
          await page.goto('https://www.xiaohongshu.com/explore', { waitUntil: 'domcontentloaded' })
          await page.bringToFront()
          discussionLoginPage = page
        } catch {
          await page.close().catch(() => {})
          throw new AppError('无法打开小红书网页，请检查工作台主机的浏览器连接。', 503)
        }
      }).finally(() => { openingLogin = false })
    },
    start,
    reconcile,
    recover,
    withDiscussion,
    identifyAccount() {
      return withDiscussion(async page => {
        await page.goto('https://www.xiaohongshu.com/explore', { waitUntil: 'domcontentloaded' })
        return xhsPublicAccount(page)
      })
    },
    collectMetrics,
    checkMetrics() {
      if (!xhs || active || openingLogin) return
      const now = Date.now()
      for (const run of store.workflowRuns([projectId], -1)) {
        const record = store.get<XhsFollowup>('xhs-followups', run.id)
        if (run.mode !== 'live' || !record?.publishedAt || record.verification?.status !== 'matched' ||
            (record.collection?.at ?? 0) > now - 3_600_000) continue
        const due = (Object.keys(xhsMilestones) as XhsMilestone[]).find(key =>
          record.publishedAt! + xhsMilestones[key] <= now && now < record.publishedAt! + xhsMilestones[key] + 86_400_000 &&
          !record.snapshots.some(item => item.milestone === key))
        if (!due) continue
        void collectMetrics(run, due).catch(() => console.error('小红书原帖指标采集失败。'))
        break
      }
    },
    checkReceipts() {
      if (!xhs || active || openingLogin) return
      const now = Date.now()
      const job = store.list<BrowserPublishJob>(bucket, -1).find(item => item.target.platform === 'xiaohongshu' &&
        store.get<Run>('runs', item.runId)?.workflowId === projectId && item.status === 'unknown' && item.platformAccepted && item.submittedAt && now - item.submittedAt < 86_400_000 &&
        (item.receiptChecks ?? 0) < 4 && now - item.updatedAt >= 5 * 60_000 * 2 ** (item.receiptChecks ?? 0))
      const run = job && store.get<Run>('runs', job.runId)
      if (run) reconcile(run)
    },
    cancel(run: Run) {
      if (submitWait?.runId !== run.id) throw new AppError('本次发布已离开可取消的阶段。', 409)
      submitWait.control.abort()
      return { cancelled: true }
    },
    setAutomatic(enabled: boolean) {
      if (!xhs) throw new AppError('当前未启用小红书网页执行器。', 409)
      enforceXhsAutoPublishToggle(store, projectId, enabled)
      store.transaction(() => {
        if (enabled && !autoSince()) store.put('metadata', autoKey, Date.now())
        if (!enabled) store.delete('metadata', autoKey)
        store.event()
      })
      return { automatic: !!autoSince() }
    },
    checkAutomatic() {
      const since = autoSince()
      if (!target || !since || active || openingLogin || !isXhsAutoPublishAllowed(store, projectId)) return
      for (const run of store.workflowRuns([projectId], -1).reverse()) {
        const reviewed = attemptOf(run.nodes['ig-approve'])?.endedAt
        if (run.mode !== 'live' || run.status !== 'success' || !reviewed || reviewed < since ||
            run.uploadedArticle || getJob(run.id) || store.get('xhs-followups', run.id) || store.get('metadata', noteTrashKey(run.id))) continue
        try { start(run, target.id) }
        catch (cause) {
          if (!(cause instanceof AppError)) throw cause
          write({ runId: run.id, target, status: 'failed', stage: 'open', message: cause.message, updatedAt: Date.now() })
        }
        break
      }
    },
    async close() {
      submitWait?.control.abort()
      await active
      await (await session?.catch(() => undefined))?.close()
    },
  }
}
import { noteTrashKey } from '../shared/projectNotes.ts'
