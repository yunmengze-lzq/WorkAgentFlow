import { useState, type FormEvent } from 'react'
import { ArrowRight, CalendarDays, Pencil, Play, Plus, Send, Sparkles, Trash2 } from 'lucide-react'
import { operationDate, operationEndpoint, type EditorialItem } from '../shared/operations.ts'
import { noteDeliveryLabels, type ProjectNote } from '../shared/projectNotes.ts'
import { statuses, type RunDetail } from '../shared/workbench.ts'
import { api } from './api.ts'
import { Dialog } from './WorkspaceViews.tsx'

type Idea = Omit<EditorialItem, 'id' | 'runId'>
const today = () => operationDate(Date.now())
const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'short', timeZone: 'Asia/Shanghai' })

export function EditorialCalendar({ id, topic, items, notes, canDraft, automatic, onOpen, onRun, onChange, onModels, onPrepare, onQuickCreate }: {
  id: string; topic: string; items: EditorialItem[]; notes: ProjectNote[]; canDraft: boolean; automatic: boolean; onOpen: (id: string, publication?: boolean) => void
  onRun: (detail: RunDetail) => void; onChange: () => void; onModels: () => void; onPrepare?: (item: EditorialItem) => void; onQuickCreate?: () => void
}) {
  const [editor, setEditor] = useState<Partial<EditorialItem>>()
  const [planning, setPlanning] = useState(false)
  const [ideas, setIdeas] = useState<Idea[]>()
  const [checked, setChecked] = useState<number[]>([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [selectedDate, setSelectedDate] = useState<string>()
  const date = today()
  const dates = Array.from({ length: 7 }, (_, day) => operationDate(Date.parse(date + 'T00:00:00+08:00') + day * 86_400_000))
  const byRun = new Map(notes.map(note => [note.id, note]))
  const rows = items.filter(item => !selectedDate || item.date === selectedDate)
  const visible = rows.slice(0, page * 8)
  const next = rows.find(item => !item.runId)
  const linkedRuns = new Set(visible.map(item => item.runId))
  const toFinish = notes.filter(note => !note.trashedAt && note.delivery && note.delivery !== 'published' && !linkedRuns.has(note.id))
  const outstanding = toFinish[0]
  const nextAction = (note: ProjectNote) => note.delivery === 'unknown' || note.delivery === 'pending' ? '核对发布回执' :
    note.delivery === 'published' ? '查看发布记录' : '继续发布'
  function act<T>(key: string, route: string, method: string, body: unknown, apply: (result: T) => void) {
    setBusy(key); setError('')
    void api<T>(operationEndpoint(route, id), method, body).then(apply, cause => setError(cause.message)).finally(() => setBusy(''))
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    act('save', 'calendar', 'PUT', { id: editor?.id, topic: fields.get('topic'), angle: fields.get('angle'), date: fields.get('date') }, () => {
      setEditor(undefined); onChange()
    })
  }
  function suggest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    act<Idea[]>('suggest', 'calendar/suggest', 'POST', { date: fields.get('date'), count: Number(fields.get('count')) }, value => {
      setIdeas(value); setChecked(value.map((_, index) => index))
    })
  }
  function start(item: EditorialItem) {
    if (onPrepare) return onPrepare(item)
    act<RunDetail>(item.id, 'start', 'POST', { mode: 'live', itemId: item.id }, onRun)
  }
  return <section className="editorial-calendar" aria-labelledby="editorial-title">
    <div className="editorial-head">
      <div><h2 id="editorial-title"><CalendarDays size={19}/>创作计划</h2><p>{topic} · {automatic ? '已开启定时制作' : '手动启动制作'}</p></div>
      <div className="row-actions">
        {onQuickCreate && <button className="button button--quiet" onClick={onQuickCreate}><Pencil size={15}/>临时制作</button>}
        <button className="button" onClick={() => { setError(''); setIdeas(undefined); setPlanning(true) }}><Sparkles size={15}/>AI 规划几天</button>
        <button className="button button--primary" onClick={() => { setError(''); setEditor({ date: selectedDate ?? today() }) }}><Plus size={16}/>新增选题</button>
      </div>
    </div>
    {outstanding && <div className="editorial-next">
      <div><span>{noteDeliveryLabels[outstanding.delivery!]}{toFinish.length > 1 && ` · 共 ${toFinish.length} 篇待处理`}</span><h3>{outstanding.name}</h3></div>
      <button className="button" onClick={() => onOpen(outstanding.id, true)}><Send size={15}/>{nextAction(outstanding)}</button>
    </div>}
    <div className="editorial-range">
      <strong>排期</strong>
      <button className="button button--quiet" type="button" aria-pressed={!selectedDate} onClick={() => { setSelectedDate(undefined); setPage(1) }}>全部日期</button>
    </div>
    <div className="editorial-week" aria-label="按未来七天筛选">
      {dates.map(day => {
        const count = items.filter(item => item.date === day).length
        return <button type="button" key={day} aria-pressed={selectedDate === day} aria-label={`${day}，${count} 个选题`}
          onClick={() => { setSelectedDate(selectedDate === day ? undefined : day); setPage(1) }}>
          <span>{day === date ? '今天' : weekday.format(Date.parse(day + 'T12:00:00+08:00'))}</span>
          <strong><time dateTime={day}>{Number(day.slice(8))}</time></strong>
          <small>{count ? `${count} 篇` : '·'}</small>
        </button>
      })}
    </div>
    {!editor && !planning && error && <p className="form-error" role="alert">{error}</p>}
    {visible.length ? <div className="editorial-list" aria-label="排期清单">{visible.map(item => {
      const note = item.runId ? byRun.get(item.runId) : undefined
      const status = !item.runId ? '待制作' : note?.trashedAt ? '在回收站' : note?.delivery ? noteDeliveryLabels[note.delivery] : note ? statuses[note.status] : '已开始'
      return <article key={item.id} className="editorial-row" data-next={item.id === next?.id}>
      <time dateTime={item.date}><span>{item.date.slice(0, 4)}</span><strong>{item.date.slice(5).replace('-', ' / ')}</strong></time>
      <div className="editorial-item"><div><strong>{item.topic}</strong><span className="view-tag">{item.id === next?.id ? '下一篇 · ' + status : status}</span></div>{item.angle && <p>{item.angle}</p>}</div>
      <div className="row-actions">
        {item.runId ? <button className="button button--quiet" onClick={() => onOpen(item.runId!, !!note?.delivery && !note.trashedAt)}>
          {note?.delivery && !note.trashedAt ? nextAction(note) : '查看稿件'}<ArrowRight size={15}/></button> : <>
          <button className={item.id === next?.id ? 'button button--primary' : 'button button--quiet'} disabled={!!busy || !canDraft && !onPrepare} onClick={() => start(item)}>
            <Play size={15}/>{busy === item.id ? '启动中…' : onPrepare ? '准备文章' : '开始制作'}</button>
          <button className="button button--quiet" aria-label={`编辑选题 ${item.topic}`} onClick={() => { setError(''); setEditor(item) }}><Pencil size={15}/></button>
        </>}
      </div>
    </article>})}</div> : <p className="editorial-empty">{selectedDate ? '这一天还没有安排选题。' : '还没有排期。新增一个选题，或用 AI 规划几天。'}</p>}
    {visible.length < rows.length && <button className="button button--quiet editorial-more" onClick={() => setPage(page + 1)}>显示更多 · 还有 {rows.length - visible.length} 条</button>}
    {editor && <Dialog title={editor.id ? '编辑选题' : '新增选题'} onClose={() => { setEditor(undefined); setError('') }}>
      <form className="operation-form form-stack" onSubmit={save}>
        <label>计划日期（北京时间）<input name="date" type="date" defaultValue={editor.date} required/></label>
        <label>这篇写什么<input name="topic" defaultValue={editor.topic} minLength={2} maxLength={100} required placeholder="例如 首次考公怎么读懂职位表"/></label>
        <label>具体角度或形式<textarea name="angle" defaultValue={editor.angle} maxLength={400} rows={3} placeholder="例如 用一张清单解释三个容易忽略的栏目"/></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="row-actions"><button className="button button--primary" disabled={!!busy}>{busy ? '正在保存…' : '保存选题'}</button>
          {editor.id && <button type="button" className="button button--quiet" disabled={!!busy} onClick={() => act('delete', 'calendar/' + editor.id, 'DELETE', undefined, () => { setEditor(undefined); onChange() })}><Trash2 size={15}/>移出排期</button>}</div>
      </form>
    </Dialog>}
    {planning && <Dialog title="规划接下来的内容" onClose={() => { setPlanning(false); setError('') }} wide>
      {!ideas ? <form className="operation-form form-stack" onSubmit={suggest}>
        <p>AI 会参考项目定位、已排选题和近期内容，给出不同的内容切入点。</p>
        <div className="operation-form-grid">
          <label>从哪天开始<input name="date" type="date" defaultValue={today()} min={today()} required/></label>
          <label>规划几天<select name="count" defaultValue="7"><option value="3">3 天</option><option value="7">7 天</option></select></label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {canDraft ? <button className="button button--primary" disabled={!!busy}><Sparkles size={15}/>{busy ? '正在拟定选题…' : '生成选题建议'}</button> :
          <button type="button" className="button" onClick={() => { setPlanning(false); onModels() }}>连接模型</button>}
      </form> : <div className="operation-form form-stack">
        <p>勾选要采用的选题。排入后可以编辑日期和切入点。</p>
        <div className="idea-list">{ideas.map((idea, index) => <label className="idea-row" key={idea.date}>
          <input type="checkbox" checked={checked.includes(index)} onChange={event => setChecked(event.target.checked ? [...checked, index] : checked.filter(item => item !== index))}/>
          <span><small>{idea.date}</small><strong>{idea.topic}</strong><span>{idea.angle}</span></span>
        </label>)}</div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="row-actions"><button className="button button--primary" disabled={!checked.length || !!busy} onClick={() =>
          act('confirm', 'calendar/confirm', 'POST', ideas.filter((_, index) => checked.includes(index)), () => { setPlanning(false); onChange() })}>加入排期 · {checked.length} 条</button>
          <button className="button" disabled={!!busy} onClick={() => { setIdeas(undefined); setError('') }}>重新规划</button></div>
      </div>}
    </Dialog>}
  </section>
}
