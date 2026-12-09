export interface ResearchChannelStatus {
  id: string
  label: string
  status: 'available' | 'unconfigured' | 'unavailable' | 'unverified'
  detail?: string
  setupCommand?: string
}

export interface AgentReachStatus {
  installed: boolean
  mode: 'cli' | 'sidecar' | 'fallback'
  binaryPath?: string
  pythonVersion?: string
  checkedAt?: number
  availableCount: number
  unconfiguredCount: number
  isolationOk: boolean
  isolationNote: string
  channels: ResearchChannelStatus[]
  installCommands: string[]
  error?: string
}

export interface Last30DaysStatus {
  installed: boolean
  variant: 'last30days-cn' | 'last30days' | 'builtin-fallback'
  pythonReady: boolean
  pythonVersion?: string
  scriptPath?: string
  unlockedSources: string[]
  lastRunAt?: number
  lastTopic?: string
  lastSuccess?: boolean
  lastSummary?: string
  installCommands: string[]
}

export interface ResearchToolsOverview {
  agentReach: AgentReachStatus
  last30days: Last30DaysStatus
}
