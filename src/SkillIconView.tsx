import {
  BookOpen,
  Brain,
  Camera,
  Compass,
  Drama,
  Feather,
  Flame,
  Layers,
  LayoutGrid,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react'
import { resolveSkillPresentation, type SkillIconId } from '../shared/skillIcons.ts'
import type { Skill } from '../shared/workbench.ts'

const ICON_COMPONENTS: Record<SkillIconId, typeof BookOpen> = {
  flame: Flame,
  compass: Compass,
  feather: Feather,
  sparkles: Sparkles,
  drama: Drama,
  brain: Brain,
  camera: Camera,
  layout: LayoutGrid,
  shield: ShieldCheck,
  message: MessageCircle,
  layers: Layers,
  terminal: Terminal,
  book: BookOpen,
}

export function SkillIconView({
  skill,
  size = 'large',
}: {
  skill: Pick<Skill, 'id' | 'name' | 'description' | 'kind' | 'icon' | 'category' | 'upstream'>
  size?: 'small' | 'large'
}) {
  const { icon, accentColor } = resolveSkillPresentation(skill)
  const Icon = ICON_COMPONENTS[icon] ?? BookOpen
  const px = size === 'small' ? 14 : 21
  return (
    <span
      className={`glyph ${size === 'small' ? 'glyph--small' : 'glyph--large'}`}
      style={{
        background: `${accentColor}18`,
        color: accentColor,
        border: `1px solid ${accentColor}38`,
      }}
    >
      <Icon size={px}/>
    </span>
  )
}
