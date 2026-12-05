import { ArrowDownToLine, ArrowRight, FolderOpen, RefreshCw, Search } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { researchMetrics, researchPlatforms, type ContentAsset, type ResearchAsset, type ResearchMetric, type ResearchPlatform } from '../shared/research.ts'
import type { Data } from '../shared/workbench.ts'
import { Dialog } from './WorkspaceViews.tsx'
import { api } from './api.ts'
import { Payload } from './NodeEvidence.tsx'

type AssetSummary = Pick<ResearchAsset, 'id' | 'platform' | 'niche' | 'metric' | 'version' | 'createdAt'> & { ranked: number; candidates: number }
type Analysis = { completedAt: number; skills: { name: string; version: number }[]; output: Data }
const format = new Intl.NumberFormat('zh-CN')

export function ResearchLibrary({ initialId, onClose, onUse, onAnalyze, onRun }: { initialId?: string; onRun: (id: string) => void; onAnalyze: (id: string) => Promise<void>; onClose: () => void; onUse: (asset: ResearchAsset) => void }) {
  const [tab, setTab] = useState<'research' | 'draft' | 'delivery'>('research')
  const [produced, setProduced] = useState<Omit<ContentAsset, 'output'>[]>([])
  const [assets, setAssets] = useState<AssetSummary[]>([])
  const [platform, setPlatform] = useState<ResearchPlatform>('instagram')
  const [niche, setNiche] = useState('')
  const [metric, setMetric] = useState<ResearchMetric>('likes')
  const [selected, setSelected] = useState<ResearchAsset>()
  const [analysis, setAnalysis] = useState<Analysis>()
  const [edit, setEdit] = useState(false)
  const [pasteRows, setPasteRows] = useState(false)
  const [rows, setRows] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function show(id: string) {
    const { asset, analysis } = await api<{ asset: ResearchAsset; analysis?: Analysis }>('/research/' + id)
    setSelected(asset); setAnalysis(analysis); setPlatform(asset.platform); setNiche(asset.niche); setMetric(asset.metric); setEdit(false)
  }

  useEffect(() => {
    let active = true
    void api<AssetSummary[]>('/research').then(result => {
      if (active) { setAssets(result); if (initialId) return show(initialId) }
    }).catch(cause => { if (active) setError(cause.message) })
    return () => { active = false }
  }, [initialId])

  useEffect(() => {
    if (tab === 'research') return
    let active = true
    void api<Omit<ContentAsset, 'output'>[]>('/content-assets').then(items => { if (active) setProduced(items) })
      .catch(cause => { if (active) setError(cause.message) })
    return () => { active = false }
  }, [tab])

  async function save(event: FormEvent, method: 'search' | 'import' | 'douyin-hot') {
    event.preventDefault(); setBusy(true); setError('')
    try {
      let imported: unknown
      if (method === 'import') {
        if (pasteRows) {
          imported = rows.split(/\r?\n/).filter(row => row.trim()).map(row => {
            const [url = '', title = '', value = '', proof = '', observation = ''] = row.split('\t')
            return { url: url.trim(), title, ...(value.trim() ? { count: Number(value.replaceAll(',', '').trim()), proof } : {}), observation }
          })
        } else {
          const data = JSON.parse(rows)
          imported = Array.isArray(data) ? data : data?.items
        }
        if (!Array.isArray(imported)) throw new Error('请提供证据数组，或导入已下载的资产 JSON。')
      }
      const asset = await api<ResearchAsset>('/research/' + method, 'POST', {
        platform, niche, metric, ...(selected ? { previousId: selected.id } : {}),
        ...(method === 'import' ? { items: imported } : {}),
      })
      await show(asset.id)
      setAssets(await api<AssetSummary[]>('/research'))
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法保存调研结果。') }
    finally { setBusy(false) }
  }

  return <Dialog title="团队资产" detail="Agent 保存的研究资料、内容草稿与审核交付。可在日常运营中复用。" onClose={onClose} wide>
    <div className="settings-tabs" aria-label="团队资产分类">
      <button className="button" aria-pressed={tab === 'research'} onClick={() => { setError(''); setTab('research') }}>研究资料</button>
      <button className="button" aria-pressed={tab === 'draft'} onClick={() => { setError(''); setTab('draft') }}>内容草稿</button>
      <button className="button" aria-pressed={tab === 'delivery'} onClick={() => { setError(''); setTab('delivery') }}>审核交付</button>
    </div>
    {tab !== 'research' ? <section className="asset-deliverables" aria-label={tab === 'draft' ? '内容草稿' : '审核交付'}>
      <p className="muted">{tab === 'draft' ? '原创文案 Agent 完成工作后会自动保存草稿。' : '人工审批通过、交付完成后，工作流会自动保存可下载的交付包。'}</p>
      {produced.filter(item => item.kind === tab).map(item => <article className="connection-card" key={item.id}>
        <div><strong>{item.title}</strong><p className="muted">{item.producer} · {researchPlatforms[item.target as ResearchPlatform]?.label ?? item.target} · {new Date(item.createdAt).toLocaleString('zh-CN')}</p></div>
        <div className="row-actions"><button className="button button--small" onClick={() => onRun(item.runId)}>查看生成记录<ArrowRight size={14}/></button>
          <a className="button button--small" href={'/api/content-assets/' + encodeURIComponent(item.id) + '/download'}><ArrowDownToLine size={14}/>下载 JSON</a></div>
      </article>)}
      {!produced.some(item => item.kind === tab) && <p className="muted">暂无已保存资产。</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section> : <div className="research-library">
      <div className="research-picker">
        <p className="muted">运营会自动在这里保存可复用的来源。你也可以主动刷新或补充证据。</p>
        <label>已保存版本<select value={selected?.id ?? ''} disabled={busy} onChange={event => {
          const id = event.target.value
          setError('')
          if (!id) { setSelected(undefined); setAnalysis(undefined); setEdit(false); setRows(''); return }
          setBusy(true)
          void show(id).catch(cause => setError(cause.message)).finally(() => setBusy(false))
        }}><option value="">新建调研</option>{assets.map(asset => <option key={asset.id} value={asset.id}>
          {researchPlatforms[asset.platform].label} · {asset.niche} · {researchMetrics[asset.metric]} · v{asset.version} · {asset.ranked}/10
        </option>)}</select></label>
        <form className="form-stack" onSubmit={event => {
          const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
          void save(event, edit ? 'import' : submitter?.value === 'douyin-hot' ? 'douyin-hot' : 'search')
        }}>
          <div className="form-row">
            <label>来源平台<select disabled={!!selected || busy} value={platform} onChange={e => setPlatform(e.target.value as ResearchPlatform)}>
              {Object.entries(researchPlatforms).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
            </select></label>
            <label>热度指标<select disabled={!!selected || busy} value={metric} onChange={e => setMetric(e.target.value as ResearchMetric)}>
              {Object.entries(researchMetrics).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
          </div>
          <label>细分领域<input required minLength={2} maxLength={120} disabled={!!selected || busy} value={niche} onChange={e => setNiche(e.target.value)} placeholder="例如手帐排版入门"/></label>
          {edit && <>
            <label>导入资料文件<input type="file" accept=".json,application/json" disabled={busy} onChange={event => {
              const file = event.target.files?.[0]
              if (!file) return
              if (file.size > 240_000) { setError('请选择不超过 240 KB 的 JSON 文件。'); return }
              void file.text().then(text => { setPasteRows(false); setRows(text); setError('') }).catch(() => setError('无法读取此文件。'))
            }}/></label>
            {!selected && <label>录入方式<select value={pasteRows ? 'table' : 'json'} onChange={event => { setPasteRows(event.target.value === 'table'); setRows('') }}>
              <option value="json">JSON</option><option value="table">粘贴电子表格</option></select></label>}
            <label>{pasteRows ? '表格数据' : '内容证据 JSON'}<textarea className="json-input" required rows={7} value={rows} disabled={busy} onChange={e => setRows(e.target.value)}
              placeholder={pasteRows ? '无表头。从电子表格复制原帖链接、标题、热度数值、证据来源、观察这五列。' :
                '[{ "url": "原帖链接", "title": "标题", "observation": "观察", "count": 5600, "proof": "平台详情页显示 5600 次点赞" }]'}/></label>
          </>}
          <div className="row-actions">
            <button className="button button--primary" disabled={busy} type="submit">{edit ? <FolderOpen size={15}/> : selected ? <RefreshCw size={15}/> : <Search size={15}/>}
              {busy ? '正在处理…' : edit ? '保存证据版本' : selected ? '刷新并保存新版本' : '搜索公开内容'}</button>
            {platform === 'douyin' && !edit && metric !== 'saves' && <button type="submit" value="douyin-hot" disabled={busy} className="button">查抖音官方热点</button>}
            <button type="button" disabled={busy} className="button" onClick={() => {
              if (!edit) { setPasteRows(false); setRows(selected ? JSON.stringify(selected.items, null, 2) : '') }
              setEdit(!edit)
            }}>{edit ? '返回搜索' : selected ? '修订证据' : '导入证据'}</button>
          </div>
        </form>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      {selected && <section className="research-results">
        <header className="research-results-header"><div><span className="view-tag">v{selected.version} · {selected.method === 'search' ? '公开搜索' : selected.method === 'official' ? researchPlatforms[selected.platform].label + ' 官方 API' : '导入资料'}</span>
          <h3>{selected.niche}</h3><small>{new Date(selected.createdAt).toLocaleString('zh-CN')} · {researchMetrics[selected.metric]}</small></div>
          <a className="button button--small" href={`/api/research/${selected.id}/download`}><ArrowDownToLine size={15}/>下载 JSON</a></header>
        <p className="muted">可按同一指标比较 {selected.top.length}/10 条，另有 {selected.candidates.length} 条候选。索引数值为采集快照。</p>
        {!!selected.top.length && <div className="report-table-scroll" role="region" aria-label="有热度证据的排名" tabIndex={0}><table className="report-table">
          <thead><tr><th scope="col">样本排名与来源</th><th scope="col">{researchMetrics[selected.metric]}</th><th scope="col">数值证据</th></tr></thead>
          <tbody>{selected.top.map((item, index) => <tr key={item.url}>
            <th scope="row"><a href={item.url} target="_blank" rel="noreferrer">{index + 1}. {item.title || '打开原帖'}</a></th>
            <td>{format.format(item.count!)}</td><td>{item.proof}{item.date && <small>{item.date.slice(0, 10)}</small>}</td>
          </tr>)}</tbody>
        </table></div>}
        {selected.candidates.length > 0 && <details className="data-details"><summary>查看缺少数值的候选</summary><ul>{selected.candidates.map(item =>
          <li key={item.url}><a href={item.url} target="_blank" rel="noreferrer">{item.title || item.url}</a></li>)}</ul></details>}
        {!!selected.background?.length && <details className="data-details"><summary>查看补充背景来源</summary><ul>{selected.background.map(item =>
          <li key={item.url}><a href={item.url} target="_blank" rel="noreferrer">{item.title || item.url}</a></li>)}</ul></details>}
        {analysis && <details className="data-details"><summary>已保存的 Skill 分析</summary><p className="muted">{analysis.skills.map(skill => skill.name + ' v' + skill.version).join(' · ')}</p><Payload value={analysis.output}/></details>}
        {Boolean(selected.top.length || selected.candidates.length || selected.background?.length) && <div className="row-actions">
          <button className="button" disabled={busy} onClick={() => {
            setBusy(true); setError('')
            void onAnalyze(selected.id).catch(cause => setError(cause.message)).finally(() => setBusy(false))
          }}>用 Skill 分析此版本</button>
          <button className="button button--primary" disabled={busy} onClick={() => onUse(selected)}>用此版本准备运营<ArrowRight size={15}/></button>
        </div>}
      </section>}
    </div>}
  </Dialog>
}
