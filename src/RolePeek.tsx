import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, GitBranch } from 'lucide-react'
import { profileFor } from '../shared/personas.ts'
import { providers, type AgentConfig } from '../shared/workbench.ts'
import { Character } from './Character.tsx'

export function RolePeek({ anchor, id, config, name, note, children }: {
  anchor: HTMLElement; id: string; config?: AgentConfig; name: string; note?: string; children?: React.ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number }>()
  const person = config ? profileFor(config, name) : undefined
  useLayoutEffect(() => {
    function place() {
      const rect = anchor.getBoundingClientRect()
      const box = panel.current?.getBoundingClientRect()
      if (!box) return
      if (rect.bottom < 0 || rect.top > innerHeight) { setPosition(undefined); return }
      const right = innerWidth - rect.right
      const left = rect.left
      const x = right >= box.width + 12 ? rect.right + 8 : left >= box.width + 12 ? left - box.width - 8 : rect.left
      const y = x === rect.left ? rect.bottom + box.height + 12 < innerHeight ? rect.bottom + 8 : rect.top - box.height - 8 : rect.top
      setPosition({ left: Math.max(8, Math.min(x, innerWidth - box.width - 8)), top: Math.max(8, Math.min(y, innerHeight - box.height - 8)) })
    }
    const observer = new ResizeObserver(place)
    if (panel.current) observer.observe(panel.current)
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [anchor])
  return createPortal(<div ref={panel} id={id} className="role-peek" role="tooltip" data-flavor={config?.avatar}
    style={position ? position : { visibility: 'hidden' }}>
    <div className="role-peek-head">{config ? <Character flavor={config.avatar} look={config.look}/> : <GitBranch size={20}/>}
      <div><strong>{person?.name ?? name}</strong>{config && <span>{config.role || name}</span>}</div></div>
    {config && person && <><p>{person.personality}</p><p><strong>擅长</strong> {person.specialty}</p>
      <p><strong>模型</strong> {providers[config.provider]}{config.model ? ` · ${config.model}` : ''}</p>
      <div className="peek-skills">{config.skills.length ? config.skills.slice(0, 3).map(skill =>
        <span key={skill.id}><BookOpen size={12}/>{skill.name} v{skill.version}</span>) : <span>暂无绑定 Skill</span>}
        {config.skills.length > 3 && <span>另有 {config.skills.length - 3} 项</span>}</div></>}

    {note && <p className="peek-note">{note}</p>}{children}
  </div>, document.body)
}
