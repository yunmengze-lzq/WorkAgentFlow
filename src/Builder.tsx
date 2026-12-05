import { useRef, useState, type FormEvent } from 'react'
import { ArrowRight, BookOpen, Check, FileText, GitFork, MessageCircle, Radio, Sparkles } from 'lucide-react'
import type { BuilderPreview } from '../shared/builder.ts'
import type { Provider, Workflow } from '../shared/workbench.ts'
import { api } from './api.ts'
import { Dialog } from './WorkspaceViews.tsx'
import './builder.css'

type Message = { role: 'user' | 'assistant'; content: string }
const roleIcons = { '监听员': Radio, '运营员': FileText, '回复员': MessageCircle, '执行流程': GitFork }

export function Builder({ onClose, onOpen, onWatch, onAccountPlan, connections, operations }: {
  onClose: () => void; onOpen: (value: Workflow) => Promise<void>; connections: Record<Provider, boolean>
  onWatch: (topic?: string) => void
  onAccountPlan: () => void
  operations?: boolean
}) {
  const [input, setInput] = useState('')
  const [provider, setProvider] = useState<'deepseek' | 'openai'>(connections.deepseek || !connections.openai ? 'deepseek' : 'openai')
  const [model, setModel] = useState('')
  const [chat, setChat] = useState<Message[]>([])
  const [proposal, setProposal] = useState<BuilderPreview>()
  const [saved, setSaved] = useState<Workflow[]>()
  const [busy, setBusy] = useState<'planning' | 'saving' | 'opening'>()
  const [error, setError] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)
  const result = useRef<HTMLElement>(null)
  async function submit(event: FormEvent) {
    event.preventDefault()
    const next = [...chat.slice(-16), { role: 'user' as const, content: input.trim() }]
    setBusy('planning'); setError('')
    try {
      const plan = await api<BuilderPreview>('/builder', 'POST', { mode: 'live', provider, model, messages: next, previousId: proposal?.id, scope: operations ? 'operations' : 'auto' })
      setSaved(undefined); setProposal(plan); setChat([...next, { role: 'assistant', content: plan.questions.length ? '有几个决定需要先和你确认。' : plan.understanding }]); setInput('')
      requestAnimationFrame(() => result.current?.focus())
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法生成方案。') }
    finally { setBusy(undefined) }
  }
  async function apply() {
    if (!proposal) return
    setBusy('saving'); setError('')
    try { setSaved(await api<Workflow[]>('/builder/' + proposal.id + '/apply', 'POST')) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '保存草稿失败。') }
    finally { setBusy(undefined) }
  }
  async function open(flow: Workflow) {
    setBusy('opening'); setError('')
    try { await onOpen(flow) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '无法打开草稿。') }
    finally { setBusy(undefined) }
  }
  async function applyToAccount() {
    if (!proposal) return
    setBusy('saving'); setError('')
    try { await api('/builder/' + proposal.id + '/xiaohongshu', 'POST'); onAccountPlan() }
    catch (cause) { setError(cause instanceof Error ? cause.message : '应用运营方案失败。') }
    finally { setBusy(undefined) }
  }
  return <Dialog title="AI 搭建" detail="先说目标，和助手确认设计，再保存可试跑的工作流。" onClose={onClose} wide>
    <div className="builder-studio">
      {!!chat.length && <details className="data-details"><summary>查看搭建对话</summary>
        <ol className="builder-chat">{chat.map((message, index) => <li key={index} className={`chat--${message.role}`}><strong>{message.role === 'user' ? '你' : '搭建助手'}</strong>{message.content}</li>)}</ol>
      </details>}
      <form className="builder-composer stack form-stack" onSubmit={submit}>
        <label>{proposal ? '回答问题或补充调整' : '你想让工作台替你做什么？'}<textarea ref={editor} rows={proposal ? 3 : 5} maxLength={5000} required value={input}
          onChange={event => setInput(event.target.value)} placeholder={proposal ? '例如：先接小红书，暂停自动发布，来信先拟答。' : '说说平时要处理的事、什么时候开始、什么结果算完成。'}/></label>
        <div className="builder-compose-actions">
          <button type="submit" className="button button--primary" disabled={!!busy || !input.trim()}><Sparkles size={16}/>{busy === 'planning' ? '正在整理方案…' : proposal ? '更新方案' : '生成搭建方案'}</button>
        </div>
        {busy === 'planning' && <p className="muted" role="status">正在理解目标、核对已安装的 Skill 和接入条件。</p>}
        <details className="data-details"><summary>模型 · {provider === 'deepseek' ? 'DeepSeek' : 'OpenAI'}</summary>
          <div className="form-row"><label>模型供应商<select value={provider} onChange={event => setProvider(event.target.value as typeof provider)}><option value="deepseek">DeepSeek</option><option value="openai">OpenAI</option></select></label>
            <label>模型 ID（选填）<input value={model} onChange={event => setModel(event.target.value)}/></label></div>
        </details>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      {proposal && <section className="builder-review" tabIndex={-1} ref={result} aria-label="搭建方案">
        <div className="builder-review-heading"><small>{proposal.questions.length ? '等待你确认' : saved ? '草稿已保存' : '待审草稿'}</small><h3>{proposal.name}</h3><p>{proposal.understanding}</p></div>
        {!!proposal.questions.length && <section className="builder-questions">
          <h4>还有什么需要确认</h4><ol>{proposal.questions.map((question, index) => <li key={index}>{question}</li>)}</ol>
          <button className="button button--small" onClick={() => { editor.current?.scrollIntoView({ block: 'nearest' }); editor.current?.focus() }}>回到对话继续回答<ArrowRight size={14}/></button>
        </section>}
        <div className="builder-lanes">{proposal.lanes.map(lane => {
          const Icon = roleIcons[lane.role]
          return <div className="builder-lane" key={lane.role}><span className="record-icon"><Icon size={17}/></span>
            <div><h4>{lane.role}</h4><p>{lane.trigger}</p><p>{lane.outcome}</p></div><span className="builder-state">{lane.status}</span></div>
        })}</div>
        {!!proposal.workflows.length && <section className="builder-workflows">
          <h4>工作流与 Skill</h4>
          {proposal.workflows.map((flow, index) => <details className="builder-flow" key={index} open={proposal.workflows.length === 1}>
            <summary><GitFork size={16}/><span>{flow.name}</span><small>{flow.nodes.length} 个步骤</small></summary>
            <p>{flow.description}</p>
            <ol>{flow.nodes.map(step => <li key={step.id}><strong>{step.name}</strong><p>{step.description}</p>
              {!!step.skills.length && <ul>{step.skills.map(skill => <li key={skill.name}><BookOpen size={14}/><span><b>{skill.name} · v{skill.version}</b><small>{skill.purpose}</small></span></li>)}</ul>}</li>)}</ol>
          </details>)}
        </section>}
        {!!proposal.gaps.length && <section className="builder-gaps"><h4>启用前要补齐</h4><ul>{proposal.gaps.map((gap, index) => <li key={index}>{gap}</li>)}</ul></section>}
        {(!!proposal.assumptions.length || !!proposal.guides.length || !!proposal.usage.length) && <details className="data-details">
          <summary>设计约定、参考指南与本次用量</summary>
          <ul>{proposal.assumptions.map((assumption, index) => <li key={index}>{assumption}</li>)}
            {proposal.guides.map((guide, index) => <li key={index}><strong>{guide.name}</strong> · {guide.note}</li>)}</ul>
          {!!proposal.usage.length && <small>本次搭建 {proposal.usage.some(call => call.total === null) ? '部分用量未知' : proposal.usage.reduce((sum, call) => sum + (call.total ?? 0), 0) + ' Token'}</small>}
        </details>}
        {saved ? <div className="builder-save"><p role="status"><Check size={16}/> 已保存 {saved.length} 条草稿。可分别打开修改和试跑。</p>
          {saved.map(flow => <button className="button" key={flow.id} disabled={!!busy} onClick={() => void open(flow)}>{flow.name}<ArrowRight size={15}/></button>)}</div> :
          !proposal.questions.length && !!proposal.workflows.length && <div className="builder-save">
            <p>保存草稿后，可以自行修改、试跑和安排启用。</p>
            {proposal.platform === 'xiaohongshu' && proposal.lanes.some(lane => lane.role === '运营员') && <button className="button" disabled={!!busy || !!input.trim()} onClick={() => void applyToAccount()}>应用到小红书运营<ArrowRight size={15}/></button>}
            <button className="button button--primary" disabled={!!busy || !!input.trim()} onClick={() => void apply()}>
              {busy === 'saving' ? '正在保存…' : proposal.workflows.length === 1 ? '保存工作流草稿' : `保存 ${proposal.workflows.length} 条工作流草稿`}<ArrowRight size={15}/>
            </button>
          </div>}
        {proposal.watchAvailable && !proposal.questions.length && (saved || !proposal.workflows.length) && <div className="builder-save">
          <button className="button" onClick={() => onWatch(proposal.topic)}><Radio size={15}/>配置公开选题监听</button>
        </div>}
      </section>}
    </div>
  </Dialog>
}
