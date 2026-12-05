export const replyStyles = {
  account: { name: '沿用项目手册', prompt: '' },
  warm: { name: '温暖自然', prompt: '语气温和，先回应对方的具体感受，一到两句，不说教。' },
  playful: { name: '轻松俏皮', prompt: '用轻松的口语回应，能接梗时接一个，不讽刺读者。' },
  concise: { name: '简洁直接', prompt: '先给一句直接回答。仅保留必要信息，省去寒暄。' },
} as const

export type ReplyStyle = keyof typeof replyStyles
export interface OperationProfile {
  topic: string
  audience: string
  goal: string
}
export interface EditorialItem {
  id: string
  date: string
  topic: string
  angle: string
  runId?: string
}

export const operationDate = (at: number) => new Date(at + 28_800_000).toISOString().slice(0, 10)

const dailyCommentSlot = (time: string, at: number) => Date.parse(operationDate(at) + 'T' + time + ':00+08:00')

export function nextCommentSlot(times: string[], at: number) {
  const next = times.filter(Boolean).map(time => dailyCommentSlot(time, at)).map(slot => slot > at ? slot : slot + 86_400_000)
  return next.length ? Math.min(...next) : undefined
}

export function dueCommentSlot(times: string[], at: number, last?: number) {
  // A missed batch is picked up by the next scheduled read, without reopening earlier sessions.
  return times.filter(Boolean).map(time => dailyCommentSlot(time, at)).sort((a, b) => b - a)
    .find(slot => slot > (last ?? 0) && slot <= at && at - slot < 60_000)
}

export function windowStatus(start: string, end: string, at: number) {
  const today = Date.parse(operationDate(at) + 'T00:00:00+08:00')
  const offset = (value: string) => {
    const [hour, minute] = value.split(':').map(Number)
    return (hour * 60 + minute) * 60_000
  }
  const day = 86_400_000
  const first = today + offset(start)
  const last = today + offset(end) + (end < start ? day : 0)
  if (at >= first && at < last) return { until: last }
  if (end < start && at < last - day) return { until: last - day }
  return { next: at < first ? first : first + day }
}

export const operationEndpoint = (tail: string, id?: string) =>
  '/xiaohongshu/' + tail + (id ? '?project=' + encodeURIComponent(id) : '')
