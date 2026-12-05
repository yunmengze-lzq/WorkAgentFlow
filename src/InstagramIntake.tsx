import { ArrowDownToLine, ArrowUpRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Data } from '../shared/workbench.ts'
import { researchMetrics, researchPlatforms, type ResearchAsset } from '../shared/research.ts'
import { canSchedulePublish } from '../shared/social.ts'
import { api } from './api.ts'

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' }).format(Date.now())
type PublishingAccounts = Partial<Record<'x' | 'facebook', { account?: { name: string } }>>

export function InstagramIntake({ value, instagramConnected, initialAsset, onChange, onError, downloadJson }: {
  value: Data; instagramConnected?: boolean; initialAsset?: ResearchAsset; downloadJson: (value: unknown, name: string) => void; onChange: (value: Data) => void; onError: (message: string) => void
}) {
  function set(field: string, entry: unknown) { onChange({ ...value, [field]: entry }) }
  const posts = Array.isArray(value.posts) ? value.posts : []
  const accounts = Array.isArray(value.accounts) ? value.accounts : []
  const comments = Array.isArray(value.comments) ? value.comments : []
  const automatic = value.evidenceSource === 'auto'
  const auto = automatic || value.evidenceSource === 'search'
  const asset = value.evidenceSource === 'asset' && initialAsset
  const target = typeof value.targetPlatform === 'string' ? value.targetPlatform : 'instagram'
  const own = value.evidenceSource === 'account'
  const [accountsAvailable, setAccountsAvailable] = useState<PublishingAccounts>()
  useEffect(() => {
    let current = true
    void api<PublishingAccounts>('/social-platforms')
      .then(value => { if (current) setAccountsAvailable(value) })
      .catch(() => { if (current) setAccountsAvailable(undefined) })
    return () => { current = false }
  }, [])
  const automaticAccount = target === 'instagram' ? instagramConnected : target === 'x' || target === 'facebook' ? !!accountsAvailable?.[target]?.account : false
  return <div className="instagram-intake">
    <label>证据来源<select value={asset ? 'asset' : automatic ? 'auto' : auto ? 'search' : own ? 'account' : 'manual'} onChange={event => {
      if (initialAsset && event.target.value === 'asset') onChange({ ...value, evidenceSource: 'asset', researchAssetId: initialAsset.id, niche: initialAsset.niche })
      else set('evidenceSource', event.target.value)
    }}>
      {initialAsset && <option value="asset">复用调研资产 · v{initialAsset.version}</option>}
      <option value="auto">自动采集并复用近期资料</option><option value="search">公开网页背景检索</option><option value="account" disabled={!instagramConnected}>读取我的 Instagram 账号{instagramConnected ? '' : ' · 先配置授权'}</option>
      <option value="manual">手动导入 Instagram 证据</option>
    </select></label>
    {(asset || automatic) && <label>运营目标<select value={target} onChange={event => onChange({ ...value, targetPlatform: event.target.value, syncAccount: false, publishMode: 'export' })}>
      {Object.entries(researchPlatforms).map(([id, platform]) => <option key={id} value={id}>{platform.label}</option>)}
    </select></label>}
    {target === 'wechat' && <p className="muted">文章审核后，可上传封面并存入公众号草稿箱。</p>}
    {(asset || automatic) && target !== 'wechat' && <label>交付方式<select value={value.publishMode === 'scheduled' ? 'scheduled' : 'export'} onChange={event => set('publishMode', event.target.value)}>
      <option value="export">审核后去平台提交 · 可直接使用</option>
      {canSchedulePublish(target) && <option disabled={!automaticAccount} value="scheduled">审批后按时自动发布{automaticAccount ? '' : ' · 待授权'}</option>}
    </select></label>}
    {(asset || automatic) && canSchedulePublish(target) && !automaticAccount &&
      <p className="muted">要让工作台代发，请先<a href="/?screen=crew&panel=platforms" target="_blank" rel="noreferrer">授权账号</a>，再重新打开运行表单。</p>}
    {value.publishMode === 'scheduled' && <p className="muted">发到「平台接入」里已连接的账号。未填首日时从明天开始（北京时间）。{target === 'instagram' && '审稿时需为每条填写可公开访问的 JPEG 图片链接。'}</p>}
    {automatic && <>
      <div className="form-row"><label>调研来源平台<select value={String(value.sourcePlatform ?? target)} onChange={event => set('sourcePlatform', event.target.value)}>
        {Object.entries(researchPlatforms).map(([id, platform]) => <option key={id} value={id}>{platform.label}</option>)}
      </select></label>
      <label>热度口径<select value={String(value.heatMetric ?? 'likes')} onChange={event => set('heatMetric', event.target.value)}>
        {Object.entries(researchMetrics).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label></div>
      <label className="check-row"><input type="checkbox" checked={value.refreshResearch === true} onChange={event => set('refreshResearch', event.target.checked)}/>本次刷新来源</label>
    </>}
    {(asset || automatic) && <label>本次运营要求（可选）<textarea rows={2} maxLength={1200} value={String(value.goal ?? '')} onChange={event => set('goal', event.target.value)} placeholder="例如：面向入门用户，每条包含一个能照做的案例"/></label>}
    {asset && <p className="muted instagram-source-note">{researchPlatforms[asset.platform].label} · {asset.niche} · v{asset.version} · {asset.top.length ? asset.top.length + '/10 条有热度依据' : '使用公开候选或背景资料'}。直接读取这一版，跳过搜索。</p>}
    {automatic && <p className="muted instagram-source-note">优先复用近 7 天的证据。可比较的内容按数值取前十，缺少数值时按候选或背景资料继续，并保留依据。</p>}
    {auto && !automatic && <p className="muted instagram-source-note">公开网页可提供选题背景。覆盖量随公开结果而变。</p>}
    <label>我的细分领域<input disabled={!!asset} value={String(value.niche ?? '')} maxLength={160} placeholder="例如面向初学者的手帐排版" onChange={event => set('niche', event.target.value)}/></label>
    <div className="form-row"><label>首日（可选）<input type="date" min={today()} value={String(value.startDate ?? '')} onChange={event => set('startDate', event.target.value)}/></label>
      <label>每天安排<select value={Number(value.postsPerDay) || 1} onChange={event => set('postsPerDay', Number(event.target.value))}><option value={1}>1 条</option><option value={2}>2 条</option></select></label></div>
    <label>图片制作<select value={value.visualMode === 'brief' ? 'brief' : 'generate'} onChange={event => set('visualMode', event.target.value)}>
      <option value="generate">生成每条稿件的配图</option><option value="brief">仅写视觉制作说明</option>
    </select><small className="muted">{value.visualMode === 'brief' ? '这次沿用文字和视觉说明。' :
      `已连接图片模型时生成 ${(Number(value.postsPerDay) || 1) * 7} 张图，可分别预览和下载。模型未连接时保留制作说明。`}</small></label>
    {target === 'instagram' && instagramConnected && !own && <label className="check-row"><input type="checkbox" checked={value.syncAccount === true} onChange={event => set('syncAccount', event.target.checked)}/>
      一并读取我的 Instagram 帖子和评论</label>}
    {(asset || automatic) && ['douyin', 'wechat', 'x', 'facebook', 'tiktok'].includes(target) && <label className="check-row"><input type="checkbox" checked={value.syncAccount === true} onChange={event => set('syncAccount', event.target.checked)}/>
      使用已保存的目标账号资料（在「设置 → 平台接入」中读取）</label>}
    {target === 'instagram' && (own || value.syncAccount === true) && <p className="muted">读取结果保存在这次运行中，评论正文提供给互动 Agent。</p>}
    {!asset && !auto && !own && <>
    <a className="button button--small" href="https://viralfindr.com/" target="_blank" rel="noreferrer">打开 ViralFindr<ArrowUpRight size={14}/></a>
    <label>导入证据 JSON<input type="file" accept=".json,application/json" onChange={event => {
      const file = event.target.files?.[0]
      if (!file) return
      if (file.size > 256_000) { onError('请选择 256 KB 以内的证据文件。'); return }
      void file.text().then(text => {
        const data = JSON.parse(text)
        if (!data || !Array.isArray(data.posts) || !Array.isArray(data.accounts)) throw new Error('证据文件应包含 posts 和 accounts 两份数组。')
        onError('')
        onChange({ ...value, posts: data.posts, accounts: data.accounts, ...(Array.isArray(data.comments) ? { comments: data.comments } : {}) })
      }).catch(cause => onError(cause instanceof Error ? cause.message : '读取证据失败。'))
    }}/></label>
    <details className="data-details"><summary>批量粘贴来源和观察</summary>
      <label>帖子证据<textarea rows={3} placeholder="每行：链接、观察，中间用 Tab 分隔" onBlur={event => {
        if (!event.target.value.trim()) return
        set('posts', event.target.value.trim().split(/\r?\n/).map(row => { const [url, observation = '', metrics = ''] = row.split('\t'); return { url: url.trim(), observation: observation.trim(), metrics: metrics.trim() } }))
      }}/></label>
      <label>页面证据<textarea rows={3} placeholder="每行：链接、观察，中间用 Tab 分隔" onBlur={event => {
        if (!event.target.value.trim()) return
        set('accounts', event.target.value.trim().split(/\r?\n/).map(row => { const [url, observation = '', metrics = ''] = row.split('\t'); return { url: url.trim(), observation: observation.trim(), metrics: metrics.trim() } }))
      }}/></label>
    </details>
    </> }
    <label>评论样本（可选，每行一条）
      <textarea rows={2} value={comments.map((item: Data) => item.text).join('\n')} onChange={event => set('comments',
        event.target.value.split(/\r?\n/).map(text => ({ text })))} placeholder="粘贴评论内容，互动 Agent 会逐条拟回复。"/>
    </label>
    {!asset && !auto && !own && <div className="row-actions"><button type="button" className="button button--small" onClick={() => downloadJson({
      posts: Array.from({ length: 10 }, () => ({ url: '', title: '', observation: '', metrics: '' })),
      accounts: Array.from({ length: 10 }, () => ({ url: '', title: '', observation: '', metrics: '' })),
    }, 'Instagram-证据模板.json')}><ArrowDownToLine size={14}/>下载空白证据表</button>
    </div>}
    {!asset && !auto && !own && <p className="muted">当前帖子 {posts.length}/10，页面 {accounts.length}/10。可选评论 {comments.length} 条。每项填写链接和观察，指标可补充播放、互动或日期。排名仅代表你收集的样本。</p>}
  </div>
}
