import { Activity, ArrowDownToLine, ArrowRight, BookOpen, Braces, ChevronDown, ChevronRight, ChevronUp, CircleCheck, Clock3, Code2, GitBranch, Inbox, Layers2, Link2, ListFilter, Pause, Play, Plus, Search, ShieldCheck, Sparkles, StepBack, StepForward, Workflow as FlowIcon, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { profileFor } from '../shared/personas.ts'
import { SKILL_CATEGORIES, resolveSkillPresentation, type SkillCategoryId } from '../shared/skillIcons.ts'
import { catalogAnalysis } from '../shared/skillSummary.ts'
import { SkillIconView } from './SkillIconView.tsx'
import { Payload } from './NodeEvidence.tsx'
import { SkillWorkbench } from './SkillWorkbench.tsx'
import { Character } from './Character.tsx'
import { attemptOf, formatSpan, kinds, type Approval, type Data, type NodeKind, type Run, type RunEvent, type RunSummary, type SavedAgent, type Skill, type Workflow, type Workspace } from '../shared/workbench.ts'
import { Badge, DataView, Empty, Glyph } from './visual.tsx'
import { XhsImageDeck } from './XhsPlaybook.tsx'
import { GeneratedVisual } from './OperationProvenance.tsx'
import { projectTimestamp, workflowGroups } from './projects.ts'
import { WechatPreview } from './WechatPreview.tsx'
import { wechatLayout, wechatLayouts } from '../shared/wechatEditorial.ts'
import { WorkflowEmblem } from './WorkflowAppearance.tsx'

export function Sidebar({ flows, workflow, selectedRun, runs, selectRun, onSelect, onAdd, onAddPreset, onNew, onLink, onBuild, agents, skills }: {
  flows: Workflow[]; workflow: Workflow; selectedRun?: RunSummary; runs: RunSummary[]; selectRun: (id: string) => void;
  onSelect: (id: string) => void; onAdd?: (kind: NodeKind) => void; onAddPreset?: (preset: 'trend-gate' | 'gap-reader') => void; onNew: () => void; onLink?: () => void; onBuild: () => void;
  agents: SavedAgent[]; skills: Skill[];
}) {
  const [query, setQuery] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const normalized = query.trim().toLowerCase()
  const catalog: Array<{ kind: NodeKind; detail: string }> = [
    { kind: 'trigger', detail: '从输入开始' }, { kind: 'agent', detail: '调用模型与 Skill' },
    { kind: 'rule', detail: '按条件分流' }, { kind: 'join', detail: '收集多个输入' },
    { kind: 'approval', detail: '等待人工确认' }, { kind: 'output', detail: '保存结果' },
  ]
  return <aside className="sidebar" aria-label="工作流和节点库">
    <div className="sidebar-scroll">
      <div className="sidebar-section">
        <div className="sidebar-heading"><span>工作流目录</span><button className="icon-button" title="新建工作流" aria-label="新建工作流" onClick={onNew}><Plus size={16}/></button></div>
        <div className="flow-menu">{workflowGroups(flows).map(({ label, items }) => <details key={label} open={items.some(flow => flow.id === workflow.id) || label === '项目主流程' || label === '独立工作流'}>
          <summary className="workflow-group-title">{label} <small>{items.length}</small></summary>
          {items.map(flow => {
            const recent = runs.find(run => run.workflowId === flow.id)
            return <button key={flow.id} onClick={() => onSelect(flow.id)} className={flow.id === workflow.id ? 'flow-link is-current' : 'flow-link'}>
              <WorkflowEmblem id={flow.id} appearance={flow.appearance} size={16}/><span>{flow.name}</span>
              {recent && ['queued', 'running', 'approval', 'failed', 'interrupted'].includes(recent.status) ? <Badge status={recent.status}/> : flow.id === workflow.id && <ChevronRight size={14}/>}
            </button>
          })}
        </details>)}</div>
      </div>
      {onAdd && <div className="sidebar-section catalog-section">
        <div className="sidebar-heading"><span>节点库</span><button className="icon-button" title="连接节点" aria-label="连接节点" onClick={onLink}><Link2 size={16}/></button></div>
        <label className="search-field"><Search size={15}/><input placeholder="搜索节点或资产" aria-label="搜索节点或资产" value={query} onChange={event => setQuery(event.target.value)}/></label>
        <div className="catalog">{catalog.filter(item => `${kinds[item.kind]} ${item.detail}`.toLowerCase().includes(normalized)).map(item =>
          <button key={item.kind} className="catalog-row" draggable onDragStart={event => event.dataTransfer.setData('workbench/node', item.kind)} onClick={() => onAdd(item.kind)}>
            <Glyph kind={item.kind} size="small"/><span><strong>{kinds[item.kind]}</strong><small>{item.detail}</small></span><Plus size={14} className="catalog-plus"/>
          </button>)}
          {onAddPreset && (!normalized || '趋势闸门 trend gate last30days'.includes(normalized)) && (
            <button className="catalog-row" onClick={() => onAddPreset('trend-gate')}>
              <span className="glyph glyph--rule glyph--small"><ShieldCheck size={14}/></span>
              <span><strong>趋势闸门</strong><small>Last30Days 信号拦截</small></span>
              <Plus size={14} className="catalog-plus"/>
            </button>
          )}
          {onAddPreset && (!normalized || '缺口深读 gap reader agent-reach'.includes(normalized)) && (
            <button className="catalog-row" onClick={() => onAddPreset('gap-reader')}>
              <span className="glyph glyph--output glyph--small"><Search size={14}/></span>
              <span><strong>缺口深读</strong><small>Agent-Reach 一手语料</small></span>
              <Plus size={14} className="catalog-plus"/>
            </button>
          )}
          {normalized && agents.filter(agent => `${agent.name} ${agent.description}`.toLowerCase().includes(normalized)).map(agent => <div className="catalog-row" key={agent.id} draggable onDragStart={event => { event.dataTransfer.setData('workbench/node', 'agent'); event.dataTransfer.setData('workbench/agent', agent.id) }}><Glyph kind="agent" avatar={agent.config.avatar} size="small"/><span><strong>{agent.name}</strong><small>拖入画布</small></span></div>)}
          {normalized && skills.filter(skill => `${skill.name} ${skill.description}`.toLowerCase().includes(normalized)).map(skill => <div className="catalog-row" key={skill.id} draggable={skill.kind !== 'guide'} onDragStart={event => event.dataTransfer.setData('workbench/skill', skill.id)}><SkillIconView skill={skill} size="small"/><span><strong>{skill.name}</strong><small>{resolveSkillPresentation(skill).categoryLabel} · 拖到 Agent</small></span></div>)}
        </div>
      </div>}
      <div className="sidebar-section history-section">
        <button className="sidebar-heading history-button" onClick={() => setShowHistory(!showHistory)} aria-expanded={showHistory}><span><Clock3 size={14}/>运行历史</span>{showHistory ? <ChevronUp size={15}/> : <ChevronDown size={15}/>}</button>
        {showHistory && <div className="stack">{runs.some(run => run.workflowId === workflow.id) ? runs.filter(run => run.workflowId === workflow.id).map(run => <button className={`run-link ${selectedRun?.id === run.id ? 'is-current' : ''}`} key={run.id} onClick={() => selectRun(run.id)}><Badge status={run.status}/><small>{new Date(run.createdAt).toLocaleString('zh-CN', { hour12: false })}</small></button>) : <p className="muted">暂无运行。</p>}</div>}
      </div>
    </div>
    <div className="sidebar-bottom"><button className="builder-button" onClick={onBuild}><Sparkles size={17}/><span>用 AI 搭建</span><ArrowRight size={14}/></button></div>
  </aside>
}

export function Timeline({ run, events, cursor, onCursor, onNode }: {
  run?: Run; events: RunEvent[]; cursor: number | null; onCursor: (cursor: number | null) => void; onNode: (id: string) => void
}) {
  const [expanded, setExpanded] = useState(Boolean(run))
  useEffect(() => setExpanded(Boolean(run)), [run?.id])
  const [playing, setPlaying] = useState(false)
  const [allEvents, setAllEvents] = useState(false)
  useEffect(() => {
    if (!playing || cursor === null) return
    if (cursor >= events.length - 1) { setPlaying(false); return }
    const timer = setTimeout(() => onCursor(cursor + 1), 650)
    return () => clearTimeout(timer)
  }, [playing, cursor, events.length, onCursor])
  useEffect(() => setPlaying(false), [run?.id])
  const visible = cursor === null ? events : events.slice(0, cursor + 1)
  const focusedEvent = cursor === null ? undefined : events[cursor]
  const filtered = allEvents ? visible : visible.filter(event => event.kind === 'run' ? event.status !== 'approval' : event.kind === 'node' && event.status !== 'queued' && event.status !== 'running')
  const display = filtered.slice(-40).reverse()
  const calls = Object.values(run?.nodes ?? {}).flatMap(node => node.attempts.flatMap(attempt => attempt.usage))
  const total = calls.reduce((sum, usage) => sum + (usage.total ?? 0), 0)
  const known = calls.some(usage => usage.total !== null)
  const hasUnknown = calls.some(usage => usage.total === null) || Object.values(run?.nodes ?? {}).some(node => node.status === 'interrupted')

  return <section className={`timeline ${expanded ? '' : 'timeline--collapsed'}`} aria-label="运行时间线">
    <div className="timeline-heading">
      <button className="timeline-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><Activity size={17}/><strong>运行时间线</strong>{expanded ? <ChevronDown size={15}/> : <ChevronUp size={15}/>}</button>
      {run && <div className="timeline-meta"><span>{run.mode === 'sample' ? '样例运行' : '真实模型'}</span><Badge status={run.status}/>{cursor === null && (known || hasUnknown) && <span title={hasUnknown ? '部分请求用量未知' : '累计工作流用量'}>{known ? `${total.toLocaleString()} tokens${hasUnknown ? '（已知）' : ''}` : '用量未知'}</span>}</div>}
      {!!events.length && <div className="replay-buttons"><span className="timeline-filter"><button className="icon-button" title="切换全部事件" aria-label="切换全部事件" aria-pressed={allEvents} onClick={() => setAllEvents(!allEvents)}><ListFilter size={15}/></button></span>
        <button className="icon-button" title="上一步" aria-label="回放上一步" onClick={() => onCursor(Math.max(0, (cursor ?? events.length) - 1))}><StepBack size={15}/></button>
        <button className="icon-button" title={playing ? '暂停回放' : '回放'} aria-label={playing ? '暂停回放' : '播放历史'} onClick={() => { if (playing) { setPlaying(false); return } if (cursor === null || cursor >= events.length - 1) onCursor(0); setPlaying(true) }}>{playing ? <Pause size={15}/> : <Play size={14}/>}</button>
        <button className="icon-button" title="下一步" aria-label="回放下一步" onClick={() => onCursor(Math.min(events.length - 1, (cursor ?? -1) + 1))}><StepForward size={15}/></button>
        {cursor !== null && <button className="button button--small" onClick={() => { setPlaying(false); onCursor(null) }}>实时</button>}
      </div>}
    </div>
    {expanded && <div className="timeline-rows">{display.length ? display.map(event => {
      const node = run?.graph.nodes.find(step => step.id === event.nodeId)
      return <button key={event.id} className={`timeline-row ${focusedEvent?.id === event.id ? 'timeline-row--current' : ''}`} onClick={() => { if (event.nodeId) onNode(event.nodeId) }}>
        <span className="event-time">{new Date(event.at).toLocaleTimeString('zh-CN', { hour12: false })}</span>
        <span className="event-status">{event.status ? <Badge status={event.status}/> : <Activity size={13}/>}</span>
        <strong>{node?.name ?? '工作流'}</strong><span className="event-message">{event.message}</span>
        {event.nodeId && <ChevronRight className="timeline-arrow" size={14}/>}
      </button>
    }) : <div className="timeline-empty"><Clock3 size={17}/>打开运行视图即可查看执行过程。</div>}</div>}
  </section>
}

export function ApprovalCard({ approval, onDecision, previewAbove, project, disabled = false }: {
  approval: Approval
  onDecision: (approval: Approval, decision: 'approve' | 'reject', update?: Data) => Promise<void>
  previewAbove?: boolean
  project?: string
  disabled?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const instagram = approval.nodeId === 'ig-approve' && Array.isArray(approval.output.posts)
  const pilot = instagram && approval.output.pilot === true
  const [posts, setPosts] = useState<Data[]>(() => instagram ? approval.output.posts as Data[] : [])
  const plain = !instagram && typeof approval.output.text === 'string'
  const wechat = approval.nodeId === 'wechat-review'
  const [article, setArticle] = useState(() => ({ title: String(approval.output.title ?? ''), digest: String(approval.output.digest ?? ''), caption: String(approval.output.caption ?? ''), layout: wechatLayout(approval.output.layout), illustration: approval.output.illustration === true, useAiCover: approval.output.useAiCover !== false }))
  const articleTitles = [...new Set([String(approval.output.title ?? ''), ...(Array.isArray(approval.output.titles) ? approval.output.titles.map(String) : [])])].filter(Boolean)
  const [value, setValue] = useState(instagram ? String(approval.output.bio ?? '') : plain ? String(approval.output.text) : JSON.stringify(approval.output, null, 2))
  async function submit(decision: 'approve' | 'reject') {
    setBusy(true); setError('')
    try {
      let update: Data | undefined
      if (editing && decision === 'approve') {
        update = wechat ? article : instagram ? { ...approval.output, bio: value, posts } : plain ? { ...approval.output, text: value } : parseData(value)
        if (plain && !value.trim()) throw new Error('请输入审批后的内容。')
      }
      await onDecision(approval, decision, update)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '提交失败，请重试。') }
    finally { setBusy(false) }
  }
  return <article className="approval-card">
    <div className="approval-top"><Glyph kind="approval" size="large"/><Badge status="approval"/></div>
    <span className="muted approval-flow">{approval.workflowName}</span>
    <h2>{approval.nodeName}</h2>
    <div className="approval-facts">
      {project && project !== approval.workflowName && <div><span>所属项目</span><strong>{project}</strong></div>}
      <div><span>送审时间（北京时间）</span><time dateTime={new Date(approval.createdAt).toISOString()}>{projectTimestamp.format(approval.createdAt)}</time></div>
      {approval.target && <div><span>目标</span><strong>{approval.target}</strong></div>}
      {approval.publish ? <div><span>通过后</span><strong>按北京时间发布 {approval.publish.posts.length} 条{approval.publish.format === 'photo' ? '照片动态' : '文本动态'}</strong></div> :
        !!approval.next.length && <div><span>通过后</span><strong>{approval.next.join('、')}</strong></div>}
    </div>
    {approval.publish && <details className="data-details"><summary>查看各条内容的发布时间（北京时间）</summary><ul>
      {approval.publish.posts.map((post, index) => <li key={index}>{post.date} {editing ? String(posts[index]?.time ?? post.time) : post.time} · {editing ? String(posts[index]?.title ?? post.title) : post.title}</li>)}
    </ul></details>}
    <div className="approval-content"><h3>待确认内容</h3>
      {approval.nodeId === 'xhs-review' && typeof approval.output.message === 'string' && <blockquote className="op-bio">{approval.output.message}</blockquote>}
      {wechat ? <div className="wechat-review-edit">
        {articleTitles.length > 1 && <fieldset><legend>选择文章标题</legend>{articleTitles.map(title => <label key={title}><input type="radio" name={`wechat-title-${approval.runId}`} checked={article.title === title} onChange={() => { setArticle({ ...article, title }); setEditing(true) }}/>{title}</label>)}</fieldset>}
        {editing && <div className="form-stack">
        <label>标题<input maxLength={32} value={article.title} onChange={event => setArticle({ ...article, title: event.target.value })}/></label>
        <label>摘要<textarea maxLength={120} rows={2} value={article.digest} onChange={event => setArticle({ ...article, digest: event.target.value })}/></label>
        <label>正文<textarea maxLength={14000} rows={8} value={article.caption} onChange={event => setArticle({ ...article, caption: event.target.value })}/></label>
        <label>文章版式<select value={article.layout} onChange={event => setArticle({ ...article, layout: wechatLayout(event.target.value) })}>{Object.entries(wechatLayouts).map(([key, style]) => <option key={key} value={key}>{style.label}</option>)}</select></label>
        {typeof approval.output.coverArt === 'string' && <label className="wechat-illustration"><input type="checkbox" checked={article.useAiCover} onChange={event => setArticle({ ...article, useAiCover: event.target.checked })}/>使用 AI 封面</label>}
        <label className="wechat-illustration"><input type="checkbox" checked={article.illustration} onChange={event => setArticle({ ...article, illustration: event.target.checked })}/>{approval.output.inlineArt ? '插入 AI 正文配图' : '插入正文导航图'}</label>
        <p className="muted">空行分隔段落。用「## 」写小标题、「&gt; 」写重点。</p>
        </div>}
        {Array.isArray(approval.output.checks) && <details className="data-details" open><summary>事实与版式核对</summary><ul>{approval.output.checks.map((check, index) => <li key={index}>{String(check)}</li>)}</ul></details>}
        <WechatPreview article={{ ...approval.output, ...article }} sources={Array.isArray(approval.output.sourcesPreview) ? approval.output.sourcesPreview as Data[] : undefined}/>
      </div> : editing && instagram ? <div className="stack">
        {!pilot && <label>账号简介<textarea rows={2} value={value} onChange={event => setValue(event.target.value)}/></label>}
        {posts.map((post, index) => {
          const set = (key: string, entry: string) => setPosts(current => current.map((item, i) => i === index ? { ...item, [key]: entry } : item))
          return <details className="data-details" key={index} open={index === 0}><summary>第 {String(post.day)} 天 · {String(post.title)}</summary>
            <label>标题<input value={String(post.title)} onChange={event => set('title', event.target.value)}/></label>
            <label>正文<textarea rows={4} value={String(post.caption)} onChange={event => set('caption', event.target.value)}/></label>
            {typeof post.time === 'string' && <label>发布时间<input type="time" value={post.time} onChange={event => set('time', event.target.value)}/></label>}
            {typeof post.designBrief === 'string' && <label>视觉制作说明<textarea rows={2} value={post.designBrief} onChange={event => set('designBrief', event.target.value)}/></label>}
            <GeneratedVisual value={post.generatedVisual}/>
            {approval.publish?.format === 'photo' && <label>公开 JPEG 图片链接<input type="url" inputMode="url" value={String(post.imageUrl ?? '')} onChange={event => set('imageUrl', event.target.value)}/><small className="muted">Instagram 会从此地址读取实际发布的图片。请确认链接里的图片与审核稿一致。</small></label>}
          </details>
        })}
      </div> : editing ? <label><span className="sr-only">修改待审内容</span><textarea rows={plain ? 6 : 10} value={value} onChange={event => setValue(event.target.value)}/></label> :
        pilot ? <><div className="approval-facts"><strong>{String(posts[0]?.title ?? '')}</strong>
          {previewAbove ? <span>通过后保存这一版标题、正文和图卡供发布。</span> : <p className="artifact-text">{String(posts[0]?.caption ?? '')}</p>}</div>
          {!previewAbove && <XhsImageDeck value={posts[0]?.images} format={posts[0]?.editorialFormat}/>}</> :
        approval.nodeId === 'xhs-review' ? <p className="artifact-text">{String(approval.output.text ?? '')}</p> : instagram ? <>
          <Payload value={approval.output}/>{posts.some(post => post.generatedVisual) && <details className="data-details"><summary>预览稿件配图</summary>
            {posts.map((post, index) => <GeneratedVisual key={index} value={post.generatedVisual}/>)}</details>}
        </> : <DataView value={approval.output}/>}
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="approval-actions">
      <button className="button button--danger" disabled={busy || disabled} onClick={() => void submit('reject')}>拒绝</button>
      <button className="button" disabled={busy || disabled} onClick={() => {
        if (editing && wechat) setArticle({ title: String(approval.output.title ?? ''), digest: String(approval.output.digest ?? ''), caption: String(approval.output.caption ?? ''), layout: wechatLayout(approval.output.layout), illustration: approval.output.illustration === true, useAiCover: approval.output.useAiCover !== false })
        if (editing && instagram) { setValue(String(approval.output.bio ?? '')); setPosts(approval.output.posts as Data[]) }
        setEditing(!editing)
      }}>{editing ? '放弃修改' : '修改内容'}</button>
      <button className="button button--primary" disabled={busy || disabled || approval.publish?.format === 'photo' && (!editing || posts.some(post => !String(post.imageUrl ?? '').trim()))} onClick={() => void submit('approve')}><CircleCheck size={16}/>{approval.publish ? editing ? '确认修改并排期' : '确认并排期' : editing ? '修改后通过' : '通过'}</button>
    </div>
  </article>
}

export function MobileNavigation({ screen, pending, onScreen }: { screen: string; pending: number; onScreen: (screen: 'inbox' | 'runs' | 'flows' | 'crew') => void }) {
  const items = [{ id: 'inbox', label: '审核', icon: Inbox }, { id: 'crew', label: '协作台', icon: Sparkles }, { id: 'runs', label: '运行', icon: Activity }, { id: 'flows', label: '工作流', icon: Layers2 }] as const
  return <nav className="mobile-nav" aria-label="手机端主导航">{items.map(({ id, label, icon: Icon }) => <button className={screen === id ? 'is-current' : ''} aria-current={screen === id ? 'page' : undefined} key={id} onClick={() => onScreen(id)}><span><Icon size={20}/>{id === 'inbox' && pending > 0 && <b>{pending}</b>}</span>{label}</button>)}</nav>
}

export function Dialog({ title, detail, children, onClose, wide = false }: {
  title: string; detail?: string; children: ReactNode; onClose: () => void; wide?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <dialog ref={dialog} className={`dialog ${wide ? 'dialog--wide' : ''}`} onCancel={event => { event.preventDefault(); onClose() }} aria-labelledby="dialog-title">
    <div className="dialog-heading"><div><h2 id="dialog-title">{title}</h2>{detail && <p>{detail}</p>}</div><button className="icon-button" aria-label="关闭" onClick={onClose}><X size={19}/></button></div>
    <div className="dialog-content">{children}</div>
  </dialog>
}

export function parseData(value: string): Data {
  const parsed: unknown = JSON.parse(value)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('输入必须是一个 JSON 对象。')
  return parsed as Data
}

export function Library({ kind, agents, skills, workflowName, onAgent, onProfile, onSkill, onImport, onNewSkill, onConnectors, onRefreshSkills, connections }: {
  kind: 'agents' | 'skills'; agents: SavedAgent[]; skills: Skill[]; workflowName?: string; onAgent: (agent: SavedAgent) => void; onSkill: (skill: Skill) => void;
  connections: Workspace['connections']; onRefreshSkills: () => Promise<void>; onImport: () => void; onNewSkill: () => void; onConnectors: () => void; onProfile: (agent?: SavedAgent) => void
}) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<'all' | 'document' | 'guide' | SkillCategoryId>('all')
  const matches = (name: string, description: string) => `${name} ${description}`.toLowerCase().includes(query.trim().toLowerCase())
  const currentAgents = agents.filter(agent => matches(`${agent.name} ${agent.config.role} ${agent.config.profile?.name ?? ''}`, `${agent.description} ${agent.config.profile?.specialty ?? ''}`))
  const currentSkills = skills.filter(skill => {
    const presentation = resolveSkillPresentation(skill)
    const textHit = matches(skill.name, [skill.description, presentation.categoryLabel, skill.upstream?.repository, skill.upstream?.path].filter(Boolean).join(' '))
    if (!textHit) return false
    if (category === 'all') return true
    if (category === 'document') return (skill.kind ?? 'document') === 'document'
    if (category === 'guide') return skill.kind === 'guide'
    return presentation.category === category
  }).sort((a, b) => {
    const rank = (item: Skill) => item.id.startsWith('skill-') ? 0 : item.kind === 'guide' ? 2 : 1
    return rank(a) - rank(b)
  })
  return <section className="page-shell">
    <div className="page-heading"><div><h1>{kind === 'agents' ? 'Agent 市场' : 'Skill 市场'}</h1>
      <p>{kind === 'agents' ? '全栈专职运营角色库（热点猎手、多风格主笔、去 AI 视觉导演、排版与主编审校）。' : '按职能分类与专属图标管理 Skill，点开任意 Skill 可直接「显式调用验证」产出效果。'}</p></div>
      <div className="row-actions">{kind === 'agents' ? <button className="button" onClick={onConnectors}><Braces size={16}/>模型接入</button> : <button className="button" onClick={onNewSkill}><Plus size={16}/>创建 Skill</button>}
      <button className="button button--primary" onClick={kind === 'agents' ? () => onProfile() : onImport}>{kind === 'agents' ? <Plus size={16}/> : <ArrowDownToLine size={16}/>} {kind === 'agents' ? '新建 Agent' : '导入 Skill'}</button></div>
    </div>
    {kind === 'skills' && <SkillWorkbench connections={connections} skills={skills} onSaved={onRefreshSkills} onOpen={onSkill}/>}
    {kind === 'skills' && <h2 className="installed-skills-title">已安装的 Skill 与指南（{currentSkills.length}）</h2>}
    <div className="library-toolbar" style={{ flexWrap: 'wrap', gap: 10 }}><label className="search-field"><Search size={16}/><input aria-label="搜索资产" placeholder="搜索名称、风格或用途" value={query} onChange={event => setQuery(event.target.value)}/></label>{kind === 'skills' ? <div className="evidence-switch skill-filter" aria-label="按类别筛选" style={{ flexWrap: 'wrap' }}>
      {([
        ['all', '全部'],
        ['research', SKILL_CATEGORIES.research.label],
        ['writing', SKILL_CATEGORIES.writing.label],
        ['style', SKILL_CATEGORIES.style.label],
        ['visual', SKILL_CATEGORIES.visual.label],
        ['layout', SKILL_CATEGORIES.layout.label],
        ['operations', SKILL_CATEGORIES.operations.label],
        ['review', SKILL_CATEGORIES.review.label],
        ['guide', '工具指南'],
      ] as const).map(([value, label]) =>
        <button type="button" key={value} aria-pressed={category === value} onClick={() => setCategory(value)}>{label}</button>)}
    </div> : <span><ListFilter size={15}/> 共 {currentAgents.length} 位专职 Agent</span>}</div>
    {kind === 'agents' ? currentAgents.length ? <div className="asset-grid">{currentAgents.map(agent => <article key={agent.id} className="market-card" draggable onDragStart={event => { event.dataTransfer.setData('workbench/node', 'agent'); event.dataTransfer.setData('workbench/agent', agent.id) }}>
      <div className="crew-asset-ident"><Character flavor={agent.config.avatar} look={agent.config.look}/><div><h2>{profileFor(agent.config, agent.name).name}</h2><small>{agent.config.role || agent.name}</small></div></div>
      <p>{agent.description || profileFor(agent.config, agent.name).specialty}</p>
      <div className="crew-asset-skills">{agent.config.skills.slice(0, 3).map(skill => <span className="view-tag" key={skill.id}>{skill.name}</span>)}</div>
      <div className="market-footer crew-asset-footer"><button className="button button--small" onClick={() => onProfile(agent)}>配置与调试<ChevronRight size={14}/></button><button className="button button--small" disabled={!workflowName} onClick={() => onAgent(agent)}><Plus size={15}/>添加到画布</button></div>
    </article>)}</div> : <Empty title="没有匹配的 Agent" detail="你可以从画布把调好的 Agent 另存到这里。"/> :
      currentSkills.length ? <div className="asset-grid">{currentSkills.map(skill => {
        const presentation = resolveSkillPresentation(skill)
        return <article className="market-card" key={skill.id} draggable={skill.kind !== 'guide'} onDragStart={event => event.dataTransfer.setData('workbench/skill', skill.id)}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <SkillIconView skill={skill} size="large"/>
            <span className="view-tag" style={{ color: presentation.accentColor }}>{presentation.categoryLabel}</span>
          </div>
          <h2>{skill.name}</h2><p>{skill.analysis?.summary ?? catalogAnalysis(skill.name, skill.upstream?.repository, skill.upstream?.path)?.summary ??
            (/\p{Script=Han}/u.test(skill.description) ? skill.description : '查看功能和原始文档。')}</p>
          {skill.upstream && <p className="market-source">{skill.upstream.repository.split('/')[1]} · {skill.upstream.path.split('/').at(-2) ?? 'SKILL.md'}</p>}
          <div className="market-footer"><small>{skill.kind === 'guide' ? '工具指南' : '可执行 Skill'} · v{skill.version}</small><button className="button button--small" onClick={() => onSkill(skill)}><Code2 size={15}/>{skill.kind === 'guide' ? '查看指南' : '查看与验证'}</button></div>
        </article>
      })}</div> : <Empty title="没有匹配的 Skill" detail="可以导入 SKILL.md 或从公开 GitHub 仓库选择。"/>}
  </section>
}
