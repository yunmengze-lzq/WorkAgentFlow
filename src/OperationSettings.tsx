import { isWechatOperation } from '../shared/wechat.ts'
import { useState, type FormEvent } from 'react'
import { BookOpen, CalendarDays, Copy, Radio } from 'lucide-react'
import { operationEndpoint, type OperationProfile } from '../shared/operations.ts'
import type { Workflow } from '../shared/workbench.ts'
import { api } from './api.ts'
import { CommentWatch } from './CommentWatch.tsx'
import type { XhsWorkspaceStatus } from './XiaohongshuDesk.tsx'
import { XhsPlaybookEditor } from './XhsPlaybook.tsx'
import { projectTimestamp } from './projects.ts'
import { Dialog } from './WorkspaceViews.tsx'
import { XhsAccountConnection } from './XhsAccountConnection.tsx'

export function OperationCopy({ id, name, topic, onClose, onCopy }: {
  id: string; name: string; topic: string; onClose: () => void; onCopy: (flow: Workflow) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Dialog title="复制运营项目" onClose={onClose}>
    <form className="operation-form form-stack" onSubmit={event => {
      event.preventDefault()
      const fields = new FormData(event.currentTarget)
      setBusy(true); setError('')
      void api<Workflow>(isWechatOperation(id) ? '/wechat/copy?project=' + encodeURIComponent(id) : operationEndpoint('copy', id), 'POST', { name: fields.get('name'), topic: fields.get('topic') })
        .then(onCopy).catch(cause => setError(cause.message)).finally(() => setBusy(false))
    }}>
      <p>复制工作流和运营设置。新项目有独立的选题排期和任务记录。</p>
      <label>新项目名称<input name="name" required minLength={2} maxLength={60} defaultValue={name.slice(0, 55) + ' · 副本'}/></label>
      <label>新项目主题<input name="topic" required minLength={2} maxLength={100} defaultValue={topic}/></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button button--primary" disabled={busy}><Copy size={16}/>{busy ? '正在复制…' : '复制并打开'}</button>
    </form>
  </Dialog>
}

export function OperationSettings({ id, status, initial, onClose, onUpdate }: {
  id: string; status: XhsWorkspaceStatus; initial: 'profile' | 'interaction'; onClose: () => void; onUpdate: (value: XhsWorkspaceStatus) => void
}) {
  const [view, setView] = useState<'profile' | 'interaction'>(initial)
  const [profile, setProfile] = useState(status.profile)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  async function saveProfile(event: FormEvent) {
    event.preventDefault()
    setBusy('profile'); setError(''); setNotice('')
    try {
      const value = await api<XhsWorkspaceStatus>(operationEndpoint('profile', id), 'PUT', profile)
      onUpdate(value); setProfile(value.profile); setNotice('项目定位已保存。')
    } catch (cause) { setError((cause as Error).message) }
    finally { setBusy('') }
  }
  async function schedule(enabled: boolean, event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    const fields = event && new FormData(event.currentTarget)
    setBusy('schedule'); setError(''); setNotice('')
    try {
      const value = await api<XhsWorkspaceStatus>(operationEndpoint('schedule', id), 'PUT', enabled && fields
        ? { enabled, time: fields.get('time'), weekday: Number(fields.get('day')) } : { enabled: false })
      onUpdate(value)
      setNotice(enabled ? '已启用定时制作。' : '已暂停定时制作。')
    } catch (cause) { setError((cause as Error).message) }
    finally { setBusy('') }
  }
  const field = (key: keyof OperationProfile, value: string) => setProfile({ ...profile, [key]: value })
  return <Dialog title="运营设置" onClose={onClose} wide>
    <div className="operation-settings">
      <nav className="record-tabs" aria-label="设置分类">
        <button aria-pressed={view === 'profile'} onClick={() => setView('profile')}><BookOpen size={16}/>账号与定位</button>
        <button aria-pressed={view === 'interaction'} onClick={() => setView('interaction')}><Radio size={16}/>评论与回复</button>
      </nav>
      {view === 'profile' ? <>
        <XhsAccountConnection id={id} account={status.browserAccount} onUpdate={onUpdate}/>
        <form className="xhs-panel form-stack" onSubmit={event => void saveProfile(event)}>
          <div><h3>项目定位</h3><p>这里保存长期方向。单篇写什么，到「内容计划」安排。</p></div>
          <label>长期主题<input required minLength={2} maxLength={100} value={profile.topic} onChange={event => field('topic', event.target.value)}/></label>
          <div className="operation-form-grid">
            <label>目标读者<input maxLength={160} value={profile.audience} placeholder="例如 准备第一次考公的上班族" onChange={event => field('audience', event.target.value)}/></label>
            <label>运营目标<input maxLength={240} value={profile.goal} placeholder="例如 提升收藏，积累答疑选题" onChange={event => field('goal', event.target.value)}/></label>
          </div>
          <div><button className="button button--primary" disabled={!!busy || JSON.stringify(profile) === JSON.stringify(status.profile)}>{busy === 'profile' ? '保存中…' : '保存项目定位'}</button></div>
        </form>
        <details className="project-member-fold"><summary><CalendarDays size={16}/>定时制作 · {status.schedule?.enabled ? '已启用' : '手动启动'}</summary>
          <form className="xhs-panel form-stack" onSubmit={event => void schedule(true, event)}>
            <p>到点后制作最早一条到期选题。没有到期选题就跳过，成稿仍进入审核。</p>
            {status.schedule?.enabled && <p>下次检查排期 · {projectTimestamp.format(status.schedule.nextAt)}</p>}
            <div className="operation-form-grid">
              <label>重复方式<select name="day" defaultValue={status.schedule?.frequency === 'weekly' ? status.schedule.weekday : -1}>
                <option value={-1}>每天</option>{['日','一','二','三','四','五','六'].map((day, index) => <option key={day} value={index}>每周{day}</option>)}
              </select></label>
              <label>北京时间<input name="time" type="time" defaultValue={status.schedule?.time ?? '20:00'} required/></label>
            </div>
            <div className="row-actions"><button className="button button--primary" disabled={!!busy || !status.canDraft}>保存并启用定时</button>
              {status.schedule?.enabled && <button type="button" className="button" disabled={!!busy} onClick={() => void schedule(false)}>暂停定时制作</button>}</div>
          </form>
        </details>
        <details className="project-member-fold"><summary><BookOpen size={16}/>运营手册 · 写作、图卡与 Skill</summary><XhsPlaybookEditor projectId={id}/></details>
      </> : <CommentWatch projectId={id}/>}
      {notice && <p role="status">{notice}</p>}{error && <p className="form-error" role="alert">{error}</p>}
    </div>
  </Dialog>
}
