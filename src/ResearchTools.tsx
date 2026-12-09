import { useEffect, useState } from 'react'
import { Check, Copy, Flame, Play, RefreshCw, ShieldAlert, ShieldCheck, Terminal, Wrench } from 'lucide-react'
import type { PolicyMode, PolicySettings } from '../shared/policy.ts'
import type { ResearchToolsOverview } from '../shared/researchTools.ts'
import type { GapReaderOutput, TrendGateOutput } from '../shared/contracts.ts'
import { api } from './api.ts'

interface DebugResponse {
  topic: string
  platform: string
  mode: string
  trendGate?: TrendGateOutput
  gapReader?: GapReaderOutput
  elapsedMs: number
}

interface PolicyResponse {
  global: PolicySettings
  current: PolicySettings
  projectId: string
}

const channelBadgeLabel: Record<string, string> = {
  available: '可用',
  unconfigured: '未配置',
  unavailable: '不可用',
  unverified: '未验证',
}

export function ResearchTools({ projectId }: { projectId?: string }) {
  const targetProject = projectId || 'global'
  const [overview, setOverview] = useState<ResearchToolsOverview>()
  const [policy, setPolicy] = useState<PolicySettings>()
  const [busyDoctor, setBusyDoctor] = useState(false)
  const [busySmoke, setBusySmoke] = useState(false)
  const [busyPolicy, setBusyPolicy] = useState(false)
  const [showAgentSetup, setShowAgentSetup] = useState(false)
  const [showLast30Setup, setShowLast30Setup] = useState(false)
  const [showChannels, setShowChannels] = useState(false)
  const [smokeTopic, setSmokeTopic] = useState('AI 办公效率工具')
  const [smokeResult, setSmokeResult] = useState<TrendGateOutput>()
  const [debugPlatform, setDebugPlatform] = useState<'xiaohongshu' | 'wechat' | 'bilibili' | 'douyin' | 'reddit' | 'x' | 'youtube' | 'v2ex' | 'github'>('xiaohongshu')
  const [debugTool, setDebugTool] = useState<'both' | 'last30days' | 'agent-reach'>('both')
  const [debugMode, setDebugMode] = useState<'auto' | 'live' | 'sample'>('auto')
  const [busyDebug, setBusyDebug] = useState(false)
  const [debugResult, setDebugResult] = useState<DebugResponse>()
  const [copiedCmd, setCopiedCmd] = useState<string>()
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void Promise.all([
      api<ResearchToolsOverview>('/research-tools'),
      api<PolicyResponse>('/policy?project=' + encodeURIComponent(targetProject)),
    ]).then(([tools, pol]) => {
      if (!active) return
      setOverview(tools)
      setPolicy(pol.current)
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : '加载研究工具状态失败。')
    })
    return () => { active = false }
  }, [targetProject])

  async function runDoctor() {
    setBusyDoctor(true); setError('')
    try {
      const updated = await api<ResearchToolsOverview>('/research-tools/doctor', 'POST', {})
      setOverview(updated)
      setShowChannels(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '运行体检失败。')
    } finally {
      setBusyDoctor(false)
    }
  }

  async function runSmokeTest() {
    setBusySmoke(true); setError('')
    try {
      const res = await api<{ gate: TrendGateOutput; overview: ResearchToolsOverview }>(
        '/research-tools/test',
        'POST',
        { topic: smokeTopic.trim() || 'AI 办公效率工具' },
      )
      setSmokeResult(res.gate)
      setOverview(res.overview)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '测试研究运行失败。')
    } finally {
      setBusySmoke(false)
    }
  }

  async function runMultiPlatformDebug() {
    setBusyDebug(true); setError('')
    try {
      const res = await api<DebugResponse>('/research-tools/debug', 'POST', {
        topic: smokeTopic.trim() || 'AI 办公效率工具',
        platform: debugPlatform,
        tool: debugTool,
        ...(debugMode !== 'auto' && { mode: debugMode }),
      })
      setDebugResult(res)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '多平台抓取调试失败。')
    } finally {
      setBusyDebug(false)
    }
  }

  async function updatePolicy(patch: Partial<PolicySettings>) {
    if (!policy) return
    const next = { ...policy, ...patch }
    setBusyPolicy(true); setError('')
    try {
      const res = await api<{ policy: PolicySettings }>(`/policy/${encodeURIComponent(targetProject)}`, 'PUT', {
        mode: next.mode,
        jitterMinutes: next.jitterMinutes,
        commentIntervalSeconds: next.commentIntervalSeconds,
        isolateScraperAccount: next.isolateScraperAccount,
      })
      setPolicy(res.policy)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存安全策略失败。')
    } finally {
      setBusyPolicy(false)
    }
  }

  function copyText(cmd: string) {
    void navigator.clipboard?.writeText(cmd)
    setCopiedCmd(cmd)
    setTimeout(() => setCopiedCmd(current => current === cmd ? undefined : current), 1800)
  }

  return (
    <div className="connections-list" aria-label="研究工具与发布安全策略">
      <div className="page-heading" style={{ marginTop: 12, marginBottom: 4 }}>
        <div>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
            <Wrench size={17}/> 研究工具（Research Tools）
          </h3>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            工具型能力接入：工作台只展示健康状态与触发体检，不保存上游 Cookie 或第三方密钥；未安装本地 CLI 时自动受控降级至内置增强检索并标注。
          </p>
        </div>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}

      <section className="connection-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0 }}>Agent-Reach · 缺口深读引擎</h3>
            <p style={{ margin: '6px 0' }}>
              {overview
                ? `${overview.agentReach.availableCount} 个渠道可用 / ${overview.agentReach.unconfiguredCount} 个未配置 · 当前模式：${
                  overview.agentReach.mode === 'cli' ? '本地 CLI 直连' : overview.agentReach.mode === 'sidecar' ? '容器 Sidecar' : '内置深读受控降级'
                }`
                : '正在探测 Agent-Reach 渠道状态…'}
            </p>
          </div>
          {overview && (
            <span className="version-tag" title={overview.agentReach.isolationNote}>
              {overview.agentReach.isolationOk ? '采集/创作者会话已隔离' : '警告：目录存在重叠'}
            </span>
          )}
        </div>
        <div className="row-actions" style={{ marginTop: 8, flexWrap: 'wrap' }}>
          <button className="button button--small" disabled={busyDoctor} onClick={() => void runDoctor()}>
            <RefreshCw size={14}/> {busyDoctor ? '正在体检…' : '运行体检 (doctor)'}
          </button>
          <button className="button button--small" onClick={() => setShowChannels(v => !v)}>
            {showChannels ? '收起渠道列表' : '渠道配置与状态'}
          </button>
          <button className="button button--small" onClick={() => setShowAgentSetup(v => !v)}>
            <Terminal size={14}/> 安装 / 更新指引
          </button>
        </div>
        {showAgentSetup && overview && (
          <div className="stack" style={{ marginTop: 10 }}>
            <small className="muted">在独立终端或 Sidecar 环境中执行以下命令（请勿使用主创作者账号 Cookie）：</small>
            {overview.agentReach.installCommands.map(cmd => (
              <div key={cmd} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 8, background: 'var(--surface-soft)' }}>
                <code style={{ fontSize: 12, wordBreak: 'break-all' }}>{cmd}</code>
                <button className="button button--small" type="button" onClick={() => copyText(cmd)}>
                  {copiedCmd === cmd ? <Check size={13}/> : <Copy size={13}/>}
                </button>
              </div>
            ))}
          </div>
        )}
        {showChannels && overview && (
          <div className="stack" style={{ marginTop: 10 }}>
            {overview.agentReach.channels.map(ch => (
              <div key={ch.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                <div>
                  <strong>{ch.label}</strong>
                  <small className="muted" style={{ marginLeft: 8 }}>{channelBadgeLabel[ch.status] ?? ch.status}</small>
                  {ch.detail && <small className="muted" style={{ display: 'block' }}>{ch.detail}</small>}
                </div>
                {ch.setupCommand && ch.status !== 'available' && (
                  <button className="button button--small" type="button" title={ch.setupCommand} onClick={() => copyText(ch.setupCommand!)}>
                    {copiedCmd === ch.setupCommand ? <Check size={13}/> : <Copy size={13}/>} 复制配置命令
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="connection-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0 }}>Last30Days · 近 30 天趋势闸门</h3>
            <p style={{ margin: '6px 0' }}>
              {overview
                ? `当前引擎：${overview.last30days.variant === 'last30days-cn' ? 'CN 增强版 (last30days-cn)' : overview.last30days.variant === 'last30days' ? '国际原版 (last30days)' : '内置近 30 天受控降级引擎'} · 已解锁源：${overview.last30days.unlockedSources.join('、') || '内置公开检索'}`
                : '正在检测 Last30Days 运行环境…'}
            </p>
            {overview?.last30days.lastRunAt && (
              <small className="muted">
                上次验证：{new Date(overview.last30days.lastRunAt).toLocaleString('zh-CN', { hour12: false })} · 话题「{overview.last30days.lastTopic}」 · {overview.last30days.lastSummary}
              </small>
            )}
          </div>
          {overview && (
            <span className="version-tag">
              {overview.last30days.pythonReady ? `Python ${overview.last30days.pythonVersion}` : '零 Python 降级就绪'}
            </span>
          )}
        </div>
        <div className="row-actions" style={{ marginTop: 8, flexWrap: 'wrap' }}>
          <input
            aria-label="测试研究话题"
            value={smokeTopic}
            onChange={e => setSmokeTopic(e.target.value)}
            placeholder="输入测试话题"
            style={{ maxWidth: 200 }}
          />
          <button className="button button--small" disabled={busySmoke} onClick={() => void runSmokeTest()}>
            <Play size={14}/> {busySmoke ? '测试中…' : '运行测试研究'}
          </button>
          <button className="button button--small" onClick={() => setShowLast30Setup(v => !v)}>
            <Terminal size={14}/> 安装 / 更新指引
          </button>
        </div>
        {smokeResult && (
          <div style={{ marginTop: 10, padding: '8px 12px', borderRadius: 8, background: 'var(--surface-soft)', fontSize: 13 }}>
            <strong>趋势闸门输出：</strong> 建议 <code>{smokeResult.recommendation}</code> · 信号强度 <code>{smokeResult.signal_strength}</code> · 趋势 <code>{smokeResult.trend}</code> · 引擎 <code>{smokeResult.engine}</code> {smokeResult.degraded ? '（已标注受控降级）' : ''}
            {smokeResult.controversy_clusters.length > 0 && (
              <div className="muted" style={{ marginTop: 4 }}>争议簇：{smokeResult.controversy_clusters.join(' / ')}</div>
            )}
          </div>
        )}
        {showLast30Setup && overview && (
          <div className="stack" style={{ marginTop: 10 }}>
            <small className="muted">安装 Last30Days（凭证由其自身环境变量或系统密钥链管理）：</small>
            {overview.last30days.installCommands.map(cmd => (
              <div key={cmd} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 8, background: 'var(--surface-soft)' }}>
                <code style={{ fontSize: 12, wordBreak: 'break-all' }}>{cmd}</code>
                <button className="button button--small" type="button" onClick={() => copyText(cmd)}>
                  {copiedCmd === cmd ? <Check size={13}/> : <Copy size={13}/>}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="connection-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
              <Flame size={17}/> 多平台热点与深读交互调试台（Last30Days + Agent-Reach）
            </h3>
            <p style={{ margin: '6px 0' }}>
              任选目标平台与引擎，实时调试近 30 天趋势评估（争议簇/高频问题）与跨平台一手正文评论采集，验证返回素材质量。
            </p>
          </div>
        </div>
        <div className="row-actions" style={{ marginTop: 8, flexWrap: 'wrap', gap: 8 }}>
          <input
            aria-label="多平台调试话题"
            value={smokeTopic}
            onChange={e => setSmokeTopic(e.target.value)}
            placeholder="输入要采集的话题，例如：打工人AI周报"
            style={{ minWidth: 210 }}
          />
          <select aria-label="调试目标平台" value={debugPlatform} onChange={e => setDebugPlatform(e.target.value as typeof debugPlatform)}>
            <option value="xiaohongshu">小红书 (Rednote)</option>
            <option value="wechat">微信公众号</option>
            <option value="bilibili">哔哩哔哩 (B站)</option>
            <option value="douyin">抖音</option>
            <option value="reddit">Reddit 社区</option>
            <option value="x">X (Twitter)</option>
            <option value="youtube">YouTube</option>
            <option value="v2ex">V2EX 技术社区</option>
            <option value="github">GitHub 开源议题</option>
          </select>
          <select aria-label="调试工具范围" value={debugTool} onChange={e => setDebugTool(e.target.value as typeof debugTool)}>
            <option value="both">联合调试（Last30Days + Agent-Reach）</option>
            <option value="last30days">仅调 Last30Days 趋势闸门</option>
            <option value="agent-reach">仅调 Agent-Reach 缺口深读</option>
          </select>
          <select aria-label="调试运行模式" value={debugMode} onChange={e => setDebugMode(e.target.value as typeof debugMode)}>
            <option value="auto">自动（优先真实检索）</option>
            <option value="live">强制真实检索</option>
            <option value="sample">快速样例结构</option>
          </select>
          <button className="button button--small button--primary" disabled={busyDebug} onClick={() => void runMultiPlatformDebug()}>
            <Play size={14}/> {busyDebug ? '正在采集热点…' : '启动多平台调试'}
          </button>
        </div>
        {debugResult && (
          <div className="stack" style={{ marginTop: 12, padding: 12, borderRadius: 10, background: 'var(--surface-soft)', fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <strong>
                [{debugResult.platform}] 话题「{debugResult.topic}」调试结果（{debugResult.mode === 'live' ? '真实检索' : '样例'} · {debugResult.elapsedMs} ms）
              </strong>
              <button
                type="button"
                className="button button--small"
                onClick={() => copyText(JSON.stringify(debugResult, null, 2))}
              >
                {copiedCmd === JSON.stringify(debugResult, null, 2) ? <Check size={13}/> : <Copy size={13}/>} 复制完整 JSON
              </button>
            </div>
            {debugResult.trendGate && (
              <div>
                <div>
                  <strong>趋势闸门 (trend_gate)：</strong> 推荐动作 <code>{debugResult.trendGate.recommendation}</code> · 热度信号 <code>{debugResult.trendGate.signal_strength}</code> · 趋势 <code>{debugResult.trendGate.trend}</code> · 引擎 <code>{debugResult.trendGate.engine}</code>
                  {debugResult.trendGate.degraded ? '（受控降级模式）' : '（外部引擎直连）'}
                </div>
                {debugResult.trendGate.controversy_clusters.length > 0 && (
                  <div className="muted" style={{ marginTop: 4 }}>
                    <strong>热点争议簇：</strong>{debugResult.trendGate.controversy_clusters.join(' ｜ ')}
                  </div>
                )}
                {debugResult.trendGate.top_questions.length > 0 && (
                  <div className="muted" style={{ marginTop: 2 }}>
                    <strong>读者高频追问：</strong>{debugResult.trendGate.top_questions.join(' ｜ ')}
                  </div>
                )}
              </div>
            )}
            {debugResult.gapReader && (
              <div>
                <strong>缺口深读 (raw_evidence)：</strong> {debugResult.gapReader.triggered ? `共获取 ${debugResult.gapReader.raw_evidence.length} 条一手正文与评论素材（渠道：${debugResult.gapReader.channels_used.join('、') || '内置检索'}）` : debugResult.gapReader.trigger_reason}
                {debugResult.gapReader.raw_evidence.length > 0 && (
                  <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                    {debugResult.gapReader.raw_evidence.slice(0, 5).map((item, idx) => (
                      <li key={idx} style={{ marginBottom: 6 }}>
                        <strong>[{item.platform}] {item.title}</strong> — {item.content_excerpt.slice(0, 140)}
                        {item.top_comments.length > 0 && <div className="muted">高赞评论：{item.top_comments.slice(0, 2).join(' / ')}</div>}
                        <a href={item.source_url} target="_blank" rel="noreferrer" style={{ marginLeft: 6, fontSize: 12 }}>查看原帖</a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {policy && (
        <section className="connection-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
                {policy.mode === 'strict' ? <ShieldCheck size={17}/> : <ShieldAlert size={17}/>}
                PolicyGuard · 发布红线与反风控策略（{targetProject === 'global' ? '全局默认' : `项目 ${targetProject}`}）
              </h3>
              <p style={{ margin: '6px 0' }}>
                {policy.mode === 'strict'
                  ? '严格红线模式（推荐）：公众号仅同步草稿箱（拦截自动群发）；小红书真浏览器 fill_only 填表后保留窗口由人工点发，拦截无人值守自动发布。'
                  : '人工确认放行模式：经逐篇人工审批确认后，允许调用公众号群发接口及网页端倒计时确认发布。'}
              </p>
            </div>
          </div>
          <div className="row-actions" style={{ marginTop: 8, flexWrap: 'wrap', gap: 12 }}>
            <label className="inline-field">
              策略档位
              <select
                aria-label="发布安全策略档位"
                disabled={busyPolicy}
                value={policy.mode}
                onChange={e => void updatePolicy({ mode: e.target.value as PolicyMode })}
              >
                <option value="strict">严格防风控红线（草稿箱 / fill_only）</option>
                <option value="confirm">人工确认放行（审批后允许提交发布）</option>
              </select>
            </label>
            <label className="inline-field">
              定时随机抖动（分钟）
              <input
                type="number"
                min={0}
                max={60}
                disabled={busyPolicy}
                value={policy.jitterMinutes}
                onChange={e => void updatePolicy({ jitterMinutes: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })}
                style={{ width: 68 }}
              />
            </label>
            <label className="inline-field">
              连续回复最小间隔（秒）
              <input
                type="number"
                min={0}
                max={120}
                disabled={busyPolicy}
                value={policy.commentIntervalSeconds}
                onChange={e => void updatePolicy({ commentIntervalSeconds: Math.max(0, Math.min(120, Number(e.target.value) || 0)) })}
                style={{ width: 68 }}
              />
            </label>
          </div>
        </section>
      )}
    </div>
  )
}
