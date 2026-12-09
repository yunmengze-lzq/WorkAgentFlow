import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Activity, ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, ChevronRight, ClipboardCheck, Clock3, Copy, LockKeyhole, FileText, FolderOpen, GitFork, ListChecks, Plus, Send, UsersRound } from 'lucide-react'
import { isXhsOperation, xhsOperationId } from '../shared/xiaohongshu.ts'
import { CONTENT_STYLE_LIST, type ContentStyleId } from '../shared/contentStyles.ts'
import { captainProfile, profileFor } from '../shared/personas.ts'
import { attemptOf, phases, type Approval, type CrewPlan, type Data, type Graph, type RunDetail, type RunSummary, type SavedAgent, type Skill, type Workspace } from '../shared/workbench.ts'
import { CrewStage } from './CrewStage.tsx'
import { runCalls, sumUsage } from '../shared/observability.ts'
import { usageLabel } from './RunEvidence.tsx'
import { api } from './api.ts'
import { WorkflowEmblem } from './WorkflowAppearance.tsx'
import { ProjectTasks, useXhsProject } from './ProjectTasks.tsx'
import { ProjectDiscussion } from './ProjectDiscussion.tsx'
import { EditorialCalendar } from './EditorialCalendar.tsx'
import { OperationCopy, OperationSettings } from './OperationSettings.tsx'
import { XhsOwnPost } from './XhsOwnPost.tsx'
import { WechatArticle, WechatSettings, WechatStart } from './WechatProject.tsx'
import { isWechatOperation } from '../shared/wechat.ts'
import type { NoteFilter, ProjectNote, ProjectView } from '../shared/projectNotes.ts'
import { adHocProject, projectForRun, projectForWorkflow, projectName, projectTimestamp } from './projects.ts'
import { OperationReport } from './OperationReport.tsx'
import { OperationRun, type OperationView } from './OperationRun.tsx'
import { Character } from './Character.tsx'
import { ApprovalCard } from './WorkspaceViews.tsx'
import { Badge, DataView, Empty } from './visual.tsx'
import './crew.css'

const defaultMembers = ['digest', 'copy', 'quality-reviewer']
type RoomTab = 'activity' | 'artifacts'

export function Crew({ projectId, workspace, detail, currentRun, onRun, onHistory, onProfile, onSkill, onDecide, onRetry, onSaveWorkflow, onWorkflow, onRunReport, onStartFixed, onSchedule, onAssets, onCopy, onModels, onPlatforms, onBuilder, onProjects, onReview, onAppearance, projectView: projectTab, onProjectView: setProjectView, noteFilter, onNoteFilter, platformRevision }: {
  projectId: string; workspace: Workspace; detail?: RunDetail; currentRun?: RunSummary;
  onRun: (value: RunDetail) => void; onHistory: (id?: string) => void; onProfile: (agent?: SavedAgent) => void; onSkill: (skill: Skill) => void;
  onDecide: (approval: Approval, decision: 'approve' | 'reject', output?: Data) => Promise<void>; onRetry: (nodeId: string) => void;
  onSaveWorkflow: (runId: string) => Promise<void>; onWorkflow: (id: string, node?: string) => void; onRunReport: () => void;
  onStartFixed: (id: string) => void; onSchedule: (id: string) => void; onAssets: (id?: string) => void;
  onCopy: (flow: import('../shared/workbench.ts').Workflow) => Promise<void>; onBuilder: () => void; onModels: () => void;
  onPlatforms: () => void;
  onAppearance: (id: string) => void;
  onProjects: () => void; onReview: (project: string, item?: Approval) => void;
  projectView: ProjectView; onProjectView: (value: ProjectView) => void;
  noteFilter: NoteFilter; onNoteFilter: (filter: NoteFilter) => void;
  platformRevision: number;
}) {
  const [members, setMembers] = useState<string[]>(() =>
    workspace.agents.some(a => a.id === 'agent-trend-hunter')
      ? ['agent-trend-hunter', 'agent-knowledge-writer', 'agent-chief-editor']
      : defaultMembers,
  )
  const [brief, setBrief] = useState('')
  const [contentStyle, setContentStyle] = useState<ContentStyleId | ''>('')
  const [enableTrendGate, setEnableTrendGate] = useState(true)
  const [targetPlatform, setTargetPlatform] = useState<string>('xiaohongshu')
  const [provider, setProvider] = useState<'deepseek' | 'openai'>(workspace.connections.deepseek || !workspace.connections.openai ? 'deepseek' : 'openai')
  const [plan, setPlan] = useState<CrewPlan>()
  const [profileId, setProfileId] = useState<string>('digest')
  const [tab, setTab] = useState<RoomTab>('activity')
  const [operationSettings, setOperationSettings] = useState<'profile' | 'interaction'>()
  const [wechatRevision, setWechatRevision] = useState(0)
  const [copyProject, setCopyProject] = useState(false)
  const [rosterOpen, setRosterOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const [showCompose, setShowCompose] = useState(projectId === adHocProject)
  const [savingWorkflow, setSavingWorkflow] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selectedEvent, setSelectedEvent] = useState<number>()
  const [operationView, setOperationView] = useState<{ runId: string; view: OperationView }>()
  const compose = useRef<HTMLFormElement>(null)
  const profilePanel = useRef<HTMLDivElement>(null)
  const teamPanel = useRef<HTMLElement>(null)
  const approvalPanel = useRef<HTMLElement>(null)
  const logPanel = useRef<HTMLElement>(null)
  function showArtifact(id?: number) {
    setSelectedEvent(id); setTab('artifacts')
    logPanel.current?.scrollIntoView({ block: 'nearest' })
    logPanel.current?.focus({ preventScroll: true })
  }
  function showProfile(id: string) {
    setProfileId(id)
    if (matchMedia('(max-width: 900px)').matches) requestAnimationFrame(() => {
      profilePanel.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
      profilePanel.current?.focus({ preventScroll: true })
    })
  }
  const agentsById = useMemo(() => new Map(workspace.agents.map(agent => [agent.id, agent])), [workspace.agents])
  const run = detail?.run
  const hasRun = Boolean(run || currentRun)
  const account = isXhsOperation(projectId)
  const wechat = isWechatOperation(projectId)
  const editorial = account || wechat
  const [planNotes, setPlanNotes] = useState<ProjectNote[]>([])
  const [planError, setPlanError] = useState('')
  useEffect(() => {
    if (hasRun || !editorial || projectTab !== 'notes') return
    let active = true
    void api<ProjectNote[]>(`/projects/${encodeURIComponent(projectId)}/notes`)
      .then(notes => { if (active) { setPlanNotes(notes); setPlanError('') } },
        () => { if (active) setPlanError('暂时无法读取稿件状态。你仍可查看排期。') })
    return () => { active = false }
  }, [editorial, hasRun, projectId, projectTab, workspace.runs])
  const initialOperationView = projectTab === 'comments' ? 'comments' : 'article'
  const deliveryView = operationView && operationView.runId === run?.id ? operationView.view : initialOperationView
  const fixed = projectId !== adHocProject
  const xhs = useXhsProject(account ? projectId : undefined, workspace.runs)
  const activeWorkflowId = run?.workflowId ?? projectId
  const flow = workspace.flows.find(item => item.id === projectId)
  const fixedGraph: Graph | undefined = fixed ? run?.graph ?? flow?.graph : undefined
  const researchId = run && attemptOf(run.nodes['ig-start'])?.output?.researchAssetId
  const note = xhs.status?.runs.find(item => item.id === run?.id)
  const wechatTitle = run && wechat ? (attemptOf(run.nodes['wechat-review'])?.output ?? attemptOf(run.nodes['wechat-review'])?.input)?.title : undefined
  const title = projectName(projectId, workspace, run?.name ?? '项目')
  const parentRunId = typeof run?.input.parentRunId === 'string' ? run.input.parentRunId : currentRun?.parentRunId
  const noteReview = account && !!run && !run.isolatedNode && (Boolean(run.uploadedArticle) || run.graph.nodes.some(step => step.sampleTask === 'ig-evidence'))
  const stageAgents = fixedGraph ? fixedGraph.nodes.flatMap(step => step.agent ?
    [{ id: step.id, name: step.name, description: step.description, config: step.agent }] : []) :
    run ? [...new Set(run.graph.nodes.flatMap(step => step.agentId ? [step.agentId] : []))].flatMap(id => {
      const step = run.graph.nodes.find(node => node.agentId === id && node.agent)
      const saved = agentsById.get(id)
      return step?.agent ? [{ id, config: step.agent, name: saved?.name ?? step.name, description: saved?.description ?? step.description }] : []
    }) : (plan?.members ?? members.flatMap(id => { const agent = agentsById.get(id); return agent ? [agent] : [] }))
  const profile = stageAgents.find(agent => agent.id === profileId) ?? stageAgents[0]
  const researchAgent = fixed && profile?.id === 'ig-research'
  const history = workspace.runs.filter(item => !item.isolatedNode && !item.parentRunId && projectForRun(item, workspace.flows) === projectId)
  const pendingCount = workspace.approvals.filter(item => (workspace.runs.find(candidate => candidate.id === item.runId)?.crew ? adHocProject : item.operationProjectId ?? projectForWorkflow(item.workflowId, workspace.flows)) === projectId).length
  const approvals = run ? workspace.approvals.filter(item => item.runId === run.id) : []
  const outputs = run?.graph.nodes.flatMap(step => {
    if (!step.agent && !['output', 'trigger'].includes(step.kind)) return []
    const attempt = attemptOf(run.nodes[step.id])
    return attempt?.output ? [{ step, result: attempt.output, at: attempt.endedAt ?? 0 }] : []
  }).sort((left, right) => right.at - left.at) ?? []
  const events = run ? detail?.events ?? [] : []
  const featuredEvent = events.find(event => event.id === selectedEvent)
  const eventSource = featuredEvent?.edgeId ? run?.graph.edges.find(edge => edge.id === featuredEvent.edgeId)?.from : featuredEvent?.nodeId
  const selectedOutput = featuredEvent?.output ?? (eventSource && run ? attemptOf(featuredEvent?.node ?? run.nodes[eventSource])?.output : undefined)
  const retryable = run?.status !== 'rejected' ? run?.graph.nodes.filter(node => ['failed', 'interrupted'].includes(run.nodes[node.id]?.status)) ?? [] : []

  const resetPlan = () => { setPlan(undefined); setError('') }
  function pickMember(id: string) {
    setMembers(current => current.includes(id) ? current.filter(value => value !== id) : current.length < 6 ? [...current, id] : current)
    resetPlan()
  }
  async function arrange(event: FormEvent) {
    event.preventDefault(); setLoading(true); setError(''); setPlan(undefined)
    try {
      const value = await api<CrewPlan>('/crew/plan', 'POST', {
        brief,
        mode: 'live',
        provider,
        agentIds: members,
        ...(contentStyle && { contentStyle }),
        enableTrendGate,
        ...(targetPlatform && { targetPlatform }),
      })
      setPlan(value); setProfileId(value.assignments[0]?.agentId ?? members[0])
    } catch (cause) { setError(cause instanceof Error ? cause.message : '队长无法生成分工。') }
    finally { setLoading(false) }
  }
  async function start() {
    if (plan) await launch(plan)
  }
  async function launch(value: CrewPlan) {
    setStarting(true); setError('')
    try {
      const result = await api<RunDetail>('/crew/run', 'POST', { planId: value.id })
      onRun(result); setPlan(undefined); setTab('activity'); window.scrollTo({ top: 0, behavior: 'instant' })
    } catch (cause) { setError(cause instanceof Error ? cause.message : '暂时无法启动。') }
    finally { setStarting(false) }
  }
  function openComposer() {
    onHistory(undefined); setPlan(undefined); setTab('activity'); setSelectedEvent(undefined); setShowCompose(true)
    requestAnimationFrame(() => {
      compose.current?.scrollIntoView({ block: 'nearest' })
      compose.current?.querySelector('textarea')?.focus({ preventScroll: true })
    })
  }
  const stage = <section ref={teamPanel} aria-label="团队状态">
        <CrewStage key={run?.id ?? projectId} detail={run ? detail : undefined} graph={fixedGraph} agents={stageAgents}
          captainActivity={loading ? '正在拆分任务' : plan ? '分工待确认' : run ? '已派工，跟进交付' : '接收目标并安排分工'}
          onProfile={showProfile} onInspect={setProfileId} onSkill={onSkill} onEdit={agent => fixed ? onWorkflow(activeWorkflowId, agent.id) : onProfile(agentsById.get(agent.id) ?? agent)}
          onAssets={researchAgent || typeof researchId === 'string' ? () => onAssets(typeof researchId === 'string' ? researchId : undefined) : undefined} onArtifact={showArtifact}
          onApproval={() => { approvalPanel.current?.scrollIntoView({ block: 'nearest' }); approvalPanel.current?.focus({ preventScroll: true }) }}/>
      </section>
  const hasSidebar = Boolean(run)
  function viewTask(id: string, publication = false) {
    resetPlan(); setTab('activity'); setSelectedEvent(undefined)
    setOperationView(publication ? { runId: id, view: 'publication' } : undefined)
    onHistory(id)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  const comments = (parentId?: string) => <ProjectDiscussion key={parentId ?? projectId} projectId={projectId} parentId={parentId} onOpen={viewTask}
    onApprove={id => onReview(projectId, workspace.approvals.find(item => item.runId === id))}
    onModels={onModels} onSettings={() => setOperationSettings('interaction')}/>
  return <main className={`crew-shell project-room ${hasSidebar ? 'project-room--task' : ''}`}>
    <header className="project-room-head">
      <div className="project-room-title">
        <nav aria-label="项目路径"><button className="back-link" onClick={onProjects}><ArrowLeft size={15}/>协作台</button>
          {hasRun && <><ChevronRight size={13}/><button className="back-link" onClick={() => { onHistory(undefined); setShowCompose(!fixed) }}>{editorial ? projectTab === 'comments' ? '返回评论收件箱' : projectTab === 'library' ? '返回稿件库' : '返回创作计划' : title}</button></>}
        </nav>
        <div className="project-room-heading">{flow && !hasRun ? <button className="appearance-trigger" title="编辑图标与颜色" aria-label="编辑图标与颜色" onClick={() => onAppearance(flow.id)}>
          <WorkflowEmblem id={projectId} appearance={flow.appearance}/></button> : <WorkflowEmblem id={projectId} appearance={flow?.appearance}/>}
          <div><h1>{note?.name ?? (typeof wechatTitle === 'string' ? wechatTitle : run?.name) ?? currentRun?.name ?? title}</h1>
            {run ? <p>{run.mode === 'sample' ? '样例运行' : '真实运行'} · <time dateTime={new Date(run.createdAt).toISOString()}>{projectTimestamp.format(run.createdAt)}</time></p> :
              !hasRun && <p>{account ? ['小红书', xhs.status?.browserAccount ?? (projectId === xhsOperationId ? '原项目登录' : '待绑定账号'), xhs.status?.profile.topic].filter(Boolean).join(' · ') : fixed ? flow?.description : '描述交付目标，由队长安排成员和交接。'}</p>}
          </div>
        </div>
      </div>
      <div className="project-room-actions">
        <button className="button" onClick={() => onReview(projectId)}><ClipboardCheck size={16}/>项目审核{pendingCount ? ` · ${pendingCount}` : ''}</button>
        {editorial && !hasRun && <button className="button" disabled={account && !xhs.status} onClick={() => setOperationSettings('profile')}><BookOpen size={15}/>运营设置</button>}
        {editorial && !hasRun && <button className="button button--quiet" disabled={account && !xhs.status} onClick={() => setCopyProject(true)}><Copy size={15}/>复制项目</button>}
        {flow && !hasRun && <button className="button button--quiet" onClick={() => onAppearance(flow.id)}>编辑外观</button>}
        {fixed && !hasRun && <button className="button button--quiet" onClick={() => onWorkflow(projectId)}><GitFork size={15}/>编辑项目流程<ArrowUpRight size={14}/></button>}
      </div>
    </header>
    {operationSettings && xhs.status && <OperationSettings key={operationSettings} id={projectId} status={xhs.status} initial={operationSettings}
      onClose={() => { setOperationSettings(undefined); xhs.retry() }} onUpdate={xhs.setStatus}/>}
    {operationSettings && wechat && <WechatSettings id={projectId} onPlatforms={onPlatforms}
      onClose={() => { setOperationSettings(undefined); setWechatRevision(value => value + 1) }}/>}
    {copyProject && editorial && <OperationCopy id={projectId} name={title} topic={xhs.status?.profile.topic ?? ''} onClose={() => setCopyProject(false)} onCopy={onCopy}/>}
    <div className="crew-main">
      {detail?.trashedAt && <section className="project-run-toolbar" aria-label="内容回收状态">
        <p>这条内容在回收站。恢复后可继续审核或发布。</p>
        <button className="button" onClick={() => onHistory(undefined)}>返回回收站<ArrowRight size={15}/></button>
      </section>}
      {!hasRun && editorial && <nav className="record-tabs project-view-tabs" aria-label="项目运营">
        <button aria-pressed={projectTab === 'notes'} onClick={() => setProjectView('notes')}><FileText size={16}/>创作计划</button>
        <button aria-pressed={projectTab === 'library'} onClick={() => setProjectView('library')}><FolderOpen size={16}/>稿件库</button>
        <button aria-pressed={projectTab === 'comments'} onClick={() => setProjectView('comments')}><Activity size={16}/>评论收件箱</button>
      </nav>}
      {!hasRun && account && projectTab === 'comments' && comments()}
      {!hasRun && wechat && projectTab === 'comments' && <ProjectTasks key="published-articles" id={projectId} runs={history} xhs={xhs} onOpen={viewTask}
        onStart={() => onStartFixed(projectId)} filter="published" onFilter={onNoteFilter} revision={workspace.runs} forComments/>}
      {!hasRun && editorial && projectTab === 'library' && <>
        <ProjectTasks id={projectId} runs={history} xhs={xhs} onOpen={viewTask} onStart={() => onStartFixed(projectId)}
          filter={noteFilter} onFilter={onNoteFilter} revision={workspace.runs}/>
        {account && <XhsOwnPost projectId={projectId} onRun={onRun}/>}
      </>}
      {!hasRun && fixed && (!editorial || projectTab === 'notes') && <>
        {account && xhs.status && <EditorialCalendar id={projectId} topic={xhs.status.profile.topic} items={xhs.status.calendar}
          notes={planNotes} canDraft={xhs.status.canDraft} automatic={!!xhs.status.schedule?.enabled} onOpen={viewTask} onRun={onRun} onChange={xhs.retry} onModels={onModels}/>}
        {wechat && <WechatStart key={projectId} id={projectId} notes={planNotes} onOpen={viewTask} onRun={onRun} onPlatforms={() => setOperationSettings('profile')} onModels={onModels} connections={workspace.connections} platformRevision={platformRevision + wechatRevision}/>}
        {!editorial && <ProjectTasks id={projectId} runs={history} xhs={xhs} onOpen={viewTask} onStart={() => onStartFixed(projectId)}
          filter={noteFilter} onFilter={onNoteFilter} revision={workspace.runs}/>}
        {editorial && planError && <p className="form-error" role="alert">{planError}</p>}
        {account && !xhs.status && xhs.error && <p className="form-error" role="alert">{xhs.error} <button className="button button--small" onClick={xhs.retry}>重试读取</button></p>}
        <details className="project-member-fold"><summary><UsersRound size={16}/>项目成员与分工</summary>{stage}</details>
        <div className="project-secondary">
          {account && <>{projectId === xhsOperationId && <button className="button button--quiet" onClick={onBuilder}>AI 搭建运营方案<ArrowUpRight size={14}/></button>}
            <button className="button button--quiet" onClick={() => onAssets()}><FolderOpen size={15}/>项目资料</button></>}
          {!account && !isWechatOperation(projectId) && <button className="button button--quiet" onClick={() => onSchedule(projectId)}><Clock3 size={15}/>定时运行</button>}
        </div>
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {run && <>
        <section className="project-run-toolbar" aria-label="本次任务" ref={approvalPanel} tabIndex={-1}>
          <div><Badge status={run.status}>{note?.status === 'success' ? note.published ? '已登记发布' : '待发布' : undefined}</Badge>
            {run.crew?.brief && <p>{run.crew.brief}</p>}{note?.active.length ? <p>{note.active.join('、')}</p> : null}
          </div>
          <div className="row-actions">
            {parentRunId && <button className="button" onClick={() => viewTask(parentRunId)}><ArrowLeft size={15}/>返回原笔记</button>}
            {!!approvals.length && !isWechatOperation(projectId) && <button className="button button--primary" onClick={() => onReview(projectId)}>审核本项目<ArrowRight size={15}/></button>}
            {!fixed && run.status === 'success' && <button className="button" disabled={savingWorkflow} onClick={() => {
              setSavingWorkflow(true); setError('')
              void onSaveWorkflow(run.id).catch(cause => setError(cause.message)).finally(() => setSavingWorkflow(false))
            }}><GitFork size={15}/>保存为工作流</button>}
            <button className="button" onClick={onRunReport}>运行详情<ArrowUpRight size={14}/></button>
          </div>
        </section>
        {isWechatOperation(projectId) && <WechatArticle key={run.id} run={run} events={events} onPlatforms={onPlatforms} platformRevision={platformRevision}
          pending={approvals.find(item => item.nodeId === 'wechat-review')} onDecide={onDecide} initialView={deliveryView}/>}
        {noteReview && <OperationRun key={run.id} view={deliveryView} onChange={view => setOperationView({ runId: run.id, view })}>
          {deliveryView === 'comments' && note?.verification === 'matched' ? comments(run.id) :
            <OperationReport key={deliveryView} run={run} events={events} onResearch={onAssets} onSkill={onSkill} onOpenRun={viewTask} controls={null}
              view={deliveryView} separateDiscussion={note?.verification === 'matched'}
              approvalControls={approvals.map(item => <ApprovalCard key={item.nodeId} approval={item} onDecision={onDecide} previewAbove/>)}/>}
        </OperationRun>}
        {stage}
      </>}

      {!hasRun && !fixed ? <>
        <form ref={compose} className="crew-compose" onSubmit={arrange} hidden={!showCompose}>
          <div className="crew-compose-title"><Character flavor="captain" size="small"/><div><strong>把任务交给{captainProfile.name}</strong><small>先看分工，再确认开工。</small></div></div>
          <label><span className="sr-only">任务目标</span><textarea placeholder="描述想交付的东西、用途和要求（例如：围绕近期打工人 AI 周报热点，写一篇带抽象玩梗风格的笔记与封面方案）…" rows={3} value={brief} onChange={event => { setBrief(event.target.value); resetPlan() }} maxLength={6000} required/></label>
          <div className="row-actions" style={{ flexWrap: 'wrap', gap: 12, margin: '4px 0' }}>
            <label className="inline-field">
              内容风格
              <select value={contentStyle} onChange={e => {
                const nextStyle = e.target.value as ContentStyleId | ''
                setContentStyle(nextStyle)
                if (nextStyle === 'meme_abstract' || nextStyle === 'entertainment') {
                  if (workspace.agents.some(a => a.id === 'agent-meme-entertainer') && !members.includes('agent-meme-entertainer')) {
                    setMembers(['agent-trend-hunter', 'agent-meme-entertainer', 'agent-chief-editor'].filter(id => workspace.agents.some(a => a.id === id)))
                  }
                } else if (nextStyle === 'deep_dive') {
                  if (workspace.agents.some(a => a.id === 'agent-deep-analyst') && !members.includes('agent-deep-analyst')) {
                    setMembers(['agent-trend-hunter', 'agent-deep-analyst', 'agent-chief-editor'].filter(id => workspace.agents.some(a => a.id === id)))
                  }
                }
                resetPlan()
              }}>
                <option value="">自动识别风格</option>
                {CONTENT_STYLE_LIST.map(st => <option key={st.id} value={st.id}>{st.label}</option>)}
              </select>
            </label>
            <label className="inline-field">
              目标平台
              <select value={targetPlatform} onChange={e => { setTargetPlatform(e.target.value); resetPlan() }}>
                <option value="xiaohongshu">小红书</option>
                <option value="wechat">微信公众号</option>
                <option value="douyin">抖音短视频</option>
                <option value="x">X / 短帖</option>
                <option value="generic">跨平台通用</option>
              </select>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={enableTrendGate} onChange={e => { setEnableTrendGate(e.target.checked); resetPlan() }}/>
              前置采集近 30 天跨平台热点与评论（Last30Days + Agent-Reach）
            </label>
          </div>
          <div className="crew-compose-bar">
            <button type="button" className="button button--small" onClick={() => setRosterOpen(!rosterOpen)} aria-expanded={rosterOpen}><UsersRound size={14}/>选择成员</button>
            <label className="crew-mode"><span className="sr-only">队长模型</span><select value={provider} onChange={event => { setProvider(event.target.value as typeof provider); resetPlan() }}><option value="deepseek">DeepSeek · {workspace.connections.deepseek ? '已配置' : '未配置'}</option><option value="openai">OpenAI · {workspace.connections.openai ? '已配置' : '未配置'}</option></select></label>
            <button type="submit" className="button button--primary" disabled={brief.trim().length < 3 || members.length < 2 || loading || starting}><Send size={15}/>{loading ? '正在安排…' : '预览分工'}</button>
          </div>
          {rosterOpen && <fieldset className="crew-roster-picker"><legend>选择同事 · {members.length}/6</legend>
            <div className="crew-roster-cards">
              <div className="crew-roster-card crew-roster-card--captain"><div><Character flavor="captain"/><LockKeyhole size={15}/></div>
                <strong>{captainProfile.name}</strong><small>固定队长</small><p>{captainProfile.specialty}</p></div>
              {workspace.agents.map(agent => {
                const person = profileFor(agent.config, agent.name)
                const active = members.includes(agent.id)
                return <label className="crew-roster-card" key={agent.id} data-selected={active}>
                  <div><Character flavor={agent.config.avatar} look={agent.config.look}/><input type="checkbox" checked={active}
                    aria-label={`选择 ${person.name} · ${agent.config.role || agent.name}`} disabled={members.length >= 6 && !active} onChange={() => pickMember(agent.id)}/></div>
                  <strong>{person.name}</strong><small>{agent.config.role || agent.name}</small><p>{person.specialty}</p>
                  {agent.config.skills.length > 0 && <span className="view-tag">{agent.config.skills.length} 个工作方法</span>}
                </label>
              })}
            </div>
            <button className="button button--small" type="button" onClick={() => onProfile()}><Plus size={14}/>创建 Agent</button>
          </fieldset>}

        </form>
        {plan && <section className="crew-plan"><div className="crew-panel-title"><ListChecks size={18}/><h2>队长的分工</h2><span className="view-tag">模型生成</span></div>
          <ol>{plan.assignments.map(task => {
            const agent = plan.members.find(value => value.id === task.agentId)
            return <li key={task.id}><Character flavor={agent?.config.avatar} look={agent?.config.look} size="small"/><div><strong>{task.title}</strong>
              <small>{agent ? profileFor(agent.config, agent.name).name : ''}{task.dependsOn.length ? ` · 等待 ${task.dependsOn.map(id => plan.assignments.find(item => item.id === id)?.title).join('、')}` : ' · 可先开始'}</small>
              <p>{task.task}</p></div></li>
          })}</ol>
          <p className="crew-plan-review"><ClipboardCheck size={15}/>{plan.members.find(agent => agent.id === plan.reviewer)?.config.profile?.name ?? '审核员'}负责审稿，可退回一次；最后由你验收。</p>
          <button className="button button--primary" disabled={starting} onClick={() => void start()}>确认并运行<ArrowRight size={16}/></button>
        </section>}
        {!showCompose && <button className="button button--primary" onClick={openComposer}><Plus size={16}/>发起临时任务</button>}
        {!!history.length && <section className="project-task-list" aria-label="临时任务记录"><div className="project-task-list-head"><h2>最近任务</h2></div>
          {history.map(item => <button className="project-task-row" key={item.id} onClick={() => viewTask(item.id)}><FileText size={17}/>
            <span><strong>{item.name}</strong><small>{projectTimestamp.format(item.createdAt)}</small></span><Badge status={item.status}/><ArrowRight size={15}/></button>)}
        </section>}
      </> : run ? <section className="crew-log" ref={logPanel} tabIndex={-1} aria-label="协作与产物记录">
        <div className="crew-log-head"><div className="crew-tabs" role="tablist" aria-label="团队交付"><button role="tab" aria-selected={tab === 'activity'} onClick={() => setTab('activity')}><Activity size={16}/>协作记录</button><button role="tab" aria-selected={tab === 'artifacts'} onClick={() => setTab('artifacts')}><BookOpen size={15}/>产物 {outputs.length}</button></div>
        <small>{run.mode === 'sample' ? '样例运行' : '真实模型'}</small></div>
        {tab === 'activity' ? <ol className="crew-feed">{events.slice(-25).reverse().map(event => {
          const edge = event.edgeId ? run.graph.edges.find(link => link.id === event.edgeId) : undefined
          const from = edge ? run.graph.nodes.find(step => step.id === edge.from) : run.graph.nodes.find(step => step.id === event.nodeId)
          const target = edge ? run.graph.nodes.find(step => step.id === edge.to) : undefined
          const actor = from?.agent ? profileFor(from.agent, from.name).name : from?.name ?? captainProfile.name
          const recipient = target?.agent ? profileFor(target.agent, target.name).name : target?.name
          const artifact = event.output ?? (from && event.status === 'success' ? attemptOf(event.node ?? run.nodes[from.id])?.output : undefined)
          const feedback = artifact?.feedback
          return <li key={event.id}><Character flavor={from?.agent?.avatar ?? 'captain'} look={from?.agent?.look} size="small"/>
            <div><div className="crew-feed-title"><strong>{actor}</strong>{edge && recipient ? <><ArrowRight size={13}/><strong>{recipient}</strong></> : event.status && <Badge status={event.status}>{event.phase ? phases[event.phase] : undefined}</Badge>}<time>{new Date(event.at).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</time></div>
              <p>{edge ? `已交接「${from?.name ?? '上游产物'}」` : event.message}</p>
              {from?.id === 'crew-review' && event.status === 'success' && typeof feedback === 'string' && <blockquote>{feedback}</blockquote>}
              {artifact && (event.status === 'success' || edge || event.output) && <button className="crew-text-button" onClick={() => { setSelectedEvent(event.id); setTab('artifacts') }}>{event.kind === 'edge' ? '查看交接产物' : '查看记录内容'}<ArrowUpRight size={13}/></button>}
            </div></li>
        })}</ol> : <div className="crew-artifacts">
          {selectedOutput && <div className="crew-artifact"><strong>所选产物</strong><DataView value={selectedOutput}/></div>}
          {outputs.length ? outputs.map(({ step, result }) => <details className="crew-artifact" key={step.id} open={step.kind === 'output'}>
            <summary>{step.name}</summary><DataView value={result}/>
          </details>) : <Empty title="正在等队友交付" detail="Agent 提交的文本、图片和审稿意见会显示在这里。"/>}
        </div>}
      </section> : currentRun && <div className="crew-loading" aria-busy="true">正在同步团队任务…</div>}
    </div>

    {hasSidebar && <aside className="crew-right" aria-label="角色档案与待办">
      {!noteReview && !wechat && !!approvals.length && <section className="crew-right-section crew-right-approval" aria-label="人工验收"><div className="crew-panel-title"><ClipboardCheck size={17}/><h2>需要你确认</h2></div>
        {approvals.map(item => <ApprovalCard key={item.nodeId} approval={item} onDecision={onDecide}/>)}
      </section>}
      <div ref={profilePanel} tabIndex={-1} role="region" aria-label="角色档案">
        <button className="crew-profile-back button button--small" onClick={() => teamPanel.current?.scrollIntoView({ block: 'start' })}>返回团队</button>
        {profileId === 'captain' ? <div className="crew-profile"><Character flavor="captain" size="large"/><h2>{captainProfile.name}</h2><p className="crew-job">队长</p><p>{captainProfile.personality}</p><div><strong>分工方式</strong><p>{captainProfile.specialty}</p></div><div><strong>怎么交付</strong><p>{captainProfile.handoff}</p></div></div> :
          profile ? <ProfileSummary agent={profile} editLabel={fixed ? '在画布配置' : undefined} onAssets={researchAgent ? () => onAssets(typeof researchId === 'string' ? researchId : undefined) : undefined} onEdit={() => fixed ? onWorkflow(activeWorkflowId, profile.id) : onProfile(agentsById.get(profile.id) ?? profile)} onSkill={onSkill}/> :
            <Empty title="选择一位成员" detail="在团队区域点一位 Agent 查看角色。"/>}
      </div>
      {!!retryable.length && <section className="crew-right-section"><div className="crew-panel-title"><Activity size={17}/><h2>执行中断</h2></div>
        {retryable.map(node => <div className="crew-retry" key={node.id}><strong>{node.name}</strong><p>{attemptOf(run?.nodes[node.id])?.error}</p><button className="button button--small" onClick={() => onRetry(node.id)}>重试此步骤</button></div>)}
      </section>}
      {run && <section className="crew-right-section"><div className="crew-panel-title"><Activity size={17}/><h2>运行用量</h2></div>
        <p className="muted">{run.mode === 'sample' ? '样例运行，未调用模型。' : usageLabel(sumUsage(runCalls(run)))}</p>
        <button className="button button--small" onClick={onRunReport}>完整运行记录<ArrowUpRight size={14}/></button>
      </section>}
    </aside>}
  </main>
}

export function ProfileSummary({ agent, onEdit, onSkill, onAssets, editLabel = '编辑档案' }: { agent: SavedAgent; editLabel?: string; onAssets?: () => void; onEdit: () => void; onSkill: (skill: Skill) => void }) {
  const profile = profileFor(agent.config, agent.name)
  return <section className="crew-profile">
    <Character flavor={agent.config.avatar} look={agent.config.look} size="large"/><h2>{profile.name}</h2><p className="crew-job">{agent.config.role || agent.name}</p><p>{profile.personality}</p>
    <div><strong>能帮你做什么</strong><p>{profile.specialty}</p></div>
    <div><strong>怎么交接</strong><p>{profile.handoff}</p></div>
    <div><strong>配备的 Skill</strong>{agent.config.skills.length ? <ul className="crew-skill-list">{agent.config.skills.map(skill => <li key={skill.id}><button type="button" onClick={() => onSkill(skill)}><BookOpen size={14}/>{skill.name}<ChevronRight size={13}/></button></li>)}</ul> : <p className="muted">打开编辑档案，从市场选择并绑定 Skill。</p>}</div>
    {onAssets && <button className="button button--small" onClick={onAssets}><FolderOpen size={14}/>查看研究资料</button>}
    <button className="button button--small" onClick={onEdit}>{editLabel}<ArrowUpRight size={14}/></button>
  </section>
}

