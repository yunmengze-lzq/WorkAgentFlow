import { useEffect, useState } from 'react'
import { wechatEmphasisParts, wechatLayout, wechatLayouts, wechatListItems, wechatReadingBlocks, wechatThemeNames, type WechatLayoutPlan } from '../shared/wechatEditorial.ts'
import { api } from './api.ts'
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

function GzhPreview({ article, sources }: { article: Data; sources?: Data[] }) {
  const [rendered, setRendered] = useState<{ html: string; payload: string }>()
  const [notice, setNotice] = useState('')
  const payload = JSON.stringify({ article, sources: sources?.map(({ id, title, url }) => ({ id, title, url })) })
  const html = rendered?.payload === payload ? rendered.html : ''
  useEffect(() => {
    let active = true
    const debounce = setTimeout(() => {
      void api<{ html: string }>('/wechat/preview-rich-text', 'POST', JSON.parse(payload)).then(result => {
        if (active) { setRendered({ html: result.html, payload }); setNotice('') }
      }, cause => { if (active) { setRendered(undefined); setNotice(cause.message) } })
    }, 220)
    return () => { active = false; clearTimeout(debounce) }
  }, [payload])
  async function copy() {
    try {
      const clipboard = new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }) })
      await navigator.clipboard.write([clipboard])
      setNotice('已复制公众号富文本，可粘贴到编辑器。')
    } catch { setNotice('剪贴板暂不可用，可以下载富文本。') }
  }
  async function download() {
    try {
      const source = article.illustration && typeof article.inlineArt === 'string' ? article.inlineArt : undefined
      let body = html
      if (source) {
        const response = await fetch(source)
        if (!response.ok) throw new Error()
        const image = await response.blob()
        const inline = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = reject
          reader.readAsDataURL(image)
        })
        body = html.replace(source, () => inline)
      }
      const url = URL.createObjectURL(new Blob(['\uFEFF', body], { type: 'text/html;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = '公众号排版正文.html'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch { setNotice('插图读取失败，可以先复制富文本。') }
  }
  return <div className="gzh-preview">
    {html ? <div className="gzh-rich-body" dangerouslySetInnerHTML={{ __html: html }}/> :
      !notice && <p className="muted" role="status">正在生成主题排版…</p>}
    {html && <div className="row-actions gzh-preview-actions"><button type="button" className="button button--small" onClick={() => void copy()}>复制富文本</button>
      <button type="button" className="button button--small" onClick={() => void download()}>下载 HTML</button></div>}
    {notice && <p className="muted" role="status">{notice}</p>}
  </div>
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
    <div className="wechat-reading-meta"><span>{String(article.column ?? '公众号文章')}</span><span>{plan?.edition === 'gzh-components' ? wechatThemeNames[layout] : wechatLayouts[layout].label}</span></div>
    <h3>{String(article.title ?? '')}</h3>
    <p className="wechat-digest">{String(article.digest ?? '')}</p>
    {cover || generatedCover ? <img className="wechat-graphic" src={cover || generatedCover} alt={cover ? '上传的文章封面' : 'AI 生成的文章封面'} width={960} height={420}/> : <WechatGraphic article={article} kind="cover"/>}
    {plan?.edition === 'gzh-components' ? <GzhPreview article={article} sources={sources}/> : <><div className="wechat-prose">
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
    </>}
  </article>
}
