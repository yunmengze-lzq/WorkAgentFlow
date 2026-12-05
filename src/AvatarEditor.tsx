import { RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { lookFor, robotAccessories, robotBodies, robotFaces, robotPalettes, robotPresets, type RobotLook } from '../shared/avatar.ts'
import { statuses, type Status } from '../shared/workbench.ts'
import { Character } from './Character.tsx'

const examples: Status[] = ['idle', 'running', 'approval', 'success', 'failed']
export function AvatarEditor({ preset, value, onChange }: { preset: string; value?: RobotLook; onChange: (look?: RobotLook) => void }) {
  const [status, setStatus] = useState<Status>('idle')
  const look = value ?? lookFor(preset)
  function control<K extends keyof RobotLook>(key: K, title: string, options: Record<RobotLook[K], string>) {
    return <label>{title}<select value={look[key]} onChange={event => onChange({ ...look, [key]: event.target.value })}>
      {Object.entries(options).map(([id, label]) => <option key={id} value={id}>{String(label)}</option>)}
    </select></label>
  }
  return <section className="avatar-editor" aria-label="机器人外观">
    <div className="avatar-designer-preview"><Character flavor={preset} look={look} status={status} size="large"/>
      <label>状态预览<select value={status} onChange={event => setStatus(event.target.value as Status)}>{examples.map(option =>
        <option key={option} value={option}>{option === 'idle' ? '待命' : statuses[option]}</option>)}</select></label></div>
    <div className="avatar-designer-controls">
      <h3>机器人外观</h3><p>用预设做起点，再组合配色、轮廓、眼睛和配件。</p>
      <div className="avatar-presets" aria-label="外观预设">{Object.entries(robotPresets).map(([id, label]) =>
        <button key={id} type="button" className="button" onClick={() => onChange({ ...lookFor(id) })} aria-label={`使用${label}外观`}>
          <Character flavor={id} look={lookFor(id)} size="small"/><span>{label}</span></button>)}</div>
      <div className="avatar-parts">{control('palette', '配色', robotPalettes)}{control('body', '轮廓', robotBodies)}
        {control('face', '眼睛', robotFaces)}{control('accessory', '配件', robotAccessories)}</div>
      <button className="button button--small" type="button" onClick={() => onChange(undefined)}><RotateCcw size={14}/>恢复原外观</button>
    </div>
  </section>
}
