import type { ResearchPlatform } from './research.ts'
import type { Usage } from './workbench.ts'

export interface BuilderLane {
  role: '监听员' | '运营员' | '回复员' | '执行流程'
  trigger: string
  outcome: string
  status: '可配置' | '可试跑' | '待平台接入'
}

export interface BuilderPreview {
  id: string
  name: string
  understanding: string
  questions: string[]
  assumptions: string[]
  platform?: ResearchPlatform
  topic?: string
  watchAvailable?: boolean
  lanes: BuilderLane[]
  gaps: string[]
  workflows: {
    name: string; description: string
    nodes: { id: string; name: string; description: string; kind: string; skills: { name: string; version: number; purpose: string }[] }[]
  }[]
  guides: { name: string; note: string }[]
  usage: Usage[]
}
