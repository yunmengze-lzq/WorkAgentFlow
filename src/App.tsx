import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Activity, ArrowDownToLine, ArrowLeft, ArrowRight, Bell, BookOpen, Bot, Check, ChevronDown, ChevronRight, Clock3, Edit3, Eye, GitBranch, Inbox, Settings2, Layers2, Laptop, LogOut, Moon, MoreHorizontal, PanelLeftClose, PanelLeftOpen, PanelRightOpen, Play, Plus, Sun, Upload, UsersRound, WifiOff, Workflow as FlowIcon } from 'lucide-react'
import { spaceGraph } from '../shared/graphLayout.ts'
import { instagramId } from '../shared/instagram.ts'
import { xhsOperationId, xhsProjectWorkflows } from '../shared/xiaohongshu.ts'
import { builtinSkills, templates } from '../shared/templates.ts'
import { attemptOf, newStep, type Approval, type Data, type Graph, type Link, type Mode, type NodeKind, type NodeState, type RunDetail, type RunSummary, type SavedAgent, type Skill, type Step, type Workspace, type Workflow } from '../shared/workbench.ts'
import { XiaohongshuDesk } from './XiaohongshuDesk.tsx'
import { PlatformAccounts } from './PlatformAccounts.tsx'
import { SocialPlatforms } from './SocialPlatforms.tsx'
import { ResearchTools } from './ResearchTools.tsx'
import { ResearchLibrary } from './ResearchLibrary.tsx'
import type { ResearchAsset } from '../shared/research.ts'
import { AgentEditor } from './AgentEditor.tsx'
import { Crew } from './Crew.tsx'
import { ProjectOverview } from './ProjectOverview.tsx'
import { WorkflowAppearanceDialog, WorkflowEmblem } from './WorkflowAppearance.tsx'
import type { WorkflowAppearance } from '../shared/workflowAppearance.ts'
import { ReviewInbox } from './ReviewInbox.tsx'
import { adHocProject, projectForRun, projectForWorkflow, workflowGroups, workflowLabel } from './projects.ts'
import { wechatOperationId } from '../shared/wechat.ts'
import './projects.css'
import { RunHistory, RunReport, type HistoryFilters } from './RunHistory.tsx'
import { api, RequestError } from './api.ts'
import { noteFilterFrom, projectViewFrom, type ProjectView } from '../shared/projectNotes.ts'
import { Builder } from './Builder.tsx'
import { Connections, downloadJson, LinkForm, RunForm, Schedules, SkillDetail, SkillEditor, SkillImport } from './Actions.tsx'
import { Inspector, type InspectorTab } from './Inspector.tsx'
import { previewApproval, previewEvents, previewRun } from './preview.ts'
import './review.css'
import './assets.css'
import './workroom.css'
import { Badge, Empty, Mark } from './visual.tsx'
import { Dialog, Library, MobileNavigation, Sidebar, Timeline } from './WorkspaceViews.tsx'

type Screen = 'crew' | 'canvas' | 'agents' | 'skills' | 'inbox' | 'runs' | 'flows'
type Modal = 'xiaohongshu' | 'data-sources' | 'platforms' | 'research-tools' | 'research' | 'run' | 'link' | 'builder' | 'skill-import' | 'connections' | 'schedules' | 'import' | 'new' | 'pending' | 'skill-detail' | 'rename' | 'export' | 'agent-profile' | 'skill-editor'
type Theme = 'light' | 'dark' | 'system'
const Canvas = lazy(() => import('./Canvas.tsx').then(module => ({ default: module.Canvas })))
const design = import.meta.env.DEV ? new URLSearchParams(location.search).get('design') : null
const sampleWorkspace: Workspace = {
  flows: templates, skills: builtinSkills, agents: templates.flatMap(flow => flow.graph.nodes.filter(step => step.agent).map(step => ({ id: step.id, name: step.name, description: step.description, config: step.agent! }))),
  runs: [previewRun], approvals: [previewApproval], connections: { openai: false, deepseek: false, seedream: false },
}
const blankWorkspace: Workspace = { flows: [], skills: [], agents: [], runs: [], approvals: [], connections: { openai: false, deepseek: false, seedream: false } }

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    media.addEventListener('change', update)
    update()
    return () => media.removeEventListener('change', update)
  }, [query])
  return matches
}
function initial<K extends string>(key: string, fallback: K) { return (new URLSearchParams(location.search).get(key) || fallback) as K }
const validScreen = (value: string | null): value is Screen => ['crew', 'canvas', 'agents', 'skills', 'inbox', 'runs', 'flows'].some(screen => screen === value)
const routeKey = (params: URLSearchParams) => ['screen', 'project', 'run', 'view'].map(key => params.get(key) ?? '').join('/')

export function App() {
  const mobile = useMedia('(max-width: 767px)')
  const compact = useMedia('(max-width: 1150px)')
  const [sidebarOpen, setSidebarOpen] = useState(!compact)
  useEffect(() => setSidebarOpen(!compact), [compact])
  const [screen, setScreen] = useState<Screen>(() => (() => {
    const requested = initial('screen', '')
    return validScreen(requested) ? requested : design === 'mobile' ? 'inbox' : design ? 'canvas' : 'crew'
  })())
  const [historyFilters, setHistoryFilters] = useState<HistoryFilters>({ days: '7', mode: '', status: '', page: 1 })
  const [workspace, setWorkspace] = useState(design ? sampleWorkspace : blankWorkspace)
  const [projectId, setProjectId] = useState<string | undefined>(() => {
    const requested = initial('project', '')
    if (requested) return requested
    const legacy = initial('team', '')
    if (initial<string>('strategy', '') === 'captain' && legacy) return adHocProject
    return ({ instagram: xhsOperationId, content: 'content-operations', support: 'customer-support' } as Record<string, string>)[legacy]
  })
  const [reviewProject, setReviewProject] = useState<string | undefined>(() => initial<string>('review', '') || undefined)
  const [projectView, setProjectView] = useState<ProjectView>(() => projectViewFrom(initial<string>('view', '')))
  const [noteFilter, setNoteFilter] = useState(() => noteFilterFrom(initial('filter', '')))
  const [xhsSettingsView, setXhsSettingsView] = useState<'book' | 'watch'>('book')
  const [workflowId, setWorkflowId] = useState(() => initial<string>('workflow', templates[0].id))
  const [draft, setDraft] = useState<Workflow | undefined>(design ? templates[0] : undefined)
  const [selected, setSelected] = useState(() => initial<string>('node', 'reply'))
  const [runId, setRunId] = useState<string | undefined>(() => design ? previewRun.id : initial('run', '') || undefined)
  const [detail, setDetail] = useState<RunDetail | undefined>(design ? { run: previewRun, events: previewEvents } : undefined)
  const [loaded, setLoaded] = useState(Boolean(design))
  const [login, setLogin] = useState(false)
  const [connection, setConnection] = useState(true)
  const [editing, setEditing] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [tab, setTab] = useState<InspectorTab>('run')
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [cursor, setCursor] = useState<number | null>(null)
  const [locate, setLocate] = useState(0)
  const [layoutRevision, setLayoutRevision] = useState(0)
  const [modal, setModal] = useState<Modal | undefined>(() => {
    const panel = initial<string>('panel', '')
    return panel === 'research' || panel === 'platforms' || panel === 'xiaohongshu' || panel === 'builder' ? panel : undefined
  })
  const [researchId, setResearchId] = useState<string>()
  const [xhsPilotTopic, setXhsPilotTopic] = useState<string>()
  const [focusXhs, setFocusXhs] = useState(false)
  const [focusWechat, setFocusWechat] = useState(() => initial<string>('connect', '') === 'wechat')
  const [platformRevision, setPlatformRevision] = useState(0)
  const [appearanceId, setAppearanceId] = useState<string>()
  const [xhsWatchTopic, setXhsWatchTopic] = useState<string>()
  const [builderOperations, setBuilderOperations] = useState(false)
  const [runResearch, setRunResearch] = useState<ResearchAsset>()
  const [skillDetail, setSkillDetail] = useState<Skill>()
  const [skillImportNode, setSkillImportNode] = useState<string>()
  const [agentDetail, setAgentDetail] = useState<SavedAgent>()
  const [targetApproval, setTargetApproval] = useState<string>()
  const [testNode, setTestNode] = useState<Step>()
  const [usePublished, setUsePublished] = useState(false)
  const [toast, setToast] = useState<{ text: string; error: boolean }>()
  const [theme, setTheme] = useState<Theme>(() => { const saved = localStorage.getItem('workbench.theme'); return saved === 'light' || saved === 'dark' ? saved : 'system' })
  const [menu, setMenu] = useState<'theme' | 'more'>()
  const currentRun = useRef(runId); currentRun.current = runId
  const previousMobile = useRef(mobile)
  const firstWorkspace = useRef(Boolean(design))
  const incomingWorkflow = useRef(new URLSearchParams(location.search).get('workflow'))
  const routeReady = useRef(false)
  const readingHistory = useRef(false)
  useEffect(() => {
    function restoreRoute() {
      const params = new URLSearchParams(location.search)
      const target = params.get('screen')
      const previousProject = params.get('project') || undefined
      const previousRun = params.get('run') || undefined
      const filter = params.get('filter')
      const panel = params.get('panel')
      readingHistory.current = true
      setScreen(validScreen(target) ? target : 'crew')
      setProjectId(previousProject); setRunId(previousRun)
      setProjectView(projectViewFrom(params.get('view')))
      setNoteFilter(noteFilterFrom(filter))
      setReviewProject(params.get('review') ?? undefined)
      setDetail(current => current?.run.id === previousRun ? current : undefined)
      setCursor(null)
      setModal(panel === 'research' || panel === 'platforms' || panel === 'xiaohongshu' || panel === 'builder' ? panel : undefined)
      setFocusWechat(params.get('connect') === 'wechat')
      if (target === 'canvas') {
        const flow = workspace.flows.find(item => item.id === params.get('workflow'))
        if (flow) { setWorkflowId(flow.id); setDraft(current => current?.id === flow.id ? current : flow) }
        const node = params.get('node')
        if (node) setSelected(node)
        setEditing(!previousRun); setTab(previousRun ? 'run' : 'config')
      }
    }
    window.addEventListener('popstate', restoreRoute)
    return () => window.removeEventListener('popstate', restoreRoute)
  }, [workspace.flows])

  const inform = useCallback((text: string, error = false) => setToast({ text, error }), [])
  const handleError = useCallback((cause: unknown) => inform(cause instanceof Error ? cause.message : '操作失败，请重试。', true), [inform])
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(undefined), toast.error ? 6800 : 3700); return () => clearTimeout(timer) }, [toast])
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => { document.documentElement.dataset.theme = theme === 'dark' || theme === 'system' && media.matches ? 'dark' : 'light' }
    apply(); localStorage.setItem('workbench.theme', theme)
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
  useEffect(() => {
    if (previousMobile.current === mobile) return
    previousMobile.current = mobile
    setScreen(current => mobile && current === 'canvas' ? 'inbox' : !mobile && current === 'flows' ? 'canvas' : current)
  }, [mobile])
  useEffect(() => {
    const url = new URL(location.href)
    const previous = routeKey(url.searchParams)
    const inProject = screen === 'crew' && projectId
    const panel = modal && ['research', 'platforms', 'xiaohongshu', 'builder'].includes(modal) ? modal : undefined
    for (const [key, value] of Object.entries({ screen, workflow: screen === 'canvas' ? workflowId : undefined,
      project: inProject || ((screen === 'runs' || screen === 'inbox') && runId ? projectId : undefined),
      run: ['crew', 'runs', 'canvas', 'inbox'].includes(screen) ? runId : undefined, node: screen === 'canvas' ? selected : undefined,
      view: (inProject || projectId && (screen === 'runs' || screen === 'inbox') && runId) && projectView !== 'notes' ? projectView : undefined,
      filter: projectId && noteFilter !== 'all' ? noteFilter : undefined, review: screen === 'inbox' ? reviewProject : undefined,
      panel, connect: panel === 'platforms' && focusWechat ? 'wechat' : undefined, team: undefined, strategy: undefined })) {
      if (value) url.searchParams.set(key, value); else url.searchParams.delete(key)
    }
    if (routeReady.current && !readingHistory.current && previous !== routeKey(url.searchParams)) {
      history.pushState({ from: previous, filter: new URLSearchParams(location.search).get('filter') }, '', url)
    }
    else if (url.href !== location.href) history.replaceState(history.state, '', url)
    routeReady.current = true
    readingHistory.current = false
  }, [screen, workflowId, projectId, runId, selected, modal, projectView, reviewProject, noteFilter, focusWechat])
  useEffect(() => { if (!menu) return; const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(undefined) }; window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close) }, [menu])

  const loadWorkspace = useCallback(async () => {
    if (design) return
    try {
      const value = await api<Workspace>('/workspace')
      setWorkspace(value); setLogin(false); setConnection(true)
      if (!firstWorkspace.current) {
        firstWorkspace.current = true
        const requested = incomingWorkflow.current
        const flow = value.flows.find(item => item.id === requested) ?? value.flows.find(item => item.id === xhsOperationId) ?? value.flows.find(item => !item.archivedAt)
        if (flow) {
          setDraft(flow); setWorkflowId(flow.id)
          const previous = currentRun.current ?? (new URLSearchParams(location.search).get('screen') === 'canvas' ? value.runs.find(run => run.workflowId === flow.id)?.id : undefined)
          setRunId(previous)
          if (!previous) {
            setSelected(current => flow.graph.nodes.some(step => step.id === current) ? current : flow.graph.nodes.find(step => step.kind === 'agent')?.id ?? flow.graph.nodes[0]?.id ?? '')
            setEditing(true); setTab('config')
          }
        }
      }
    } catch (cause) {
      if (cause instanceof RequestError && cause.status === 401) setLogin(true)
      else { setConnection(false); handleError(cause) }
    } finally { setLoaded(true) }
  }, [handleError])
  useEffect(() => { void loadWorkspace() }, [loadWorkspace])
  useEffect(() => {
    if (design || !loaded || login) return
    const source = new EventSource('/api/events')
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = () => {
      if (timer) return
      timer = setTimeout(() => {
        timer = undefined
        void loadWorkspace()
        const active = currentRun.current
        if (active) void api<RunDetail>(`/runs/${active}`).then(value => { if (currentRun.current === active) setDetail(previous =>
          previous?.run.id === active && (previous.events.at(-1)?.id ?? 0) > (value.events.at(-1)?.id ?? 0) ? previous : value) }).catch(() => undefined)
      }, 85)
    }
    const markOffline = () => setConnection(false)
    source.addEventListener('open', update); source.addEventListener('update', update)
    source.addEventListener('error', markOffline)
    window.addEventListener('offline', markOffline)
    window.addEventListener('online', update)
    if (!navigator.onLine) markOffline()
    return () => {
      clearTimeout(timer); source.close()
      window.removeEventListener('offline', markOffline)
      window.removeEventListener('online', update)
    }
  }, [loaded, login, loadWorkspace])
  useEffect(() => {
    if (design || !runId) return
    let current = true
    void api<RunDetail>(`/runs/${runId}`).then(value => { if (current) setDetail(value) }).catch(cause => { if (current) handleError(cause) })
    return () => { current = false }
  }, [runId, handleError])
  useEffect(() => {
    if (!editing && detail?.run.id === runId && detail && !detail.run.graph.nodes.some(step => step.id === selected)) {
      setSelected(detail.run.isolatedNode ?? detail.run.graph.nodes[0]?.id ?? '')
    }
  }, [detail, runId, selected, editing])

  function applyDraft(value: Workflow) { setDraft(value); setDirty(false); setWorkspace(previous => ({ ...previous, flows: previous.flows.map(flow => flow.id === value.id ? value : flow) })) }
  async function save(): Promise<Workflow | undefined> {
    if (!draft || !dirty) return draft
    if (design) { setDirty(false); return draft }
    const saved = await api<Workflow>(`/workflows/${draft.id}`, 'PATCH', { graph: draft.graph, ...{ name: draft.name, description: draft.description, revision: draft.revision } })
    applyDraft(saved)
    return saved
  }
  function changeGraph(graph: Graph) { if (draft) { setDraft({ ...draft, graph }); setDirty(true) } }
  function setEdit() { setScreen('canvas'); setEditing(true); setTab('config'); setInspectorOpen(true) }
  async function selectWorkflow(id: string) {
    const next = workspace.flows.find(flow => flow.id === id)
    if (!next) return
    const saved = dirty ? await save() : draft
    setWorkflowId(id); setDraft(id === workflowId ? saved ?? next : next); setDirty(false)
    const prior = workspace.runs.find(run => run.workflowId === id)
    if (id !== workflowId || !runId) { setRunId(prior?.id); setDetail(undefined); setCursor(null) }
    setEditing(!prior); setTab(prior ? 'run' : 'config'); setScreen('canvas')
    setSelected(next.graph.nodes.find(step => step.kind === 'agent')?.id ?? next.graph.nodes[0]?.id ?? '')
  }
  function selectRun(id: string) { setRunId(id); setCursor(null); setEditing(false); setTab('run'); if (detail?.run.id !== id) setDetail(undefined) }
  function focusStep(id: string, zoom = false) { setSelected(id); setInspectorOpen(true); if (zoom) setLocate(value => value + 1); setTab(editing ? 'config' : 'run') }
  function addStep(kind: NodeKind, where?: Step['position'], asset?: SavedAgent) {
    if (!draft || draft.archivedAt) return
    const last = draft.graph.nodes.at(-1)
    const item = newStep(crypto.randomUUID(), kind, where ?? { x: last ? last.position.x + 65 : 0, y: last ? last.position.y + 130 : 0 })
    if (asset) { item.name = asset.name; item.description = asset.description; item.agent = structuredClone(asset.config) }
    changeGraph({ ...draft.graph, nodes: [...draft.graph.nodes, item] }); setEdit(); setSelected(item.id)
  }
  function addResearchPreset(preset: 'trend-gate' | 'gap-reader') {
    if (!draft) return
    const last = draft.graph.nodes.at(-1)
    const position = { x: last ? last.position.x + 65 : 0, y: last ? last.position.y + 130 : 0 }
    const item: Step = preset === 'trend-gate'
      ? {
        id: crypto.randomUUID(),
        kind: 'output',
        name: '趋势闸门',
        description: '调用 Last30Days 评估近 30 天跨平台趋势信号，输出结构化 trend_gate（skip 时优雅终止）。',
        position,
        sampleTask: 'trend-gate',
        contract: {
          id: 'trend-gate-contract',
          platform: 'generic',
          validators: ['trend-gate'],
          maxRetries: 1,
          onExhausted: 'block',
          minSignal: 'low',
          trendEngine: 'auto',
        },
      }
      : {
        id: crypto.randomUUID(),
        kind: 'output',
        name: '缺口深读',
        description: '按趋势缺口条件调用 Agent-Reach 补采小红书/B站/微信等一手正文与评论，输出 raw_evidence。',
        position,
        sampleTask: 'gap-reader',
        contract: {
          id: 'gap-reader-contract',
          platform: 'generic',
          validators: ['raw-evidence'],
          maxRetries: 1,
          onExhausted: 'block',
          channels: ['xiaohongshu', 'bilibili'],
        },
      }
    changeGraph({ ...draft.graph, nodes: [...draft.graph.nodes, item] }); setEdit(); setSelected(item.id)
  }
  function attachSkill(id: string, skill: Skill) {
    if (skill.kind === 'guide') return
    if (!draft) return
    changeGraph({ ...draft.graph, nodes: draft.graph.nodes.map(node => node.id === id && node.agent ? { ...node, agent: { ...node.agent, skills: [...node.agent.skills.filter(item => item.id !== skill.id), skill] } } : node) })
    setEdit(); setSelected(id); inform(`已绑定 ${skill.name}`)
  }
  function removeSteps(ids: string[], edges: string[]) {
    if (!draft) return
    setDraft(current => current ? { ...current, graph: {
      nodes: current.graph.nodes.filter(node => !ids.includes(node.id)),
      edges: current.graph.edges.filter(edge => !ids.includes(edge.from) && !ids.includes(edge.to) && !edges.includes(edge.id)),
    } } : current)
    setDirty(true)
    if (ids.includes(selected)) setSelected('')
  }
  function linkSteps(from: string, to: string, condition?: Link['branch']) {
    if (!draft || from === to) return false
    const source = draft.graph.nodes.find(step => step.id === from)
    const target = draft.graph.nodes.find(step => step.id === to)
    if (!source || !target || target.kind === 'trigger' || source.kind === 'output' && source.target) { inform('这两个端口不能连接。', true); return false }
    const branch = source.kind === 'rule' ? condition ?? (draft.graph.edges.some(edge => edge.from === from && edge.branch === 'match') ? 'other' : 'match') : undefined
    if (draft.graph.edges.some(edge => edge.from === from && edge.to === to && edge.branch === branch)) { inform('这条连线已存在。', true); return false }
    const visited = new Set<string>()
    const queue = [to]
    while (queue.length) {
      const next = queue.pop()!
      if (next === from) { inform('这条连线会形成循环。', true); return false }
      if (visited.has(next)) continue
      visited.add(next); queue.push(...draft.graph.edges.filter(edge => edge.from === next).map(edge => edge.to))
    }
    changeGraph({ ...draft.graph, edges: [...draft.graph.edges, { id: crypto.randomUUID(), from, to, branch }] }); setEditing(true)
    return true
  }

  const draftFlow = draft ?? workspace.flows.find(flow => flow.id === workflowId)
  const appearanceFlow = workspace.flows.find(flow => flow.id === appearanceId)
  const editable = editing && !draftFlow?.archivedAt
  const run = detail?.run.id === runId ? detail?.run : undefined
  const runOnCanvas = editable || run?.workflowId !== workflowId ? undefined : run
  const currentGraph = runOnCanvas?.graph ?? draftFlow?.graph
  const actualEvents = detail?.run.id === runId ? detail?.events ?? [] : []
  const event = cursor === null ? actualEvents.at(-1) : actualEvents[cursor]
  const states: Record<string, NodeState> = runOnCanvas && cursor !== null
    ? {
      ...Object.fromEntries(runOnCanvas.graph.nodes.map(node => [node.id, { status: 'idle' as const, attempts: [] }])),
      ...Object.fromEntries(actualEvents.slice(0, cursor + 1).filter(item => item.nodeId && item.node).map(item => [item.nodeId!, item.node!])),
    }
    : runOnCanvas?.nodes ?? {}
  const activeEdges = runOnCanvas && cursor !== null
    ? actualEvents.slice(0, cursor + 1).flatMap(item => item.edgeId ? [item.edgeId] : [])
    : runOnCanvas?.activeEdges ?? []
  const step = currentGraph?.nodes.find(item => item.id === selected)
  const workflowApprovals = workspace.approvals.filter(item => item.workflowId === workflowId)
  const activeSummary = workspace.runs.find(item => item.id === runId)
  const activeTask = run ?? activeSummary
  const activeProject = projectId ?? (screen === 'crew' && activeTask ? projectForRun(activeTask, workspace.flows) : undefined)

  async function launch(mode: Mode, input: Data, reuseRun?: string) {
    if (!draftFlow) return
    if (design) { setModal(undefined); setEditing(false); setTab('run'); return }
    const flow = !usePublished ? await save() ?? draftFlow : draftFlow
    const value = await api<RunDetail>(`/workflows/${flow.id}/run`, 'POST', { mode, input, version: usePublished ? 'published' : 'draft', nodeId: testNode?.id, reuseRun })
    setWorkflowId(flow.id); setDraft(flow); selectRun(value.run.id); setDetail(value); setModal(undefined)
    if (screen !== 'crew') setScreen(mobile ? 'runs' : 'canvas')
    if (testNode) { setSelected(testNode.id); setEditing(false); setTab('run') }
    await loadWorkspace()
  }

  async function decide(item: Approval, decision: 'approve' | 'reject', output?: Data) {
    if (!design) {
      try {
        const value = await api<RunDetail>(`/runs/${item.runId}/approval/${item.nodeId}`, 'POST', { decision, output })
        if (currentRun.current === value.run.id) setDetail(value)
      } catch (cause) {
        if (cause instanceof RequestError && cause.status === 409) {
          await loadWorkspace(); inform('这项审批已在另一端完成。'); return
        }
        throw cause
      }
      await loadWorkspace()
    } else setWorkspace(previous => ({ ...previous, approvals: [] }))
    inform(decision === 'approve' ? '已通过审批，工作流继续运行。' : '已拒绝，本次运行结束。')
  }

  async function create(name: string, description = '', graph?: Graph) {
    const value = await api<Workflow>('/workflows', 'POST', { name, description, graph })
    await loadWorkspace(); setWorkflowId(value.id); setDraft(value); setDirty(false); setRunId(undefined); setDetail(undefined); setCursor(null)
    setSelected(value.graph.nodes[0]?.id ?? ''); setEdit(); setModal(undefined)
  }
  function openRun(node?: Step, published = false, asset?: ResearchAsset, pilot?: string) { setXhsPilotTopic(pilot); setRunResearch(asset); setTestNode(node); setUsePublished(published); setModal('run') }
  function openPending(item?: Approval, project?: string) {
    setTargetApproval(item ? `${item.runId}/${item.nodeId}` : undefined); setReviewProject(project)
    if (mobile) { setScreen('inbox'); window.scrollTo({ top: 0, behavior: 'instant' }) } else setModal('pending')
  }
  function useRun(item: RunSummary) {
    const flow = workspace.flows.find(entry => entry.id === item.workflowId)
    if (flow) { setDraft(flow); setWorkflowId(flow.id); setDirty(false) }
    selectRun(item.id); setScreen('canvas')
  }
  function openProjects(id?: string) {
    window.scrollTo({ top: 0, behavior: 'instant' })
    setProjectView('notes'); setNoteFilter('all')
    setProjectId(id); setRunId(undefined); setDetail(undefined); setModal(undefined); setScreen('crew')
  }
  function backToProject() {
    const parent = ['crew', projectId ?? '', '', projectView === 'notes' ? '' : projectView].join('/')
    const previousFilter = history.state?.filter ?? 'all'
    const nextFilter = detail?.trashedAt ? 'trash' : noteFilter
    if (history.state?.from === parent && previousFilter === nextFilter) { history.back(); return }
    setNoteFilter(nextFilter); setRunId(undefined); setDetail(undefined)
  }
  function openOperationsScene(item?: RunSummary, flowId = xhsOperationId) {
    setProjectId(item ? projectForRun(item, workspace.flows) : projectForWorkflow(flowId, workspace.flows))
    if (item) selectRun(item.id)
    else { setRunId(undefined); setDetail(undefined) }
    setModal(undefined); setScreen('crew')
  }
  async function openReviewRun(item: Approval) {
    try {
      const value = await api<RunDetail>(`/runs/${item.runId}`)
      openOperationsScene(value.run); setDetail(value)
    } catch (cause) { handleError(cause) }
  }
  function openHistory() {
    setProjectId(undefined); setRunId(undefined); setDetail(undefined); setScreen('runs')
  }
  async function retryStep(id: string) {
    if (runId) await api<RunDetail>(`/runs/${runId}/retry/${id}`, 'POST').then(setDetail).catch(handleError)
  }
  async function publish() {
    if (!draftFlow) return
    const saved = await save() ?? draftFlow
    const published = await api<Workflow>(`/workflows/${saved.id}/publish`, 'POST')
    applyDraft(published); inform(`已发布 v${published.published}`)
  }
  function openProfile(agent?: SavedAgent) { setAgentDetail(agent); setModal('agent-profile') }
  function openSkill(skill: Skill) { setSkillDetail(skill); setModal('skill-detail') }
  function openSkillImport(nodeId?: string) { setSkillImportNode(nodeId); setModal('skill-import') }
  function menuAction(action: () => void) { setMenu(undefined); action() }

  if (login) return <Login onLogin={loadWorkspace}/>
  const mobileScreen = mobile && screen === 'canvas' ? 'inbox' : screen
  return <div className="app">
    <header className="topbar">
      <button className="brand" onClick={() => { openProjects(); setMenu(undefined) }}><Mark/><span>多 Agent 工作台<small>个人工作空间</small></span></button>
      <nav className="top-nav" aria-label="主导航">
        {([{ id: 'crew', label: '协作台', icon: UsersRound }, { id: 'canvas', label: '工作流编辑', icon: FlowIcon }, { id: 'runs', label: '运行记录', icon: Activity }, { id: 'agents', label: 'Agent 市场', icon: Bot }, { id: 'skills', label: 'Skill 市场', icon: BookOpen }] as const).map(({ id, label, icon: Icon }) => <button key={id} aria-current={screen === id ? 'page' : undefined} className={screen === id ? 'is-current' : ''} onClick={() => { if (id === 'runs') openHistory(); else if (id === 'crew') openProjects(); else if (id === 'canvas') setEdit(); else setScreen(id); setMenu(undefined) }}><Icon size={16}/>{label}</button>)}
      </nav>
      <div className="header-actions">
        {mobile && <button className="icon-button header-icon" aria-label="Skill 市场" title="Skill 市场" onClick={() => setScreen('skills')}><BookOpen size={18}/></button>}
        <div className="header-popover"><button className="icon-button header-icon" title="主题" aria-label="主题" aria-expanded={menu === 'theme'} onClick={() => setMenu(menu === 'theme' ? undefined : 'theme')}>{theme === 'dark' ? <Moon size={18}/> : <Sun size={18}/>}</button>
          {menu === 'theme' && <div className="menu">{([{ id: 'light', label: '浅色', icon: Sun }, { id: 'dark', label: '深色', icon: Moon }, { id: 'system', label: '跟随系统', icon: Laptop }] as const).map(({ id, label, icon: Icon }) => <button key={id} onClick={() => menuAction(() => setTheme(id))}><Icon size={15}/>{label}{theme === id && <Check size={15} className="menu-end"/>}</button>)}</div>}
        </div>
        <button className="icon-button header-icon pending-button" title="审核" aria-label={`审核 ${workspace.approvals.length} 项`} onClick={() => openPending()}><Bell size={18}/>{workspace.approvals.length > 0 && <span>{workspace.approvals.length}</span>}</button>
        <button className="button model-connection-button" onClick={() => setModal('connections')}><Settings2 size={15} aria-hidden="true"/>设置</button>
      </div>
    </header>
    {!connection && <div className="offline" role="status"><WifiOff size={15}/>连接已断开，正在同步重试。<button onClick={() => void loadWorkspace()}>重新连接</button></div>}
    {!loaded ? <main className="loading" aria-busy="true"><div className="skeleton"/><div className="skeleton"/></main> :
      mobileScreen === 'crew' ? activeProject ? <Crew key={activeProject} projectId={activeProject} workspace={workspace} detail={run ? detail : undefined} currentRun={activeSummary} platformRevision={platformRevision}
        onProjects={() => openProjects()} onReview={(id, item) => openPending(item, id)} onModels={() => setModal('connections')} onPlatforms={() => { setFocusXhs(false); setFocusWechat(true); setModal('platforms') }} onAppearance={setAppearanceId}
        onRun={value => { selectRun(value.run.id); setDetail(value); setScreen('crew'); void loadWorkspace() }}
        projectView={projectView} onProjectView={setProjectView} noteFilter={noteFilter} onNoteFilter={setNoteFilter}
        onHistory={id => { if (id) selectRun(id); else backToProject() }}
        onProfile={openProfile} onSkill={openSkill} onDecide={decide} onRetry={id => void retryStep(id)} onRunReport={() => { setProjectId(activeProject); setScreen('runs') }}
        onBuilder={() => { setBuilderOperations(true); setModal('builder') }}
        onCopy={async flow => { await loadWorkspace(); openProjects(flow.id); inform('已创建独立运营项目') }}
        onAssets={id => { setResearchId(id); setModal('research') }}
        onStartFixed={id => {
          const flow = workspace.flows.find(item => item.id === id)
          if (!flow) return
          void save().then(saved => {
            setDraft(saved?.id === flow.id ? saved : flow); setWorkflowId(flow.id)
            openRun(undefined, Boolean(flow.published))
          }).catch(handleError)
        }}
        onSchedule={id => {
          const flow = workspace.flows.find(item => item.id === id)
          if (!flow) return
          void save().then(saved => {
            setDraft(saved?.id === flow.id ? saved : flow); setWorkflowId(flow.id); setModal('schedules')
          }).catch(handleError)
        }}
        onWorkflow={(id, nodeId) => {
          if (mobile) { setScreen('flows'); return }
          void selectWorkflow(id).then(() => {
            if (nodeId) setSelected(nodeId)
            setEdit()
          }).catch(handleError)
        }}
        onSaveWorkflow={async id => {
          const value = await api<Workflow>(`/crew/runs/${id}/workflow`, 'POST')
          await loadWorkspace(); setDraft(value); setWorkflowId(value.id); setRunId(undefined); setDetail(undefined); setCursor(null); setDirty(false)
          setSelected(value.graph.nodes.find(node => node.agent)?.id ?? ''); setEdit(); inform('已保存为固定工作流草稿')
        }}/> : <ProjectOverview workspace={workspace} onProject={openProjects} onReview={() => openPending()} onWorkflow={() => { if (mobile) setScreen('flows'); else setEdit() }}/> :
      mobileScreen === 'canvas' && draftFlow && currentGraph ? <>
        <div className="workflow-header">
          <div className="workflow-title"><button className="appearance-trigger" title="编辑图标与颜色" aria-label="编辑图标与颜色" onClick={() => setAppearanceId(draftFlow.id)}><WorkflowEmblem id={draftFlow.id} appearance={draftFlow.appearance} size={23}/></button><div>
            <div className="breadcrumbs"><span>工作流编辑</span><ChevronRight size={12}/><span>{workflowLabel(draftFlow, workspace.flows)}</span></div>
            <div className="title-line"><h1>{draftFlow.name}</h1><span className="version-tag">{dirty ? '未保存' : draftFlow.published ? (draftFlow.publishedRevision && draftFlow.revision !== draftFlow.publishedRevision ? `草稿 · v${draftFlow.published} 已发布` : `v${draftFlow.published} 已发布`) : '草稿'}</span></div>
          </div></div>
          <div className="workflow-actions">
            <div className="mode-switch" aria-label="工作流视图"><button disabled={!!draftFlow.archivedAt} aria-pressed={editing && !draftFlow.archivedAt} onClick={setEdit}><Edit3 size={14}/>编辑流程</button><button aria-pressed={!editing || !!draftFlow.archivedAt} onClick={() => { setEditing(false); setTab('run') }}><Eye size={15}/>执行回放</button></div>
            <button className="button" onClick={() => {
              void save().then(() => openOperationsScene(run?.workflowId === draftFlow.id ? run : undefined, draftFlow.id)).catch(handleError)
            }}><UsersRound size={15}/>{run?.workflowId === draftFlow.id ? '同一次任务 · 协作现场' : '打开协作项目'}</button>
            {dirty && <button className="button save-button" onClick={() => void save().then(() => inform('已保存')).catch(handleError)}>保存</button>}
            {!draftFlow.archivedAt && <><button className="button button--play" onClick={() => openRun()}><Play size={15}/>试跑工作流</button>
            <button className="button button--primary publish-button" onClick={() => void publish().catch(handleError)}><Upload size={15}/>发布流程版本</button></>}
            <div className="header-popover"><button className="button button--square" title="更多工作流操作" aria-label="更多工作流操作" aria-expanded={menu === 'more'} onClick={() => setMenu(menu === 'more' ? undefined : 'more')}><MoreHorizontal size={20}/></button>
              {menu === 'more' && <div className="menu menu--flow">
                <button onClick={() => menuAction(() => setAppearanceId(draftFlow.id))}><Layers2 size={16}/>编辑图标与颜色</button>
                {!draftFlow.archivedAt && <><button onClick={() => menuAction(() => setModal('rename'))}><Edit3 size={16}/>重命名</button>
                <button onClick={() => menuAction(() => setModal('schedules'))}><Clock3 size={16}/>定时运行</button></>}
                {(draftFlow.archivedAt || ![...xhsProjectWorkflows, instagramId, wechatOperationId, ...templates.map(item => item.id)].includes(draftFlow.id)) &&
                  <button onClick={() => menuAction(() => { void save().then(() => api<Workflow>(`/workflows/${draftFlow.id}/archive`, 'PUT', { archived: !draftFlow.archivedAt }))
                    .then(value => { applyDraft(value); void loadWorkspace(); inform(value.archivedAt ? '已归档，可从目录恢复。' : '工作流已恢复。') }).catch(handleError) })}><Layers2 size={16}/>{draftFlow.archivedAt ? '恢复工作流' : '归档工作流'}</button>}
                {draftFlow.published && !draftFlow.archivedAt && <button onClick={() => menuAction(() => openRun(undefined, true))}><Play size={16}/>运行已发布版本</button>}
                <button onClick={() => menuAction(() => setModal('export'))}><ArrowDownToLine size={16}/>导出分享包</button>
                <button onClick={() => menuAction(() => setModal('import'))}><Upload size={16}/>导入分享包</button>
                <button onClick={() => menuAction(() => setModal('connections'))}><LogOut size={16}/>模型接入</button>
              </div>}
            </div>
          </div>
        </div>
        <main className={`workspace ${inspectorOpen ? '' : 'workspace--wide'} ${sidebarOpen ? '' : 'workspace--sidebar-hidden'}`}>
          {sidebarOpen && <Sidebar flows={workspace.flows} workflow={draftFlow} selectedRun={runOnCanvas} runs={workspace.runs} selectRun={selectRun}
            onSelect={id => void selectWorkflow(id).catch(handleError)} onAdd={editable ? addStep : undefined} onAddPreset={editable ? addResearchPreset : undefined} onNew={() => setModal('new')} onLink={editable ? () => setModal('link') : undefined} onBuild={() => { setBuilderOperations(false); setModal('builder') }} agents={workspace.agents} skills={workspace.skills}/>}
          <div className="work-area">
            <div className="canvas-header"><div><button className="icon-button" aria-label={sidebarOpen ? '收起工作流目录' : '打开工作流目录'} title={sidebarOpen ? '收起工作流目录' : '打开工作流目录'} aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(!sidebarOpen)}>{sidebarOpen ? <PanelLeftClose size={16}/> : <PanelLeftOpen size={16}/>}</button><GitBranch size={16}/><strong>{editable ? '编辑工作流' : runOnCanvas ? '执行视图' : draftFlow.archivedAt ? '归档预览' : '执行视图'}</strong>{runOnCanvas && <span className="view-tag">{runOnCanvas.mode === 'sample' ? '样例运行' : `运行 ${runOnCanvas.id.slice(0, 7)}`}</span>}</div>
              <div>{editable && currentGraph.nodes.length > 1 && <button className="button button--small" onClick={() => {
                changeGraph(spaceGraph(currentGraph)); setLayoutRevision(value => value + 1)
              }}>整理布局</button>}{workflowApprovals.length > 0 && <button className="canvas-pending" onClick={() => openPending(workflowApprovals[0])}><ShieldIcon/>{workflowApprovals.length} 项待审批<ChevronRight size={14}/></button>}
                {!inspectorOpen && <button className="icon-button" aria-label="打开节点详情" onClick={() => setInspectorOpen(true)}><PanelRightOpen size={17}/></button>}</div>
            </div>
            <Suspense fallback={<div className="canvas" aria-busy="true"/>}><Canvas graph={currentGraph} selected={selected} activeEdges={activeEdges} states={states} latest={runOnCanvas ? event : undefined} editable={editable}
              onSelect={focusStep} onConnect={linkSteps} onPosition={(id, position) => changeGraph({ ...draftFlow.graph, nodes: draftFlow.graph.nodes.map(node => node.id === id ? { ...node, position } : node) })}
              onAdd={(kind, position, asset) => addStep(kind, position, workspace.agents.find(agent => agent.id === asset))}
              onSkill={(id, skillId) => { const skill = workspace.skills.find(item => item.id === skillId); if (skill) attachSkill(id, skill) }}
              onDelete={removeSteps} resetKey={workflowId + (runOnCanvas?.id ?? 'draft') + '/' + layoutRevision} locate={locate}/></Suspense>
            <Timeline run={runOnCanvas} events={runOnCanvas ? actualEvents : []} cursor={cursor} onCursor={setCursor} onNode={id => focusStep(id, true)}/>
          </div>
          {inspectorOpen && <Inspector run={runOnCanvas} onSkill={openSkill} onImportSkill={openSkillImport} step={step} state={states[selected]} tab={tab} onTab={setTab} onClose={() => setInspectorOpen(false)} onChange={node => changeGraph({ ...draftFlow.graph, nodes: draftFlow.graph.nodes.map(item => item.id === node.id ? node : item) })}
            onApprove={() => openPending(workspace.approvals.find(item => item.nodeId === selected && item.runId === runId))}
            onTest={() => openRun(step)} onRetry={() => { if (runId) void api<RunDetail>(`/runs/${runId}/retry/${selected}`, 'POST').then(setDetail).catch(handleError) }}
            onAsset={() => { if (step?.agent) void api('/agents', 'POST', { name: step.name, description: step.description, config: step.agent }).then(loadWorkspace).then(() => inform('已保存到 Agent 市场')).catch(handleError) }}
            onDelete={() => removeSteps([selected], [])} skills={workspace.skills} connections={workspace.connections} onConnections={() => setModal('connections')} editable={editable} events={cursor === null ? actualEvents : actualEvents.slice(0, cursor + 1)}/>}
        </main>
      </> : mobileScreen === 'agents' || mobileScreen === 'skills' ? <Library connections={workspace.connections} onRefreshSkills={loadWorkspace} kind={mobileScreen} agents={workspace.agents} skills={workspace.skills} workflowName={draftFlow?.archivedAt ? undefined : draftFlow?.name}
        onAgent={agent => addStep('agent', undefined, agent)} onSkill={openSkill} onImport={() => openSkillImport()} onNewSkill={() => setModal('skill-editor')} onConnectors={() => setModal('connections')} onProfile={openProfile}/> :
        mobileScreen === 'inbox' ? <main className="page-shell mobile-page review-page"><div className="page-heading"><div><h1>审核</h1><p>{workspace.approvals.length ? `${workspace.approvals.length} 项等你确认` : '查看各项目送审的交付。'}</p>{reviewProject && <button className="back-link" onClick={() => { setProjectId(reviewProject); setScreen('crew') }}><ArrowLeft size={15}/>返回项目</button>}</div><div className="page-heading-icon"><Inbox size={23}/></div></div>
          <ReviewInbox key={`${reviewProject}/${targetApproval}`} workspace={workspace} initialProject={reviewProject} initialItem={targetApproval} onDecision={decide} onRefresh={loadWorkspace} onOpen={item => void openReviewRun(item)}/>
        </main> : mobileScreen === 'runs' ? runId ? run && detail ? <RunReport key={run.id} detail={detail} onSkill={openSkill} approvals={workspace.approvals} onDecision={decide}
          onBack={projectId ? () => {
            const parent = ['crew', projectId, runId ?? '', projectView === 'notes' ? '' : projectView].join('/')
            if (history.state?.from === parent) history.back(); else setScreen('crew')
          } : openHistory} backLabel={projectId ? '返回项目详情' : undefined} onResearch={id => { setResearchId(id); setModal('research') }} onRetry={id => void retryStep(id)} onOpenRun={selectRun}
          onOpen={() => openOperationsScene(run)}
          onCanvas={!mobile && workspace.flows.some(flow => flow.id === run.workflowId) ? () => useRun(run) : undefined}/>
          : <main className="page-shell"><button className="back-link" onClick={openHistory}><ArrowLeft size={15}/>全部运行</button><p className="muted">正在加载运行详情…</p></main>
          : <RunHistory revision={workspace.runs} filters={historyFilters} onFilter={setHistoryFilters} onSelect={item => selectRun(item.id)}/> :
        <main className="page-shell mobile-page"><div className="page-heading"><div><h1>工作流</h1><p>{mobile ? '启动一个已发布的版本。' : '选择工作流或从空白画布开始。'}</p></div>{!mobile && <button className="button button--primary" onClick={() => setModal('new')}><Plus size={16}/>新建</button>}</div>
          {workspace.flows.length ? workflowGroups(workspace.flows).filter(group => group.label !== '已归档').map(group => <section className="list-table" key={group.label}><h2 className="workflow-group-title">{group.label}</h2>{group.items.map(flow => <div className="record-row" key={flow.id}><button className="appearance-trigger" aria-label={`编辑 ${flow.name} 的图标与颜色`} onClick={() => setAppearanceId(flow.id)}><WorkflowEmblem id={flow.id} appearance={flow.appearance}/></button><span><strong>{flow.name}</strong><small>{flow.published ? `已发布 v${flow.published}` : '草稿'}</small></span>
            <button className="button button--small" disabled={mobile && !flow.published} onClick={() => { if (mobile) { setDraft(flow); setWorkflowId(flow.id); openRun(undefined, true) } else void selectWorkflow(flow.id).catch(handleError) }}>{mobile ? <Play size={14}/> : <ArrowRight size={14}/>} {mobile ? '运行' : '打开'}</button>
          </div>)}</section>) : <Empty title="暂无工作流" detail="创建工作流后即可开始搭建。"/>}
        </main>}
    <MobileNavigation screen={mobileScreen} pending={workspace.approvals.length} onScreen={value => { if (value === 'runs') openHistory(); else if (value === 'crew') openProjects(); else if (value === 'inbox') openPending(); else setScreen(value) }}/>
    {appearanceFlow && <WorkflowAppearanceDialog key={appearanceFlow.id} flow={appearanceFlow} onClose={() => setAppearanceId(undefined)} onSave={async (appearance: WorkflowAppearance | null) => {
      const saved = await api<Workflow>(`/workflows/${appearanceFlow.id}/appearance`, 'PUT', appearance)
      setWorkspace(previous => ({ ...previous, flows: previous.flows.map(flow => flow.id === saved.id ? { ...flow, appearance: saved.appearance } : flow) }))
      setDraft(previous => previous?.id === saved.id ? { ...previous, appearance: saved.appearance } : previous)
      setAppearanceId(undefined); inform('外观已保存')
    }}/>}
    {toast && <div className={`toast ${toast.error ? 'toast--error' : ''}`} role={toast.error ? 'alert' : 'status'}>{toast.error ? <WifiOff size={17}/> : <Check size={17}/>}<span>{toast.text}</span><button className="icon-button" aria-label="关闭通知" onClick={() => setToast(undefined)}>×</button></div>}
    {modal === 'research' && <ResearchLibrary initialId={researchId} onRun={id => { selectRun(id); setScreen('runs'); setModal(undefined) }} onAnalyze={async id => {
      const result = await api<RunDetail>('/research/' + id + '/analyze', 'POST')
      selectRun(result.run.id); setDetail(result); setScreen('runs'); setModal(undefined)
    }} onClose={() => setModal(undefined)} onUse={asset => {
      const flow = workspace.flows.find(item => item.id === instagramId)
      if (!flow) return
      void save().then(saved => {
        setDraft(saved?.id === flow.id ? saved : flow); setWorkflowId(flow.id)
        setRunId(undefined); setDetail(undefined); setScreen('crew')
        setProjectId(instagramId)
        openRun(undefined, false, asset)
      }).catch(handleError)
    }}/>}
    {modal === 'xiaohongshu' && <XiaohongshuDesk initialTopic={xhsWatchTopic} initialView={xhsSettingsView} onClose={() => setModal(undefined)}
      onEvidence={id => { setResearchId(id); setModal('research') }}/>}
    {modal === 'run' && draftFlow && <RunForm pilotTopic={xhsPilotTopic} initialAsset={runResearch} workflow={draftFlow} step={testNode} instagramConnected={workspace.instagramConnected} historical={testNode && attemptOf(run?.nodes[testNode.id]) ? run : undefined} published={usePublished} onClose={() => setModal(undefined)} onRun={launch}/>}
    {modal === 'link' && draftFlow && <LinkForm graph={draftFlow.graph} onClose={() => setModal(undefined)} onLink={linkSteps}/>}
    {modal === 'builder' && <Builder operations={builderOperations} onClose={() => setModal(undefined)} onWatch={topic => { setXhsWatchTopic(topic); setModal('xiaohongshu') }}
      onAccountPlan={() => { openProjects(xhsOperationId); inform('运营方案已应用，下一次开始运营时生效。') }} onOpen={async flow => {
      if (dirty) await save()
      await loadWorkspace(); setWorkflowId(flow.id); setDraft(flow); setDirty(false); setRunId(undefined); setDetail(undefined); setCursor(null)
      setSelected(flow.graph.nodes[0]?.id ?? ''); setModal(undefined)
      if (mobile) { setScreen('flows'); openRun() } else setEdit()
    }} connections={workspace.connections}/>}
    {modal === 'agent-profile' && <AgentEditor agent={agentDetail} skills={workspace.skills} connections={workspace.connections} onClose={() => setModal(undefined)} onSave={async asset => {
      await api(agentDetail ? `/agents/${agentDetail.id}` : '/agents', agentDetail ? 'PATCH' : 'POST', asset)
      await loadWorkspace(); setModal(undefined); inform('已保存角色档案')
    }}/>}
    {modal === 'skill-editor' && <SkillEditor onClose={() => setModal(undefined)} onSaved={async () => { await loadWorkspace(); setModal(undefined); inform('Skill 已创建') }}/>}
    {modal === 'skill-import' && <SkillImport connections={workspace.connections} onClose={() => setModal(undefined)} onImported={async skill => {
      await loadWorkspace()
      if (skillImportNode && skill.kind !== 'guide') {
        attachSkill(skillImportNode, skill)
        setModal(undefined)
      } else {
        openSkill(skill)
        inform('Skill 已导入')
      }
    }}/>}
    {(modal === 'connections' || modal === 'platforms' || modal === 'research-tools' || modal === 'data-sources') && <Dialog title="工作台设置" onClose={() => setModal(undefined)} wide>
      <div className="settings-tabs" aria-label="设置分类">
        <button className="button" aria-pressed={modal === 'connections'} onClick={() => setModal('connections')}>模型接入</button>
        <button className="button" aria-pressed={modal === 'platforms'} onClick={() => { setFocusXhs(false); setFocusWechat(false); setModal('platforms') }}>平台接入</button>
        <button className="button" aria-pressed={modal === 'research-tools'} onClick={() => setModal('research-tools')}>研究与风控</button>
        <button className="button" aria-pressed={modal === 'data-sources'} onClick={() => setModal('data-sources')}>数据来源</button>
      </div>
      {modal === 'connections' && <Connections values={workspace.connections} onSaved={loadWorkspace}/>}
      {modal === 'platforms' && <><PlatformAccounts onlyWechat={focusWechat && !focusXhs} onlyXhs={focusXhs}
        xhsProject={activeProject && (activeProject === xhsOperationId || activeProject.startsWith('xhs-project-')) ? activeProject : undefined}
        auth={initial<string>('auth', '')} onWechatSaved={() => setPlatformRevision(value => value + 1)}/>
        {!(focusWechat || focusXhs) && <><SocialPlatforms onSaved={loadWorkspace}/><ResearchTools projectId={activeProject}/></>}</>}
      {modal === 'research-tools' && <ResearchTools projectId={activeProject}/>}
      {modal === 'data-sources' && <div className="connections-list">
        <section className="connection-card"><h3>公开网页搜索</h3><p>自动运营会按领域搜集公开候选。带可比较指标的内容进入排名，结果会保存到团队资产。</p>
          <div className="row-actions"><span>{workspace.connections.deepseek ? 'DeepSeek 已配置' : '需要配置 DeepSeek'}</span><button className="button button--small" onClick={() => setModal('connections')}>配置搜索所用密钥</button></div></section>
        <section className="connection-card"><h3>平台官方数据</h3><p>公开调研优先尝试已配置的 X 近期搜索或抖音官方热点。授权账号快照可单独复用。</p>
          <div><button className="button button--small" onClick={() => setModal('platforms')}>查看平台接入</button></div></section>
        <section className="connection-card"><h3>团队资料</h3><p>可复用研究版本，也可补充自己的数据文件。</p>
          <div><button className="button button--small" onClick={() => { setResearchId(undefined); setModal('research') }}>查看团队资产</button></div></section>
      </div>}
    </Dialog>}
    {modal === 'schedules' && draftFlow && <Schedules key={draftFlow.id} workflow={draftFlow} onPublish={async () => {
      const flow = await save() ?? draftFlow
      const value = await api<Workflow>(`/workflows/${flow.id}/publish`, 'POST')
      applyDraft(value)
    }} onClose={() => setModal(undefined)}/>}
    {modal === 'pending' && <Dialog title="审核" onClose={() => setModal(undefined)} wide><ReviewInbox key={`${reviewProject}/${targetApproval}`} workspace={workspace}
      initialProject={reviewProject} initialItem={targetApproval} onDecision={decide} onRefresh={loadWorkspace} onOpen={item => void openReviewRun(item)}/></Dialog>}
    {modal === 'skill-detail' && skillDetail && <SkillDetail key={skillDetail.id} skill={skillDetail} onRevised={skill => { openSkill(skill); void loadWorkspace() }} agents={workspace.agents} onAgent={agent => {
      openProfile({ ...agent, config: { ...agent.config, skills: [...agent.config.skills.filter(item => item.id !== skillDetail.id), skillDetail] } })
    }} steps={draftFlow?.graph.nodes.filter(item => item.agent) ?? []} onBind={id => { attachSkill(id, skillDetail); setModal(undefined) }} onClose={() => setModal(undefined)}/>}
    {(modal === 'new' || modal === 'rename') && <NameDialog title={modal === 'new' ? '新建工作流' : '重命名工作流'} initialName={modal === 'rename' ? draftFlow?.name : ''} initialDescription={modal === 'rename' ? draftFlow?.description : ''} onClose={() => setModal(undefined)} onSubmit={async (name, description) => {
      if (modal === 'new') { await save(); await create(name, description); return }
      if (!draftFlow) return
      applyDraft(await api(`/workflows/${draftFlow.id}`, 'PATCH', { name, description, graph: draftFlow.graph, revision: draftFlow.revision })); setModal(undefined)
    }}/>}
    {modal === 'export' && draftFlow && <ExportDialog onClose={() => setModal(undefined)} onExport={async () => {
      const saved = await save() ?? draftFlow
      downloadJson(await api(`/workflows/${saved.id}/package`, 'POST', {}), `${saved.name}.workflow.json`)
      setModal(undefined); inform('已导出工作流包')
    }}/>}
    {modal === 'import' && <ImportDialog onClose={() => setModal(undefined)} onImport={async data => {
      const value = await api<Workflow>('/packages', 'POST', data)
      await loadWorkspace(); setWorkflowId(value.id); setDraft(value); setDirty(false); setEditing(true); setTab('config'); setRunId(undefined); setDetail(undefined); setModal(undefined); setScreen('canvas')
    }}/>}
  </div>
}

function ShieldIcon() { return <Bell size={14}/> }

function NameDialog({ title, initialName, initialDescription, onClose, onSubmit }: {
  title: string; initialName?: string; initialDescription?: string; onClose: () => void; onSubmit: (name: string, description: string) => Promise<void>
}) {
  const [name, setName] = useState(initialName ?? '')
  const [description, setDescription] = useState(initialDescription ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Dialog title={title} onClose={onClose}><form className="stack form-stack" onSubmit={event => { event.preventDefault(); setBusy(true); void onSubmit(name.trim(), description.trim()).catch(cause => setError(cause.message)).finally(() => setBusy(false)) }}>
    <label>名称<input value={name} onChange={event => setName(event.target.value)} required maxLength={100}/></label>
    <label>描述<textarea rows={3} value={description} onChange={event => setDescription(event.target.value)} maxLength={1000}/></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button type="submit" className="button button--primary" disabled={busy || !name.trim()}>保存</button></div>
  </form></Dialog>
}

function ExportDialog({ onClose, onExport }: { onClose: () => void; onExport: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Dialog title="导出工作流分享包" detail="包包含节点、连线与允许分享的 Skill 和资料。" onClose={onClose}><form className="stack form-stack" onSubmit={event => {
    event.preventDefault(); setBusy(true); setError('')
    void onExport().catch(cause => setError(cause.message)).finally(() => setBusy(false))
  }}>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button className="button button--primary" type="submit" disabled={busy}><ArrowDownToLine size={15}/>下载分享包</button></div>
  </form></Dialog>
}

function ImportDialog({ onClose, onImport }: { onClose: () => void; onImport: (data: unknown) => Promise<void> }) {
  const [file, setFile] = useState<File>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Dialog title="导入工作流包" detail="导入后会获得独立草稿，可配置模型和输入后运行。" onClose={onClose}><form className="stack form-stack" onSubmit={event => {
    event.preventDefault(); if (!file) return; setBusy(true)
    if (file.size > 2_000_000) { setError('分享包不能超过 2 MB。'); setBusy(false); return }
    void file.text().then(JSON.parse).then(onImport).catch(cause => setError(cause.message)).finally(() => setBusy(false))
  }}>
    <label>工作流分享包<input type="file" accept=".json,application/json" onChange={event => setFile(event.target.files?.[0])}/></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button className="button button--primary" type="submit" disabled={!file || busy}><Upload size={15}/>导入</button></div>
  </form></Dialog>
}

function Login({ onLogin }: { onLogin: () => Promise<void> }) {
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    void api('/login', 'POST', { password: secret }).then(onLogin).catch(cause => setError(cause.message)).finally(() => setBusy(false))
  }
  return <main className="login-page"><form className="stack form-stack login-card" onSubmit={submit}><Mark/><h1>多 Agent 工作台</h1>
    <label>工作台密码<input type="password" autoComplete="current-password" required value={secret} onChange={event => setSecret(event.target.value)}/></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button type="submit" className="button button--primary" disabled={busy}>登录<ArrowRight size={16}/></button>
  </form></main>
}
