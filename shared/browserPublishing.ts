export interface BrowserPublishTarget {
  id: string
  name: string
  origin: string
  canOpenLogin: boolean
  preview?: boolean
  platform?: 'xiaohongshu'
}

export interface BrowserPublishJob {
  runId: string
  target: BrowserPublishTarget
  status: 'running' | 'needs-login' | 'failed' | 'unknown' | 'published' | 'checked' | 'cancelled'
  stage: 'open' | 'fill' | 'upload' | 'title' | 'body' | 'disclosure' | 'ready' | 'submit' | 'verify'
  message: string
  updatedAt: number
  url?: string
  steps?: { at: number; message: string }[]
  submittedAt?: number
  clickObserved?: boolean
  platformRequests?: { sent: number; responded: number; failed: number }
  recovery?: boolean
  platformAccepted?: boolean
  receiptChecks?: number
  submitAfter?: number
  checkOnly?: boolean
  disclosure?: 'ai' | 'original'
}

export interface BrowserPublication {
  target: BrowserPublishTarget | null
  job: BrowserPublishJob | null
  automatic?: boolean
  disclosure?: 'ai' | 'original'
}
