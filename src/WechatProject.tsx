import { useEffect, useState } from 'react'
import { Download, ExternalLink, Image, Layers3, Play, Settings2 } from 'lucide-react'
import type { Approval, Data, Provider, Run, RunDetail, RunEvent, Skill } from '../shared/workbench.ts'
import type { PlatformBrowserStatus } from '../shared/platformAccounts.ts'
import { attemptOf, providers } from '../shared/workbench.ts'
import { wechatLayout, wechatLayouts, wechatThemeNames, type WechatPreferences, type WechatLayout } from '../shared/wechatEditorial.ts'
import { CONTENT_STYLE_LIST, type ContentStyleId } from '../shared/contentStyles.ts'
import { ModelPicker } from './ModelPicker.tsx'
import { api } from './api.ts'
import { WechatDraft } from './WechatDraft.tsx'
import { PlatformBrowserConnection } from './PlatformBrowserConnection.tsx'
import { WechatPreview } from './WechatPreview.tsx'
import { WechatEngagement } from './WechatEngagement.tsx'
import { EditorialCalendar } from './EditorialCalendar.tsx'
import type { EditorialItem } from '../shared/operations.ts'
import type { ProjectNote } from '../shared/projectNotes.ts'
import { ApprovalCard, Dialog } from './WorkspaceViews.tsx'
import { OperationRun, type OperationView } from './OperationRun.tsx'
import { OperationProvenance } from './OperationProvenance.tsx'
import { ReplyTimes } from './ReplyTimes.tsx'
import './wechat.css'

const layoutDescriptions = { guide: '按行动顺序读', analysis: '围绕事实和判断', column: '由场景进入观点' }
const settingsRoute = (id: string) => '/wechat/settings?project=' + encodeURIComponent(id)
type ProjectSettings = {
  defaults: WechatPreferences; calendar: EditorialItem[]; account?: string; visual: boolean
  missingProviders: Provider[]
  layoutSkills: { node: string; name: string; version: number; source?: string }[]
}

export function WechatSettings({ id, onPlatforms, onClose }: { id: string; onPlatforms: () => void; onClose: () => void }) {
  const [profile, setProfile] = useState<WechatPreferences>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { void api<ProjectSettings>(settingsRoute(id)).then(data => setProfile(data.defaults), cause => setError(cause.message)) }, [id])
  return <Dialog title="运营设置" onClose={onClose} wide>
    <PlatformBrowserConnection platform="wechat" projectId={id}/>
    <button className="button button--quiet" onClick={onPlatforms}><Settings2 size={16}/>平台接口设置</button>
    {profile && <form className="operation-form form-stack" onSubmit={event => {
      event.preventDefault()
      setBusy(true); setError('')
      void api(settingsRoute(id), 'PUT', profile).then(onClose, cause => setError(cause.message)).finally(() => setBusy(false))
    }}>
      <label>项目主题<input minLength={2} maxLength={100} value={profile.topic ?? ''} onChange={event => setProfile({ ...profile, topic: event.target.value || undefined })}/></label>
      <div className="operation-form-grid">
        <label>目标读者<input maxLength={140} value={profile.audience} onChange={event => setProfile({ ...profile, audience: event.target.value })}/></label>
        <label>栏目名称<input maxLength={36} value={profile.column} onChange={event => setProfile({ ...profile, column: event.target.value })}/></label>
        <label>写作口吻<input maxLength={220} value={profile.voice} onChange={event => setProfile({ ...profile, voice: event.target.value })}/></label>
        <label>回复口吻<input maxLength={220} value={profile.reply} onChange={event => setProfile({ ...profile, reply: event.target.value })}/></label>
      </div>
      <ReplyTimes times={profile.commentTimes ?? (profile.commentTime ? [profile.commentTime] : [])}
        onChange={commentTimes => setProfile({ ...profile, commentTimes })}/>
      <button className="button button--primary" disabled={busy}>{busy ? '保存中…' : '保存运营设置'}</button>
    </form>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </Dialog>
}

export function WechatStart({ id, notes, onOpen, onRun, onPlatforms, onModels, connections, platformRevision }: {
  id: string; notes: ProjectNote[]; onOpen: (id: string, publication?: boolean) => void; onRun: (detail: RunDetail) => void; onPlatforms: () => void; onModels: () => void; connections: Record<Provider, boolean>; platformRevision: number
}) {
  const [composer, setComposer] = useState(false)
  const [topic, setTopic] = useState('')
  const [selected, setSelected] = useState<EditorialItem>()
  const [layout, setLayout] = useState<WechatLayout>('guide')
  const [contentStyle, setContentStyle] = useState<ContentStyleId | ''>('')
  const [enableTrendGate, setEnableTrendGate] = useState(true)
  const [data, setData] = useState<ProjectSettings>()
  const [revision, setRevision] = useState(0)
  const [browserStatus, setBrowserStatus] = useState<PlatformBrowserStatus['state']>()
  const [illustration, setIllustration] = useState(true)
  const [imageModel, setImageModel] = useState('')
  const [imageProvider, setImageProvider] = useState<'template' | 'seedream' | 'openai'>(() => connections.seedream ? 'seedream' : connections.openai ? 'openai' : 'template')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const visual = data?.visual
  const account = data?.account
  const missingProviders = data?.missingProviders ?? []
  const canCreate = !!data && missingProviders.length === 0

  useEffect(() => {
    let alive = true
    void api<ProjectSettings>(settingsRoute(id)).then(value => { if (alive) setData(value) }, cause => { if (alive) setError(cause.message) })
    void api<PlatformBrowserStatus>('/wechat/project-browser?project=' + encodeURIComponent(id)).then(value => { if (alive) setBrowserStatus(value.state) }, () => {})
    return () => { alive = false }
  }, [id, platformRevision, revision])

  async function start(fields: FormData) {
    setBusy(true); setError('')
    try {
      onRun(await api<RunDetail>('/wechat/start?project=' + encodeURIComponent(id), 'POST', {
        mode: 'live', topic: topic.trim(), itemId: selected?.id, layout, illustration,
        goal: fields.get('goal') || selected?.angle.slice(0, 160) || '', imageProvider, imageDirection: fields.get('imageDirection') ?? '',
        imageModel: imageModel.trim() || undefined,
        ...(contentStyle && { contentStyle }),
        enableTrendGate,
      }))
      setComposer(false)
      setRevision(value => value + 1)
    } catch (cause) { setError((cause as Error).message) }
    finally { setBusy(false) }
  }

  function openComposer(item?: EditorialItem) {
    setSelected(item); setTopic(item?.topic ?? ''); setError(''); setComposer(true)
  }

  return <>
    <EditorialCalendar id={id} topic={data?.defaults.topic ?? '公众号选题'} items={data?.calendar ?? []} notes={notes}
    canDraft={connections.deepseek} automatic={false} onOpen={onOpen} onRun={onRun} onChange={() => setRevision(value => value + 1)} onModels={onModels}
    onPrepare={openComposer} onQuickCreate={() => openComposer()}/>
    {composer && <Dialog title={selected ? selected.topic : '临时制作文章'}
      detail={selected ? `排期 · ${selected.date}` : '为这次制作填写选题。'} wide onClose={() => { if (!busy) setComposer(false) }}>
    <form className="wechat-compose" onSubmit={event => { event.preventDefault(); void start(new FormData(event.currentTarget)) }}>
      <div className="wechat-compose-main form-stack">
        {!selected && <label>这篇想写什么？<input value={topic} required minLength={2} maxLength={120}
          onChange={event => setTopic(event.target.value)} placeholder="填写文章选题"/></label>}
        <label>本篇目标<input key={selected?.id ?? 'new'} name="goal" maxLength={160} defaultValue={selected?.angle.slice(0, 160)}/></label>
        <label>文风语态（联动文案去 AI 味与封面导演美学）
          <select value={contentStyle} onChange={e => setContentStyle(e.target.value as ContentStyleId | '')}>
            <option value="">跟随账号默认口吻</option>
            {CONTENT_STYLE_LIST.map(st => <option key={st.id} value={st.id}>{st.label} — {st.summary}</option>)}
          </select>
        </label>
        <label className="wechat-illustration">
          <input type="checkbox" checked={enableTrendGate} onChange={e => setEnableTrendGate(e.target.checked)}/>
          启用近 30 天跨平台热点与深读补采（Last30Days + Agent-Reach 争议簇与读者高频痛点）
        </label>
      </div>
      <fieldset className="wechat-layout-picker">
        <legend><Layers3 size={16}/>文章版式</legend>
        {Object.entries(wechatLayouts).map(([id, item]) => <label key={id} data-selected={layout === id} data-layout={id}>
          <input type="radio" name="layout" value={id} checked={layout === id} onChange={() => setLayout(wechatLayout(id))}/>
          <span><strong>{item.label}</strong><small>{wechatThemeNames[wechatLayout(id)]} · {layoutDescriptions[wechatLayout(id)]}</small></span>
        </label>)}
      </fieldset>
      {data && <details className="data-details">
        <summary>排版 Skill{data.layoutSkills?.length ? ' · ' + data.layoutSkills[0].name : ' · 暂未绑定'}</summary>
        {data.layoutSkills?.length ? <ul>{data.layoutSkills.map((skill, index) => <li key={index}>
          {skill.node} · v{skill.version}{skill.source?.startsWith('https://') && <> · <a href={skill.source} target="_blank" rel="noreferrer">查看参考来源</a></>}
        </li>)}</ul> : <p className="muted">在工作流里为排版编辑添加「公众号 · 长文排版」。</p>}
      </details>}
      <fieldset className="wechat-media-picker form-stack">
        <legend><Image size={16}/>封面与配图</legend>
        <label>图片来源<select value={imageProvider} onChange={event => { setImageProvider(event.target.value as typeof imageProvider); setImageModel('') }}>
          <option value="template">版式模板</option>
          <option value="seedream" disabled={!visual || !connections.seedream}>AI 生图 · Seedream{connections.seedream ? '' : '（未接入）'}</option>
          <option value="openai" disabled={!visual || !connections.openai}>AI 生图 · OpenAI{connections.openai ? '' : '（未接入）'}</option>
        </select></label>
        {visual && !connections.seedream && !connections.openai && <button type="button" className="button button--quiet" onClick={onModels}>连接图片模型</button>}
        <label className="wechat-illustration"><input type="checkbox" checked={illustration} onChange={event => setIllustration(event.target.checked)}/>
          {imageProvider === 'template' ? '插入正文导航图' : '为关键段落制作解释图（流程或对比）'}</label>
        {imageProvider !== 'template' && <label>图片风格<input name="imageDirection" maxLength={90} placeholder="例如 暖色手绘、留白、简洁场景"/></label>}
        {imageProvider !== 'template' && <ModelPicker key={imageProvider} slot={imageProvider === 'seedream' ? 'seedreamImage' : 'openaiImage'}
          value={imageModel} onChange={setImageModel} inherit/>}
      </fieldset>
      <div className="wechat-compose-actions"><div className="row-actions">
        <button className="button button--primary" disabled={busy || !canCreate}><Play size={16}/>{busy ? '启动中…' : '开始制作文章'}</button>
      </div><small>{account || browserStatus === 'connected' ? '生成后先审核图文，再确认发布到目标公众号。' : '可以先制稿，发布时再选接入方式。'}</small>{!account && browserStatus !== 'connected' && <button type="button" className="button button--quiet" onClick={onPlatforms}>接入公众号</button>}</div>
      {missingProviders.length > 0 && <button className="button" type="button" onClick={onModels}>连接 {missingProviders.map(provider => providers[provider]).join('、')}</button>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
    </Dialog>}
    {!composer && error && <p className="form-error" role="alert">{error}</p>}
  </>
}

export function WechatArticle({ run, events, onPlatforms, pending, onDecide, platformRevision, initialView = 'article' }: {
  run: Run; events: RunEvent[]; onPlatforms?: () => void; pending?: Approval; onDecide: Parameters<typeof ApprovalCard>[0]['onDecision']; platformRevision?: number; initialView?: OperationView
}) {
  const [view, setView] = useState<OperationView>(initialView)
  const approval = attemptOf(run.nodes['wechat-review'])
  const article = approval?.output ?? approval?.input ?? attemptOf(run.nodes['wechat-visual'])?.output ??
    attemptOf(run.nodes['wechat-layout'])?.output ?? attemptOf(run.nodes['wechat-check'])?.output ?? attemptOf(run.nodes['wechat-write'])?.output
  const research = attemptOf(run.nodes['wechat-research'])?.output
  const outline = attemptOf(run.nodes['wechat-outline'])?.output
  const check = attemptOf(run.nodes['wechat-check'])?.output
  const layoutAttempt = attemptOf(run.nodes['wechat-layout'])
  const eventAttempt = (event: RunEvent) => event.attemptNumber ?? attemptOf(event.node)?.number
  const layoutResult = events.findLast(event => event.nodeId === 'wechat-layout' && event.phase === 'checks' &&
    eventAttempt(event) === layoutAttempt?.number)
  const hasLayoutStep = run.graph.nodes.some(step => step.id === 'wechat-layout')
  const evidence = (research?.evidence ?? []) as Data[]
  const cited = evidence.filter(source => Array.isArray(article?.sources) && article.sources.includes(source.id))
  const title = typeof article?.title === 'string' ? article.title : String(run.input.topic ?? '公众号文章')
  const usedMethods = run.graph.nodes.flatMap(step => {
    const event = events.findLast(item => item.nodeId === step.id && item.phase === 'skill' &&
      eventAttempt(item) === attemptOf(run.nodes[step.id])?.number)
    const included = (event?.output?.skills ?? []) as { id: string; version: number; mode?: string; characters?: number; truncated?: boolean }[]
    return (step.agent?.skills ?? []).flatMap((skill: Skill) => {
      const receipt = included.find(item => item.id === skill.id && item.version === skill.version && item.mode === 'live' && (item.characters ?? 0) > 0)
      return receipt ? [{ step, skill, receipt }] : []
    })
  })
  return <OperationRun view={view} onChange={setView}>
    {view === 'article' && <>
      <OperationProvenance run={run} events={events}/>
      {article?.title && (layoutResult || !hasLayoutStep) && <p className="wechat-layout-receipt muted">
        {layoutResult?.message ?? '本次运行的工作流没有独立的排版编辑节点。'}
      </p>}
      {pending ? <div className="wechat-pane"><ApprovalCard approval={pending} onDecision={onDecide}/></div> :
        article?.title ? <WechatPreview article={article} sources={cited}/> : <div className="wechat-blank">图文准备中。可先打开「选题与资料」查看依据。</div>}
    </>}
    {view === 'research' && <div className="wechat-pane">
      <h3>选题简报</h3><p>{String(outline?.brief ?? '选题编辑正在整理资料。')}</p>
      {Array.isArray(outline?.angles) && <ul>{outline.angles.map((angle, index) => <li key={index}>{String(angle)}</li>)}</ul>}
      {Array.isArray(check?.checks) && <><h3>事实核对</h3><ul>{check.checks.map((item, i) => <li key={i}>{String(item)}</li>)}</ul></>}
      {usedMethods.length > 0 && <details className="data-details"><summary>本次 Skill 加载回执</summary><ul>{usedMethods.map(({ step, skill, receipt }) =>
        <li key={step.id + '/' + skill.id}><strong>{step.name} · {skill.name} v{skill.version}</strong>
          <p>模型请求配置纳入 {receipt.characters?.toLocaleString('zh-CN')} 字符{receipt.truncated ? '，部分内容超出长度上限' : ''}。{skill.description}</p>
          {skill.source?.startsWith('https://') && <a href={skill.source} target="_blank" rel="noreferrer">查看参考来源<ExternalLink size={13}/></a>}</li>
      )}</ul></details>}
      <h3>资料与来源</h3><p className="muted">{String(research?.scope ?? '资料会在采集后显示。')}</p>
      {evidence.map(source => <article className="wechat-source" key={String(source.id)}><div><small>{String(source.kind)}{source.date ? ' · ' + source.date : ''}</small>
        <a href={String(source.url)} target="_blank" rel="noreferrer">{String(source.title)}<ExternalLink size={14}/></a></div><p>{String(source.observation)}</p></article>)}
      {Array.isArray(research?.accountArticles) && !!research.accountArticles.length && <details className="data-details"><summary>账号已有文章</summary><ul>{research.accountArticles.map((item, i) => <li key={i}>{String(item)}</li>)}</ul></details>}
    </div>}
    {view === 'publication' && <div className="wechat-pane">
      {run.mode === 'live' && run.status === 'success' ?
        <WechatDraft projectId={run.workflowId} runId={run.id} titles={[title]} publication onNext={setView} onPlatforms={onPlatforms} platformRevision={platformRevision} events={events}
          handoff={article && (preferBrowser => <WechatManualHandoff projectId={run.workflowId} runId={run.id} article={article} preferBrowser={preferBrowser}/>)}/> :
        <div className="wechat-blank"><p>{run.mode === 'sample' ? '这条历史记录没有真实平台回执。' : '通过图文审核后，可以从这里确认目标公众号并发布。'}</p>
          {run.mode === 'live' && onPlatforms && <button className="button button--small" onClick={onPlatforms}>配置或检测公众号连接</button>}</div>}
    </div>}
    {(view === 'comments' || view === 'metrics') && <WechatEngagement runId={run.id} view={view}/>}
  </OperationRun>
}

function WechatManualHandoff({ projectId, runId, article, preferBrowser }: { projectId: string; runId: string; article: Data; preferBrowser: boolean }) {
  const [notice, setNotice] = useState('')
  const hasInline = article.illustration === true && (typeof article.inlineArt === 'string' || String(article.caption).split(/\r?\n/).some(line => /^#{2,3}\s+/.test(line)))
  const body = String(article.caption ?? '')
  const copy = (label: string, value: string) => void navigator.clipboard.writeText(value).then(() => setNotice(label + '已复制'),
    () => setNotice('剪贴板暂不可用，可在「图文稿」选中文字复制。'))
  return <details className="account-route wechat-manual-handoff" open={preferBrowser || undefined}>
    <summary>通过网页登录提交</summary>
    <p>复制审核版文字并下载配图，用你已登录的公众号完成提交。此方式的发布结果在公众号后台查看。</p>
    <div className="row-actions">
      <button className="button button--small" onClick={() => copy('标题', String(article.title ?? ''))}>复制标题</button>
      <button className="button button--small" onClick={() => copy('摘要', String(article.digest ?? ''))}>复制摘要</button>
      <button className="button button--small" onClick={() => copy('正文', body)}>复制正文和来源</button>
      <a className="button button--small" href={`/api/runs/${runId}/wechat-images/cover`} download><Download size={14}/>下载封面</a>
      {hasInline && <a className="button button--small" href={`/api/runs/${runId}/wechat-images/outline`} download><Download size={14}/>下载正文配图</a>}
    </div>
    <PlatformBrowserConnection platform="wechat" projectId={projectId} compact/>
    {notice && <small role="status">{notice}</small>}
  </details>
}
