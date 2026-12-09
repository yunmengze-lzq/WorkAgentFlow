import type { Page } from 'playwright'
import { attemptOf, type Run } from '../shared/workbench.ts'
import { xhsCommentDefaults, xhsOperationId, type XhsCommentInbox, type XhsCommentReply, type XhsCommentSettings, type XhsFollowup, type XhsWatchStatus } from '../shared/xiaohongshu.ts'
import { dueCommentSlot, nextCommentSlot } from '../shared/operations.ts'
import { approvedNote } from './approvedNote.ts'
import type { browserPublisher } from './browserPublishing.ts'
import { readPolicy } from './policyGuard.ts'
import { humanDelay } from './realBrowser.ts'
import type { Store } from './store.ts'
import { AppError } from './validation.ts'
import { openXhsDiscussion, prepareXhsCommentReply, readXhsComments, xhsReplyVisible } from './xhsCommentsBrowser.ts'

const bucket = 'xhs-comment-inboxes'
const settingsKey = 'xhs-comment-settings'

export function xhsCommentMonitor(store: Store, browser: ReturnType<typeof browserPublisher>, draft: (parent: Run, comment: XhsCommentReply, record: XhsFollowup, style: NonNullable<XhsCommentSettings['style']>) => Run | undefined, projectId = xhsOperationId) {
  const key = projectId === xhsOperationId ? settingsKey : settingsKey + '/' + projectId
  const scanKey = 'xhs-comment-scan/' + projectId
  let active: Promise<unknown> | undefined
  let checking = false
  const read = (runId: string) => store.get<XhsCommentInbox>(bucket, runId)
  const settings = () => {
    const current = store.get<XhsCommentSettings>('metadata', key)
    const time = current?.time ?? current?.daily?.start
    const times = current?.times ?? (time ? [time] : [])
    return { ...xhsCommentDefaults, until: current?.enabled && !times.some(Boolean) ? current.until : undefined, times, style: current?.style,
      enabled: !!(current?.enabled && times.some(Boolean)) }
  }
  const eligible = () => store.workflowRuns([projectId], -1).flatMap(run => {
    const record = store.get<XhsFollowup>('xhs-followups', run.id)
    return run.mode === 'live' && !store.get('metadata', 'project-note-trash/' + run.id) && record?.verification?.status === 'matched' ? [{ run, record, inbox: read(run.id) }] : []
  })
  const address = (runId: string, record: XhsFollowup) => store.get<string>('metadata', 'xhs-read-address/' + runId) ?? record.url
  function verifyOwner(owner: string) {
    const expected = store.get<{ id: string }>('metadata', 'xhs-account/' + projectId)
    if (expected ? expected.id !== owner : projectId !== xhsOperationId) throw new AppError('请先验证这个项目绑定的小红书账号。', 403)
  }
  function write(runId: string, inbox: XhsCommentInbox, message?: string) {
    store.transaction(() => {
      store.put(bucket, runId, inbox)
      if (message) store.event({ runId, kind: 'activity', phase: 'delivery', message, at: Date.now() })
    })
  }

  function ready(run: Run) {
    const record = store.get<XhsFollowup>('xhs-followups', run.id)
    if (run.workflowId !== projectId || run.mode !== 'live' || record?.verification?.status !== 'matched') {
      throw new AppError('评论操作只适用于已核对的真实原帖。', 409)
    }
    return record
  }

  function setDelivery(runId: string, commentId: string, status: NonNullable<XhsCommentReply['delivery']>['status'], message: string) {
    const inbox = read(runId)!
    const item = inbox.comments.find(comment => comment.id === commentId)!
    item.delivery = { status, message, at: Date.now() }
    store.transaction(() => {
      write(runId, inbox, message)
      if (item.runId) store.event({ runId: item.runId, kind: 'activity', phase: 'delivery', nodeId: 'xhs-ready', message, at: item.delivery!.at })
    })
  }

  async function check(run: Run, page: Page) {
    const record = ready(run)
    const note = approvedNote(run)
    const inbox = read(run.id) ?? { url: record.url, comments: [] }
    if (inbox.url !== record.url) throw new AppError('原帖地址与评论记录不一致。', 409)
    try {
      const owner = await openXhsDiscussion(page, address(run.id, record), note.title)
      verifyOwner(owner)
      const visible = await readXhsComments(page, owner)
      for (const item of inbox.comments) {
        if (!item.runId || !item.delivery || !['sending', 'unknown'].includes(item.delivery.status)) continue
        const reply = store.get<Run>('runs', item.runId)
        const text = reply && attemptOf(reply.nodes['xhs-review'])?.output?.text
        const row = visible.find(comment => comment.id === item.id && comment.authorId === item.authorId && comment.text === item.text)
        if (row && typeof text === 'string' && await xhsReplyVisible(page, row, owner, text.trim())) {
          const message = '已在原评论下核对这条回复。'
          setDelivery(run.id, item.id, 'sent', message)
          item.delivery = { status: 'sent', message, at: Date.now() }
        }
      }
      const additions = visible.filter(item => !inbox.comments.some(old => old.id === item.id))
      const tracked = inbox.comments.length + additions.length
      for (const item of additions.slice(0, Math.max(0, 500 - inbox.comments.length))) inbox.comments.push({ ...item, at: Date.now() })
      const previousError = inbox.error
      inbox.checkedAt = Date.now()
      inbox.lastReadAt = inbox.checkedAt
      inbox.error = tracked > 500 ? '原帖已累计记录 500 条评论，后续仍可在平台查看。' : undefined
      write(run.id, inbox, additions.length ? `已检查原帖评论，发现 ${additions.length} 条此前未记录的留言。` : previousError ? '已恢复原帖评论读取。' : undefined)
    } catch (cause) {
      if (cause instanceof AppError && cause.status === 409) throw cause
      const error = cause instanceof AppError ? cause.message : '暂时无法读取小红书评论。'
      const changed = inbox.error !== error
      inbox.checkedAt = Date.now()
      inbox.error = error
      write(run.id, inbox, changed ? error : undefined)
    }
    return read(run.id)!
  }

  function makeDraft(run: Run, record: XhsFollowup, inbox: XhsCommentInbox) {
    for (const item of inbox.comments.filter(comment => !comment.runId).slice(0, 3)) {
      const made = store.transaction(() => {
        const reply = draft(run, item, record, settings().style ?? 'account')
        if (!reply) return false
        item.runId = reply.id
        write(run.id, inbox, '已为一条原帖评论创建回复审批。')
        return true
      })
      if (!made) break
    }
  }

  function work<T>(task: (page: Page) => Promise<T>) {
    if (active) throw new AppError('评论任务正在运行，请稍后刷新。', 409)
    const result = browser.withDiscussion(task)
    active = result.finally(() => { active = undefined; checking = false }).catch(() => {})
    return result
  }

  function reviewed(run: Run, record: XhsFollowup, item: XhsCommentReply) {
    const reply = item.runId && store.get<Run>('runs', item.runId)
    if (!reply || reply.status !== 'success' || reply.mode !== 'live' || reply.isolatedNode ||
      reply.input.parentRunId !== run.id || reply.input.commentId !== item.id ||
      reply.input.originalUrl !== record.url || reply.input.message !== item.text) return undefined
    const result = attemptOf(reply.nodes['xhs-review'])
    const text = typeof result?.output?.text === 'string' ? result.output.text.trim() : ''
    return result?.status === 'success' && text && Array.from(text).length <= 300 ? text : undefined
  }

  function toSend(run: Run, record: XhsFollowup, ids?: string[]) {
    const inbox = read(run.id)
    return inbox?.comments.filter(item => ids ? ids.includes(item.id) &&
      (!item.delivery || ['failed', 'unknown'].includes(item.delivery.status)) : !item.delivery)
      .flatMap(item => {
        const text = reviewed(run, record, item)
        return text ? [{ item, text }] : []
      }) ?? []
  }

  async function deliver(page: Page, run: Run, record: XhsFollowup, items: ReturnType<typeof toSend>) {
    if (read(run.id)?.comments.some(item => item.delivery?.status === 'sending')) throw new AppError('原帖有待核对的回复，请先读取评论。', 409)
    const owner = await openXhsDiscussion(page, address(run.id, record), approvedNote(run).title)
    verifyOwner(owner)
    const visible = await readXhsComments(page, owner)
    const policy = readPolicy(store, projectId)
    let sentCount = 0
    for (const { item, text } of items) {
      if (sentCount > 0 && policy.commentIntervalSeconds > 0) {
        const baseMs = policy.commentIntervalSeconds * 1000
        await humanDelay(Math.max(400, Math.floor(baseMs * 0.75)), Math.floor(baseMs * 1.25), process.env.NODE_TEST_CONTEXT !== undefined)
      }
      const row = visible.find(comment => comment.id === item.id && comment.authorId === item.authorId && comment.text === item.text)
      const reconcile = item.delivery?.status === 'unknown'
      let clicked = false
      try {
        if (!row) throw new AppError('原评论已变更或未显示。', 422)
        const alreadyVisible = await xhsReplyVisible(page, row, owner, text)
        if (!alreadyVisible && !reconcile) {
          const button = await prepareXhsCommentReply(page, row, text)
          setDelivery(run.id, item.id, 'sending', '工作台正在发送这条已审回复。')
          clicked = true
          sentCount++
          await button.click()
          await page.locator('#noteContainer .engage-bar.active').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
        }
        const confirmed = alreadyVisible || clicked && await xhsReplyVisible(page, row, owner, text, true)
        setDelivery(run.id, item.id, confirmed ? 'sent' : 'unknown', confirmed ? '已在原评论下核对这条回复。' : '尚未核对到这条回复，保留原发送记录。')
        if (clicked && !confirmed) return false
      } catch (cause) {
        setDelivery(run.id, item.id, clicked || reconcile ? 'unknown' : 'failed',
          clicked || reconcile ? '暂时无法核对回复结果。' :
            cause instanceof AppError ? cause.message : '平台编辑框尚未就绪，工作台未提交回复。')
        return false
      }
    }
    return true
  }

  function send(run: Run, ids?: string[]) {
    const record = ready(run)
    const items = toSend(run, record, ids)
    if (!items.length) throw new AppError('没有可以发送或核对的已审回复。', 409)
    return work(async page => { await deliver(page, run, record, items); return read(run.id)! })
  }

  function runCheck(posts: { run: Run; record: XhsFollowup }[]) {
    return work(async page => {
      checking = true
      const results = []
      for (const { run, record } of posts) {
        const inbox = await check(run, page)
        if (!inbox.error) makeDraft(run, record, inbox)
        results.push(read(run.id)!)
        if (inbox.error) break
      }
      return results
    })
  }

  return {
    read,
    settings,
    status(background: boolean): XhsWatchStatus {
      const current = settings()
      const posts = eligible()
      const lastCheckedAt = Math.max(0, ...posts.map(({ inbox }) => inbox?.checkedAt ?? 0)) || undefined
      const now = Date.now()
      return { settings: current, lastCheckedAt,
        state: checking ? 'checking' : !background ? 'unavailable' : current.enabled ? 'waiting' : current.until ? 'expired' : 'paused',
        nextAt: background && current.enabled ? nextCommentSlot(current.times, now) : undefined }
    },
    configure(value: XhsCommentSettings) {
      store.transaction(() => { store.put('metadata', key, value); store.event() })
      return settings()
    },
    check: async (run: Run) => (await runCheck([{ run, record: ready(run) }]))[0],
    pending: () => active,
    retry: (run: Run, id: string) => send(run, [id]),
    reviewedCount(run: Run, record: XhsFollowup) { return toSend(run, record).length },
    sendAll() {
      const targets = eligible().map(({ run, record }) => ({ run, record, items: toSend(run, record) })).filter(target => target.items.length)
      if (!targets.length) throw new AppError('这个项目没有待发送的已审回复。', 409)
      return work(async page => {
        for (const { run, record, items } of targets) {
          if (!await deliver(page, run, record, items)) return { complete: false }
        }
        return { complete: true }
      })
    },
    send: (run: Run) => send(run),
    tick(now = Date.now()) {
      if (active) return
      const { enabled, times } = settings()
      if (!enabled) return
      const previous = store.get<number | string>('metadata', scanKey)
      const slot = dueCommentSlot(times, now, typeof previous === 'number' ? previous : undefined)
      if (slot === undefined) return
      const posts = eligible()
      if (!posts.length) return
      const task = runCheck(posts)
      store.put('metadata', scanKey, slot)
      void task.catch(() => {})
    },
  }
}
