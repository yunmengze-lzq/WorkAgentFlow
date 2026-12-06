import { Download } from 'lucide-react'
import { attemptOf, providers, type Data, type Run, type RunEvent } from '../shared/workbench.ts'
import { xhsEditorialFormats, xhsEditorialFormat } from '../shared/xiaohongshu.ts'

export function OperationProvenance({ run, events }: { run: Run; events: RunEvent[] }) {
  const tasks = ['wechat-outline', 'ig-research', 'wechat-write', 'wechat-check', 'wechat-layout', 'wechat-visual', 'ig-writer', 'ig-design', 'ig-community']
  const rows = run.graph.nodes.flatMap(step => {
    if (!tasks.includes(step.sampleTask ?? '')) return []
    const attempt = attemptOf(run.nodes[step.id])
    if (!attempt) return []
    const models = [...new Set(attempt.usage.filter(usage => !usage.failed).map(usage => providers[usage.provider] + ' · ' + usage.model))]
    const related = events.filter(event => event.nodeId === step.id && (event.attemptNumber ?? attemptOf(event.node)?.number) === attempt.number)
    const requests = related.flatMap(event => event.phase === 'skill' && Array.isArray(event.output?.skills) ?
      [{ id: event.id, destination: String(event.output.destination ?? '模型请求'), skills: event.output.skills as Data[] }] : [])
    const visualNotes = related.filter(event => event.phase === 'image' && typeof event.output?.imageKind === 'string' &&
      (typeof event.output.prompt === 'string' || event.output.diagram && !event.output.provider))
    const before = related.find(event => event.output?.before)?.output?.before as Data | undefined
    const revision = related.findLast(event => event.output?.revised)?.output
    const layoutCheck = related.findLast(event => event.phase === 'checks' && typeof event.output?.sections === 'number')
    const format = attempt.output?.editorialFormat
    return [{ id: step.id, name: step.name, models, requests, before, revision, visualNotes, layoutCheck, format, failed: attempt.status === 'failed' }]
  })
  if (!rows.length && !run.uploadedArticle) return null
  return <details className="data-details operation-provenance"><summary>制作记录 · 模型、Skill 与版式</summary>
    {run.uploadedArticle && <p>正文和配图由你上传，使用你确认的原始素材。</p>}
    <dl>{rows.map(row => <div key={row.id}>
      <dt>{row.name}</dt><dd>{row.models.join(' / ') || (row.failed ? '本次尝试没有成功返回模型结果' : '本次尝试暂无模型用量记录')}
        {row.requests.map(request => <details key={request.id}><summary>{request.destination} · {request.skills.map(skill => skill.name).join('、')}</summary>
          <ul>{request.skills.map(skill => <li key={String(skill.id)}>{String(skill.name)} v{String(skill.version)}
            {typeof skill.recipe === 'string' && <small>原版配方 {skill.recipe}</small>}
            {Array.isArray(skill.references) && skill.references.length > 0 && <small>{skill.references.join(' · ')}</small>}
            {skill.truncated === true && <small>引用了一部分原文</small>}</li>)}</ul></details>)}
        {row.layoutCheck && <small>{typeof row.layoutCheck.output?.theme === 'string' && row.layoutCheck.output.theme + ' · '}保留原文 · {String(row.layoutCheck.output?.sections)} 个小节 · {String(row.layoutCheck.output?.highlights)} 处重点标记
          {typeof row.layoutCheck.output?.citations === 'number' && ` · ${row.layoutCheck.output.citations} 处随段出处`}</small>}
        {typeof row.format === 'string' && <small>成品版式 · {xhsEditorialFormats[xhsEditorialFormat(row.format)]}</small>}
        {row.before && row.revision && <details><summary>查看编辑前后</summary>
          {Array.isArray(row.revision.checks) ? <ul>{row.revision.checks.map((check, i) => <li key={i}>{String(check)}</li>)}</ul> :
            typeof row.revision.text === 'string' && <p>{row.revision.text}</p>}
          <details><summary>初稿 · {String(row.before.title ?? '')}</summary><p className="operation-receipt-text">{String(row.before.caption ?? '')}</p></details>
          <details><summary>复核稿 · {String((row.revision.revised as Data).title ?? '')}</summary><p className="operation-receipt-text">{String((row.revision.revised as Data).caption ?? '')}</p></details>
        </details>}
        {row.visualNotes.map(event => <details key={event.id}><summary>{String(event.output?.imageKind)} · {event.output?.diagram ? '正文信息图' : '实际生图提示词'}</summary>
          <p><strong>对应原文</strong> {String(event.output?.anchor ?? '')}</p><p><strong>图片作用</strong> {String(event.output?.purpose ?? '')}</p>
          {typeof event.output?.prompt === 'string' && <p className="operation-receipt-text">{event.output.prompt}</p>}
        </details>)}
      </dd>
    </div>)}</dl>
  </details>
}

export function GeneratedVisual({ value }: { value: unknown }) {
  if (!value || typeof value !== 'object' || !('url' in value) || !('alt' in value) ||
    typeof value.url !== 'string' || !/^\/api\/artifacts\/[a-f\d-]{36}\.(png|jpeg|webp)$/.test(value.url) || typeof value.alt !== 'string') return null
  return <figure className="operation-visual">
    <img src={value.url} alt={value.alt} loading="lazy"/>
    <figcaption><span>AI 配图</span><a className="button button--small" href={value.url} download><Download size={15}/>下载原图</a></figcaption>
  </figure>
}
