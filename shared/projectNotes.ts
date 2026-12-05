import type { Mode, RunStatus } from './workbench.ts'

export interface ProjectNote {
  id: string
  name: string
  mode: Mode
  status: RunStatus
  createdAt: number
  delivery?: 'ready' | 'draft' | 'pending' | 'published' | 'unknown' | 'failed'
  trashedAt?: number
}

export const noteTrashKey = (id: string) => 'project-note-trash/' + id
export const noteDeliveryLabels = { ready: '待发布', draft: '平台草稿', pending: '等待回执', published: '已发布', unknown: '待核对', failed: '发布失败' }
export type ProjectView = 'notes' | 'library' | 'comments'
export const projectViewFrom = (value: string | null): ProjectView => value === 'library' || value === 'comments' ? value : 'notes'
export const noteFilters = { all: '全部', drafts: '制作与审核', ready: '待发布', published: '已发布', trash: '回收站' }
export type NoteFilter = keyof typeof noteFilters
export const noteFilterFrom = (value: string | null): NoteFilter => value && Object.hasOwn(noteFilters, value) ? value as NoteFilter : 'all'
