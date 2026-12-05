import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowUpRight, FileText, RefreshCw } from 'lucide-react'
import type { WechatDraftReceipt } from '../shared/platformAccounts.ts'
import type { RunEvent } from '../shared/workbench.ts'
import { api } from './api.ts'
import { WechatConnectionCheck } from './WechatConnectionCheck.tsx'
import { PublicationSteps } from './OperationRun.tsx'
import { PlatformBrowserConnection } from './PlatformBrowserConnection.tsx'

type Drafts = { configured: boolean; account?: string; rows: (WechatDraftReceipt | null)[] }
const labels: Record<WechatDraftReceipt['status'], string> = {
  saving: '保存中', saved: '已存入草稿箱', failed: '保存失败', unknown: '结果待核对',
}
const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })

export function WechatDraft({ projectId, runId, titles, publication = false, onPlatforms, platformRevision, handoff, onNext, events = [] }: {
  projectId?: string; runId: string; titles: string[]; publication?: boolean; onPlatforms?: () => void; platformRevision?: number; handoff?: (preferBrowser: boolean) => ReactNode; onNext?: (view: 'comments' | 'metrics') => void; events?: RunEvent[]
}) {
  const path = `/runs/${runId}/wechat-drafts`
  const [state, setState] = useState<Drafts>()
  const [selected, setSelected] = useState(0)
  const [busy, setBusy] = useState(false)
  const [focusing, setFocusing] = useState(false)
  const [error, setError] = useState('')
  const [original, setOriginal] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [confirmed, setConfirmed] = useState(false)
  const [coverPreview, setCoverPreview] = useState('')
  const [checking, setChecking] = useState(false)
  useEffect(() => {
    let current = true
    let timer: ReturnType<typeof setTimeout>
    const load = async () => {
      try {
        const result = await api<Drafts>(path)
        if (current) {
          setState(result)
          if (result.rows.some(row => row?.status === 'saving' || row?.publication?.status === 'submitting' || row?.publication?.status === 'pending')) timer = setTimeout(() => void load(), 5000)
        }
      } catch (cause) { if (current) setError(cause instanceof Error ? cause.message : '暂时无法读取公众号发布记录。') }
    }
    void load()
    return () => { current = false; clearTimeout(timer) }
  }, [path, refresh, platformRevision])

  const receipt = state?.rows[selected]
  const published = receipt?.publication
  const submitted = published?.status === 'pending' || published?.status === 'published'
  const attempted = !!(published?.submittedAt || published?.browserStep)
  const legacy = receipt?.source === 'browser' && attempted && !published?.browserStep && !published?.url
  const history = events.filter(event => event.kind === 'activity' && event.phase === 'delivery' && !event.nodeId)
  const canContinue = receipt?.source === 'browser' && !!published && attempted && ['pending', 'unknown'].includes(published.status)
  const canUseSavedDraft = !!handoff && publication && (!receipt || !receipt.mediaId && receipt.source === 'browser' &&
    !attempted && receipt.status === 'failed')
  const canInspect = publication && receipt?.source === 'browser' && (canContinue || receipt.status === 'failed')
  const receiptHint = published?.attention === 'verify' ? '等待账号验证' :
    published?.status === 'pending' || published?.confirmedAt ? '等待平台回执' : published?.attention === 'confirm' ? '等待发表确认' : '结果待核对'
  const submission = submitted ? '平台已受理' : published?.browserStep === 'confirmed' ? '已点击弹窗发表，待平台确认' :
    published?.browserStep === 'opened' ? '已点击发表，等待下一步' : legacy ? '旧记录未确认最终发表' : attempted ? '点击结果待核对' :
    published?.status === 'submitting' ? '正在核对图文' : receipt?.status === 'saved' ? '草稿箱已有审核稿' : '微信公众号 · 待提交'
  const canSave = state?.configured && (!receipt || receipt.source !== 'browser' && receipt.status === 'failed')
  const readCover = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('封面读取失败。'))
    reader.readAsDataURL(file)
  })
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const file = new FormData(event.currentTarget).get('cover')
    if ((!publication || file instanceof File && file.size > 0) && (!(file instanceof File) || file.size > 2_097_152 || !['image/jpeg', 'image/png'].includes(file.type))) {
      setError('请选择 2 MB 以内的 PNG 或 JPEG 封面。')
      return
    }
    setBusy(true); setError('')
    try {
      const release = publication && (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'release'
      const cover = file instanceof File && file.size ? (await readCover(file)).split(',')[1] : undefined
      await api<WechatDraftReceipt>(path, 'POST', { index: selected, cover, ...(release && { release: true }) })
      setConfirmed(false)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '公众号草稿保存失败。') }
    finally { setRefresh(value => value + 1); setBusy(false) }
  }
  async function publish(check: boolean) {
    setBusy(true); setError('')
    try { await api(`/runs/${runId}/wechat-publication`, 'POST', { check }); setConfirmed(false) }
    catch (cause) { setError((cause as Error).message) }
    finally { setRefresh(value => value + 1); setBusy(false) }
  }

  async function browserPublish(action: 'new' | 'save-first' | 'continue' | 'draft' | 'records' = 'new') {
    setBusy(true); setError('')
    try {
      const tail = action === 'continue' || action === 'records' ? '/continue' : ''
      const result = await api<WechatDraftReceipt>(`/runs/${runId}/wechat-browser-publication${tail}`, 'POST',
        action === 'draft' ? { fromDraft: true } : action === 'records' ? { recordsOnly: true } : action === 'save-first' ? { saveFirst: true } : {})
      setState(current => current && { ...current, rows: [result] })
    } catch (cause) { setError((cause as Error).message) }
    finally { setBusy(false); setRefresh(value => value + 1) }
  }
  async function focusEditor() {
    setError(''); setFocusing(true)
    try { await api(`/runs/${runId}/wechat-browser-publication/focus`, 'POST', {}) }
    catch (cause) { setError((cause as Error).message) }
    finally { setFocusing(false) }
  }

  return <section className="op-handoff wechat-draft" aria-label={publication ? '公众号发布与回执' : '微信公众号草稿箱'}>
    <div className="observatory-title"><FileText size={17} aria-hidden="true"/><h3>{publication ? '发布与原文回执' : '微信公众号草稿箱'}</h3></div>
    {publication && <PublicationSteps submitted={submitted} verified={published?.status === 'published'}
      submission={submission}
      receipt={published?.status === 'published' ? published.receiptSource === 'operator' ? '已人工登记原文' : '已取得原文' : attempted ? receiptHint : '待原文链接'}/>}
    <p className="muted">{!state ? '正在读取草稿记录…' : state.configured ?
      publication ? '目标账号：' + (receipt?.accountLabel ?? state.account) + '。工作台会使用审核版的正文、版式和封面。' : '选择一篇已审核文章并上传封面。保存后可到公众号后台查看草稿。' :
      '可用已登录的公众号网页提交审核稿。开发接口可单独连接，用于代发和回查。'}</p>
    {publication && receipt && !published?.url && <p className="muted">{legacy && receipt.status === 'saved' ?
      '草稿已保存。旧记录缺少弹窗最终确认和原文链接，请先查公众号发表记录。' : '本次继续使用已审核的图文和已有发布记录。'}</p>}
    {titles.length > 1 && <label>选择文章<select value={selected} disabled={busy} onChange={event => { setSelected(Number(event.target.value)); setError('') }}>
      {titles.map((title, index) => <option key={index} value={index}>{title}{state?.rows[index]?.status === 'saved' ? ' · 已存草稿' : ''}</option>)}
    </select></label>}
    {receipt && (!publication || receipt.status !== 'saved') && <p role="status"><strong>{receipt.source === 'browser' ? receipt.publication?.status === 'published' ? '已发布' : '网页发布' : labels[receipt.status]}</strong> · {receipt.message}</p>}
    {publication && receipt?.status === 'saved' && <div className="form-stack">
      {published && <p role="status"><strong>{published.status === 'published' ? published.receiptSource === 'operator' ? '已登记原文' : '已发布' : published.status === 'failed' ? '提交失败' : receiptHint}</strong> · {published.message}</p>}
      {published?.id && <small className="muted">发布编号 {published.id}{published.articleId ? ` · 原文编号 ${published.articleId}` : ''}</small>}
      {published?.url && <div className="row-actions">
        <a className="button" href={published.url} target="_blank" rel="noreferrer">打开原文<ArrowUpRight size={15}/></a>
        {onNext && <><button className="button" onClick={() => onNext('comments')}>处理留言</button>
          <button className="button" onClick={() => onNext('metrics')}>记录运营数据</button></>}
      </div>}
      {canContinue && <div className="row-actions">
        {!legacy && <button type="button" className="button button--primary" disabled={busy} onClick={() => void browserPublish('continue')}>
          <RefreshCw size={15}/>{busy ? '正在核对…' : published?.confirmedAt ? '核对原文回执' : '继续核对发布回执'}</button>}
        {published?.attention === 'verify' && <span className="muted">请在原窗口扫码，完成后点「继续核对发布回执」或「核对原文回执」。</span>}
        <button type="button" className={legacy ? 'button button--primary' : 'button'} disabled={busy} onClick={() => void browserPublish('records')}>查公众号发表记录</button>
      </div>}
      {published?.id && ['pending', 'unknown'].includes(published.status) && <button type="button" className="button" disabled={busy} onClick={() => void publish(true)}>查询发布回执</button>}
      {receipt.source !== 'browser' && (!published || published.status === 'failed') && (confirmed ? <div className="row-actions">
        <span>发布到 {receipt.accountLabel ?? state?.account}。粉丝群发单独处理。</span>
        <button type="button" className="button button--primary" disabled={busy || checking} onClick={() => void publish(false)}>确认发布文章</button>
        <button type="button" className="button" disabled={busy} onClick={() => setConfirmed(false)}>取消</button>
      </div> : <button type="button" className="button button--primary" disabled={busy} onClick={() => setConfirmed(true)}>发布已审文章</button>)}
    </div>}
    {publication && handoff && state && (!receipt || receipt.status === 'failed') && <div className="row-actions">
      <button className="button button--primary" disabled={busy} onClick={() => void browserPublish()}>{busy ? '工作台正在处理…' : receipt?.source === 'browser' ? '继续发布原稿' : '用已登录网页发布'}</button>
      {!receipt && <button type="button" className="button" disabled={busy} onClick={() => void browserPublish('save-first')}>先保存草稿再发表</button>}
    </div>}
    {state && canUseSavedDraft && <button type="button" className="button" disabled={busy} onClick={() => void browserPublish('draft')}>从公众号草稿箱继续</button>}
    {canInspect && <button type="button" className="button" disabled={busy || focusing} onClick={() => void focusEditor()}>
      <ArrowUpRight size={15}/>{focusing ? '正在定位原窗口…' : '查看本次编辑器'}</button>}
    {publication && history.length > 0 && <details className="data-details"><summary>查看操作记录（北京时间）</summary><ol>
      {history.slice(-20).map(event => <li key={event.id}><time dateTime={new Date(event.at).toISOString()}>{time.format(event.at)}</time> · {event.message}</li>)}
    </ol></details>}
    {publication && handoff && state && !published?.url && !receipt?.mediaId && !busy && receipt?.status !== 'saving' &&
      <details className="data-details" open={attempted || undefined}>
        <summary>登记公众号原文链接</summary>
        <form className="form-stack" onSubmit={async event => {
          event.preventDefault()
          setBusy(true); setError('')
          try {
            const result = await api<WechatDraftReceipt>(`/runs/${runId}/wechat-original`, 'POST', { url: original })
            setState(current => current && { ...current, rows: [result] })
            setOriginal('')
          } catch (cause) { setError((cause as Error).message) }
          finally { setBusy(false) }
        }}>
          <p>在公众号发表记录里核对标题和账号，然后复制原文链接。保存后可从本工作台打开原文并记录运营数据。</p>
          <label>公众号原文链接<input type="url" required maxLength={1500} placeholder="https://mp.weixin.qq.com/s/…" value={original} onChange={event => setOriginal(event.target.value)}/></label>
          <button className="button" disabled={busy}>确认登记原文</button>
        </form>
      </details>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {canSave && <form className="form-stack" key={selected} onSubmit={event => void save(event)}>
      {publication ? <details className="data-details"><summary>使用自己的封面</summary><label>PNG 或 JPEG，最大 2 MB<input name="cover" type="file" accept="image/png,image/jpeg" disabled={busy} onChange={event => {
        const file = event.target.files?.[0]
        setCoverPreview('')
        if (file && file.size <= 2_097_152 && ['image/jpeg', 'image/png'].includes(file.type)) void readCover(file).then(setCoverPreview).catch(cause => setError(cause.message))
      }}/></label>{coverPreview && <img className="wechat-uploaded-cover" src={coverPreview} alt="将随文章上传的封面"/>}</details> :
        <label>文章封面（PNG 或 JPEG，最大 2 MB）<input name="cover" type="file" accept="image/png,image/jpeg" disabled={busy} required/></label>}
      {publication && confirmed && <p role="status">将审核稿发布到 {state?.account}。粉丝群发单独处理。</p>}
      <div className="row-actions">
        {publication && (confirmed ? <button className="button button--primary" value="release" disabled={busy || checking}>确认发布文章</button> :
          <button className="button button--primary" type="button" disabled={busy || checking} onClick={() => setConfirmed(true)}>发布已审文章</button>)}
        <button className={publication ? 'button' : 'button button--primary'} disabled={busy || checking}>{busy ? '正在处理…' : '存入公众号草稿箱'}</button>
        {publication && confirmed && <button type="button" className="button button--quiet" disabled={busy} onClick={() => setConfirmed(false)}>取消</button>}
      </div>
    </form>}
    <div className="row-actions">
      {(!handoff || receipt && !receipt.source && receipt.status !== 'failed') && <PlatformBrowserConnection platform="wechat" projectId={projectId} compact/>}
      {!state?.configured && onPlatforms && <button type="button" className="button button--primary" onClick={onPlatforms}>查看公众号连接</button>}
      {!state?.configured && !handoff && <button type="button" className="button button--small" onClick={() => { setError(''); setRefresh(value => value + 1) }}>刷新接入状态</button>}
    </div>
    {state?.configured && publication && <WechatConnectionCheck disabled={busy} onChecking={setChecking}/>}
    {state && (!receipt || receipt.status === 'failed') && !busy && handoff?.(false)}
  </section>
}
