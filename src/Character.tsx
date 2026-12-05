import type { RobotLook } from '../shared/avatar.ts'
import type { Status } from '../shared/workbench.ts'
import './characters.css'

export function Character({ flavor = 'spark', status = 'idle', size = 'normal', look }: {
  flavor?: string; look?: RobotLook; status?: Status; size?: 'small' | 'normal' | 'large'
}) {
  return <span className={`character character--${size}`} data-flavor={flavor} data-state={status} data-body={look?.body} data-palette={look?.palette} data-face={look?.face} data-accessory={look?.accessory} aria-hidden="true">
    <span className="character-shadow"/>
    <span className="robot">
      <span className="robot-antenna"/>
      <span className="robot-ear robot-ear--left"/><span className="robot-ear robot-ear--right"/>
      <span className="robot-head">
        <span className="robot-visor"><span className="robot-eye"/><span className="robot-eye"/></span>
        <span className="robot-badge"/>
      </span>
      <span className="robot-base"/>
    </span>
  </span>
}
