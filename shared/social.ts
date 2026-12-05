export const socialPlatforms = ['x', 'facebook', 'tiktok'] as const
export type SocialPlatform = typeof socialPlatforms[number]
export type PublishPlatform = Exclude<SocialPlatform, 'tiktok'> | 'instagram'

export const overseasPlatforms = ['instagram', 'tiktok', 'facebook', 'x'] as const
export interface PublishTarget {
  platform: PublishPlatform
  accountId: string
  accountName: string
}

export interface PublishJob {
  id: string
  runId: string
  target: PublishTarget
  title: string
  caption: string
  imageUrl?: string
  at: number
  status: 'scheduled' | 'sending' | 'sent' | 'failed' | 'unknown' | 'cancelled'
  detail?: string
  url?: string
  remoteId?: string
}

export const canSchedulePublish = (value: unknown): value is PublishPlatform => value === 'x' || value === 'facebook' || value === 'instagram'
