import type { ReactNode } from 'react'
import { BookOpen, ChartNoAxesColumnIncreasing, Check, Clock3, FileText, MessageCircle, Send } from 'lucide-react'

const views = [
  { id: 'article', label: '图文稿', icon: FileText },
  { id: 'research', label: '选题与资料', icon: BookOpen },
  { id: 'publication', label: '发布回执', icon: Send },
  { id: 'comments', label: '评论留言', icon: MessageCircle },
  { id: 'metrics', label: '数据复盘', icon: ChartNoAxesColumnIncreasing },
] as const

export type OperationView = typeof views[number]['id']

export function OperationRun({ view, onChange, children }: {
  view: OperationView; onChange: (view: OperationView) => void; children: ReactNode
}) {
  return <section className="operation-run" aria-label="内容运营进度">
    <nav className="operation-run-nav record-tabs" aria-label="本次运营环节">{views.map(({ id, label, icon: Icon }) =>
      <button type="button" key={id} aria-pressed={view === id} onClick={() => onChange(id)}><Icon size={16} aria-hidden="true"/>{label}</button>)}</nav>
    <div className="operation-run-pane" aria-label={views.find(item => item.id === view)?.label}>{children}</div>
  </section>
}

export function PublicationSteps({ submitted, verified, submission, receipt }: {
  submitted: boolean; verified: boolean; submission: string; receipt: string
}) {
  return <ol className="publication-steps" aria-label="发布进度">
    <li data-state="done"><FileText size={16} aria-hidden="true"/><span>图文准备<small>审核稿已就绪</small></span></li>
    <li data-state={submitted ? 'done' : 'current'} aria-current={!submitted ? 'step' : undefined}>
      <Send size={16} aria-hidden="true"/><span>平台提交<small>{submission}</small></span></li>
    <li data-state={verified ? 'done' : submitted ? 'current' : 'waiting'} aria-current={submitted && !verified ? 'step' : undefined}>
      {verified ? <Check size={16} aria-hidden="true"/> : <Clock3 size={16} aria-hidden="true"/>}
      <span>原文回执<small aria-live="polite">{receipt}</small></span></li>
  </ol>
}
