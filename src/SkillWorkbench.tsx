import { useEffect, useRef, useState } from 'react'
import { ArrowRight, BookOpen, CheckCircle2, RefreshCw, Telescope } from 'lucide-react'
import type { Discovery } from '../server/discovery.ts'
import { assessSkill } from '../shared/skillQuality.ts'
import { skillSources } from '../shared/skillSources.ts'
import { catalogAnalysis, catalogKind, catalogTitle } from '../shared/skillSummary.ts'
import { SKILL_CATEGORIES, SKILL_ICON_LABELS, resolveSkillPresentation, type SkillCategoryId, type SkillIconId } from '../shared/skillIcons.ts'
import { SkillAnalysis } from './SkillAnalysis.tsx'
import type { Skill, Workspace } from '../shared/workbench.ts'
import { api } from './api.ts'
import { DataView } from './visual.tsx'

interface Entry { repository: string; revision: string; path: string; name: string; summary: string }
const key = (value: Entry) => [value.repository, value.path, value.revision].join(':')
const sourceKey = (value: Pick<Entry, 'repository' | 'revision' | 'path' | 'name'>) => [value.repository, value.path, value.revision, value.name].join(':')
const timestamp = (at: number) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }).format(at)

export function SkillWorkbench({ skills, onSaved, onOpen, connections }: { connections: Workspace['connections']; skills: Skill[]; onSaved: () => Promise<void>; onOpen: (skill: Skill) => void }) {
  const [tab, setTab] = useState<'catalog' | 'recommend'>('catalog')
  const [catalog, setCatalog] = useState<Entry[]>([])
  const [discovery, setDiscovery] = useState<Discovery>({ items: [] })
  const [repository, setRepository] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [preview, setPreview] = useState<Skill>()
  const previewRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!preview) return
    previewRef.current?.scrollIntoView({ block: 'nearest' })
    previewRef.current?.focus({ preventScroll: true })
  }, [preview])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    void api<Entry[]>('/skills/catalog').then(setCatalog).catch(cause => setError(cause.message))
    void api<Discovery>('/skills/recommendations').then(setDiscovery).catch(cause => setError(cause.message))
  }, [])
  const defaultCatalog = catalog.filter(entry => entry.repository !== 'HKUDS/CLI-Anything')
  const found = (repository || query.trim() ? catalog : defaultCatalog).filter(entry => (!repository || entry.repository === repository) &&
    [entry.repository, entry.path, entry.name, entry.summary, catalogTitle(entry.name, entry.repository, entry.path),
      catalogAnalysis(entry.name, entry.repository, entry.path)?.summary].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const installed = new Map(skills.flatMap(skill => skill.upstream && skill.revision ?
    [[sourceKey({ ...skill.upstream, revision: skill.revision, name: skill.name }), skill] as const] : []))
  async function inspect(entry: Entry) {
    const saved = installed.get(sourceKey(entry))
    if (saved) { onOpen(saved); return }
    setBusy(true); setError(''); setPreview(undefined)
    try {
      const data = await api<{ skill?: Skill }>('/skills/preview', 'POST', { source: 'https://github.com/' + entry.repository, candidate: entry.path, revision: entry.revision })
      if (!data.skill) throw new Error('这个条目没有可读取的正文。')
      setPreview(data.skill)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '读取失败。') }
    finally { setBusy(false) }
  }
  async function save() {
    if (!preview) return
    setBusy(true); setError('')
    try {
      const saved = await api<Skill>('/skills', 'POST', { ...preview, share: false })
      await onSaved(); setPreview(undefined); onOpen(saved)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '导入失败。') }
    finally { setBusy(false) }
  }
  return <section className="observatory-card skill-discovery">
    <div className="observatory-title"><Telescope size={20}/><h2>发现 Skill</h2></div>
    <div className="evidence-switch"><button aria-pressed={tab === 'catalog'} onClick={() => { setTab('catalog'); setPreview(undefined) }}>仓库目录</button>
      <button aria-pressed={tab === 'recommend'} onClick={() => { setTab('recommend'); setPreview(undefined); void api<Discovery>('/skills/recommendations').then(setDiscovery).catch(cause => setError(cause.message)) }}>每周推荐</button></div>
    {tab === 'catalog' ? <>
      <div className="toolset-controls"><label>来源<select value={repository} onChange={event => { setRepository(event.target.value); setPage(1) }}><option value="">运营与研究仓库</option>{skillSources.map(source => <option key={source.repository} value={source.repository}>{source.label} · {source.count}</option>)}</select></label>
        <label>筛选目录<input value={query} placeholder="输入名称、用途或路径" onChange={event => { setQuery(event.target.value); setPage(1) }}/></label></div>
      <p className="muted">当前显示 {found.length} 份文档。CLI-Anything 可在来源筛选中查看，工具指南用于查阅接入步骤。</p>
      <div className="skill-catalog-cards">{found.slice((page - 1) * 8, page * 8).map(entry => {
          const local = installed.get(sourceKey(entry))
          const analysis = local?.analysis ?? catalogAnalysis(entry.name, entry.repository, entry.path)
          const kind = local ? local.kind === 'guide' ? '工具指南' : '可绑定文档' : catalogKind(entry.repository, entry.path)
          const title = catalogTitle(entry.name, entry.repository, entry.path)
          return <article className="skill-catalog-card" key={key(entry)}>
            <header><span className="view-tag">{kind}</span><small>{entry.repository.split('/')[1]}</small></header>
            <h3>{title}</h3><p>{analysis?.summary ?? '待解析中文摘要，可在预览中分析正文。'}</p>
            <details className="data-details"><summary>原文与文件位置</summary>
              {title !== entry.name && <small>原名 {entry.name}</small>}<p>{entry.summary}</p>
              <a href={`https://github.com/${entry.repository}/blob/${entry.revision}/${entry.path.split('/').map(encodeURIComponent).join('/')}`} target="_blank" rel="noreferrer"><code>{entry.path}</code></a>
            </details>
            <button className="button button--small" disabled={busy} onClick={() => void inspect(entry)}>{local ? '打开已安装文档' : '预览文档'}</button></article>
        })}</div>
      {!found.length && <p className="muted">暂无匹配文档。</p>}
      {found.length > 8 && <div className="history-pages"><button className="button" disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</button><span>{page} / {Math.ceil(found.length / 8)} 页</span><button className="button" disabled={page * 8 >= found.length} onClick={() => setPage(page + 1)}>下一页</button></div>}
    </> : <>
      <div className="toolset-controls"><p className="muted">每 7 天搜索公开 GitHub 仓库。候选需有可读 Skill 文档、许可和足够的说明字段。</p>
        <button className="button" disabled={busy} onClick={async () => {
          setBusy(true); setError('')
          try { setDiscovery(await api<Discovery>('/skills/recommendations/refresh', 'POST', {})) }
          catch (cause) { setError(cause instanceof Error ? cause.message : '搜索失败。') } finally { setBusy(false) }
        }}><RefreshCw size={16}/>{busy ? '搜索中…' : '现在搜索'}</button></div>
      {discovery.checkedAt && <p className="muted">最近扫描 {timestamp(discovery.checkedAt)}{discovery.nextAt ? ` · 下次 ${timestamp(discovery.nextAt)}` : ''}</p>}
      {discovery.error && <p className="form-error">{discovery.error}</p>}
      {discovery.items.filter(item => !skills.some(skill => skill.upstream?.path === item.skill.upstream?.path && skill.upstream?.repository === item.repository)).map(item => <article className="recommendation-row" key={item.repository}>
        <div><strong>{item.skill.name}</strong><small>{item.repository} · {item.stars.toLocaleString('zh-CN')} 星 · {item.skill.license}</small><p>{item.skill.analysis?.summary ?? catalogAnalysis(item.skill.name, item.repository, item.skill.upstream?.path)?.summary ??
            '可在审核卡中解析中文用途与依赖。'}</p>
          <div className="recommendation-chips">{assessSkill(item.skill).filter(row => row.passed).slice(0, 4).map(row => <span className="view-tag" key={row.label}>{row.label}</span>)}</div></div>
        <button className="button" onClick={() => setPreview(item.skill)}>审核并配置<ArrowRight size={15}/></button>
      </article>)}
      {!discovery.items.length && <p className="muted">还没有符合条件的候选。可以立即搜索，也可以等服务定期更新。</p>}
    </>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {preview && <section className="skill-preview-box" aria-label="安装预览" tabIndex={-1} ref={previewRef}>
      <h3><BookOpen size={17}/>{preview.name}</h3><SkillAnalysis skill={preview} connections={connections} onAnalysis={analysis => setPreview({ ...preview, analysis })}/>
      <p className="muted">{preview.kind === 'guide' ? '工具指南 · 阅读用途' : '文档 Skill · 可绑定角色'} · {preview.revision?.slice(0, 10)} · {preview.references.length} 份参考</p>
      <QualityTable skill={preview}/>
      <details className="data-details"><summary>阅读本地安装内容</summary><DataView value={preview.instructions}/></details>
      <div className="dialog-actions"><button className="button" onClick={() => setPreview(undefined)}>关闭预览</button><button className="button button--primary" disabled={busy} onClick={() => void save()}>批准并导入<CheckCircle2 size={16}/></button></div>
    </section>}
  </section>
}

function QualityTable({ skill, original }: { skill: Skill; original?: Skill }) {
  const results = assessSkill(skill)
  const old = original ? assessSkill(original) : undefined
  const passing = results.filter(item => item.passed).length
  return <>
    <div className="skill-score"><strong>{passing} / {results.length}</strong><span>文档检查</span><progress value={passing} max={results.length} aria-label="文档检查通过数"/></div>
    <table className="report-table quality-table">
      <thead><tr><th scope="col">维度</th>{old && <th scope="col">原版</th>}<th scope="col">当前</th><th scope="col">依据与改进</th></tr></thead>
      <tbody>{results.map((item, index) => <tr key={item.label}><th scope="row">{item.label}</th>
        {old && <td>{old[index].passed ? '通过' : '待补充'}</td>}<td><span className={item.passed ? 'quality-pass' : 'quality-gap'}>{item.passed ? '通过' : '待补充'}</span></td>
        <td>{item.passed ? item.evidence : item.action}</td></tr>)}</tbody>
    </table>
  </>
}

export function SkillAssessment({ skill, onRevised }: { skill: Skill; onRevised: (skill: Skill) => void }) {
  const [draft, setDraft] = useState<Skill>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [evidence, setEvidence] = useState<{ version: number; sample: number; live: number; checked: number; passed: number }[]>()
  const [evidenceError, setEvidenceError] = useState(false)
  const protocol = draft?.protocol ?? { input: '', output: '', checks: [] }
  return <details className="data-details skill-assessment" onToggle={event => {
    if (event.currentTarget.open && !evidence) void api<typeof evidence>(`/skills/${skill.id}/evidence`).then(setEvidence).catch(() => setEvidenceError(true))
  }}><summary>评估与优化</summary>
    <p className="muted">以下评估检查文档结构。实际产物通过率可在运行的 Skill 回执核对。</p>
    <QualityTable skill={draft ?? skill} original={draft ? skill : undefined}/>
    <h3>实际运行记录</h3>
    {evidence?.length ? <table className="report-table"><thead><tr><th scope="col">版本</th><th scope="col">样例</th><th scope="col">真实</th><th scope="col">规则通过 / 已评估</th></tr></thead>
      <tbody>{evidence.map(row => <tr key={row.version}><th scope="row">v{row.version}</th><td>{row.sample}</td><td>{row.live}</td><td>{row.checked ? `${row.passed} / ${row.checked}` : '暂无规则结果'}</td></tr>)}</tbody></table> :
      <p className="muted">{evidenceError ? '暂时无法读取运行记录。' : evidence ? '暂无产物记录。' : '正在读取运行记录…'}</p>}
    {skill.kind !== 'guide' && (draft ?
      <form className="stack form-stack" onSubmit={async event => {
        event.preventDefault(); setBusy(true); setError('')
        try {
          const revised = await api<Skill>(`/skills/${skill.id}/revise`, 'POST', draft)
          setDraft(undefined); onRevised(revised)
        } catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败。') } finally { setBusy(false) }
      }}>
        <div className="form-row">
          <label>所属分类<select value={draft.category ?? resolveSkillPresentation(draft).category} onChange={event => setDraft({ ...draft, category: event.target.value as SkillCategoryId })}>
            {(Object.entries(SKILL_CATEGORIES) as [SkillCategoryId, { label: string }][]).filter(([k]) => k !== 'guide').map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select></label>
          <label>专属图标<select value={draft.icon ?? resolveSkillPresentation(draft).icon} onChange={event => setDraft({ ...draft, icon: event.target.value as SkillIconId })}>
            {(Object.entries(SKILL_ICON_LABELS) as [SkillIconId, string][]).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select></label>
        </div>
        <label>功能摘要<input value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })}/></label>
        <label>输入要求<input value={protocol.input} maxLength={300} onChange={event => setDraft({ ...draft, protocol: { ...protocol, input: event.target.value } })}/></label>
        <label>交付格式<input value={protocol.output} maxLength={300} onChange={event => setDraft({ ...draft, protocol: { ...protocol, output: event.target.value } })}/></label>
        <label>验收标准<textarea rows={2} value={protocol.checks.join('\n')} onChange={event => setDraft({ ...draft, protocol: { ...protocol, checks: event.target.value.split('\n').slice(0, 6) } })}/></label>
        <label>工作方法<textarea rows={5} value={draft.instructions} onChange={event => setDraft({ ...draft, instructions: event.target.value })}/></label>
        <div className="dialog-actions"><button className="button" type="button" onClick={() => setDraft(undefined)}>取消修改</button><button className="button button--primary" disabled={busy}>保存为 v{skill.version + 1}</button></div>
      </form> : <button className="button button--small" onClick={() => setDraft(structuredClone(skill))}>打开优化草稿</button>)}
    {error && <p className="form-error" role="alert">{error}</p>}
  </details>
}
