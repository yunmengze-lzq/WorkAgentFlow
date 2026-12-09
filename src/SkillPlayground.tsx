import { useState, type FormEvent } from 'react'
import { CheckCircle2, Play, Sparkles, XCircle } from 'lucide-react'
import { CONTENT_STYLE_LIST, type ContentStyleId } from '../shared/contentStyles.ts'
import type { ExecutionReceipt, ValidationOutcome } from '../shared/contracts.ts'
import { resolveSkillPresentation } from '../shared/skillIcons.ts'
import type { Mode, Skill, Usage } from '../shared/workbench.ts'
import { api } from './api.ts'

interface SandboxResponse {
  skillId: string
  skillName: string
  skillVersion: number
  mode: Mode
  contentStyle?: ContentStyleId
  targetPlatform: string
  outputText: string
  compiledVisualPrompt?: string
  previewImageUrl?: string
  renderedHtmlPreview?: string
  protocolChecks: Array<{ skillId: string; skill: string; version: number; passed: boolean; detail: string }>
  aiScore?: ValidationOutcome
  platformValidation?: ValidationOutcome
  receipt: ExecutionReceipt
  usage: Usage[]
  elapsedMs: number
}

const PRESET_PROMPTS: Record<string, string[]> = {
  research: [
    '打工人用 AI 写周报为什么越写越像废话文学？提炼近期多平台争议点与差异化选题',
    '通勤路上碎片化学习的真实痛点与反常识做法',
  ],
  style: [
    '周一早八打开工作群看到“简单对齐一下颗粒度”时的真实精神状态',
    '为什么市面上 90% 的个人知识库搭建教程最后都变成了电子囤积癖？',
  ],
  visual: [
    '深夜书桌前关掉繁杂软件，只留一盏暖光台灯和一页手写三行清单的松弛瞬间',
    '工位上的猫咪一爪子按住刚写完的报表，眼神充满打工人的倔强',
  ],
  layout: [
    '把“新员工入职第一周避坑指南”拆解为适合手机快速扫读的四个核心模块',
  ],
  default: [
    '如何用每天下班前 5 分钟的“桌面最小复位法”告别第二天早上的拖延',
    '回应读者提问：第一次做周复盘总是写太满坚持不下去，该先砍掉哪一步？',
  ],
}

export function SkillPlayground({ skill }: { skill: Skill }) {
  const presentation = resolveSkillPresentation(skill)
  const presets = PRESET_PROMPTS[presentation.category] ?? PRESET_PROMPTS.default
  const [prompt, setPrompt] = useState(presets[0])
  const [contentStyle, setContentStyle] = useState<ContentStyleId | ''>(() =>
    skill.id === 'skill-style-meme' ? 'meme_abstract' :
    skill.id === 'skill-style-entertainment' ? 'entertainment' :
    skill.id === 'skill-style-deep-dive' ? 'deep_dive' :
    skill.id === 'skill-style-knowledge' ? 'knowledge' : '',
  )
  const [targetPlatform, setTargetPlatform] = useState<'generic' | 'wechat' | 'xiaohongshu' | 'douyin' | 'x'>('xiaohongshu')
  const [mode, setMode] = useState<'auto' | 'live' | 'sample'>('auto')
  const [generateImage, setGenerateImage] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<SandboxResponse>()

  async function runInvoke(event: FormEvent) {
    event.preventDefault()
    if (!prompt.trim()) return
    setBusy(true); setError('')
    try {
      const res = await api<SandboxResponse>(`/skills/${encodeURIComponent(skill.id)}/invoke`, 'POST', {
        prompt: prompt.trim(),
        ...(mode !== 'auto' && { mode }),
        ...(contentStyle && { contentStyle }),
        targetPlatform,
        ...(presentation.category === 'visual' && { generateImage }),
      })
      setResult(res)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '显式调用 Skill 失败。')
    } finally {
      setBusy(false)
    }
  }

  if (skill.kind === 'guide') {
    return (
      <div className="stack">
        <p className="muted">
          当前条目为<strong>外部运行时工具指南</strong>（只读参考说明）。若需调试 `Last30Days` 或 `Agent-Reach` 实时抓取，请前往「设置 → 平台接入 → 研究工具 → 多平台热点交互调试台」。
        </p>
      </div>
    )
  }

  return (
    <div className="stack">
      <form className="form-stack stack" onSubmit={runInvoke}>
        <p className="muted">
          独立显式调用 <strong>{skill.name}（v{skill.version}）</strong>，无需绑定工作流即可直接验证生成内容、去 AI 味得分与协议检查结果。
        </p>
        <div className="row-actions" style={{ flexWrap: 'wrap', gap: 6 }}>
          <small className="muted">快捷试跑用例：</small>
          {presets.map((sample, idx) => (
            <button
              key={idx}
              type="button"
              className="button button--small"
              onClick={() => setPrompt(sample)}
            >
              用例 {idx + 1}
            </button>
          ))}
        </div>
        <label>
          测试输入（选题 / 待改写草稿 / 画面场景）
          <textarea
            rows={3}
            required
            maxLength={6000}
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            placeholder="输入想让此 Skill 处理的具体话题、草稿或场景…"
          />
        </label>
        <div className="form-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 10 }}>
          <label>
            叠加内容风格
            <select value={contentStyle} onChange={e => setContentStyle(e.target.value as ContentStyleId | '')}>
              <option value="">自动识别 / 跟随 Skill 本身</option>
              {CONTENT_STYLE_LIST.map(st => (
                <option key={st.id} value={st.id}>{st.label}</option>
              ))}
            </select>
          </label>
          <label>
            目标平台检验
            <select value={targetPlatform} onChange={e => setTargetPlatform(e.target.value as typeof targetPlatform)}>
              <option value="xiaohongshu">小红书</option>
              <option value="wechat">微信公众号（含 HTML 校验）</option>
              <option value="douyin">抖音 / 短视频口播</option>
              <option value="x">X / 独立短帖</option>
              <option value="generic">通用不限平台</option>
            </select>
          </label>
          <label>
            执行方式
            <select value={mode} onChange={e => setMode(e.target.value as typeof mode)}>
              <option value="auto">自动（已配密钥优先真模型）</option>
              <option value="live">强制真实大模型</option>
              <option value="sample">零消耗快速样例</option>
            </select>
          </label>
        </div>
        {presentation.category === 'visual' && (
          <label className="check-row">
            <input type="checkbox" checked={generateImage} onChange={e => setGenerateImage(e.target.checked)}/>
            同时调用已连接的生图模型（Seedream / OpenAI）实测生成无字封面图
          </label>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="row-actions">
          <button type="submit" className="button button--primary" disabled={busy || !prompt.trim()}>
            <Play size={15}/> {busy ? '正在显式执行与校验…' : '显式运行此 Skill'}
          </button>
        </div>
      </form>

      {result && (
        <section className="observatory-card stack" aria-label="Skill 显式验证结果" style={{ marginTop: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={16}/> 验证回执（{result.mode === 'live' ? '真实模型' : '快速样例'} · {result.elapsedMs} ms）
            </strong>
            <div className="row-actions" style={{ gap: 8 }}>
              {result.aiScore && (
                <span className="version-tag">
                  人味评分 {result.aiScore.score}/{result.aiScore.maxScore} · {result.aiScore.passed ? '通过' : '存在 AI 腔'}
                </span>
              )}
              {result.platformValidation && (
                <span className="version-tag">
                  {result.platformValidation.validator === 'gzh-html' ? '公众号富文本' : '图卡版式'}：{result.platformValidation.passed ? '0 错误通过' : '需调整'}
                </span>
              )}
            </div>
          </div>

          {result.protocolChecks.length > 0 && (
            <div className="stack" style={{ gap: 4 }}>
              <small className="muted">Skill 交付协议逐项核验：</small>
              {result.protocolChecks.map((chk, idx) => (
                <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                  {chk.passed ? <CheckCircle2 size={15} color="#059669"/> : <XCircle size={15} color="#dc2626"/>}
                  <span>{chk.detail}</span>
                </div>
              ))}
            </div>
          )}

          {result.aiScore && (result.aiScore.warnings.length > 0 || result.aiScore.errors.length > 0) && (
            <details className="data-details">
              <summary>查看去 AI 味逐句诊断（{result.aiScore.errors.length + result.aiScore.warnings.length} 项提示）</summary>
              <ul>
                {[...result.aiScore.errors, ...result.aiScore.warnings].map((v, i) => (
                  <li key={i}>{v.message}{v.suggestion ? ` → 建议：${v.suggestion}` : ''}</li>
                ))}
              </ul>
            </details>
          )}

          {result.previewImageUrl && (
            <div>
              <small className="muted">实测生成无字封面配图：</small>
              <img
                src={result.previewImageUrl}
                alt="Skill 实测生成配图"
                style={{ display: 'block', maxWidth: '100%', maxHeight: 320, borderRadius: 10, marginTop: 6 }}
              />
            </div>
          )}

          <div>
            <small className="muted">Skill 产出内容：</small>
            <pre
              className="artifact-text"
              style={{
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                padding: 12,
                borderRadius: 10,
                background: 'var(--surface-soft)',
                marginTop: 6,
                maxHeight: 340,
                overflowY: 'auto',
              }}
            >
              {result.outputText}
            </pre>
          </div>
        </section>
      )}
    </div>
  )
}
