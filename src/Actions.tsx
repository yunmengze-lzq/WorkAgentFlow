import { ArrowDownToLine, ArrowRight, BookOpen, Check, Clock3, GitBranch, KeyRound, Play, Sparkles, Upload } from 'lucide-react'
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { SKILL_CATEGORIES, SKILL_ICON_LABELS, resolveSkillPresentation, type SkillCategoryId, type SkillIconId } from '../shared/skillIcons.ts'
import { SkillIconView } from './SkillIconView.tsx'

const SkillPlayground = lazy(() => import('./SkillPlayground.tsx').then(m => ({ default: m.SkillPlayground })))
import { modelSlot, modelIdPattern, type ModelSlot } from '../shared/modelCatalog.ts'
import { ModelPicker } from './ModelPicker.tsx'
import { researchPlatforms, type ResearchAsset } from '../shared/research.ts'
import { canSchedulePublish } from '../shared/social.ts'
import { InstagramIntake } from './InstagramIntake.tsx'
import { SkillAnalysis } from './SkillAnalysis.tsx'
import { SkillAssessment } from './SkillWorkbench.tsx'
import { skillSources } from '../shared/skillSources.ts'
import { attemptOf, providers, type Data, type Graph, type Link, type Mode, type Provider, type Run, type SavedAgent, type Schedule, type ScheduleEntry, type Skill, type Step, type Workflow, type Workspace } from '../shared/workbench.ts'
import { api } from './api.ts'
import { readRecords } from './runInput.ts'
import { DataView, Empty } from './visual.tsx'
import { Dialog, parseData } from './WorkspaceViews.tsx'

const timezones = ['Asia/Shanghai', 'UTC', 'America/Los_Angeles', 'America/New_York', 'Europe/London', 'Europe/Paris', 'Asia/Tokyo', 'Asia/Singapore', 'Australia/Sydney']
const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export function RunForm({ workflow, step, historical, published, instagramConnected, initialAsset, onClose, pilotTopic, onRun }: {
  workflow: Workflow; step?: Step; historical?: Run; published: boolean; instagramConnected?: boolean; initialAsset?: ResearchAsset; pilotTopic?: string; onClose: () => void;
  onRun: (mode: Mode, data: Data, reuse?: string) => Promise<void>
}) {
  const pilot = !step && (pilotTopic !== undefined || workflow.sample?.pilot === true)
  const pilotNiche = pilotTopic ?? (typeof workflow.sample?.niche === 'string' ? workflow.sample.niche : '')
  const reply = !step && workflow.graph.nodes.some(node => node.kind === 'agent' && node.sampleTask === 'xhs-reply')
  const [input, setInput] = useState(JSON.stringify(pilot ?
    { niche: pilotNiche, evidenceSource: 'auto', targetPlatform: 'xiaohongshu', pilot: true, postsPerDay: 1 } : initialAsset ?
    { niche: initialAsset.niche, evidenceSource: 'asset', researchAssetId: initialAsset.id, postsPerDay: 1 } :
    workflow.template === 'instagram' && !step ? { niche: '', evidenceSource: 'auto', postsPerDay: 1 } : {}, null, 2))
  const [reuse, setReuse] = useState(Boolean(historical && step))
  const image = step?.sampleTask === 'wechat-visual' || step?.agent?.format === 'image' || step?.agent?.tools.includes('image')
  const debugFields = step?.agent?.inputs.length ? step.agent.inputs :
    step?.sampleTask?.startsWith('wechat-') && !['wechat-outline', 'wechat-research'].includes(step.sampleTask) ? [
      { name: 'title', required: true }, { name: 'digest', required: true }, { name: 'caption', required: true },
    ] : [{ name: image ? 'prompt' : step?.sampleTask?.startsWith('wechat-') ? 'topic' : 'text', required: true }]
  const complexFields = !!step?.sampleTask?.startsWith('ig-')
  const [advanced, setAdvanced] = useState(complexFields && !historical)
  let fields: Data = {}
  try { fields = parseData(input) } catch { /* full editor reports errors at submission */ }
  const setField = (key: string, value: string) => setInput(JSON.stringify({ ...fields, [key]: value }, null, 2))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true)
    try {
      const data = parseData(input)
      if (reply && (typeof data.message !== 'string' || data.message.trim().length < 2)) throw new Error('请填写需要回复的消息。')
      if (workflow.template === 'instagram' && !step) {
        if (typeof data.niche !== 'string' || data.niche.trim().length < 2) throw new Error('请先填写细分领域。')
        if (data.evidenceSource === 'manual' &&
          (!Array.isArray(data.posts) || data.posts.length !== 10 || !Array.isArray(data.accounts) || data.accounts.length !== 10)) {
          throw new Error('手动导入需要 10 条帖子和 10 个页面。可以切换到自动搜索。')
        }
        if (Array.isArray(data.comments)) data.comments = data.comments.filter(comment => typeof comment?.text === 'string' && comment.text.trim())
      }
      await onRun('live', data, reuse ? historical?.id : undefined)
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : '无法启动运行。') }
    finally { setBusy(false) }
  }
  return <Dialog title={step ? `单步试跑 · ${step.name}` : published ? '运行已发布版本' : pilot ? '小红书 · 一篇笔记试发' : workflow.template === 'instagram' ? '开始内容运营' : '运行固定工作流'} detail={step ? '只运行选中的节点，可填写输入或复用历史输入。' : pilot ? '先验证一篇能不能直接用。通过后得到可复制的审核稿，发布在小红书完成。' : workflow.template === 'instagram' ? '填写主题和目标平台，团队会采集证据、分析并准备待审内容。' : '设置任务输入后，执行已配置的步骤。'} onClose={onClose}>
    <form className="stack form-stack" onSubmit={submit}>
      {step && <>
        {historical && <label className="check-row"><input type="checkbox" checked={reuse} onChange={event => {
          setReuse(event.target.checked)
          if (!event.target.checked) setInput(JSON.stringify(attemptOf(historical.nodes[step.id])?.input ?? {}, null, 2))
        }}/>复用当前运行的节点输入</label>}
        {!reuse && <>
          {!advanced && debugFields.map(({ name, required }) => <label key={name}>
            {name === 'prompt' ? '想生成什么画面' : name === 'text' ? '给 Agent 的输入' : ({ title: '标题', digest: '摘要', caption: '正文', topic: '主题' } as Record<string, string>)[name] ?? name}
            <textarea required={required} value={typeof fields[name] === 'string' ? fields[name] : ''} rows={name === 'caption' ? 6 : 3} onChange={event => setField(name, event.target.value)}/>
          </label>)}
          <label className="check-row"><input type="checkbox" checked={advanced} onChange={event => setAdvanced(event.target.checked)}/>编辑结构化输入（JSON）</label>
          {advanced && <label>节点的实际输入<textarea className="json-input" rows={8} value={input} onChange={event => setInput(event.target.value)}/></label>}
        </>}
        {step.agent && <p className="muted">{step.sampleTask === 'wechat-visual' ? '使用此运行或工作台的生图设置' : providers[step.agent.provider] + ' · ' + (step.agent.model || '工作台默认模型')}
          {step.agent.skills.length ? ' · ' + step.agent.skills.length + ' 个 Skill' : ''}</p>}
      </>}
      {reply && <>
        <label>需要回复的消息<textarea required rows={3} maxLength={800} value={String(fields.message ?? '')} onChange={event => setField('message', event.target.value)}/></label>
        <label>可用于回答的事实（选填）<textarea rows={2} maxLength={800} value={String(fields.context ?? '')} onChange={event => setField('context', event.target.value)}/></label>
        <p className="muted">提交去掉个人信息的消息，模型拟答后会等你确认。</p>
      </>}
      {pilot && <div className="stack form-stack">
        <label>想写给谁、解决什么问题<input value={String(fields.niche ?? '')} required minLength={2} maxLength={100} onChange={event => setField('niche', event.target.value)} placeholder="例如：第一次做周计划的人，怎么避免周一写得太满"/></label>
        <label>这篇可以实拍或演示什么？（选填）<textarea rows={3} maxLength={1000} value={String(fields.goal ?? '')} onChange={event => setField('goal', event.target.value)} placeholder="例如：我能拍一张 A5 本子，展示改前和改后。语气自然、少用套话。"/></label>
        <p className="muted">会搜索公开笔记寻找依据，按你能提供的真实素材拟稿。</p>
      </div>}
      {workflow.template === 'instagram' && !step && !pilot && <InstagramIntake value={fields} initialAsset={initialAsset} instagramConnected={instagramConnected} downloadJson={downloadJson} onError={setError} onChange={value => setInput(JSON.stringify(value, null, 2))}/>}
      {!step && workflow.template === 'support' && <label>消息内容<textarea rows={3} value={typeof fields.message === 'string' ? fields.message : ''} onChange={event => setField('message', event.target.value)} disabled={reuse}/></label>}
      {!step && workflow.template === 'content' && <><label>主题<input value={typeof fields.topic === 'string' ? fields.topic : ''} onChange={event => setField('topic', event.target.value)} disabled={reuse}/></label>
        <label>导入近期消息<input type="file" accept=".csv,.json,text/csv,application/json" disabled={reuse} onChange={event => {
          const file = event.target.files?.[0]
          if (file) { setError(''); void readRecords(file, String(fields.topic ?? '')).then(result => setInput(JSON.stringify(result, null, 2))).catch(cause => setError(cause.message)) }
        }}/></label>
        <small>JSON 可用记录数组。CSV 至少包含 date/日期列和 text/内容列。当前载入 {Array.isArray(fields.records) ? fields.records.length : 0} 条。</small></>}
      {step || pilot || reply ? null : workflow.template ? <details className="data-details"><summary>查看和编辑 JSON 输入</summary><label>运行输入<textarea className="json-input" rows={7} value={input} onChange={event => setInput(event.target.value)} disabled={reuse}/></label></details>
        : <label>运行输入<textarea className="json-input" rows={8} value={input} onChange={event => setInput(event.target.value)} disabled={reuse}/></label>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" className="button" onClick={onClose}>取消</button><button type="submit" className="button button--primary" disabled={busy}><Play size={15}/>{busy ? '启动中…' : step ? '运行此节点' : '开始运行'}</button></div>
    </form>
  </Dialog>
}

export function LinkForm({ graph, onClose, onLink }: { graph: Graph; onClose: () => void; onLink: (from: string, to: string, branch?: Link['branch']) => boolean }) {
  const [from, setFrom] = useState(graph.nodes[0]?.id ?? '')
  const [to, setTo] = useState(graph.nodes[1]?.id ?? '')
  const [branch, setBranch] = useState<Link['branch']>('match')
  const [error, setError] = useState(false)
  const fromStep = graph.nodes.find(step => step.id === from)
  return <Dialog title="连接节点" detail="选择来源和目标。规则分支还需要选择条件。" onClose={onClose}><form className="stack form-stack" onSubmit={event => { event.preventDefault(); if (onLink(from, to, fromStep?.kind === 'rule' ? branch : undefined)) onClose(); else setError(true) }}>
    <div className="form-row"><label>从<select value={from} onChange={event => setFrom(event.target.value)}>{graph.nodes.map(step => <option value={step.id} key={step.id}>{step.name}</option>)}</select></label><label>到<select value={to} onChange={event => setTo(event.target.value)}>{graph.nodes.map(step => <option value={step.id} key={step.id}>{step.name}</option>)}</select></label></div>
    {fromStep?.kind === 'rule' && <label>条件<select value={branch} onChange={event => setBranch(event.target.value as Link['branch'])}><option value="match">命中关键词</option><option value="other">未命中关键词</option></select></label>}
    {error && <p className="form-error" role="alert">不能建立这条连线。请检查端口、重复连线和循环。</p>}
    <div className="dialog-actions"><button type="submit" className="button button--primary" disabled={!from || !to || from === to}><GitBranch size={16}/>连接</button></div>
  </form></Dialog>
}

export function SkillImport({ onClose, onImported, connections }: { onClose: () => void; onImported: (skill: Skill) => Promise<void>; connections: Workspace['connections'] }) {
  const [source, setSource] = useState('')
  const [revision, setRevision] = useState<string>()
  const [markdown, setMarkdown] = useState('')
  const [candidates, setCandidates] = useState<string[]>([])
  const [candidate, setCandidate] = useState('')
  const [preview, setPreview] = useState<Skill>()
  const [references, setReferences] = useState<string[]>([])
  const [share, setShare] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function inspect(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const result = await api<{ skill?: Skill; candidates?: string[]; revision?: string }>('/skills/preview', 'POST', {
        source: source.trim() || undefined, markdown: markdown || undefined, candidate: candidate || undefined, revision,
      })
      setRevision(result.revision ?? result.skill?.revision ?? revision)
      setCandidates(result.candidates ?? [])
      setPreview(result.skill)
      setReferences(result.skill?.references.map(item => item.name) ?? [])
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法预览 Skill。') }
    finally { setBusy(false) }
  }
  async function save() {
    if (!preview) return
    setBusy(true); setError('')
    try {
      const saved = await api<Skill>('/skills', 'POST', { ...preview, share, references: preview.references.filter(item => references.includes(item.name)) })
      await onImported(saved)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法导入 Skill。') }
    finally { setBusy(false) }
  }
  return <Dialog title="导入 Skill" detail="上传 SKILL.md，或者填入公开 GitHub 仓库地址。仓库脚本不会被执行。" onClose={onClose} wide>
    <form className="stack form-stack" onSubmit={inspect}>
      <div className="skill-repositories" aria-label="已核对的仓库">
        {skillSources.map(repo => <button type="button" className="button" key={repo.repository} disabled={busy} onClick={() => {
          setSource('https://github.com/' + repo.repository); setRevision(repo.revision); setMarkdown(''); setCandidate(''); setCandidates([]); setPreview(undefined)
        }}><span>{repo.label}</span><small>{repo.count} 份文档</small></button>)}
      </div>
      <label>GitHub 地址<input type="url" placeholder="https://github.com/owner/repo" value={source} onChange={event => { setSource(event.target.value); setRevision(undefined); setMarkdown(''); setCandidate(''); setCandidates([]); setPreview(undefined); setError('') }}/></label>
      <label>上传 SKILL.md<input type="file" accept=".md,text/markdown" onChange={event => { const file = event.target.files?.[0]; if (file && file.size <= 150_000) { setCandidates([]); setCandidate(''); void file.text().then(setMarkdown) } else if (file) setError('请选择 150 KB 以内的文件。'); setPreview(undefined) }}/></label>
      {markdown && <p className="muted">已载入本地 Markdown。预览时优先使用本地文件。</p>}
      {!!candidates.length && <label>选择仓库中的 Skill（{candidates.length} 项）<select aria-label="选择仓库中的 Skill" value={candidate} onChange={event => { setCandidate(event.target.value); setPreview(undefined) }}><option value="">请选择</option>{candidates.map(item => <option key={item} value={item}>{item}</option>)}</select></label>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="row-actions"><button className="button" disabled={busy || !(source || markdown) || (candidates.length > 0 && !candidate)} type="submit"><BookOpen size={15}/>{source && !markdown && !candidate ? '扫描仓库' : '预览文件'}</button></div>
    </form>
    {preview && <div className="proposal"><h3>{preview.name}</h3>{preview.integration && <p className="muted">{preview.integration}</p>}
      <SkillAnalysis skill={preview} connections={connections} onAnalysis={analysis => setPreview({ ...preview, analysis })}/><DataView value={preview.instructions}/>
      {preview.license && <p className="muted">许可 {preview.license}</p>}
      {preview.references.map(item => <label className="check-row" key={item.name}><input type="checkbox" checked={references.includes(item.name)} onChange={event => setReferences(event.target.checked ? [...references, item.name] : references.filter(name => name !== item.name))}/>{item.name}</label>)}
      <label className="check-row"><input type="checkbox" checked={share} onChange={event => setShare(event.target.checked)}/>允许将此 Skill 随工作流包分享</label>
      <button className="button button--primary" disabled={busy} onClick={() => void save()}><Upload size={15}/>导入到 Skill 市场</button>
    </div>}
  </Dialog>
}

export function Schedules({ workflow, onClose, onPublish }: { workflow: Workflow; onClose: () => void; onPublish: () => Promise<void> }) {
  const [entries, setEntries] = useState<{ schedules: Schedule[]; history: ScheduleEntry[] }>()
  const [error, setError] = useState('')
  const [frequency, setFrequency] = useState<Schedule['frequency']>('daily')
  const [weekday, setWeekday] = useState(1)
  const [timezone, setTimezone] = useState('Asia/Shanghai')
  const [time, setTime] = useState('09:00')
  const operation = workflow.template === 'instagram'
  const [niche, setNiche] = useState(() => typeof workflow.sample?.niche === 'string' ? workflow.sample.niche : '')
  const [platform, setPlatform] = useState(() => typeof workflow.sample?.targetPlatform === 'string' ? workflow.sample.targetPlatform : 'instagram')
  const [autoPublish, setAutoPublish] = useState(false)
  const [input, setInput] = useState('{}')
  const [busy, setBusy] = useState(false)
  const path = `/workflows/${workflow.id}/schedules`
  async function refresh() { setEntries(await api(path)) }
  useEffect(() => { void api<typeof entries>(path).then(setEntries).catch(cause => setError(cause.message)) }, [path])
  async function change(method: string, target: string, data: unknown) {
    setBusy(true); setError('')
    try { await api(target, method, data); await refresh() }
    catch (cause) { setError(cause instanceof Error ? cause.message : '无法更新定时。') }
    finally { setBusy(false) }
  }
  return <Dialog title="定时运行" detail="计划运行固定的已发布版本，浏览器关闭后仍由服务执行。" onClose={onClose} wide>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!workflow.published ? <div className="stack"><p className="muted">先发布工作流版本，定时任务会按该版本运行。</p><button className="button button--primary" disabled={busy} onClick={() => {
      setBusy(true); setError('')
      void onPublish().catch(cause => setError(cause.message)).finally(() => setBusy(false))
    }}>发布此工作流版本</button></div> : <form className="stack form-stack" onSubmit={event => {
      event.preventDefault()
      try { void change('POST', path, { frequency, weekday, timezone, time, mode: 'live', input: operation ? { niche: niche.trim(), postsPerDay: 1, evidenceSource: 'auto', targetPlatform: platform, ...(workflow.sample?.pilot === true && platform === 'xiaohongshu' ? { pilot: true } : {}), ...(autoPublish && canSchedulePublish(platform) ? { publishMode: 'scheduled' } : {}) } : parseData(input) }) }
      catch (cause) { setError(cause instanceof Error ? cause.message : '输入无效。') }
    }}>
      <div className="form-row"><label>频率<select value={frequency} onChange={event => setFrequency(event.target.value as typeof frequency)}><option value="daily">每天</option><option value="weekly">每周</option></select></label>
        <label>时间<input type="time" required value={time} onChange={event => setTime(event.target.value)}/></label></div>
      {frequency === 'weekly' && <label>星期<select value={weekday} onChange={event => setWeekday(Number(event.target.value))}>{weekdays.map((name, index) => <option value={index} key={name}>{name}</option>)}</select></label>}
      <label>时区<select value={timezone} onChange={event => setTimezone(event.target.value)}>{timezones.map(name => <option key={name}>{name}</option>)}</select></label>
      {operation ? <div className="form-row">
        <label>每次运营的领域<input minLength={2} maxLength={120} required value={niche} onChange={event => setNiche(event.target.value)}/></label>
        <label>运营目标<select value={platform} onChange={event => setPlatform(event.target.value)}>
          {Object.entries(researchPlatforms).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
        </select></label>
      </div> : <label>运行输入<textarea className="json-input" rows={5} value={input} onChange={event => setInput(event.target.value)}/></label>}
      {operation && canSchedulePublish(platform) && <label className="check-row"><input type="checkbox" checked={autoPublish} onChange={event => setAutoPublish(event.target.checked)}/>通过审批后按时自动发布</label>}
      {operation && <p className="muted">{workflow.sample?.pilot === true && platform === 'xiaohongshu' ? '到点自动准备一篇试发笔记，由你审批。' : '到点自动复用近期资料或重新采集，准备每天一条的首周内容，由你审批。'}</p>}
      <div className="row-actions"><button className="button button--primary" type="submit" disabled={busy}><Clock3 size={15}/>为 v{workflow.published} 添加定时</button></div>
    </form>}
    {!entries && !error && <p className="muted">正在读取定时任务…</p>}
    {!!entries?.schedules.length && <section className="proposal"><h3>已设置的定时</h3>{entries.schedules.map(schedule => <div className="schedule-row" key={schedule.id}>
      <div><strong>v{schedule.version}　{schedule.frequency === 'daily' ? '每天' : weekdays[schedule.weekday]} {schedule.time}</strong><small>{schedule.enabled ? new Date(schedule.nextAt).toLocaleString('zh-CN', { timeZone: schedule.timezone }) : '已暂停'} · {schedule.timezone}</small></div>
      <button className="button button--small" disabled={busy} onClick={() => void change('PATCH', `/schedules/${schedule.id}`, { enabled: !schedule.enabled })}>{schedule.enabled ? '暂停' : '启用'}</button>
      {workflow.published !== schedule.version && <button className="button button--small" disabled={busy} onClick={() => void change('PATCH', `/schedules/${schedule.id}`, { latest: true })}>切到新版</button>}
    </div>)}</section>}
    {!!entries?.history.length && <section className="proposal"><h3>触发记录</h3>{entries.history.map(item => <p key={item.at + item.reason}>{new Date(item.at).toLocaleString('zh-CN')} · {item.reason}</p>)}</section>}
  </Dialog>
}

type ConnectionSettings = {
  editable: boolean
  models: Record<ModelSlot, string>
  sources: Record<Provider, 'environment' | 'workspace' | 'missing'>
}

export function Connections({ values, onSaved }: {
  values: Record<Provider, boolean>; onSaved: () => Promise<void>
}) {
  const [settings, setSettings] = useState<ConnectionSettings>()
  const [editing, setEditing] = useState<Provider>()
  const [modelChanges, setModelChanges] = useState<Partial<Record<ModelSlot, string>>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let current = true
    void api<ConnectionSettings>('/model-connections').then(value => { if (current) setSettings(value) })
      .catch(cause => { if (current) setError(cause.message) })
    return () => { current = false }
  }, [])
  async function save(event: FormEvent<HTMLFormElement>, provider: Provider) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('')
    const form = event.currentTarget
    const values = new FormData(form)
    const key = String(values.get('model-key') ?? '').trim()
    try {
      const updated = await api<ConnectionSettings>(`/model-connections/${provider}`, 'PUT', { key })
      form.reset(); setSettings(updated); setEditing(undefined)
      setNotice(`${providers[provider]} 凭证已保存，可在 Agent 中选择。`)
      await onSaved()
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法保存密钥。') }
    finally { setBusy(false) }
  }
  async function saveModel(slot: ModelSlot, model: string) {
    setBusy(true); setError(''); setNotice('')
    try {
      setSettings(await api<ConnectionSettings>(`/model-presets/${slot}`, 'PUT', { model }))
      setNotice(`默认模型已设为 ${model}。选择跟随默认的节点会在下次运行使用它。`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法保存模型。') }
    finally { setBusy(false) }
  }
  const details = { openai: '文本、公开检索和生图', deepseek: '文本和结构化输出', seedream: '图片生成（火山方舟）' }
  return <><p className="muted">保存供应商密钥后，可选择工作台默认模型。每个 Agent 也能指定自己的模型。</p>
    <div className="connections-list">{(Object.keys(providers) as Provider[]).sort((a, b) => Number(values[b]) - Number(values[a])).map(provider => {
      const source = settings?.sources[provider]
      const configured = source ? source !== 'missing' : values[provider]
      return <section className="connection-card" key={provider} aria-label={providers[provider]}>
        <div className="connection-card-head"><KeyRound size={17} aria-hidden="true"/><div><h3>{providers[provider]}</h3><p>{details[provider]}</p></div>
          <span className={configured ? 'success-text' : 'muted'}>{configured ? <><Check size={14}/>已配置</> : '未配置'}</span>
        </div>
        {settings?.editable && (provider === 'openai' ? [false, true] : [provider === 'seedream']).map(image => {
          const slot = modelSlot(provider, image)
          const model = modelChanges[slot] ?? settings.models[slot]
          return <div className="connection-form connection-preset" key={slot}>
            <ModelPicker label={image ? '默认生图模型' : '默认文本模型'} slot={slot} value={model} onChange={value => setModelChanges(current => ({ ...current, [slot]: value }))}/>
            <button type="button" className="button button--small" disabled={busy || model === settings.models[slot] || !modelIdPattern.test(model)} onClick={() => void saveModel(slot, model)}>保存模型</button>
          </div>
        })}
        {source === 'environment' && <p className="muted">由服务端环境变量配置。</p>}
        {settings?.editable && source !== 'environment' && (editing === provider ?
          <form className="connection-form" onSubmit={event => void save(event, provider)}>
            <label>{providers[provider]} API 密钥<input name="model-key" type="password" autoComplete="off" spellCheck={false} required maxLength={512} autoFocus/></label>
            <div className="row-actions"><button type="button" className="button button--small" disabled={busy} onClick={() => { setEditing(undefined); setError('') }}>取消</button>
              <button type="submit" className="button button--small button--primary" disabled={busy}>{busy ? '保存中…' : '保存密钥'}</button></div>
          </form> : <button className="button button--small" disabled={busy} onClick={() => { setEditing(provider); setNotice(''); setError('') }}>
            {configured ? '更换密钥' : '配置密钥'}
          </button>)}
      </section>
    })}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {notice && <p className="success-text" role="status">{notice}</p>}
    {!settings && !error && <p className="muted" role="status">正在读取接入设置…</p>}
    {settings && !settings.editable && <p className="muted">此部署在服务端管理密钥。</p>}
    <p className="muted">真实运行会验证所选模型的可用性。</p>
  </>
}

export function SkillDetail({ skill, agents, steps, onAgent, onBind, onClose, onRevised }: {
  skill: Skill; onRevised: (skill: Skill) => void; agents: SavedAgent[]; steps: Step[]; onAgent: (agent: SavedAgent) => void; onBind: (step: string) => void; onClose: () => void
}) {
  const [step, setStep] = useState(steps[0]?.id ?? '')
  const [agentId, setAgentId] = useState('')
  const [tab, setTab] = useState<'doc' | 'playground'>('doc')
  const agent = agents.find(item => item.id === agentId)
  const presentation = resolveSkillPresentation(skill)
  return <Dialog title={skill.name} detail={skill.description} onClose={onClose} wide>
    <div className="stack">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <SkillIconView skill={skill} size="large"/>
          <div>
            <span className="view-tag" style={{ color: presentation.accentColor }}>{presentation.categoryLabel}</span>
            <small className="muted" style={{ marginLeft: 8 }}>{skill.kind === 'guide' ? '工具指南' : '可执行文档 Skill'} · v{skill.version}{skill.license ? ` · ${skill.license}` : ''}</small>
          </div>
        </div>
        <div className="settings-tabs" aria-label="Skill 详情页签">
          <button type="button" className="button button--small" aria-pressed={tab === 'doc'} onClick={() => setTab('doc')}>文档与绑定</button>
          <button type="button" className="button button--small" aria-pressed={tab === 'playground'} onClick={() => setTab('playground')}>显式调用验证</button>
        </div>
      </div>
      {tab === 'playground' ? (
        <Suspense fallback={<p className="muted">正在加载 Skill 验证沙盒…</p>}>
          <SkillPlayground skill={skill}/>
        </Suspense>
      ) : <>
      <SkillAnalysis skill={skill}/>
      <SkillAssessment key={skill.id + skill.version} skill={skill} onRevised={onRevised}/>
      {skill.upstream && <p className="muted skill-origin">{skill.upstream.repository} · {skill.upstream.path}{skill.revision && ` · ${skill.revision.slice(0, 10)}`}</p>}
      {skill.integration && <p className="skill-integration">{skill.integration}</p>}
      {skill.protocol && <div className="crew-skill-contract">
        <strong>输入</strong><p>{skill.protocol.input}</p>
        <strong>交付</strong><p>{skill.protocol.output}</p>
        <strong>检查项</strong><ul>{skill.protocol.checks.map(check => <li key={check}>{check}</li>)}</ul>
      </div>}
      <details className="data-details" open={skill.kind === 'guide'}><summary>本地文档正文</summary><DataView value={skill.instructions}/></details>
      {skill.references.map(item => <details className="data-details" key={item.name}><summary>{item.name}</summary><p className="artifact-text">{item.text}</p></details>)}
      {skill.source && /^https:\/\/github\.com\//.test(skill.source) && <p><a href={skill.source} target="_blank" rel="noreferrer">查看来源</a></p>}
      {skill.kind !== 'guide' && !!agents.length && <div className="skill-bind-panel">
        <h3>添加到角色档案</h3><p>选择 Agent 后，在档案里确认并保存。之后发起的协作任务会使用新的绑定。</p>
        <div className="form-row"><label>角色档案<select aria-label="角色档案" value={agentId} onChange={event => setAgentId(event.target.value)}>
          <option value="">选择 Agent</option>{agents.map(item => <option key={item.id} value={item.id}>{item.config.profile ? `${item.config.profile.name} · ${item.config.role || item.name}` : item.name}{item.config.skills.some(bound => bound.id === skill.id && bound.version === skill.version) ? ' · 已绑定' : ''}</option>)}
        </select></label><button className="button" disabled={!agent} onClick={() => { if (agent) onAgent(agent) }}>打开档案确认</button></div>
      </div>}
      {skill.kind !== 'guide' && !!steps.length && <div className="form-row"><label>绑定到当前工作流节点<select value={step} onChange={event => setStep(event.target.value)}>{steps.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}</select></label><button className="button" onClick={() => onBind(step)}>添加到工作流草稿</button></div>}
      </>}
    </div>
  </Dialog>
}

export function downloadJson(data: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url; link.download = name; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function SkillEditor({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState<{
    name: string; description: string; instructions: string; input: string; output: string; checks: string; share: boolean;
    icon: SkillIconId; category: SkillCategoryId
  }>({ name: '', description: '', instructions: '', input: '', output: '', checks: '', share: false, icon: 'sparkles', category: 'writing' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const change = <K extends keyof typeof form>(name: K, value: typeof form[K]) => setForm(current => ({ ...current, [name]: value }))
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true)
    try {
      if (!form.name.trim() || !form.instructions.trim()) throw new Error('请填写 Skill 名称和执行指令。')
      const checks = form.checks.split('\n').map(line => line.trim()).filter(Boolean)
      if (checks.length > 6 || checks.some(line => line.length > 150)) throw new Error('最多添加六条短检查项。')
      await api('/skills', 'POST', {
        id: crypto.randomUUID(), version: 1, name: form.name.trim(), description: form.description,
        icon: form.icon, category: form.category,
        instructions: form.instructions.trim(), references: [], share: form.share,
        protocol: { input: form.input, output: form.output, checks },
      })
      await onSaved()
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法保存 Skill。') }
    finally { setBusy(false) }
  }
  return <Dialog title="创建 Skill" detail="设定专属图标、分类、执行方法及交付验收契约。" onClose={onClose} wide>
    <form className="form-stack" onSubmit={submit}>
      <div className="form-row"><label>Skill 名称<input required value={form.name} maxLength={100} placeholder="例如：风格语态 · 冷幽默行业吐槽" onChange={event => change('name', event.target.value)}/></label>
        <label>用途说明<input value={form.description} maxLength={1024} onChange={event => change('description', event.target.value)}/></label></div>
      <div className="form-row">
        <label>所属分类<select value={form.category} onChange={event => change('category', event.target.value as SkillCategoryId)}>
          {(Object.entries(SKILL_CATEGORIES) as [SkillCategoryId, { label: string }][]).filter(([k]) => k !== 'guide').map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select></label>
        <label>专属图标<select value={form.icon} onChange={event => change('icon', event.target.value as SkillIconId)}>
          {(Object.entries(SKILL_ICON_LABELS) as [SkillIconId, string][]).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select></label>
      </div>
      <label>执行指令<textarea rows={4} required value={form.instructions} onChange={event => change('instructions', event.target.value)}/></label>
      <div className="form-row"><label>期望输入<input value={form.input} maxLength={300} onChange={event => change('input', event.target.value)}/></label>
        <label>应交付的产物<input value={form.output} maxLength={300} onChange={event => change('output', event.target.value)}/></label></div>
      <label>供 Agent 执行的检查项，每行一条<textarea rows={3} value={form.checks} onChange={event => change('checks', event.target.value)}/></label>
      <label className="check-row"><input type="checkbox" checked={form.share} onChange={event => change('share', event.target.checked)}/>允许随工作流包分享</label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button className="button button--primary" type="submit" disabled={busy}>保存 Skill</button></div>
    </form>
  </Dialog>
}
