import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Activity, ArrowRight, BookOpen, ClipboardCheck, FileText, Headphones, Image, Layers2, PenLine, Search, X } from 'lucide-react'
import { captainProfile, profileFor } from '../shared/personas.ts'
import { attemptEvents, eventActor, stateLabel, sumUsage } from '../shared/observability.ts'
import { attemptOf, formatSpan, type Data, type Graph, type RunDetail, type RunEvent, type SavedAgent, type Skill, type Step } from '../shared/workbench.ts'
import { Character } from './Character.tsx'
import { Badge } from './visual.tsx'
import { NodeEvidence, PendingEvidence, SkillBindings } from './NodeEvidence.tsx'
import { RolePeek } from './RolePeek.tsx'
import { usageLabel } from './RunEvidence.tsx'

const stationIcons = { headset: Headphones, pen: PenLine, search: Search, image: Image, layout: Layers2 } as const

function excerpt(data?: Data) {
  if (!data) return ''
  for (const key of ['feedback', 'text', 'message', 'brief', 'query', 'description', 'topic']) {
    if (typeof data[key] === 'string' && data[key]) return data[key].replace(/\s+/g, ' ').slice(0, 180)
  }
  if (data.image) return '图片已保存，可以打开查看。'
  return Object.keys(data).length ? `包含 ${Object.keys(data).length} 项结构化数据` : ''
}

export function CrewStage({ detail, graph, agents, captainActivity, onProfile, onInspect, onSkill, onEdit, onArtifact, onApproval, onAssets }: {
  detail?: RunDetail; graph?: Graph; agents: SavedAgent[]; captainActivity: string; onProfile: (id: string) => void;
  onInspect: (id: string) => void; onSkill: (skill: Skill) => void; onEdit: (agent: SavedAgent) => void; onArtifact: (eventId?: number) => void; onApproval: () => void; onAssets?: () => void
}) {
  const [pinned, setPinned] = useState<string>()
  const [assignment, setAssignment] = useState('')
  const [hover, setHover] = useState<{ id: string; anchor: HTMLButtonElement }>()
  const [clock, setClock] = useState(Date.now)
  const [routes, setRoutes] = useState<Map<string, string>>(new Map)
  const scene = useRef<HTMLDivElement>(null)
  const monitor = useRef<HTMLElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const { run, events = [] } = detail ?? {}
  const steps = run?.graph ?? graph
  const stationId = (step?: Step) => step?.agent ? graph ? step.id : step.agentId : undefined
  const rosterKey = JSON.stringify(agents.map(agent => agent.id))
  const live = run?.status === 'running' || run?.status === 'queued'
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => setClock(Date.now()), 400)
    return () => window.clearInterval(timer)
  }, [live])

  useLayoutEffect(() => {
    const element = scene.current
    if (!element) return
    function measure() {
      if (!element) return
      const frame = element.getBoundingClientRect()
      const points = new Map(Array.from(element.querySelectorAll<HTMLElement>('[data-station-anchor]')).map(anchor => {
        const rect = anchor.getBoundingClientRect()
        return [anchor.dataset.stationAnchor!, {
          x: rect.x - frame.x + rect.width / 2, y: rect.y - frame.y + rect.height / 2,
          left: rect.left - frame.x, right: rect.right - frame.x, top: rect.top - frame.y, bottom: rect.bottom - frame.y,
        }]
      }))
      const roster = element.querySelector('.station-roster')?.getBoundingClientRect()
      if (!roster) return
      const left = roster.left - frame.x - 6
      const right = roster.right - frame.x + 6
      const aisle = roster.x - frame.x + roster.width / 2
      const floor = roster.bottom - frame.y + 6
      const paths = new Map<string, string>()
      for (const [from, source] of points) for (const [to, target] of points) {
        if (from === to || from === 'handover') continue
        let route: string
        if (to === 'handover' && target.top > floor) {
          const lane = source.x < aisle ? left : right
          const start = source.x < aisle ? source.left : source.right
          route = `M${start},${source.y} H${lane} V${floor} H${target.x} V${target.top}`
        } else if (to === 'handover') {
          route = source.x > aisle ? `M${source.right},${source.y} H${right} V${target.y} H${target.left}` :
            `M${source.right},${source.y} H${aisle} V${floor} H${right} V${target.y} H${target.left}`
        } else if (target.top >= source.bottom && target.top - source.bottom <= 28) {
          const lane = (source.bottom + target.top) / 2
          route = `M${source.x},${source.bottom} V${lane} H${target.x} V${target.top}`
        } else {
          const start = source.x < aisle ? source.right : source.left
          const end = target.x < aisle ? target.right : target.left
          route = `M${start},${source.y} H${aisle} V${target.y} H${end}`
        }
        paths.set(JSON.stringify([from, to]), route)
      }
      setRoutes(paths)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [rosterKey])

  const handoffs = events.flatMap(event => {
    if (event.kind !== 'edge') return []
    if (!run) return []
    const source = eventActor(run, event)
    if (!source || !stationId(source)) return []
    const target = run?.graph.nodes.find(step => step.id === event.nodeId)
    const to = stationId(target) ?? 'handover'
    return [{ event, source, to, target }]
  })
  const plannedPaths = graph?.edges.flatMap(edge => {
    const source = graph.nodes.find(step => step.id === edge.from)
    const target = graph.nodes.find(step => step.id === edge.to)
    if (!stationId(source) || !stationId(target)) return []
    const path = routes.get(JSON.stringify([stationId(source), stationId(target)]))
    return path ? [{ id: edge.id, path, complete: run?.activeEdges.includes(edge.id) ?? false }] : []
  }) ?? []
  const recent = handoffs.at(-1)
  const activePaths = handoffs.filter(({ event }) => Date.now() - event.at < 1600).slice(-3)
  const approval = run?.graph.nodes.find(step => step.kind === 'approval' && run.nodes[step.id].status === 'approval')
  const artifacts = run?.graph.nodes.flatMap(step => {
    const attempt = attemptOf(run.nodes[step.id])
    return (step.agent || step.kind === 'output') && attempt?.output ? [{ result: attempt.output, at: attempt.endedAt ?? 0 }] : []
  }).sort((a, b) => b.at - a.at) ?? []
  const currentDelivery = approval ? attemptOf(run?.nodes[approval.id])?.input : artifacts[0]?.result
  const deliveryImage = currentDelivery?.image
  const picture = typeof deliveryImage === 'object' && deliveryImage && 'url' in deliveryImage && typeof deliveryImage.url === 'string' &&
    /^\/api\/(artifacts|samples)\/[a-z\d._-]+$/i.test(deliveryImage.url) ? deliveryImage.url : undefined
  const working = run?.graph.nodes.filter(step => step.kind === 'agent' && run.nodes[step.id]?.status === 'running').length ?? 0
  const finished = run?.graph.nodes.filter(step => step.kind === 'agent' && run.nodes[step.id]?.status === 'success').length ?? 0
  const identity = (step: Step) => step.agent ? profileFor(step.agent, step.name).name : step.name

  function station(agent: SavedAgent, assignment?: string) {
    const tasks = steps?.nodes.filter(step => stationId(step) === agent.id) ?? []
    const step = tasks.find(step => step.id === assignment) ?? tasks.find(step => run?.nodes[step.id]?.status === 'running') ??
      tasks.find(step => ['queued', 'failed', 'interrupted'].includes(run?.nodes[step.id]?.status ?? 'idle')) ??
      tasks.findLast(step => run?.nodes[step.id]?.status === 'success') ?? tasks[0]
    const state = step && run?.nodes[step.id]
    const attempt = attemptOf(state)
    const waiting = step && state?.status === 'idle' ? run?.graph.edges.filter(edge => edge.to === step.id)
      .map(edge => run.graph.nodes.find(item => item.id === edge.from))
      .flatMap(parent => parent && !['success', 'skipped'].includes(run.nodes[parent.id].status) ? [identity(parent)] : []).join('、') : ''
    const text = state?.status === 'idle' && waiting ? `等待 ${waiting}` : state?.reason && state.reason !== '节点进入执行队列' && state.status !== 'running' ? state.reason : attempt?.activity
    const collaborators = step ? steps?.edges.filter(edge => edge.to === step.id).flatMap(edge => {
      const source = steps.nodes.find(node => node.id === edge.from)
      return source ? [{ id: edge.id, name: identity(source), arrived: run?.activeEdges.includes(edge.id) ?? false }] : []
    }) : undefined
    const phaseData = step && attempt ? attemptEvents(events, step, attempt).findLast(event => event.output)?.output : undefined
    const resultPreview = excerpt(attempt?.output) || (phaseData?.text || phaseData?.image ? excerpt(phaseData) : '')
    const elapsed = attempt ? formatSpan((attempt.endedAt ?? Math.max(clock, attempt.startedAt)) - attempt.startedAt) : undefined
    return { step, steps: tasks, state, attempt, phaseData, text, elapsed, collaborators, preview: resultPreview || excerpt(attempt?.input), previewLabel: resultPreview ? '产物预览' : '输入预览' }
  }

  const inspected = agents.find(agent => agent.id === pinned)
  const pinnedStation = inspected ? station(inspected, assignment) : undefined
  const hovered = agents.find(agent => agent.id === hover?.id && agent.id !== pinned)
  const readout = hovered ? station(hovered) : undefined
  const profile = inspected ? profileFor(inspected.config, inspected.name) : undefined

  return <div className="crew-stage crew-stage--monitor">
    <div className="crew-stage-header"><span><Activity size={16}/><strong>协作现场</strong></span>
      {run ? <span><small>{finished} 项已交付</small>{working > 1 && <small className="stage-parallel">{working} 路并行</small>}<Badge status={run.status}/></span> : <small>{agents.length} 位成员待命</small>}
    </div>
    {graph ? <div className="stage-captain stage-fixed"><Activity size={17}/><strong>项目分工</strong><span>点击成员查看负责的工作与交付。</span></div> :
    <button className="stage-captain" type="button" onClick={() => onProfile('captain')}><Character flavor="captain" size="small" status={live ? 'running' : 'idle'}/>
      <strong>{captainProfile.name}</strong><span>{captainActivity}</span><ArrowRight size={14}/></button>}
    <div className="station-scene" data-fixed={Boolean(graph?.nodes.some(step => step.id === 'ig-research'))} ref={scene}>
      <svg className="station-routes" aria-hidden="true">
        {plannedPaths.map(({ id, path, complete }) => <path key={id} className="station-planned" data-complete={complete} d={path}/>)}
        {activePaths.map(({ event, source, to }) => {
          const path = routes.get(JSON.stringify([stationId(source), to]))
          return path ? <g className="station-transfer" data-flavor={source.agent?.avatar} key={event.id}>
            <path d={path}/><circle className="station-packet" r="4"><animateMotion path={path} dur=".8s" fill="freeze"/></circle>
          </g> : null
        })}
      </svg>
      <div className="station-roster">
        {agents.map(agent => {
          const { state, text, preview, previewLabel, step, attempt, collaborators } = station(agent)
          const name = profileFor(agent.config, agent.name).name
          const flavor = agent.config.avatar
          const Icon = stationIcons[flavor as keyof typeof stationIcons] ?? BookOpen
          const status = state?.status ?? 'idle'
          const active = pinned === agent.id
          const showPeek = hover?.id === agent.id && !active
          return <div className="station-slot" data-station={agent.id} key={agent.id} onPointerLeave={() => setHover(value => value?.id === agent.id ? undefined : value)}>
            <button type="button" className="station-button" data-flavor={flavor} data-station-anchor={agent.id} aria-label={`${name} · ${stateLabel(state)} · 查看工作详情`} aria-pressed={active} aria-describedby={showPeek ? `station-peek-${agent.id}` : undefined}
              onPointerEnter={event => { if (event.pointerType === 'mouse') setHover({ id: agent.id, anchor: event.currentTarget }) }} onFocus={event => setHover({ id: agent.id, anchor: event.currentTarget })}
              onBlur={() => setHover(value => value?.id === agent.id ? undefined : value)}
              onKeyDown={event => { if (event.key === 'Escape') { setHover(undefined); setPinned(undefined) } }}
              onClick={event => {
                opener.current = event.currentTarget
                setAssignment(''); setHover(undefined); setPinned(active ? undefined : agent.id)
                if (!active) onInspect(agent.id)
                if (!active) requestAnimationFrame(() => {
                  monitor.current?.scrollIntoView({ block: 'nearest' }); monitor.current?.focus({ preventScroll: true })
                })
              }}>
              <span className="station-card-person">
                <span className="station-portrait" data-flavor={flavor} data-state={status}>
                  <Icon className="station-prop" size={24} aria-hidden="true"/><Character flavor={flavor} look={agent.config.look} status={status}/>
                </span>
                <span><strong>{name}</strong><small className="station-role">{agent.config.role || agent.name}</small></span>
              </span>
              <span className="station-card-work">
                <Badge status={status}>{stateLabel(state)}</Badge>
                <strong>{step && step.name !== agent.config.role ? step.name : profileFor(agent.config, agent.name).specialty}</strong>
                {text && <small className="station-task">{text}</small>}
                {!!collaborators?.length && <small className="station-dependencies">
                  {collaborators.map(parent => <span key={parent.id} data-arrived={parent.arrived}><ArrowRight size={11}/>{parent.name} · {parent.arrived ? '已交接' : '待交接'}</span>)}
                </small>}
                {previewLabel === '产物预览' && preview && <small className="station-card-preview">{preview}</small>}
              </span>
              <span className="station-card-foot"><span><BookOpen size={13}/>{agent.config.skills.length} 个 Skill</span>
                <span>{attempt?.usage.length ? usageLabel(sumUsage(attempt.usage)) : '详情'}<ArrowRight size={14}/></span>
              </span>
            </button>
          </div>
        })}
      </div>
      <div className="station-handover" data-station-anchor="handover">
        <div className="station-output-icon" data-approval={!!approval}>
          {picture ? <img src={picture} alt="交付配图预览"/> : approval ? <ClipboardCheck size={36}/> : currentDelivery ? <FileText size={36}/> : <Layers2 size={36}/>}
        </div>
        <div className="station-handover-meta"><strong>{approval ? '等待你确认' : '团队交付'}</strong>
          <p>{approval ? approval.name : artifacts.length ? `已收到 ${artifacts.length} 份产物` : '产物就绪后汇总在这里'}</p>
          {currentDelivery && typeof currentDelivery.text === 'string' && <p className="station-handover-excerpt">{currentDelivery.text}</p>}
        </div>
        {approval ? <button className="button button--small" onClick={onApproval}>打开验收<ArrowRight size={14}/></button> :
          artifacts.length > 0 && <button className="button button--small" onClick={() => onArtifact()}>查看产物<ArrowRight size={14}/></button>}
      </div>
      {hovered && readout && hover && <RolePeek anchor={hover.anchor} id={`station-peek-${hovered.id}`} config={hovered.config} name={hovered.name} note={readout.text}>
        {readout.preview && <p className="peek-clip"><strong>{readout.previewLabel}</strong> {readout.preview}</p>}
      </RolePeek>}
    </div>
    {recent && <button type="button" className="stage-transfer-note" onClick={() => onArtifact(recent.event.id)}>
      <FileText size={15}/><span><strong>{identity(recent.source)}<ArrowRight size={13}/>{recent.target ? identity(recent.target) : '交付台'}</strong><small>交接「{recent.source.name}」</small></span><ArrowRight className="stage-transfer-open" size={15} aria-hidden="true"/>
    </button>}
    {inspected && pinnedStation && <section className="station-monitor" aria-label="角色工作详情" tabIndex={-1} ref={monitor}>
      <div className="station-monitor-head"><Character flavor={inspected.config.avatar} look={inspected.config.look} size="small" status={pinnedStation.state?.status}/>
        <div><h2>{profile?.name}</h2><p>{pinnedStation.step?.name ?? inspected.config.role}</p></div>
        <button className="button button--small" onClick={() => onEdit(inspected)}>{graph ? '在画布查看节点' : '编辑角色'}</button>
        <button className="icon-button" aria-label="关闭监看" onClick={() => { setPinned(undefined); opener.current?.focus() }}><X size={16}/></button>
      </div>
      <div className="station-monitor-body">
        {pinnedStation.steps.length > 1 && <label className="station-assignment">查看任务<select value={assignment} onChange={event => setAssignment(event.target.value)}>
          <option value="">跟随最新任务</option>{pinnedStation.steps.map(step => <option key={step.id} value={step.id}>{step.name}</option>)}
        </select></label>}
        <div className="station-monitor-status">
          <Badge status={pinnedStation.state?.status ?? 'idle'}>{stateLabel(pinnedStation.state)}</Badge>
          {pinnedStation.elapsed && <small>{pinnedStation.elapsed}</small>}
          {!!pinnedStation.attempt?.usage.length && <small>{usageLabel(sumUsage(pinnedStation.attempt.usage))}</small>}
        </div>
        <p>{pinnedStation.text ?? (graph ? '请启动运营流程。' : '等待队长派发任务。')}</p>
        <details className="data-details role-settings"><summary>角色设定</summary>
          <p>{profile?.personality}</p><p>{profile?.specialty}</p><p>{profile?.handoff}</p>
          {inspected.config.instructions && <p className="artifact-text">{inspected.config.instructions}</p>}
        </details>
        {onAssets && pinnedStation.step?.id === 'ig-research' && <button className="button button--small" onClick={onAssets}><BookOpen size={14}/>查看研究资料</button>}
        {pinnedStation.attempt && pinnedStation.step && run ?
          <NodeEvidence key={pinnedStation.step.id + '/' + pinnedStation.attempt.number} run={run} step={pinnedStation.step} attempt={pinnedStation.attempt} events={events} onSkill={onSkill} onEdit={() => onEdit(inspected)}/> :
          <><PendingEvidence run={run} step={pinnedStation.step} state={pinnedStation.state} fallback={graph ? undefined : '等待队长分派任务。'}/>
            {!!inspected.config.skills.length && <details className="data-details"><summary>查看绑定的 Skill</summary><SkillBindings skills={inspected.config.skills} onSkill={onSkill}/></details>}</>}
      </div>
    </section>}
  </div>
}

