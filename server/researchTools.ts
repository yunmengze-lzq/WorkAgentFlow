import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { AgentReachStatus, Last30DaysStatus, ResearchChannelStatus, ResearchToolsOverview } from '../shared/researchTools.ts'
import { verifyScraperIsolation } from './policyGuard.ts'
import type { Store } from './store.ts'

const execFileAsync = promisify(execFile)

const DEFAULT_CHANNELS: Array<{ id: string; label: string; setupCommand?: string }> = [
  { id: 'xiaohongshu', label: '小红书 (Rednote)', setupCommand: 'mcporter config add xiaohongshu http://127.0.0.1:18060/mcp' },
  { id: 'bilibili', label: '哔哩哔哩 (Bilibili)', setupCommand: 'agent-reach configure bilibili' },
  { id: 'wechat', label: '微信公众号 / 搜狗公开索引', setupCommand: 'agent-reach configure wechat' },
  { id: 'youtube', label: 'YouTube (含字幕提取)', setupCommand: 'pipx inject agent-reach yt-dlp' },
  { id: 'reddit', label: 'Reddit 社区热帖', setupCommand: 'agent-reach configure reddit' },
  { id: 'x', label: 'X (Twitter)', setupCommand: 'agent-reach configure x' },
  { id: 'v2ex', label: 'V2EX 技术社区' },
  { id: 'xiaoyuzhou', label: '小宇宙播客单集' },
  { id: 'github', label: 'GitHub 仓库与议题' },
  { id: 'rss', label: 'RSS / 公开网页全文提取' },
]

interface SmokeRecord {
  lastRunAt: number
  lastTopic: string
  lastSuccess: boolean
  lastSummary: string
}

export const last30DaysSmokeKey = 'research-tools/last30days-smoke'
export const researchToolsCacheKey = 'research-tools/doctor-cache'

async function tryExec(cmd: string, args: string[], timeout = 8_000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout,
      maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, NO_COLOR: '1' },
    })
    return { ok: true, stdout: String(stdout ?? '').trim(), stderr: String(stderr ?? '').trim() }
  } catch (cause) {
    const err = cause as { stdout?: unknown; stderr?: unknown; message?: string }
    return {
      ok: false,
      stdout: typeof err.stdout === 'string' ? err.stdout.trim() : '',
      stderr: typeof err.stderr === 'string' ? err.stderr.trim() : err.message ?? '',
    }
  }
}

async function detectPython(): Promise<{ available: boolean; version?: string; major?: number; minor?: number; cmd?: string }> {
  for (const cmd of ['python3.12', 'python3', 'python']) {
    const res = await tryExec(cmd, ['--version'], 3_000)
    const text = (res.stdout || res.stderr).trim()
    const match = /Python\s+(\d+)\.(\d+)(?:\.(\d+))?/i.exec(text)
    if (res.ok && match) {
      const major = Number(match[1])
      const minor = Number(match[2])
      if (major >= 3) {
        return { available: true, version: `${match[1]}.${match[2]}.${match[3] ?? '0'}`, major, minor, cmd }
      }
    }
  }
  return { available: false }
}

function findLast30DaysScript(): { path: string; variant: 'last30days-cn' | 'last30days' } | undefined {
  const envCn = process.env.WORKBENCH_LAST30DAYS_CN_PATH?.trim()
  if (envCn && existsSync(envCn)) return { path: resolve(envCn), variant: 'last30days-cn' }
  const envPath = process.env.WORKBENCH_LAST30DAYS_PATH?.trim()
  if (envPath && existsSync(envPath)) {
    return { path: resolve(envPath), variant: envPath.includes('cn') ? 'last30days-cn' : 'last30days' }
  }
  const home = homedir()
  const candidates: Array<{ path: string; variant: 'last30days-cn' | 'last30days' }> = [
    { path: join(home, '.claude/skills/last30days-cn/scripts/last30days.py'), variant: 'last30days-cn' },
    { path: join(home, '.agents/skills/last30days-cn/scripts/last30days.py'), variant: 'last30days-cn' },
    { path: join(home, '.claude/skills/last30days/scripts/last30days.py'), variant: 'last30days' },
    { path: join(home, '.agents/skills/last30days/scripts/last30days.py'), variant: 'last30days' },
  ]
  return candidates.find(item => existsSync(item.path))
}

export async function probeResearchTools(
  store: Store,
  creatorBrowserDirs: string[] = [],
  forceRefresh = false,
): Promise<ResearchToolsOverview> {
  if (!forceRefresh) {
    const cached = store.get<{ at: number; overview: ResearchToolsOverview }>('metadata', researchToolsCacheKey)
    if (cached && Date.now() - cached.at < 30_000) {
      const smoke = store.get<SmokeRecord>('metadata', last30DaysSmokeKey)
      return {
        ...cached.overview,
        last30days: { ...cached.overview.last30days, ...(smoke ?? {}) },
      }
    }
  }

  const home = homedir()
  const scraperPaths = [
    process.env.AGENT_REACH_HOME?.trim() || join(home, '.agent-reach'),
    join(home, '.config/last30days'),
  ]
  const isolation = verifyScraperIsolation(creatorBrowserDirs, scraperPaths)
  const python = await detectPython()
  const sidecarUrl = process.env.WORKBENCH_RESEARCH_SIDECAR_URL?.trim()

  // 1. Probe Agent-Reach (Sidecar or local CLI)
  let agentReach: AgentReachStatus
  if (sidecarUrl) {
    try {
      const res = await fetch(new URL('/doctor', sidecarUrl), { signal: AbortSignal.timeout(8_000) })
      if (res.ok) {
        const body = await res.json() as { channels?: ResearchChannelStatus[] }
        const channels = Array.isArray(body.channels) && body.channels.length
          ? body.channels
          : DEFAULT_CHANNELS.map(ch => ({ ...ch, status: 'available' as const }))
        agentReach = {
          installed: true,
          mode: 'sidecar',
          binaryPath: sidecarUrl,
          pythonVersion: python.version,
          checkedAt: Date.now(),
          availableCount: channels.filter(c => c.status === 'available').length,
          unconfiguredCount: channels.filter(c => c.status !== 'available').length,
          isolationOk: isolation.ok,
          isolationNote: isolation.detail,
          channels,
          installCommands: ['docker compose --profile research up -d'],
        }
      } else {
        throw new Error(`HTTP ${res.status}`)
      }
    } catch (cause) {
      agentReach = buildFallbackAgentReach(python.version, isolation, `Sidecar 连接未就绪（${cause instanceof Error ? cause.message : '无法访问'}）`)
    }
  } else {
    const whichRes = await tryExec(process.platform === 'win32' ? 'where' : 'which', ['agent-reach'], 3_000)
    const binaryPath = whichRes.ok ? whichRes.stdout.split(/\r?\n/)[0]?.trim() : undefined
    if (binaryPath) {
      const doctor = await tryExec(binaryPath, ['doctor', '--json'], 12_000)
      const channels = parseDoctorChannels(doctor.stdout)
      agentReach = {
        installed: true,
        mode: 'cli',
        binaryPath,
        pythonVersion: python.version,
        checkedAt: Date.now(),
        availableCount: channels.filter(c => c.status === 'available').length,
        unconfiguredCount: channels.filter(c => c.status !== 'available').length,
        isolationOk: isolation.ok,
        isolationNote: isolation.detail,
        channels,
        installCommands: ['pipx upgrade agent-reach', 'agent-reach doctor --json'],
        ...(!doctor.ok && !channels.some(c => c.status === 'available') && { error: doctor.stderr.slice(0, 220) || 'doctor 返回非零状态' }),
      }
    } else {
      agentReach = buildFallbackAgentReach(python.version, isolation)
    }
  }

  // 2. Probe Last30Days
  const script = findLast30DaysScript()
  const python312Ready = Boolean(python.available && (python.major! > 3 || (python.major === 3 && (python.minor ?? 0) >= 12)))
  const smoke = store.get<SmokeRecord>('metadata', last30DaysSmokeKey)
  const unlockedSources = ['Hacker News (免密)', 'Polymarket (免密)', 'GitHub Public']
  if (process.env.DEEPSEEK_API_KEY) unlockedSources.push('DeepSeek 增强公开全文检索')
  if (process.env.OPENAI_API_KEY) unlockedSources.push('OpenAI Web Search')
  if (process.env.SCRAPECREATORS_API_KEY) unlockedSources.push('ScrapeCreators (Reddit/TikTok/IG)')
  if (process.env.X_BEARER_TOKEN) unlockedSources.push('X Official v2')
  if (agentReach.installed) unlockedSources.push('Agent-Reach 中文社媒桥接')

  const last30days: Last30DaysStatus = {
    installed: Boolean(script && python312Ready),
    variant: script && python312Ready ? script.variant : 'builtin-fallback',
    pythonReady: python312Ready,
    pythonVersion: python.version,
    scriptPath: script?.path,
    unlockedSources,
    ...(smoke ?? {}),
    installCommands: [
      'npx skills add mvanhorn/last30days-skill -g',
      '# 或在 .env.local 指定 WORKBENCH_LAST30DAYS_PATH=/path/to/last30days.py（需 Python 3.12+）',
    ],
  }

  const overview: ResearchToolsOverview = { agentReach, last30days }
  store.put('metadata', researchToolsCacheKey, { at: Date.now(), overview })
  return overview
}

function buildFallbackAgentReach(
  pythonVersion: string | undefined,
  isolation: { ok: boolean; detail: string },
  error?: string,
): AgentReachStatus {
  const publicReady = new Set(['v2ex', 'github', 'rss'])
  const channels: ResearchChannelStatus[] = DEFAULT_CHANNELS.map(ch => ({
    id: ch.id,
    label: ch.label,
    status: publicReady.has(ch.id) ? 'unverified' : 'unconfigured',
    detail: publicReady.has(ch.id) ? '未安装 Agent-Reach，当前使用工作台内置公开搜索降级' : '需安装 Agent-Reach 并配置本地渠道',
    setupCommand: ch.setupCommand,
  }))
  return {
    installed: false,
    mode: 'fallback',
    pythonVersion,
    checkedAt: Date.now(),
    availableCount: 0,
    unconfiguredCount: channels.length,
    isolationOk: isolation.ok,
    isolationNote: isolation.detail,
    channels,
    installCommands: [
      'pipx install agent-reach && agent-reach install',
      'agent-reach doctor --json',
      'mcporter config add xiaohongshu http://127.0.0.1:18060/mcp',
    ],
    ...(error && { error }),
  }
}

function parseDoctorChannels(stdout: string): ResearchChannelStatus[] {
  try {
    const start = stdout.indexOf('{')
    const end = stdout.lastIndexOf('}')
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(stdout.slice(start, end + 1)) as Record<string, unknown>
      const rawChannels = (parsed.channels ?? parsed.platforms ?? parsed.sources) as Record<string, unknown> | unknown[] | undefined
      if (Array.isArray(rawChannels)) {
        return rawChannels.flatMap(entry => {
          if (!entry || typeof entry !== 'object') return []
          const item = entry as Record<string, unknown>
          const id = String(item.id ?? item.name ?? item.channel ?? '').toLowerCase()
          if (!id) return []
          const ok = item.ok === true || item.available === true || item.status === 'ok' || item.status === 'available'
          return [{
            id,
            label: DEFAULT_CHANNELS.find(c => c.id === id)?.label ?? id,
            status: ok ? 'available' as const : 'unconfigured' as const,
            detail: typeof item.detail === 'string' ? item.detail : typeof item.message === 'string' ? item.message : undefined,
            setupCommand: DEFAULT_CHANNELS.find(c => c.id === id)?.setupCommand,
          }]
        })
      }
      if (rawChannels && typeof rawChannels === 'object') {
        return Object.entries(rawChannels).map(([id, val]) => {
          const obj = val && typeof val === 'object' ? val as Record<string, unknown> : {}
          const ok = val === true || val === 'ok' || obj.ok === true || obj.available === true || obj.status === 'ok'
          return {
            id: id.toLowerCase(),
            label: DEFAULT_CHANNELS.find(c => c.id === id.toLowerCase())?.label ?? id,
            status: ok ? 'available' as const : 'unconfigured' as const,
            detail: typeof obj.message === 'string' ? obj.message : undefined,
            setupCommand: DEFAULT_CHANNELS.find(c => c.id === id.toLowerCase())?.setupCommand,
          }
        })
      }
    }
  } catch {
    // Fall back to default channel descriptors
  }
  return DEFAULT_CHANNELS.map(ch => ({
    ...ch,
    status: ['v2ex', 'github', 'rss', 'youtube'].includes(ch.id) ? 'available' : 'unverified',
  }))
}

export async function invokeExternalLast30Days(topic: string): Promise<{ ok: boolean; variant?: 'last30days-cn' | 'last30days'; data?: Record<string, unknown>; reason?: string }> {
  const sidecarUrl = process.env.WORKBENCH_RESEARCH_SIDECAR_URL?.trim()
  if (sidecarUrl) {
    try {
      const res = await fetch(new URL('/last30days', sidecarUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic }),
        signal: AbortSignal.timeout(45_000),
      })
      if (res.ok) return { ok: true, variant: 'last30days-cn', data: await res.json() as Record<string, unknown> }
    } catch {
      // Fall through
    }
  }
  const script = findLast30DaysScript()
  if (!script) return { ok: false, reason: '本机未安装 last30days 引擎脚本' }
  const python = await detectPython()
  if (!python.available || !python.cmd || (python.major === 3 && (python.minor ?? 0) < 12)) {
    return { ok: false, reason: '本机缺少 Python 3.12+ 运行时' }
  }
  const res = await tryExec(python.cmd, [script.path, topic, '--auto-resolve', '--emit=json'], 55_000)
  if (!res.ok || !res.stdout) {
    return { ok: false, reason: res.stderr.slice(0, 180) || 'last30days 执行未返回 JSON' }
  }
  try {
    const start = res.stdout.indexOf('{')
    const end = res.stdout.lastIndexOf('}')
    if (start >= 0 && end > start) {
      return { ok: true, variant: script.variant, data: JSON.parse(res.stdout.slice(start, end + 1)) as Record<string, unknown> }
    }
  } catch {
    // Ignore parse error
  }
  return { ok: false, reason: 'last30days 输出不是可解析的 JSON' }
}

export async function invokeExternalAgentReach(channel: string, topic: string): Promise<{ ok: boolean; items: Record<string, unknown>[]; reason?: string }> {
  const sidecarUrl = process.env.WORKBENCH_RESEARCH_SIDECAR_URL?.trim()
  if (sidecarUrl) {
    try {
      const res = await fetch(new URL('/agent-reach/search', sidecarUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, topic }),
        signal: AbortSignal.timeout(35_000),
      })
      if (res.ok) {
        const body = await res.json() as { items?: Record<string, unknown>[] }
        if (Array.isArray(body.items)) return { ok: true, items: body.items }
      }
    } catch {
      // Fall through
    }
  }
  const whichRes = await tryExec(process.platform === 'win32' ? 'where' : 'which', ['agent-reach'], 3_000)
  const binaryPath = whichRes.ok ? whichRes.stdout.split(/\r?\n/)[0]?.trim() : undefined
  if (!binaryPath) return { ok: false, items: [], reason: '本机未安装 agent-reach CLI' }
  const res = await tryExec(binaryPath, [channel, 'search', topic, '--json'], 35_000)
  if (!res.ok || !res.stdout) return { ok: false, items: [], reason: res.stderr.slice(0, 180) || 'agent-reach 未返回结果' }
  try {
    const parsed = JSON.parse(res.stdout) as unknown
    const list = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown[] }).items))
        ? (parsed as { items: unknown[] }).items
        : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { results?: unknown[] }).results))
          ? (parsed as { results: unknown[] }).results
          : []
    return { ok: true, items: list.filter((i): i is Record<string, unknown> => Boolean(i && typeof i === 'object')) }
  } catch {
    return { ok: false, items: [], reason: 'agent-reach 输出 JSON 解析失败' }
  }
}
