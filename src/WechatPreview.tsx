import { useEffect, useState } from 'react'
import { wechatEmphasisParts, wechatLayout, wechatLayouts, wechatListItems, wechatReadingBlocks, type WechatLayoutPlan } from '../shared/wechatEditorial.ts'
import type { Data } from '../shared/workbench.ts'

function WechatGraphic({ article, kind }: { article: Data; kind: 'cover' | 'outline' }) {
  const [url, setURL] = useState('')
  const [failed, setFailed] = useState(false)
  const payload = JSON.stringify({ kind, article: { title: article.title, digest: article.digest, caption: article.caption, layout: article.layout, column: article.column } })
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/wechat/preview-graphic', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, signal: controller.signal })
        if (response.status === 204) { setURL(''); return }
        if (!response.ok) throw new Error()
        const result = await response.json() as { data: string }
        if (controller.signal.aborted) return
        setURL(result.data); setFailed(false)
      } catch { if (!controller.signal.aborted) { setURL(''); setFailed(true) } }
    }, 220)
    return () => { clearTimeout(timer); controller.abort() }
  }, [payload])
  if (failed) return <p className="muted">图稿预览暂不可用。</p>
  return url ? <img className="wechat-graphic" src={url} alt={kind === 'cover' ? '当前文章封面' : '本文导航图'} width={960} height={kind === 'cover' ? 420 : undefined}/> :
    kind === 'cover' ? <div className="wechat-cover-placeholder" aria-label="正在生成封面"/> : null
}

export function WechatPreview({ article, sources, cover }: { article: Data; sources?: Data[]; cover?: string }) {
  const layout = wechatLayout(article.layout)
  const plan = article.layoutPlan as WechatLayoutPlan | undefined
  const blocks = wechatReadingBlocks(String(article.caption ?? ''), plan)
  const generatedCover = typeof article.coverArt === 'string' && article.useAiCover !== false ? article.coverArt : undefined
  const generatedInline = typeof article.inlineArt === 'string' ? article.inlineArt : undefined
  const emphasis = (value: string) => wechatEmphasisParts(value).map((part, index) => index % 2 ? <strong key={index}>{part}</strong> : part)
  let section = 0
  const numberedByAuthor = blocks.some(block => block.kind === 'heading' && /^第[一二三四五六七八九十\d]+[步节项]/u.test(block.text))
  return <article className="wechat-reading" data-layout={layout}>
    <div className="wechat-reading-meta"><span>{String(article.column ?? '公众号文章')}</span><span>{wechatLayouts[layout].label}</span></div>
    <h3>{String(article.title ?? '')}</h3>
    <p className="wechat-digest">{String(article.digest ?? '')}</p>
    {cover || generatedCover ? <img className="wechat-graphic" src={cover || generatedCover} alt={cover ? '上传的文章封面' : 'AI 生成的文章封面'} width={960} height={420}/> : <WechatGraphic article={article} kind="cover"/>}
    <div className="wechat-prose">
      {blocks.map(({ kind, text, subheading, ordered }, index) => {
        const List = ordered ? 'ol' : 'ul'
        return <div key={index}>
          {kind === 'heading' ? subheading ? <h5>{emphasis(text)}</h5> :
            <h4>{layout === 'guide' && !numberedByAuthor && <small aria-hidden="true">{String(++section).padStart(2, '0')}</small>}{emphasis(text)}</h4> :
            kind === 'quote' ? <blockquote className={index === 0 ? 'wechat-intro' : undefined}>{emphasis(text)}</blockquote> : kind === 'list' ? <List>{wechatListItems(text).map((item, i) => <li key={i}>{emphasis(item)}</li>)}</List> : <p>{emphasis(text)}</p>}
          {index === (generatedInline ? plan?.inline?.block ?? 0 : 0) && article.illustration === true && (generatedInline ? <img className="wechat-graphic" src={generatedInline} alt={plan?.inline?.purpose ?? 'AI 生成的正文插图'} width={960} height={540}/> :
            blocks.some(block => block.kind === 'heading') && <WechatGraphic article={article} kind="outline"/>)}
        </div>
      })}
    </div>
    {!!sources?.length && <div className="wechat-references"><h4>引用资料</h4><ol>{sources.map(source => <li key={String(source.id)} value={Number(source.id)}><a href={String(source.url)} target="_blank" rel="noreferrer">{String(source.title)}</a></li>)}</ol></div>}
  </article>
}
