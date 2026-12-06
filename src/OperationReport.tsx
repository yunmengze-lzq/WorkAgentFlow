import { useEffect, useState } from 'react'
import { ArrowUpRight, FileText, Search, Send } from 'lucide-react'
import { researchPlatforms, type ResearchPlatform } from '../shared/research.ts'
import type { PublishJob } from '../shared/social.ts'
import { hasPlatformBrowser } from '../shared/platformAccounts.ts'
import { attemptOf, type Data, type Run, type RunEvent, type Skill } from '../shared/workbench.ts'
import { api } from './api.ts'
import { XhsPublication } from './XhsPublication.tsx'
import { WechatDraft } from './WechatDraft.tsx'
import { PlatformBrowserConnection } from './PlatformBrowserConnection.tsx'
import { XhsImageDeck, XhsLearnStyle } from './XhsPlaybook.tsx'
import { isXhsHealthTopic, xhsHealthSource, isXhsOperation, xhsEditorialFormats, xhsEditorialFormat } from '../shared/xiaohongshu.ts'
import type { OperationView } from './OperationRun.tsx'
import { GeneratedVisual, OperationProvenance } from './OperationProvenance.tsx'

const jobLabels: Record<PublishJob['status'], string> = {
  scheduled: '待发布', sending: '正在提交', sent: '平台已发布', failed: '发布失败', unknown: '结果待核对', cancelled: '已取消',
}
const xhsPortal = 'https://creator.xiaohongshu.com/publish/publish?target=image'
const array = (value: unknown): Data[] => Array.isArray(value) ? value.filter(row => row && typeof row === 'object') : []
const object = (value: unknown): Data => value && typeof value === 'object' ? value as Data : {}
const label = (value: unknown) => typeof value === 'string' ? value : ''
function link(value: unknown) {
  try { const url = new URL(label(value)); return url.protocol === 'https:' ? url.href : undefined } catch { return undefined }
}
const beijing = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short', hour12: false })
const number = new Intl.NumberFormat('zh-CN')

function Publishing({ runId, enabled, approved }: { runId: string; enabled: boolean; approved: boolean }) {
  const [jobs, setJobs] = useState<PublishJob[]>()
  const [error, setError] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [busy, setBusy] = useState(false)
  const path = '/runs/' + runId + '/publishing'
  useEffect(() => {
    if (!enabled || !approved) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const read = async () => {
      try {
        const value = await api<PublishJob[]>(path)
        if (!active) return
        setJobs(value); setError('')
        if (value.some(job => ['scheduled', 'sending'].includes(job.status))) timer = setTimeout(() => void read(), 5000)
      } catch (cause) {
        if (!active) return
        setError(cause instanceof Error ? cause.message : '暂无法读取发布回执。')
        timer = setTimeout(() => void read(), 5000)
      }
    }
    void read()
    return () => { active = false; clearTimeout(timer) }
  }, [path, enabled, approved])
  async function cancel() {
    setBusy(true); setError('')
    try { setJobs(await api<PublishJob[]>(path + '/cancel', 'POST')); setConfirmCancel(false) }
    catch (cause) { setError(cause instanceof Error ? cause.message : '取消失败。') }
    finally { setBusy(false) }
  }
  if (!enabled) return null
  const remaining = jobs?.filter(job => job.status === 'scheduled').length ?? 0
  return <section className="observatory-card" id="operation-publishing">
    <div className="observatory-title"><Send size={18}/><h2>发布队列与回执</h2><small>北京时间</small></div>
    {error && <p role="alert" className="form-error">{error}</p>}
    {!jobs?.length ? <p className="muted">{!approved || jobs ? '审批通过后，确认的内容会在这里排队。' : '正在读取发布队列…'}</p> :
      <>
        <p className="muted">{researchPlatforms[jobs[0].target.platform].label} · {jobs[0].target.accountName} · 已发布 {jobs.filter(job => job.status === 'sent').length}/{jobs.length} 条</p>
        <div className="report-table-scroll"><table className="report-table"><thead><tr><th scope="col">内容</th><th scope="col">发布时间</th><th scope="col">状态</th></tr></thead>
          <tbody>{jobs.map(job => <tr key={job.id}><th scope="row">{job.title}</th><td>{beijing.format(job.at)}</td>
            <td>{jobLabels[job.status]}{job.url && <small><a href={job.url} target="_blank" rel="noreferrer">打开平台原帖<ArrowUpRight size={12}/></a></small>}
              {job.remoteId && !job.url && <small>平台回执 {job.remoteId}</small>}{job.detail && <small>{job.detail}</small>}</td></tr>)}</tbody>
        </table></div>
        {remaining > 0 && <div className="row-actions">
          <button className="button button--small" disabled={busy} onClick={() => setConfirmCancel(!confirmCancel)}>{confirmCancel ? '返回' : '取消待发布内容'}</button>
          {confirmCancel && <button className="button button--danger button--small" disabled={busy} onClick={() => void cancel()}>确认取消待发布的 {remaining} 条</button>}
        </div>}
      </>}
  </section>
}

export function OperationReport({ run, events, onResearch, onSkill, onOpenRun, controls, approvalControls, separateDiscussion, view }: {
  run: Run; events: RunEvent[]; onResearch: (id: string) => void; onSkill: (skill: Skill) => void; onOpenRun: (id: string) => void; controls: React.ReactNode; approvalControls: React.ReactNode
  separateDiscussion?: boolean
  view?: OperationView
}) {
  const byTask = (task: string) => run.graph.nodes.find(step => step.sampleTask === task)?.id ?? ''
  const collect = attemptOf(run.nodes[run.uploadedArticle ? 'ig-start' : byTask('ig-evidence')])?.output
  const researchId = byTask('ig-research')
  const research = attemptOf(run.nodes[researchId])
  const writer = attemptOf(run.nodes[byTask('ig-writer')])?.output
  const approval = attemptOf(run.nodes['ig-approve'])
  const delivery = attemptOf(run.nodes[byTask('ig-handoff')])?.output
  const final = delivery ?? approval?.output ?? approval?.input ?? writer
  const posts = array(final?.calendar ?? final?.posts)
  const replyDrafts = array(final?.replyDrafts ?? attemptOf(run.nodes[byTask('ig-community')])?.output?.replyDrafts)
  const accountOperation = isXhsOperation(run.workflowId)
  const healthPilot = accountOperation && isXhsHealthTopic(run.input.niche)
  const evidence = collect ?? research?.input
  const ranked = array(evidence?.posts).filter(row => typeof row.rank === 'number')
  const coverage = object(evidence?.coverage)
  const reviews = array(research?.output?.reviews)
  const currentAsset = evidence?.researchAssetId
  const target = String(collect?.targetPlatform ?? 'instagram') as ResearchPlatform
  const publishing = !!collect?.publishTarget && run.status !== 'rejected'
  const manual = hasPlatformBrowser(target) && target !== 'wechat' &&
    run.mode === 'live' && run.status === 'success' && approval?.status === 'success' && !publishing
  const pilot = collect?.pilot === true
  const xhs = target === 'xiaohongshu'
  const receipt = xhs && pilot && delivery && run.status === 'success'
  const handoff = (post: Data) => <NoteCopy title={label(post.title)} caption={label(post.caption)}
    packageUrl={accountOperation && Array.isArray(post.images) ? `/api/runs/${run.id}/xhs-note.zip` : undefined}
    imageUrls={run.mode === 'live' ? array(post.images).map(image => label(image.url)) : []}/>
  const skills = run.graph.nodes.filter(step => step.agent?.skills.length && run.nodes[step.id]?.attempts.length)
  return <>
    {(!view || view === 'article') && (posts.length > 0 ? <section className="observatory-card" id="operation-content">
      <div className="observatory-title"><FileText size={18}/><h2>{accountOperation ? '笔记与成品图' : pilot ? '本次试发笔记' : '本次生成的内容'}</h2><small>{approval?.output ? '审核版' : '草稿'}{typeof run.input.playbookRevision === 'number' ? ` · 手册 v${run.input.playbookRevision}` : ''}</small></div>
      <OperationProvenance run={run} events={events}/>
      {!pilot && typeof final?.bio === 'string' && <div className="op-bio"><strong>账号简介</strong><p>{final.bio}</p></div>}
      <div className="op-content-list">{posts.map((post, index) => <details className="report-node op-post" key={index} open={index === 0}>
        <summary><span className="op-day">{accountOperation ? post.editorialFormat ? xhsEditorialFormats[xhsEditorialFormat(post.editorialFormat)] : '小红书' : `第 ${String(post.day)} 天`}</span><strong>{label(post.title)}</strong><small>{[post.date, post.time, post.format].map(label).filter(Boolean).join(' · ')}</small></summary>
        <div className="op-post-body"><p>{label(post.caption)}</p>
          <XhsImageDeck value={post.images} format={post.editorialFormat}/>
          <GeneratedVisual value={post.generatedVisual}/>
          {typeof post.designBrief === 'string' && <div className="op-design"><strong>{accountOperation ? '编排思路' : pilot ? '实拍拍摄清单' : '视觉制作说明'}</strong><p>{post.designBrief}</p></div>}
          {pilot && typeof post.experiment === 'string' && <dl className="op-note-plan"><div><dt>这篇想验证什么</dt><dd>{post.experiment}</dd></div>
            <div><dt>发布后怎么复盘</dt><dd>{label(post.measure)}</dd></div></dl>}
          {xhs && approval?.output && !receipt && handoff(post)}
          {manual && handoff(post)}
          {accountOperation && approval?.output && run.mode === 'live' && <XhsLearnStyle projectId={run.workflowId} kind="content" before={label(array(approval.input.posts)[index]?.caption)} after={label(post.caption)}/>}
          {link(post.imageUrl) && <a href={link(post.imageUrl)} target="_blank" rel="noreferrer">查看已确认的发布用图<ArrowUpRight size={12}/></a>}
        </div>
      </details>)}</div>
      {!view && !receipt && xhs && <div className="op-handoff">
        <span><strong>发布交接</strong><small>{run.status === 'rejected' ? '已拒绝，等待新稿' : approval?.output ? '已确认 · 待在小红书发布' : accountOperation ? '图文待审核 · 通过后可下载发布包' : '待确认文案 · 确认后可复制到创作后台'}</small></span>
        {approval?.output && <a className="button" href={xhsPortal} target="_blank" rel="noreferrer">打开创作后台<ArrowUpRight size={14}/></a>}
      </div>}
      {!view && target === 'wechat' && run.mode === 'live' && run.status === 'success' && approval?.status === 'success' &&
        <WechatDraft key={run.id} runId={run.id} titles={posts.map(post => label(post.title))}/>}
      {manual && <div className="op-handoff">
        <span><strong>到平台提交</strong><small>{target === 'tiktok' || target === 'douyin' ? '按视觉说明准备视频，用上方审核稿填写文案。' : '复制上方审核稿，在平台页面选择账号并提交。'} 发布状态请在平台查看。</small></span>
        <PlatformBrowserConnection key={target} platform={target} compact/>
      </div>}
      {!pilot && controls && <div className="row-actions op-links">{controls}</div>}
    </section> : view && <p className="operation-empty">图文准备中。生成后可在这里查看并审核。</p>)}
    {(!view || view === 'article') && approvalControls}
    {(!view || view === 'comments') && !xhs && replyDrafts.length > 0 && <section className="observatory-card" aria-label="评论拟答">
      <div className="observatory-title"><h2>评论拟答</h2><small>草稿 · 尚未发送</small></div>
      <div className="report-table-scroll"><table className="report-table">
        <thead><tr><th scope="col">原评论</th><th scope="col">建议回复</th></tr></thead>
        <tbody>{replyDrafts.map((row, index) => <tr key={index}><th scope="row">{label(row.comment)}</th><td>{label(row.reply)}</td></tr>)}</tbody>
      </table></div>
    </section>}
    {(!view || view === 'publication' || view === 'metrics' || view === 'comments' && !separateDiscussion) && (receipt && posts.length ?
        <XhsPublication key={run.id} projectId={accountOperation ? run.workflowId : undefined} runId={run.id} sample={run.mode === 'sample'} portal={xhsPortal} eventCount={events.length}
          onOpenRun={onOpenRun} handoff={handoff(posts[0])} separateDiscussion={separateDiscussion} view={view}
          browser={accountOperation && run.mode === 'live'}/> : view && <p className="operation-empty">
        {view === 'publication' ? '图文审核通过后，可以从这里发布并查看原帖回执。' : '核对发布回执后，这里会显示原帖的后续运营记录。'}</p>)}
    {(!view || view === 'publication') && <Publishing runId={run.id} enabled={publishing} approved={approval?.status === 'success'}/>}
    {(!view || view === 'research') && (evidence ? <section className="observatory-card" id="operation-evidence">
      <div className="observatory-title"><Search size={18}/><h2>对标内容与分析</h2><small>{coverage.metric ? label(coverage.metric) : label(evidence.evidenceType)}</small></div>
      <p className="muted">{coverage.metric ? `本次样本有 ${ranked.length}/10 条可排名 · 共 ${String(coverage.observed)} 条同平台候选 · ${String(coverage.background)} 条背景资料。` : label(evidence.evidenceType)}</p>
      {healthPilot && <p className="muted">科普依据 <a href={xhsHealthSource.url} target="_blank" rel="noreferrer">{xhsHealthSource.title}<ArrowUpRight size={13}/></a></p>}
      {!!coverage.metric && ranked.length < 10 && <p className="muted">{ranked.length ? '表格展示实际取得且可比较的条目。' : '本轮缺少可比较的热度数据，选题依据来自公开候选或背景。'}</p>}
      {ranked.length > 0 ? <div className="report-table-scroll" role="region" aria-label="可核实的热度排名" tabIndex={0}>
        <table className="report-table op-evidence-table"><thead><tr><th scope="col">名次 · 原帖</th><th scope="col">热度与来源</th><th scope="col">Skill 观察与可验证做法</th></tr></thead>
          <tbody>{ranked.map(post => {
            const checked = reviews.find(review => review.rank === post.rank && review.url === post.url)
            const href = link(post.url)
            return <tr key={String(post.url)}><th scope="row">#{String(post.rank)} {href ? <a href={href} target="_blank" rel="noreferrer">{label(post.title) || '打开原帖'}</a> : label(post.title)}</th>
              <td>{number.format(Number(post.count))}<small>{label(post.proof)}</small></td>
              <td>{checked ? <>{label(checked.observation)}<small>{label(checked.test)}</small></> : <span className="muted">本次记录没有逐条分析</span>}</td></tr>
          })}</tbody>
        </table>
      </div> : <ul className="op-sources">{[...array(evidence.posts), ...array(evidence.webSources)].slice(0, 10).map((entry, i) => {
        const href = link(entry.url)
        return href ? <li key={i}><a href={href} target="_blank" rel="noreferrer">{label(entry.title) || href}</a><small>{label(entry.observation)}</small></li> : null
      })}</ul>}
      {typeof research?.output?.text === 'string' && <p className="op-research-summary">{research.output.text}</p>}
      <div className="row-actions op-links">
        {typeof currentAsset === 'string' && <button className="button button--small" onClick={() => onResearch(currentAsset)}>查看版本化研究资料</button>}
        {collect && <a className="button button--small" href={'/api/runs/' + run.id + '/instagram-evidence'}>下载证据文件夹 ZIP</a>}
      </div>
    </section> : view && <p className="operation-empty">资料采集完成后，会显示选题依据和来源。</p>)}
    {(!view || view === 'research') && !!skills.length && <section className="observatory-card" id="operation-skills">
      <div className="observatory-title"><h2>Skill 实际使用</h2></div>
      <div className="report-table-scroll"><table className="report-table"><thead><tr><th scope="col">节点</th><th scope="col">本次使用记录</th><th scope="col">用量来源</th></tr></thead>
        <tbody>{skills.map(step => {
          const attempt = attemptOf(run.nodes[step.id])
          const history = events.filter(event => event.nodeId === step.id && (event.attemptNumber ?? attemptOf(event.node)?.number) === attempt?.number)
          const cached = history.some(event => event.phase === 'research' && event.message.includes('复用本资产的 Skill 分析'))
          const contexts = history.flatMap(event => event.phase === 'skill' ? array(event.output?.skills) : [])
          const active = step.agent?.skills.filter(skill => cached || contexts.some(context => context.id === skill.id && Number(context.characters) > 0))
          return <tr key={step.id}><th scope="row">{step.name}</th>
            <td>{active?.length ? active.map(skill => <button className="button button--small" key={skill.id} onClick={() => onSkill(skill)}>{skill.name} v{skill.version}</button>) :
              <span className="muted">{run.mode === 'sample' ? '样例运行只演示绑定' : '本次尝试尚无 Skill 调用记录'}</span>}</td>
            <td>{cached ? '复用保存的分析 · 0 次模型请求' : `${attempt?.usage.length ?? 0} 次模型请求`}</td></tr>
        })}</tbody>
      </table></div>
    </section>}
  </>
}

function NoteCopy({ title, caption, packageUrl, imageUrls }: { title: string; caption: string; packageUrl?: string; imageUrls: string[] }) {
  const [notice, setNotice] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const images = imageUrls.join(',')
  useEffect(() => {
    setFiles([])
    if (!images || !navigator.share || !navigator.canShare) return
    const urls = images.split(',')
    if (!urls.every(url => /^\/api\/artifacts\/[a-f0-9-]{36}\.png$/.test(url))) return
    const controller = new AbortController()
    void Promise.all(urls.map(async (url, index) => {
      const result = await fetch(url, { signal: controller.signal })
      if (!result.ok) throw new Error('无法读取图卡')
      return new File([await result.blob()], `0${index + 1}.png`, { type: 'image/png' })
    })).then(result => { if (!controller.signal.aborted && navigator.canShare({ files: result })) setFiles(result) }, () => undefined)
    return () => controller.abort()
  }, [images])
  return <div className="row-actions">
    {packageUrl && <a className="button button--small" href={packageUrl}>下载完整发布包</a>}
    {!!files.length && <button className="button button--small" onClick={() => void navigator.share({ files }).then(
      () => setNotice('已交给系统分享，发布后请带回原帖链接。'),
      cause => { if (cause?.name !== 'AbortError') setNotice('分享未完成，可下载完整发布包。') })}>分享 {files.length} 张图片</button>}
    <button className="button button--small" onClick={() => void navigator.clipboard.writeText(title).then(() => setNotice('标题已复制'), () => setNotice('请选中文字手动复制。'))}>复制标题</button>
    <button className="button button--small" onClick={() => void navigator.clipboard.writeText(caption).then(() => setNotice('正文已复制'), () => setNotice('请选中文字手动复制。'))}>复制正文</button>
    {notice && <small role="status">{notice}</small>}
  </div>
}
