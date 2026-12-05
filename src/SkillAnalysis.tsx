import { useState } from 'react'
import { Shapes, Sparkles } from 'lucide-react'
import { catalogAnalysis } from '../shared/skillSummary.ts'
import type { Skill, Workspace } from '../shared/workbench.ts'
import { api } from './api.ts'

export function SkillAnalysis({ skill, connections, onAnalysis }: {
  skill: Skill; connections?: Workspace['connections']; onAnalysis?: (analysis: NonNullable<Skill['analysis']>) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const provider = connections?.deepseek ? 'deepseek' : connections?.openai ? 'openai' : undefined
  const analysis = skill.analysis ?? catalogAnalysis(skill.name, skill.upstream?.repository, skill.upstream?.path)
  const native = /\p{Script=Han}/u.test(skill.description)
  return <section className="skill-analysis-card" aria-label="中文摘要与分类">
    <header><Shapes size={16}/><strong>{analysis?.category ?? (skill.kind === 'guide' ? '工具指南' : '文档 Skill')}</strong>
      <small>{analysis?.method === 'model' ? '模型解析' : native ? '现有中文说明' : analysis ? '目录摘要' : '等待中文解析'}</small></header>
    <p>{analysis?.summary ?? (native ? skill.description : '可用已配置的文本模型生成简体中文分类和用途摘要。')}</p>
    {analysis && <dl><div><dt>适用场景</dt><dd>{analysis.useCases.join('、') || '见正文'}</dd></div>
      <div><dt>先备条件</dt><dd>{analysis.prerequisites.join('、') || '详见文档'}</dd></div></dl>}
    {onAnalysis && <button type="button" className="button button--small" disabled={!provider || busy} onClick={async () => {
      setBusy(true); setError('')
      try { onAnalysis(await api<NonNullable<Skill['analysis']>>('/skills/analyze', 'POST', { skill, provider })) }
      catch (cause) { setError(cause instanceof Error ? cause.message : '解析失败。') }
      finally { setBusy(false) }
    }}><Sparkles size={14}/>{busy ? '解析中…' : '用模型解析中文摘要'}</button>}
    {onAnalysis && provider && <small>点击后把此文档的正文片段提交给已配置的模型。</small>}
    {onAnalysis && !provider && <small>模型未接入，已知仓库可使用目录摘要。</small>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </section>
}
