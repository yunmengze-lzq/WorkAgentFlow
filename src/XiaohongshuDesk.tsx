import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, BookOpen, Radio, RefreshCw } from 'lucide-react'
import { type XhsFollowup, type XhsWatch } from '../shared/xiaohongshu.ts'
import type { Mode, RunStatus, Schedule } from '../shared/workbench.ts'
import { api } from './api.ts'
import { Dialog } from './WorkspaceViews.tsx'
import { XhsPlaybookEditor } from './XhsPlaybook.tsx'
import type { EditorialItem, OperationProfile } from '../shared/operations.ts'
import { CommentWatch } from './CommentWatch.tsx'

export interface XhsWorkspaceStatus {
  watch?: XhsWatch
  checking: boolean
  background: boolean
  account: { authorized: boolean; configured: boolean }
  canDraft: boolean
  topic?: string
  profile: OperationProfile
  calendar: EditorialItem[]
  browserAccount?: string
  schedule?: Schedule
  runs: { id: string; name: string; status: RunStatus; mode: Mode; published: boolean; verification?: NonNullable<XhsFollowup['verification']>['status']; createdAt: number; updatedAt: number; active: string[] }[]
}

const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export function XiaohongshuDesk({ onClose, onEvidence, initialTopic, initialView }: {
  onClose: () => void; onEvidence: (id: string) => void
  initialTopic?: string
  initialView?: 'book' | 'watch'
}) {
  const [view, setView] = useState<'book' | 'watch'>(initialTopic ? 'watch' : initialView ?? 'book')
  const [status, setStatus] = useState<XhsWorkspaceStatus>()
  const [topic, setTopic] = useState(initialTopic)
  const [accountTopic, setAccountTopic] = useState<string>()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState('')
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const base = '/xiaohongshu'
  useEffect(() => {
    let mounted = true
    const load = () => void api<XhsWorkspaceStatus>(base + '/workspace').then(result => { if (mounted) setStatus(result) },
      cause => { if (mounted && !status) setError(cause.message) })
    load()
    const timer = setInterval(load, 7000)
    return () => { mounted = false; clearInterval(timer) }
  }, [!!status])

  async function act(name: string, action: () => Promise<void>) {
    setBusy(name); setError('')
    try { await action() }
    catch (cause) { setError(cause instanceof Error ? cause.message : '操作暂时未完成。') }
    finally { setBusy(undefined) }
  }

  const watch = status?.watch
  const checking = status?.checking || busy === 'check'
  const currentTopic = topic ?? watch?.topic ?? ''
  const changed = !!watch && currentTopic.trim() !== watch.topic
  function save(event: FormEvent) {
    event.preventDefault()
    void act('save', async () => {
      const next = await api<XhsWorkspaceStatus>(base + '/watch', 'PUT', { topic: currentTopic, enabled: true })
      setStatus(next); setTopic(undefined)
    })
  }

  return <Dialog title="运营设置 · 小红书" onClose={onClose} wide>
    <div className="xhs-desk">
      <nav className="record-tabs xhs-tabs" aria-label="小红书运营工具">
        <button aria-pressed={view === 'book'} onClick={() => setView('book')}><BookOpen size={16}/>主题与风格</button>
        <button aria-pressed={view === 'watch'} onClick={() => setView('watch')}><Radio size={16}/>定时与互动</button>
      </nav>
      {view === 'book' ? <>
        <section className="xhs-panel"><div><h3>账号主题</h3><p>用于下一次手动运营和定时准备。</p></div>
          <form className="xhs-field" onSubmit={event => {
            event.preventDefault()
            void act('topic', async () => {
              setStatus(await api<XhsWorkspaceStatus>(base + '/topic', 'PUT', { topic: accountTopic }))
              setAccountTopic(undefined)
            })
          }}>
            <label>主要内容方向<input value={accountTopic ?? status?.topic ?? ''} onChange={event => setAccountTopic(event.target.value)} required minLength={2} maxLength={100} placeholder="例如 日常习惯与生活记录"/></label>
            <button className="button" disabled={!!busy || !status || !accountTopic || accountTopic.trim() === status.topic}>{busy === 'topic' ? '保存中…' : '保存主题'}</button>
          </form>
        </section><XhsPlaybookEditor/>
      </> : <>
        <CommentWatch/>
        <section className="xhs-panel xhs-primary">
          <div><h3>定时准备笔记</h3><p>{status?.schedule?.enabled ? `每${status.schedule.frequency === 'weekly' ? ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][status.schedule.weekday] : '天'} ${status.schedule.time}（北京时间） · 下次 ${date.format(status.schedule.nextAt)}` : '按计划准备图文，完成后仍由你审核和发布。'}</p></div>
          <div className="row-actions"><button className="button" onClick={() => setScheduleOpen(!scheduleOpen)}>{scheduleOpen ? '收起设置' : '设置准备时间'}</button>
            {status?.schedule?.enabled && <button className="button" disabled={!!busy} onClick={() => void act('schedule', async () => setStatus(await api<XhsWorkspaceStatus>(base + '/schedule', 'PUT', { enabled: false })))}>暂停定时</button>}</div>
          {scheduleOpen && <form className="xhs-field xhs-schedule" onSubmit={event => {
            event.preventDefault()
            const fields = new FormData(event.currentTarget)
            void act('schedule', async () => {
              setStatus(await api<XhsWorkspaceStatus>(base + '/schedule', 'PUT', { enabled: true, time: fields.get('time'), weekday: Number(fields.get('day')) }))
              setScheduleOpen(false)
            })
          }}><label>重复时间<select name="day" defaultValue={status?.schedule?.frequency === 'weekly' ? status.schedule.weekday : -1}>
            <option value={-1}>每天</option>{['周日', '周一', '周二', '周三', '周四', '周五', '周六'].map((day, i) => <option value={i} key={day}>每{day}</option>)}</select></label>
            <label>北京时间<input type="time" name="time" defaultValue={status?.schedule?.time ?? '20:00'} required/></label>
            <button className="button button--primary" disabled={!!busy || !status?.canDraft}>保存并启用</button></form>}
        </section>
        <section className="xhs-panel">
          <div className="xhs-panel-title"><div><h3>公开选题监听</h3><p>每 12 小时检查一次公开来源。有新链接就保存证据，供下次运营复用。</p></div>
            <span className="xhs-state" data-active={!!watch?.enabled && !!status?.background}>{!status ? '正在读取' : checking ? '正在检查' : watch?.enabled ? status.background ? '后台已启用' : '仅手动检查' : '未启用'}</span></div>
          <form className="xhs-field" onSubmit={save}>
            <label>要跟踪的领域<input value={currentTopic} minLength={2} maxLength={100} required onChange={event => setTopic(event.target.value)} placeholder="例如 手帐周计划排版"/></label>
            <button className="button" disabled={!status?.canDraft || !!busy || checking || watch?.enabled && !changed}>{watch?.enabled && changed ? '更新领域' : watch?.enabled ? '已启用' : '启用监听'}</button>
          </form>
          {status && !status.canDraft && <p>需要在设置里配置公开搜索所用的 DeepSeek 密钥。</p>}
          {watch?.enabled && <div className="row-actions">
            <button className="button" disabled={!!busy || checking} onClick={() => void act('check', async () => setStatus(await api<XhsWorkspaceStatus>(base + '/watch/check', 'POST')))}><RefreshCw size={15}/>立即检查</button>
            <button className="button" disabled={!!busy} onClick={() => void act('pause', async () => setStatus(await api<XhsWorkspaceStatus>(base + '/watch', 'PUT', { topic: watch.topic, enabled: false })))}>暂停监听</button>
          </div>}
          {(watch?.checkedAt || watch?.enabled && status?.background) && <dl className="xhs-watch-stats">
            {watch.checkedAt && <div><dt>最近检查（北京时间）</dt><dd>{date.format(watch.checkedAt)}</dd></div>}
            {watch.enabled && status?.background && <div><dt>下次检查（北京时间）</dt><dd>{date.format(watch.nextAt)}</dd></div>}
            {!watch.error && watch.checkedAt && <div><dt>本轮匹配 / 新发现</dt><dd>{watch.matched ?? 0} / {watch.added ?? 0} 条</dd></div>}
          </dl>}
          {watch?.error && <p className="form-error" role="status">{watch.error}</p>}
          {watch?.assetId && <button className="button button--small" onClick={() => onEvidence(watch.assetId!)}>查看最近一次采集<ArrowRight size={14}/></button>}
          <p>常开工作台会继续检查。主机关机期间暂停。</p>
        </section>
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  </Dialog>
}
