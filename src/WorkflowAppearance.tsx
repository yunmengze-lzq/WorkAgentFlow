import { useState } from 'react'
import { CalendarDays, Camera, ChartNoAxesColumn, Check, ClipboardCheck, FileText, Globe, Layers2, MessageCircle, Sparkles, Workflow as FlowIcon } from 'lucide-react'
import { defaultWorkflowAppearance, workflowColors, workflowIcons, type WorkflowAppearance } from '../shared/workflowAppearance.ts'
import type { Workflow } from '../shared/workbench.ts'
import { Dialog } from './WorkspaceViews.tsx'

const icons = { workflow: FlowIcon, camera: Camera, article: FileText, checklist: ClipboardCheck, layers: Layers2,
  globe: Globe, chat: MessageCircle, chart: ChartNoAxesColumn, calendar: CalendarDays, sparkles: Sparkles }

export function WorkflowEmblem({ id, appearance, size = 20 }: { id: string; appearance?: WorkflowAppearance; size?: number }) {
  const { icon, color } = appearance ?? defaultWorkflowAppearance(id)
  const Icon = icons[icon]
  return <span className="flow-emblem" data-tone={color}><Icon size={size} aria-hidden="true"/></span>
}

export function WorkflowAppearanceDialog({ flow, onClose, onSave }: {
  flow: Workflow; onClose: () => void; onSave: (appearance: WorkflowAppearance | null) => Promise<void>
}) {
  const fallback = defaultWorkflowAppearance(flow.id)
  const [choice, setChoice] = useState<WorkflowAppearance | null>(flow.appearance ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const preview = choice ?? fallback
  const dirty = JSON.stringify(choice) !== JSON.stringify(flow.appearance ?? null)
  return <Dialog title="编辑图标与颜色" onClose={onClose}>
    <form className="form-stack appearance-editor" onSubmit={event => {
      event.preventDefault()
      setBusy(true); setError('')
      void onSave(choice).catch(cause => setError(cause.message)).finally(() => setBusy(false))
    }}>
      <div className="appearance-preview"><WorkflowEmblem id={flow.id} appearance={preview} size={24}/><div><strong>{flow.name}</strong><small>{workflowIcons[preview.icon]} · {workflowColors[preview.color]}</small></div></div>
      <fieldset disabled={busy}><legend>图标</legend><div className="appearance-picks">{(Object.keys(workflowIcons) as WorkflowAppearance['icon'][]).map(icon =>
        <button className="button" type="button" key={icon} aria-pressed={preview.icon === icon} onClick={() => setChoice({ ...preview, icon })}>
          <WorkflowEmblem id={flow.id} appearance={{ icon, color: preview.color }} size={16}/>{workflowIcons[icon]}</button>)}</div></fieldset>
      <fieldset disabled={busy}><legend>颜色</legend><div className="appearance-picks">{(Object.keys(workflowColors) as WorkflowAppearance['color'][]).map(color =>
        <button className="button" type="button" key={color} aria-pressed={preview.color === color} onClick={() => setChoice({ ...preview, color })}>
          <WorkflowEmblem id={flow.id} appearance={{ icon: preview.icon, color }} size={16}/>{workflowColors[color]}</button>)}</div></fieldset>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="row-actions"><button type="button" className="button button--quiet" disabled={busy || !choice} onClick={() => setChoice(null)}>恢复默认</button>
        <button className="button button--primary" disabled={busy || !dirty}><Check size={15}/>{busy ? '保存中…' : '保存外观'}</button></div>
    </form>
  </Dialog>
}
