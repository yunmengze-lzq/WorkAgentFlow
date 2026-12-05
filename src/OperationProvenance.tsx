import { Download } from 'lucide-react'
import { attemptOf, providers, type Run, type RunEvent } from '../shared/workbench.ts'

export function OperationProvenance({ run, events }: { run: Run; events: RunEvent[] }) {
  const tasks = ['wechat-outline', 'ig-research', 'wechat-write', 'wechat-check', 'wechat-layout', 'wechat-visual', 'ig-writer', 'ig-design', 'ig-community']
  const rows = run.graph.nodes.flatMap(step => {
    if (!tasks.includes(step.sampleTask ?? '')) return []
    const attempt = attemptOf(run.nodes[step.id])
    if (!attempt) return []
    const models = [...new Set(attempt.usage.filter(usage => !usage.failed).map(usage => providers[usage.provider] + ' · ' + usage.model))]
    const related = events.filter(event => event.nodeId === step.id && (event.attemptNumber ?? attemptOf(event.node)?.number) === attempt.number)
    const methods = [...new Set(related.flatMap(event => event.phase === 'skill' && Array.isArray(event.output?.skills) ?
      event.output.skills.flatMap(skill => typeof skill.name === 'string' && Number(skill.characters) > 0 ? [`${skill.name} v${skill.version}`] : []) : []))]
    const image = related.findLast(event => event.phase === 'image')
    const visualNotes = [...new Set(related.flatMap(event => typeof event.output?.purpose === 'string' ? [event.output.purpose] : []))]
    const layoutCheck = related.findLast(event => event.phase === 'checks' && typeof event.output?.sections === 'number')
    return [{ id: step.id, name: step.name, models, methods, image, visualNotes, layoutCheck, failed: attempt.status === 'failed' }]
  })
  if (!rows.length && !run.uploadedArticle) return null
  return <details className="data-details operation-provenance"><summary>制作记录 · 模型、Skill 与版式</summary>
    {run.uploadedArticle && <p>正文和配图由你上传，使用你确认的原始素材。</p>}
    <dl>{rows.map(row => <div key={row.id}>
      <dt>{row.name}</dt><dd>{row.models.join(' / ') || (row.failed ? '本次尝试没有成功返回模型结果' : '本次尝试暂无模型用量记录')}
        {row.methods.length > 0 && <small>模型请求纳入 {row.methods.join('、')}</small>}
        {row.layoutCheck && <small>原文保留 · {String(row.layoutCheck.output?.sections)} 个小节 · {String(row.layoutCheck.output?.highlights)} 处重点标记</small>}
        {row.visualNotes.length > 0 && <ul>{row.visualNotes.map(note => <li key={note}>{note}</li>)}</ul>}
        {row.image && <small>{row.image.message}</small>}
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
