import { useEffect, useMemo, useRef, useState } from 'react'
import {
  applyNodeChanges, Background, BackgroundVariant, Handle, MarkerType, MiniMap, Position, ReactFlow,
  ReactFlowProvider, useReactFlow, type Connection, type Edge, type Node, type NodeProps,
} from '@xyflow/react'
import { Check, Crosshair, GitBranch, Minus, Plus, ScanLine, ZoomIn } from 'lucide-react'
import { attemptOf, formatSpan, type Graph, type Link, type NodeKind, type NodeState, type RunEvent, type Step } from '../shared/workbench.ts'
import { RolePeek } from './RolePeek.tsx'
import { Character } from './Character.tsx'
import { Badge, Glyph } from './visual.tsx'

type CanvasNode = Node<{ step: Step; state?: NodeState; arrival: boolean; editable: boolean }, 'step'>

function StepCard({ data, selected }: NodeProps<CanvasNode>) {
  const { step, state, arrival, editable } = data
  const attempt = attemptOf(state)
  const status = state?.status
  const [peek, setPeek] = useState<HTMLElement>()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (status !== 'running') return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [status])
  const duration = attempt && (attempt.endedAt || status === 'running') ? formatSpan((attempt.endedAt ?? now) - attempt.startedAt) : undefined

  const tokens = attempt?.usage.reduce<number | null>((total, item) => item.total === null ? total : (total ?? 0) + item.total, null)
  const detail = status === 'running' ? attempt?.activity : status === 'approval' ? '等待人工确认' : step.description
  return <div className={`step-card ${selected ? 'step-card--selected' : ''} ${status ? 'step-card--' + status : ''} ${arrival ? 'step-card--arrival' : ''}`} data-step={step.id} data-kind={step.kind}
    onPointerEnter={event => { if (event.pointerType === 'mouse' && !event.buttons) setPeek(event.currentTarget) }}
    onPointerLeave={() => setPeek(undefined)} onPointerDown={() => setPeek(undefined)} onKeyDown={event => { if (event.key === 'Escape') setPeek(undefined) }}
    aria-describedby={peek ? `canvas-role-${step.id}` : undefined}>
    {peek && <RolePeek anchor={peek} config={step.agent} name={step.name} id={`canvas-role-${step.id}`} note={attempt?.activity ?? step.description}>
      {step.rule && <p>检测 {step.rule.field} · {step.rule.keywords.join('、')}</p>}{step.target && <p>目标 · {step.target}</p>}
    </RolePeek>}
    {step.kind !== 'trigger' && <><Handle type="target" position={Position.Left} id="west" isConnectable={editable}/><Handle type="target" position={Position.Top} id="north" isConnectable={editable} className="vertical-handle"/></>}
    <div className="step-card-top">{step.agent ? <Character flavor={step.agent.avatar} look={step.agent.look} status={status} size="small"/> : <Glyph kind={step.kind} size="small"/>}
      <div className="step-label"><strong>{step.name}</strong><span>{detail}</span></div>
    </div>
    {status && <div className="step-card-footer"><Badge status={status}/>
      <span>{tokens !== null && tokens !== undefined ? `${tokens.toLocaleString()} tokens` : duration || ''}</span></div>}
    <Handle type="source" position={Position.Right} id="east" isConnectable={editable}/>
    <Handle type="source" position={Position.Bottom} id="south" isConnectable={editable} className="vertical-handle"/>
  </div>
}

const nodeTypes = { step: StepCard }

interface Props {
  graph: Graph
  selected: string
  states: Record<string, NodeState>
  activeEdges: string[]
  latest?: RunEvent
  editable: boolean
  onSelect: (id: string) => void
  onConnect: (from: string, to: string, branch?: Link['branch']) => void
  onPosition: (id: string, position: Step['position']) => void
  onAdd: (kind: NodeKind, position: Step['position'], asset?: string) => void
  onSkill: (stepId: string, skillId: string) => void
  onDelete: (steps: string[], edges: string[]) => void
  resetKey: string
  locate?: number
}

function GraphCanvas({ graph, selected, states, activeEdges, latest, editable, resetKey, locate, ...actions }: Props) {
  const flow = useReactFlow<CanvasNode, Edge>()
  const canvasRef = useRef<HTMLDivElement>(null)
  const previousLocate = useRef(locate)
  const [zoom, setZoom] = useState(1)
  const [showMini, setShowMini] = useState(() => matchMedia('(min-width: 1151px)').matches)
  useEffect(() => {
    const media = matchMedia('(min-width: 1151px)')
    const resize = () => setShowMini(media.matches)
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const previousEdges = useRef({ key: resetKey, values: activeEdges })
  const [arrivals, setArrivals] = useState<string[]>([])
  useEffect(() => {
    const previous = previousEdges.current
    previousEdges.current = { key: resetKey, values: activeEdges }
    if (previous.key !== resetKey) { setArrivals([]); return }
    const added = activeEdges.filter(id => !previous.values.includes(id))
    if (added.length) setArrivals(added)
  }, [activeEdges, resetKey])

  const mapped = useMemo(() => graph.nodes.map<CanvasNode>(step => ({
    id: step.id, position: step.position, type: 'step', selected: selected === step.id,
    ariaLabel: `${step.name}，${step.description}`,
    data: { step, state: states[step.id], editable, arrival: latest?.nodeId === step.id && latest.status === 'success' },
  })), [graph.nodes, selected, states, editable, latest])
  const [nodes, setNodes] = useState(mapped)
  useEffect(() => setNodes(previous => mapped.map(node => {
    const current = previous.find(old => old.id === node.id)
    return current?.dragging ? { ...node, position: current.position, dragging: current.dragging } : node
  })), [mapped])

  const edges = useMemo(() => graph.edges.map<Edge>(link => {
    const from = graph.nodes.find(node => node.id === link.from)
    const to = graph.nodes.find(node => node.id === link.to)
    const vertical = !!(from && to && Math.abs(from.position.x - to.position.x) < 84 && to.position.y > from.position.y + 85)
    const active = activeEdges.includes(link.id)
    return {
      id: link.id, source: link.from, target: link.to, type: 'smoothstep',
      sourceHandle: vertical ? 'south' : 'east', targetHandle: vertical ? 'north' : 'west',
      markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color: active ? 'var(--edge-active)' : 'var(--edge)' },
      className: `${active ? 'edge-active' : ''} ${latest?.edgeId === link.id || arrivals.includes(link.id) ? 'edge-arrival' : ''}`,
      label: link.branch === 'match' ? '命中关键词' : link.branch === 'other' ? '未命中' : undefined,
      labelStyle: { fill: active ? 'var(--brand)' : 'var(--muted)', fontSize: 11, fontWeight: 600 },
      labelBgStyle: { fill: 'var(--canvas)' }, labelBgPadding: [5, 3], labelBgBorderRadius: 4,
    }
  }), [graph, activeEdges, latest, arrivals])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let timer: ReturnType<typeof setTimeout>
    const fit = () => { clearTimeout(timer); timer = setTimeout(() => { void flow.fitView({ padding: .1, maxZoom: 1.03, minZoom: .37 }) }, 55) }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(canvas)
    return () => { clearTimeout(timer); observer.disconnect() }
  }, [flow, resetKey])

  useEffect(() => {
    if (previousLocate.current === locate) return
    previousLocate.current = locate
    const selectedNode = flow.getNode(selected)
    if (selectedNode) {
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 170
      void flow.setCenter(selectedNode.position.x + (selectedNode.measured?.width ?? 174) / 2, selectedNode.position.y + (selectedNode.measured?.height ?? 90) / 2, { zoom: Math.max(flow.getZoom(), .9), duration: motion })
    }
  }, [flow, locate, selected])

  function connect(connection: Connection) {
    if (connection.source !== connection.target) actions.onConnect(connection.source, connection.target)
  }

  return <div ref={canvasRef} className="canvas" onDragOver={event => { if (editable) event.preventDefault() }} onDrop={event => {
    if (!editable) return
    event.preventDefault()
    const skill = event.dataTransfer.getData('workbench/skill')
    const node = (event.target as HTMLElement).closest<HTMLElement>('[data-step]')
    if (skill && node?.dataset.step) { actions.onSkill(node.dataset.step, skill); return }
    const kind = event.dataTransfer.getData('workbench/node') as NodeKind
    if (['trigger', 'agent', 'rule', 'join', 'approval', 'output'].includes(kind)) {
      actions.onAdd(kind, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }), event.dataTransfer.getData('workbench/agent') || undefined)
    }
  }} aria-label="工作流画布">
    <ReactFlow<CanvasNode, Edge>
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: .13, maxZoom: 1.03 }}
      onNodeClick={(_, node) => actions.onSelect(node.id)}
      onNodesChange={changes => {
        setNodes(current => applyNodeChanges(changes, current))
        const selection = changes.find(change => change.type === 'select' && change.selected)
        if (selection?.type === 'select') actions.onSelect(selection.id)
      }}
      onNodeDragStop={(_, node) => actions.onPosition(node.id, node.position)}
      onConnect={connect}
      onNodesDelete={items => actions.onDelete(items.map(node => node.id), [])}
      onEdgesDelete={items => actions.onDelete([], items.map(edge => edge.id))}
      onMove={(_, viewport) => setZoom(viewport.zoom)}
      nodesConnectable={editable} nodesDraggable={editable} deleteKeyCode={editable ? ['Delete', 'Backspace'] : null}
      autoPanOnNodeFocus minZoom={.33} maxZoom={2} zoomOnDoubleClick={false}
      ariaLabelConfig={{ 'node.a11yDescription.default': '按回车选择节点，方向键移动节点。', 'edge.a11yDescription.default': '按回车选择连线。' }}
    >
      <Background variant={BackgroundVariant.Dots} color="var(--grid)" size={1.35} gap={21}/>
      {showMini && <MiniMap pannable zoomable position="bottom-left" className="mini-map" nodeStrokeWidth={1} nodeColor={node => node.selected ? 'var(--brand)' : 'var(--mini-node)'} maskColor="var(--mini-mask)" />}
    </ReactFlow>
    <div className="canvas-corner"><GitBranch size={14}/><span>流程画布</span><span className="canvas-count">{graph.nodes.length} 个节点</span></div>
    <div className="canvas-tools" aria-label="画布视图">
      <button title="缩小" aria-label="缩小" onClick={() => void flow.zoomOut()}><Minus size={15}/></button>
      <span>{Math.round(zoom * 100)}%</span>
      <button title="放大" aria-label="放大" onClick={() => void flow.zoomIn()}><Plus size={15}/></button>
      <div className="tool-separator"/>
      <button title="适配画布" aria-label="适配画布" onClick={() => void flow.fitView({ maxZoom: 1.03, padding: .13 })}><ScanLine size={16}/></button>
      <button title="切换缩略图" aria-label="切换缩略图" aria-pressed={showMini} onClick={() => setShowMini(!showMini)}><Crosshair size={15}/></button>
    </div>
    {graph.nodes.length === 0 && <div className="canvas-empty"><ZoomIn size={30}/><strong>从一个节点开始</strong><span>从左侧添加触发器或使用 AI 搭建。</span></div>}
    {editable && <span className="sr-only"><Check/>可使用左侧的连接按钮为流程添加连线。</span>}
  </div>
}

export function Canvas(props: Props) {
  return <ReactFlowProvider><GraphCanvas {...props}/></ReactFlowProvider>
}
