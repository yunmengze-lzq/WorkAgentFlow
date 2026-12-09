import { z } from 'zod'
import { instagramId } from '../shared/instagram.ts'
import { wechatArticleLink, type WechatDraftReceipt } from '../shared/platformAccounts.ts'
import { attemptOf, type Run } from '../shared/workbench.ts'
import { savedPlatform } from './modelCredentials.ts'
import { wechatDraftClient, wechatNumericId } from './platformAccounts.ts'
import type { Store } from './store.ts'
import { AppError } from './validation.ts'
import { isWechatOperation, wechatOperationId } from '../shared/wechat.ts'
import { evidenceForWechat } from './wechatResearch.ts'
import { publicURL } from './instagramSources.ts'
import { wechatReadingBlocks, wechatPlainText, wechatListItems } from '../shared/wechatEditorial.ts'
import { checkedWechatArticle, readWechatArt, savedWechatGraphic, wechatBody } from './wechatArticle.ts'
import { continueWechatArticle, findWechatPublication, focusWechatEditor, resumeWechatArticle, submitSavedWechatArticle, submitWechatArticle, type WechatClickStage } from './wechatBrowserPublication.ts'
import type { platformBrowser } from './platformBrowser.ts'
import { enforceWechatApiPublish, resolveWechatBrowserPolicy } from './policyGuard.ts'
import { noteTrashKey } from '../shared/projectNotes.ts'

const bucket = 'wechat-drafts'
type Publication = NonNullable<WechatDraftReceipt['publication']>
const attempted = (publication?: Publication) => !!(publication?.browserStep || publication?.submittedAt)
const ambiguous = '公众号可能已收到草稿。请在公众号后台查看草稿箱，避免重复创建。'
const postSchema = z.object({ title: z.string().trim().min(1), caption: z.string().trim().min(1) })
export const wechatDraftInput = z.object({
  index: z.number().int().min(0).max(30),
  release: z.boolean().optional(),
  cover: z.string().min(8).max(2_796_204).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional(),
}).strict()

function postsFor(run: Run) {
  if (isWechatOperation(run.workflowId) && run.mode === 'live' && run.status === 'success' && !run.isolatedNode) {
    const approval = attemptOf(run.nodes['wechat-review'])
    if (approval?.status === 'success') return [checkedWechatArticle(approval.output)]
  }
  const approval = attemptOf(run.nodes['ig-approve'])
  if (run.workflowId !== instagramId || run.mode !== 'live' || run.status !== 'success' || run.isolatedNode ||
      attemptOf(run.nodes['ig-start'])?.output?.targetPlatform !== 'wechat' || approval?.status !== 'success' || !Array.isArray(approval.output?.posts)) {
    throw new AppError('请先完成并审核一项以微信公众号为目标的运营任务。', 409)
  }
  return approval.output.posts
}

export function wechatDrafts(store: Store, artifactDirectory: string) {
  const key = (id: string, index: number) => `${id}/${index}`
  const get = (id: string, index: number) => store.get<WechatDraftReceipt>(bucket, key(id, index))
  const active = new Map<string, Promise<WechatDraftReceipt>>()
  const number = (value: unknown, field: string) => {
    if (typeof value !== 'string' || !value || value.length > 128) throw new AppError(`公众号未返回${field}。`, 502)
    return value
  }
  function write(run: Run, index: number, receipt: WechatDraftReceipt, message?: string) {
    store.transaction(() => {
      store.put(bucket, key(run.id, index), receipt, receipt.updatedAt)
      if (message) store.event({ runId: run.id, kind: 'activity', phase: 'delivery', message, at: receipt.updatedAt })
    })
    return receipt
  }

  function readDraft(id: string, index = 0): WechatDraftReceipt | null {
    const item = get(id, index)
    if (!item || active.has(key(id, index))) return item ?? null
    if (item.status === 'saving') {
      if (item.source !== 'browser') return { ...item, status: 'unknown', message: ambiguous }
      const previous = item.publication
      if (previous && attempted(previous)) return { ...item, status: 'saved', publication: {
        ...previous, status: 'unknown', message: '窗口中断，提交结果待核对。' } }
      const message = '网页准备期间中断，审核稿已保留，可继续发布。'
      return { ...item, status: 'failed', message, publication: previous && { ...previous, status: 'failed', message } }
    }
    if (item.publication?.status === 'submitting') return { ...item, publication: { ...item.publication, status: 'unknown', message: '提交结果待核对，请到公众号后台查看。' } }
    return item
  }
  const drafts = {
    readDraft,
    read(run: Run) {
      const client = (!isWechatOperation(run.workflowId) || run.workflowId === wechatOperationId) && savedPlatform('wechat') ? wechatDraftClient() : undefined
      return { configured: !!client, account: client?.label, rows: postsFor(run).map((_, index) => readDraft(run.id, index)) }
    },
    save(run: Run, { index, cover }: z.infer<typeof wechatDraftInput>) {
      if (store.get('metadata', noteTrashKey(run.id))) throw new AppError('请先从回收站恢复文章。', 409)
      if (isWechatOperation(run.workflowId) && run.workflowId !== wechatOperationId) throw new AppError('请使用项目独立登录的公众号网页发布。', 409)
      const checked = postSchema.safeParse(postsFor(run)[index])
      if (!checked.success) throw new AppError('这篇文章的审核标题或正文无效。', 422)
      const { title, caption } = checked.data
      if (Array.from(title).length > 32) throw new AppError('公众号标题最多 32 字，请先调整审核稿。', 422)
      const article = isWechatOperation(run.workflowId) ? checkedWechatArticle(postsFor(run)[index]) : undefined
      const sources = evidenceForWechat(run).filter(source => article?.sources?.includes(source.id))
      const body = article ? caption : caption.replace(/\r?\n/g, '\n\n')
      const content = wechatBody(body, article, undefined, sources)
      const id = key(run.id, index)
      const existing = get(run.id, index)
      if (existing?.status === 'saved') return existing
      if (existing?.status === 'saving' || existing?.status === 'unknown') throw new AppError(active.has(id) ? '草稿正在保存。' : ambiguous, 409)
      const client = wechatDraftClient()
      const selectedAccount = store.get('metadata', 'wechat-run-account/' + run.id)
      if (selectedAccount && selectedAccount !== client.account) throw new AppError('这篇稿件的目标公众号与当前接入账号不同。', 409)
      const log = (receipt: WechatDraftReceipt) => write(run, index, receipt, receipt.message)
      log({ title, accountLabel: client.label, status: 'saving', updatedAt: Date.now(), message: '正在将审核文章送入公众号草稿箱。' })
      let creating = false
      const job = Promise.resolve().then(async () => {
        try {
          const bytes = cover ? Buffer.from(cover, 'base64') : article?.coverArt && article.useAiCover !== false
            ? await readWechatArt(artifactDirectory, article.coverArt) : article ? await savedWechatGraphic(artifactDirectory, run.id, article, 'cover') : undefined
          if (!bytes) throw new AppError('请提供文章封面。', 422)
          const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          const jpg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
          if ((!png && !jpg) || bytes.length > 2_097_152) throw new AppError('请使用 2 MB 以内的 PNG 或 JPEG 封面。', 422)
          const outline = article?.illustration ? article.inlineArt
            ? await readWechatArt(artifactDirectory, article.inlineArt) : await savedWechatGraphic(artifactDirectory, run.id, article, 'outline') : undefined
          const token = await client.access()
          const material = new FormData()
          material.set('media', new Blob([new Uint8Array(bytes)], { type: png ? 'image/png' : 'image/jpeg' }), png ? 'cover.png' : 'cover.jpg')
          const thumb = number((await client.call('/cgi-bin/material/add_material', token, material)).media_id, '封面素材编号')
          let image: string | undefined
          if (outline) {
            const form = new FormData()
            form.set('media', new Blob([new Uint8Array(outline)], { type: 'image/png' }), 'outline.png')
            const result = await client.call('/cgi-bin/media/uploadimg', token, form)
            const url = publicURL(result.url)
            if (!url || !/(?:^|\.)qpic\.cn$/.test(url.hostname)) throw new AppError('公众号未返回可插入正文的图片链接。', 502)
            image = url.href
          }
          const html = image ? wechatBody(body, article, image, sources) : content
          creating = true
          const mediaId = number((await client.call('/cgi-bin/draft/add', token, {
            articles: [{ article_type: 'news', title, digest: article?.digest, content: html, thumb_media_id: thumb, ...(article && { need_open_comment: 1, only_fans_can_comment: 0 }) }],
          })).media_id, '草稿编号')
          store.put('metadata', 'wechat-draft-account/' + id, client.account)
          return log({ title, accountLabel: client.label, status: 'saved', mediaId, updatedAt: Date.now(), message: '微信公众号已返回草稿编号。' })
        } catch (cause) {
          const unknown = creating && (!(cause instanceof AppError) || cause.status >= 500)
          return log({ title, status: unknown ? 'unknown' : 'failed', updatedAt: Date.now(), message: unknown ? ambiguous :
            cause instanceof AppError ? cause.message : '公众号草稿保存失败。' })
        } finally { active.delete(id) }
      })
      active.set(id, job)
      return job
    },
    browserPublish(run: Run, browser: ReturnType<typeof platformBrowser>, requestedOptions: { fromDraft?: boolean; saveFirst?: boolean; onlyDraft?: boolean } = {}) {
      if (store.get('metadata', noteTrashKey(run.id))) throw new AppError('请先从回收站恢复文章。', 409)
      if (!isWechatOperation(run.workflowId)) throw new AppError('请选择公众号项目的审核稿。', 409)
      const { fromDraft, saveFirst, onlyDraft } = resolveWechatBrowserPolicy(store, run, requestedOptions)
      const article = checkedWechatArticle(postsFor(run)[0])
      const id = key(run.id, 0)
      if (active.size) throw new AppError('公众号已有发布任务在处理。', 409)
      const previous = get(run.id, 0)
      const publication = previous?.publication
      if (attempted(publication)) throw new AppError('此前已有发表操作记录。请继续核对原窗口或查询公众号发表记录。', 409)
      const interruptedBeforeSubmit = previous?.source === 'browser' && previous.status === 'saving' && !attempted(previous.publication)
      if (!interruptedBeforeSubmit && (previous?.status === 'unknown' || publication && publication.status !== 'failed')) {
        throw new AppError('已存在待核对或成功回执。请先核对本次结果。', 409)
      }
      if (previous?.mediaId) throw new AppError('审核稿已有接口草稿，请从原草稿继续发布。', 409)
      let submittedAt: number | undefined
      let confirmedAt: number | undefined
      let browserStep: WechatClickStage | undefined
      let editorOpenedAt = previous?.publication?.editorOpenedAt
      let draftSaveRequested = previous?.draftSaveRequested
      function update(draftStatus: WechatDraftReceipt['status'], publication: NonNullable<WechatDraftReceipt['publication']>['status'], message: string, url?: string, attention?: NonNullable<WechatDraftReceipt['publication']>['attention']) {
        const at = Date.now()
        if (url && store.list<WechatDraftReceipt>(bucket, -1).some(item => item.publication?.url && wechatArticleLink(item.publication.url) === url)) {
          return write(run, 0, { title: article.title, status: 'saved', source: 'browser', updatedAt: at,
            publication: { status: 'unknown', at, submittedAt, confirmedAt, browserStep, editorOpenedAt,
              message: '这个原文链接已登记到另一篇稿件，请核对公众号发表记录。' } })
        }
        return write(run, 0, { title: article.title, status: draftStatus, source: 'browser', updatedAt: at, draftSaveRequested,
          accountLabel: typeof run.input.account === 'string' ? run.input.account : undefined,
          message, publication: { status: publication, at, submittedAt, confirmedAt, browserStep, editorOpenedAt, url, attention, message } }, message)
      }
      const task = Promise.resolve().then(async () => {
        try {
          const sources = evidenceForWechat(run).filter(source => article.sources?.includes(source.id))
          const cover = article.coverArt && article.useAiCover !== false
            ? await readWechatArt(artifactDirectory, article.coverArt) : await savedWechatGraphic(artifactDirectory, run.id, article, 'cover')
          const inline = article.illustration ? article.inlineArt ? await readWechatArt(artifactDirectory, article.inlineArt) :
            await savedWechatGraphic(artifactDirectory, run.id, article, 'outline') : undefined
          if (!cover || article.illustration && !inline) throw new AppError('审核稿缺少封面或正文配图。', 422)
          const anchor = article.inlineArt && article.layoutPlan?.inline ?
            wechatReadingBlocks(article.caption, article.layoutPlan)[article.layoutPlan.inline.block] : undefined
          const inlineAnchor = anchor ? (anchor.kind === 'list' ? wechatListItems(anchor.text) : [anchor.text]).map(wechatPlainText).join('') : undefined
          const payload = {
            inlineAnchor, ...article, runId: run.id, cover, coverName: 'workbench-cover-' + run.id, inline, html: wechatBody(article.caption, article, undefined, sources),
            account: typeof run.input.account === 'string' ? run.input.account : undefined,
          }
          const progress: Parameters<typeof submitWechatArticle>[2] = (message, step) => {
            if (step === 'draft-saving') draftSaveRequested = true
            else if (step === 'editor') editorOpenedAt = Date.now()
            else if (step) browserStep = step
            if (step === 'opened') submittedAt = Date.now()
            if (step === 'confirmed') confirmedAt = Date.now()
            update('saving', 'submitting', message)
          }
          const result = fromDraft && !onlyDraft ? await browser.withHome(page => submitSavedWechatArticle(page, payload, progress)) : editorOpenedAt
            ? await browser.withExisting(context => resumeWechatArticle(context, payload, progress, onlyDraft))
            : await browser.withHome(page => submitWechatArticle(page, payload, progress, saveFirst, onlyDraft))
          if (!result.url && confirmedAt && result.attention !== 'verify') {
            const url = await browser.withHome(page => findWechatPublication(page, payload)).catch(() => undefined)
            if (url) return update('saved', 'published', '已从发表记录核对原文链接。', url)
          }
          return update('saved', result.url ? 'published' : result.pending ? 'pending' : 'unknown', result.message, result.url, result.attention)
        } catch (cause) {
          return update(browserStep ? 'saved' : 'failed', browserStep ? 'unknown' : 'failed',
            cause instanceof AppError ? cause.message : '无法确认当前点击结果。工作台保留原窗口供核对。')
        } finally { active.delete(id) }
      })
      active.set(id, task)
      return task
    },
    continueBrowser(run: Run, browser: ReturnType<typeof platformBrowser>, recordsOnly = false) {
      if (!isWechatOperation(run.workflowId) || store.get('metadata', noteTrashKey(run.id))) throw new AppError('请选择未移入回收站的公众号审核稿。', 409)
      const article = checkedWechatArticle(postsFor(run)[0])
      const id = key(run.id, 0)
      if (active.size) throw new AppError('公众号已有发布任务在处理。', 409)
      const previous = get(run.id, 0)
      const publication = previous?.publication
      if (previous?.source !== 'browser' || !publication || !attempted(publication)) throw new AppError('这篇稿件还没有网页点击记录。', 409)
      if (publication.status === 'published') return previous

      let confirmedAt = publication.confirmedAt
      let browserStep = publication.browserStep
      const update = (status: Publication['status'], message: string, extra: Partial<Publication> = {}) => {
        const at = Date.now()
        return write(run, 0, { ...previous, status: 'saved', message, updatedAt: at, publication: {
          ...publication, at, confirmedAt, browserStep, status, message, ...extra,
        } }, message)
      }
      const task = Promise.resolve().then(async () => {
        const identity = { title: article.title, account: typeof run.input.account === 'string' ? run.input.account : undefined }
        let result = recordsOnly ? { url: await browser.withHome(page => findWechatPublication(page, identity)),
          message: '发表记录暂未找到与本稿唯一匹配的原文链接。', pending: false, attention: publication.attention } : await browser.withExisting(context =>
          continueWechatArticle(context, { runId: run.id, title: article.title, digest: article.digest }, !!confirmedAt || browserStep === 'confirming', (message, step) => {
            if (step && step !== 'editor' && step !== 'draft-saving') browserStep = step
            if (step === 'confirmed') confirmedAt = Date.now()
            update('submitting', message)
          }))
        if (!recordsOnly && !result.url && result.attention !== 'verify' && result.attention !== 'confirm' &&
            (publication.attention === 'verify' || result.pending)) {
          const url = await browser.withHome(page => findWechatPublication(page, identity)).catch(() => undefined)
          if (url) result = { ...result, url, message: '已从发表记录核对原文链接。' }
        }
        if (result.url && store.list<WechatDraftReceipt>(bucket, -1).some(item => item.publication?.url && wechatArticleLink(item.publication.url) === result.url)) {
          return update('unknown', '平台返回的链接已登记在另一篇稿件上，请核对本次回执。')
        }
        return update(result.url ? 'published' : result.pending || publication.status === 'pending' ? 'pending' : 'unknown',
          recordsOnly && result.url ? '已从发表记录核对原文链接。' : result.message, { url: result.url, attention: result.url ? undefined : result.attention })
      }).catch(cause => {
        return update(publication.status === 'pending' ? 'pending' : 'unknown', cause instanceof AppError ?
          cause.message : '保留窗口的结果暂不可读。请在公众号发表记录核对这篇稿件。')
      }).finally(() => active.delete(id))
      active.set(id, task)
      return task
    },
    async focusBrowser(run: Run, browser: ReturnType<typeof platformBrowser>) {
      if (!isWechatOperation(run.workflowId) || store.get('metadata', noteTrashKey(run.id))) throw new AppError('请选择未移入回收站的公众号审核稿。', 409)
      if (get(run.id, 0)?.source !== 'browser') throw new AppError('这篇稿件还没有打开过网页发布。', 409)
      const { title, digest } = checkedWechatArticle(postsFor(run)[0])
      await browser.withExisting(context => focusWechatEditor(context, { runId: run.id, title, digest }))
      return { ok: true }
    },
    registerOriginal(run: Run, value: string) {
      if (!isWechatOperation(run.workflowId) || store.get('metadata', noteTrashKey(run.id))) throw new AppError('请选择未移入回收站的公众号审核稿。', 409)
      const url = wechatArticleLink(value)
      if (!url) throw new AppError('请从公众号发表记录复制原文链接。', 422)
      const title = checkedWechatArticle(postsFor(run)[0]).title
      const id = key(run.id, 0)
      return store.transaction(() => {
        if (active.has(id)) throw new AppError('本次发布还在处理，完成后再登记。', 409)
        const prior = get(run.id, 0)
        if (prior?.publication?.status === 'published') {
          if (wechatArticleLink(prior.publication.url ?? '') === url) return prior
          throw new AppError('这篇稿件已有原文链接，请核对所选文章。', 409)
        }
        if (prior?.publication?.id || prior?.mediaId) throw new AppError('这篇文章走公众号接口发布，请用原发布编号核对回执。', 409)
        if (store.list<WechatDraftReceipt>(bucket, -1).some(item => item.publication?.url && wechatArticleLink(item.publication.url) === url)) {
          throw new AppError('这个原文链接已登记到另一篇文章。', 409)
        }
        const at = Date.now()
        const message = '原文链接由运营者核对并登记。'
        return write(run, 0, { ...prior, title, source: 'browser', status: 'saved', updatedAt: at, message,
          publication: { ...prior?.publication, status: 'published', url, at, receiptSource: 'operator', attention: undefined, message } }, message)
      })
    },
    publish(run: Run, index: number, check: boolean) {
      if (!check && store.get('metadata', noteTrashKey(run.id))) throw new AppError('请先从回收站恢复文章。', 409)
      if (!isWechatOperation(run.workflowId) || !postsFor(run)[index]) throw new AppError('请选择本项目的已审核文章。', 409)
      if (!check) enforceWechatApiPublish(store, run)
      const id = key(run.id, index)
      const draft = get(run.id, index)
      if (!draft?.mediaId || draft.status !== 'saved') throw new AppError('请先保存公众号草稿。', 409)
      if (active.has(id)) throw new AppError('公众号任务正在运行。', 409)
      const prior = draft.publication
      if (check ? !prior?.id || !['pending', 'unknown'].includes(prior.status) : prior && prior.status !== 'failed') return draft
      const client = wechatDraftClient()
      if (client.account !== store.get('metadata', 'wechat-draft-account/' + id)) throw new AppError('当前配置与保存草稿时的公众号不同。', 409)
      const update = (status: NonNullable<WechatDraftReceipt['publication']>['status'], message: string, extra: Partial<NonNullable<WechatDraftReceipt['publication']>> = {}) => {
        const at = Date.now()
        return write(run, index, { ...draft, updatedAt: at, publication: { ...(check && { ...prior, receiptChecks: (prior?.receiptChecks ?? 0) + 1 }), status, message, at, ...extra } },
          message === prior?.message ? undefined : message)
      }
      let submitted = false
      const job = (async () => {
        try {
          const token = await client.access()
          if (!check) {
            const submittedAt = Date.now()
            update('submitting', '正在向微信公众号提交发布。', { submittedAt })
            submitted = true
            const result = await client.call('/cgi-bin/freepublish/submit', token, { media_id: draft.mediaId })
            return update('pending', '公众号已收件，等待平台回执。', { id: number(wechatNumericId(result.publish_id) ?? result.publish_id, '发布编号'), msgDataId: wechatNumericId(result.msg_data_id), submittedAt })
          }
          const id = prior!.id!
          const result = await client.call('/cgi-bin/freepublish/get', token, { publish_id: id })
          if (result.publish_status === 1) return update('pending', '公众号已收件，等待平台回执。')
          if (typeof result.publish_status !== 'number') return update('unknown', '公众号暂未返回可识别的发布状态。')
          if (result.publish_status !== 0) {
            const reason = ({ 2: '原创声明失败', 3: '发布失败', 4: '平台审核未通过', 5: '原文已由用户删除', 6: '原文已由平台封禁' } as Record<number, string>)[result.publish_status]
            return update('unknown', reason ? `${reason}。请到公众号后台核对后再处理。` : `公众号返回发布状态 ${result.publish_status}，请到公众号后台核对。`)
          }
          const items = (result.article_detail as { item?: Array<{ article_url?: string; idx?: number }> } | undefined)?.item
          const url = Array.isArray(items) ? items[0]?.article_url : undefined
          if (!url || !/^https:\/\/mp\.weixin\.qq\.com\/s(?:[/?]|$)/.test(url)) return update('unknown', '公众号确认发布，等待原文链接。')
          if (typeof result.article_id === 'string') {
            const published = await client.call('/cgi-bin/freepublish/getarticle', token, { article_id: result.article_id })
            const articles = (published.news_item ?? (published.content as { news_item?: unknown } | undefined)?.news_item) as { title?: string; url?: string }[] | undefined
            if (!Array.isArray(articles) || !articles.some(article => article?.title === draft.title)) return update('unknown', '平台返回的已发布文稿标题与审核稿不同或无法读取，请到公众号后台核对。')
          }
          return update('published', '公众号已返回原文链接。', { url, articleId: typeof result.article_id === 'string' ? result.article_id : undefined, index: Number.isSafeInteger(items?.[0]?.idx) && items![0].idx! > 0 ? items![0].idx : 1 })
        } catch (cause) {
          const message = cause instanceof AppError ? cause.message : '暂时无法完成公众号操作。'
          return update(check || submitted && (!(cause instanceof AppError) || cause.status >= 500) ? 'unknown' : 'failed', message)
        } finally { active.delete(id) }
      })()
      active.set(id, job)
      return job
    },
    receipt(id: string) { return get(id, 0)?.publication },
    isBusy(id: string) { return active.has(key(id, 0)) },
    account(id: string) { return store.get<string>('metadata', 'wechat-draft-account/' + key(id, 0)) },
    tick() {
      if (active.size || !savedPlatform('wechat')) return
      const run = store.workflowRuns(store.list<{ id: string }>('workflows', -1).map(flow => flow.id).filter(isWechatOperation), -1).find(run => {
        const state = get(run.id, 0)?.publication
        const checks = state?.receiptChecks ?? 0
        return run.mode === 'live' && run.status === 'success' && get(run.id, 0)?.source !== 'browser' && state?.status === 'pending' && checks < 3 && Date.now() - state.at >= 60_000 * 2 ** checks
      })
      if (run) void Promise.resolve().then(() => drafts.publish(run, 0, true)).catch(() => {})
    },
    close: () => Promise.all(active.values()),
  }
  return drafts
}
