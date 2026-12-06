import { useEffect, useState } from 'react'
import { BookOpen, Download, Save } from 'lucide-react'
import { xhsMethodSlots, type XhsCardImage, type XhsMethodSlot, type XhsPlaybook } from '../shared/xiaohongshu.ts'
import type { Skill } from '../shared/workbench.ts'
import { operationEndpoint } from '../shared/operations.ts'
import { api } from './api.ts'

type Library = { current: XhsPlaybook; revisions: XhsPlaybook[]; choices: Record<XhsMethodSlot, Pick<Skill, 'id' | 'name' | 'version' | 'description'>[]> }
const slots = Object.keys(xhsMethodSlots) as XhsMethodSlot[]

export function XhsPlaybookEditor({ projectId }: { projectId?: string }) {
  const endpoint = operationEndpoint('playbook', projectId)
  const [data, setData] = useState<Library>()
  const [draft, setDraft] = useState<XhsPlaybook>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void api<Library>(endpoint).then(value => { if (active) { setData(value); setDraft(value.current) } }, cause => { if (active) setError(cause.message) })
    return () => { active = false }
  }, [endpoint])
  async function save(value: XhsPlaybook) {
    setBusy(true); setError(''); setNotice('')
    try {
      const saved = await api<Library>(endpoint, 'PUT', value)
      setData(saved); setDraft(saved.current); setNotice(`已保存 v${saved.current.revision}，用于下一次新运行。`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '运营手册保存失败。') }
    finally { setBusy(false) }
  }
  if (!data || !draft) return <p role={error ? 'alert' : 'status'}>{error || '正在读取运营手册…'}</p>
  return <form className="xhs-panel form-stack" onSubmit={event => { event.preventDefault(); void save(draft) }}>
    <div className="xhs-panel-title"><div><h3>账号风格和运营方法</h3><p>这里的偏好会传给执行的 Agent。换方法后，原有工作流仍可继续使用。</p></div><span className="xhs-state">v{data.current.revision}</span></div>
    <div className="xhs-style-grid">
      <label>笔记风格<textarea rows={4} maxLength={2200} required value={draft.content} onChange={event => setDraft({ ...draft, content: event.target.value })}/></label>
      <label>回复风格<textarea rows={4} maxLength={2200} required value={draft.reply} onChange={event => setDraft({ ...draft, reply: event.target.value })}/></label>
      <label>图卡文案与编排<textarea rows={4} maxLength={2200} required value={draft.visual} onChange={event => setDraft({ ...draft, visual: event.target.value })}/></label>
    </div>
    <details className="data-details"><summary>进阶设置 · 各环节使用的 Skill</summary>
      <div className="xhs-style-grid">{slots.map(slot => {
        const selected = data.choices[slot].find(item => item.id === draft.methods[slot])
        return <label key={slot}>{xhsMethodSlots[slot].title}<select value={draft.methods[slot]} onChange={event => setDraft({ ...draft, methods: { ...draft.methods, [slot]: event.target.value } })}>
          <option value="">使用节点自带的 Skill</option>
          {draft.methods[slot] && !selected && <option value={draft.methods[slot]}>所选方法不可用</option>}
          {data.choices[slot].map(item => <option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}
        </select>{selected && <small className="muted">{selected.description}</small>}</label>
      })}</div>
    </details>
    {data.revisions.length > 1 && <details className="data-details"><summary>查看旧版本</summary><ul className="xhs-revisions">{data.revisions.slice(1).map(item => <li key={item.revision}><button type="button" className="button" onClick={() => { setDraft({ ...item, revision: data.current.revision }); setNotice(`已载入 v${item.revision}，保存后生效。`) }}>载入 v{item.revision}</button></li>)}</ul></details>}
    {error && <p className="form-error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <div className="row-actions"><button className="button button--primary" disabled={busy || JSON.stringify(draft) === JSON.stringify(data.current)}><Save size={16}/>{busy ? '保存中…' : '保存运营手册'}</button></div>
  </form>
}

export function XhsLearnStyle({ kind, before, after, projectId }: { kind: 'content' | 'reply'; before: string; after: string; projectId?: string }) {
  const endpoint = operationEndpoint('playbook', projectId)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  if (!before || !after || before === after) return null
  async function save() {
    setBusy(true); setError('')
    try {
      const { current } = await api<Library>(endpoint)
      const saved = await api<Library>(endpoint, 'PUT', { ...current, [kind]: `${current[kind]}\n${text.trim()}` })
      setMessage(`已记入运营手册 v${saved.current.revision}。`); setText('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : '记录失败。') }
    finally { setBusy(false) }
  }
  return <details className="data-details xhs-learn"><summary><BookOpen size={15}/>从这次改稿学习</summary>
    <div className="xhs-style-grid"><div><strong>Agent 初稿</strong><p>{before}</p></div><div><strong>你确认的版本</strong><p>{after}</p></div></div>
    <label>要记住的表达偏好<textarea rows={2} maxLength={400} value={text} onChange={event => setText(event.target.value)} placeholder="例如：先回应读者提到的细节，少用客套开头。"/></label>
    <button type="button" className="button" disabled={!text.trim() || busy} onClick={() => void save()}>记为{kind === 'reply' ? '回复' : '笔记'}偏好</button>
    {!!message && <p role="status">{message}</p>}{!!error && <p role="alert" className="form-error">{error}</p>}
  </details>
}

export function XhsImageDeck({ value, format }: { value: unknown; format?: unknown }) {
  const [selected, setSelected] = useState(0)
  const images = Array.isArray(value) ? value.filter((image): image is XhsCardImage => !!image && typeof image.title === 'string' &&
    typeof image.body === 'string' && typeof image.url === 'string' && /^\/api\/artifacts\/[a-f\d-]{36}\.(?:png|jpeg)$/.test(image.url)).slice(0, 4) : []
  const image = images[selected] ?? images[0]
  if (!image) return null
  return <figure className="xhs-image-deck">
    <img className="xhs-card-preview" width={1080} height={1350} src={image.url} alt={image.title + '。' + image.body}/>
    <figcaption><h3>{format === 'story' ? '娱乐分镜' : '笔记配图'}</h3><p>{image.title}</p>
      {images.length > 1 && <div className="xhs-image-index" role="group" aria-label="选择预览的图片">{images.map((item, i) => <button type="button" className="button" key={item.url}
        aria-pressed={item.url === image.url} onClick={() => setSelected(i)}>{format === 'story' ? `第 ${i + 1} 幕` : i ? `第 ${i + 1} 张` : '首图'}</button>)}</div>}
      <a className="button" href={image.url} download={`小红书图文-${selected + 1}.png`}><Download size={15}/>下载当前图</a>
    </figcaption>
  </figure>
}
