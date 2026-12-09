import {
  ArrowDownToLine, ArrowUpRight, Bot, Check, ChevronDown, ChevronRight, Circle, CircleAlert, Clock3, GitBranch,
  GitMerge, Headphones, Image as ImageIcon, Layers2, PenLine, Search, Send, ShieldCheck, Sparkles, Timer, Zap,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { kinds, statuses, type NodeKind, type Status } from '../shared/workbench.ts'

export const kindIcon = { trigger: Zap, agent: Bot, rule: GitBranch, join: GitMerge, approval: ShieldCheck, output: Send }
export const avatarIcon = { spark: Sparkles, headset: Headphones, search: Search, pen: PenLine, image: ImageIcon, layout: Layers2 }

const stateIcon = {
  idle: Circle, queued: Clock3, running: Timer, approval: ShieldCheck,
  success: Check, failed: CircleAlert, interrupted: CircleAlert, skipped: ArrowDownToLine, halted: ArrowDownToLine, rejected: CircleAlert,
}

export function Mark() {
  return <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none">
    <path d="M8 9.5h4.5a3.5 3.5 0 0 1 3.5 3.5v6a3.5 3.5 0 0 0 3.5 3.5H24M8 22.5h4.5a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 0 1 3.5-3.5H24" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round"/>
    <circle cx="8" cy="9.5" r="2" fill="currentColor"/><circle cx="8" cy="22.5" r="2" fill="currentColor"/>
    <circle cx="24" cy="9.5" r="2" fill="currentColor"/><circle cx="24" cy="22.5" r="2" fill="currentColor"/>
  </svg></span>
}

export function Glyph({ kind, avatar, size = 'normal' }: { kind: NodeKind; avatar?: string; size?: 'normal' | 'small' | 'large' }) {
  const Icon = avatar && kind === 'agent' && avatar in avatarIcon ? avatarIcon[avatar as keyof typeof avatarIcon] : kindIcon[kind]
  return <span className={`glyph glyph--${kind} glyph--${size}`} title={kinds[kind]}><Icon aria-hidden="true" size={size === 'small' ? 15 : size === 'large' ? 22 : 18} strokeWidth={1.8}/></span>
}

export function Badge({ status, children }: { status: Status | 'rejected'; children?: ReactNode }) {
  const Icon = stateIcon[status]
  return <span className={`status status--${status}`}><Icon size={13} aria-hidden="true"/>{children ?? statuses[status]}</span>
}

export function Empty({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return <div className="empty"><span className="empty-mark"><Layers2 size={23}/></span><strong>{title}</strong><p>{detail}</p>{action}</div>
}

export function DataView({ value }: { value: unknown }) {
  if (value === undefined || value === null) return <p className="muted">暂无数据</p>
  if (typeof value === 'string') return <p className="artifact-text">{value}</p>
  if (typeof value !== 'object' || Array.isArray(value)) return <pre className="data-json">{JSON.stringify(value, null, 2)}</pre>
  const data = value as Record<string, unknown>
  const picture = data.image
  const url = picture && typeof picture === 'object' && 'url' in picture ? String(picture.url) : ''
  const allowedImage = /^\/api\/(?:artifacts|samples)\/[a-z\d._-]+$/i.test(url)
  if (typeof data.text !== 'string' && !allowedImage) return <pre className="data-json">{JSON.stringify(data, null, 2)}</pre>
  return <div className="artifact">
    {typeof data.text === 'string' && <p className="artifact-text">{data.text}</p>}
    {allowedImage && <img className="artifact-image" src={url} alt={picture && typeof picture === 'object' && 'alt' in picture ? String(picture.alt) : '生成的图片'}/>}
    {Array.isArray(data.sources) && data.sources.length > 0 && <ul className="sources">{data.sources.map((source, index) => {
      const text = typeof source === 'string' ? source : JSON.stringify(source)
      let href: string | undefined
      try { const url = new URL(text); if (url.protocol === 'https:' || url.protocol === 'http:') href = url.href } catch { /* plain source label */ }
      return <li key={index}>{href ? <a href={href} target="_blank" rel="noreferrer">{text}<ArrowUpRight size={12}/></a> : text}</li>
    })}</ul>}
    {Array.isArray(data.skillChecks) && data.skillChecks.length > 0 && <ul className="skill-checks">{data.skillChecks.map((check, index) => {
      if (!check || typeof check !== 'object' || typeof check.detail !== 'string') return null
      return <li key={index}><span className={check.passed ? 'success-text' : 'muted'}>{check.passed ? <Check size={14}/> : <CircleAlert size={14}/>} {String(check.skill || 'Skill')} v{String(check.version || 1)}</span><small>{check.detail}</small></li>
    })}</ul>}
    {!!Object.keys(data).filter(key => !['text', 'sources', 'image', 'skillChecks'].includes(key)).length &&
      <details className="data-details"><summary>查看完整数据</summary><pre className="data-json">{JSON.stringify(data, null, 2)}</pre></details>}
  </div>
}

export function Disclosure({ title, children, open }: { title: string; children: ReactNode; open?: boolean }) {
  return <details className="disclosure" open={open}><summary><ChevronRight size={14}/>{title}<ChevronDown size={13} className="disclosure-trailing"/></summary><div>{children}</div></details>
}
