import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { approvedNote } from './approvedNote.ts'
import type { Store } from './store.ts'
import type { Run } from '../shared/workbench.ts'
import { AppError } from './validation.ts'

export const previewPath = '/api/browser-preview'
export const previewArticles = previewPath + '/articles/'
export const previewHeader = 'x-workbench-preview'
const previewSubmit = previewPath + '/submit'

export const previewRecipe = (origin: string) => ({
  name: '本机试发站', editor: origin + previewPath + '/editor', title: '#title', body: '#body',
  images: '#images', submit: 'button[type=submit]', receipt: '#receipt', receiptTitle: 'h1', receiptPath: previewArticles,
})

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function document(title: string, content: string) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
    <style>
      :root{color-scheme:light dark}body{margin:0;font:16px/1.65 system-ui,sans-serif;background:Canvas;color:CanvasText}
      main{max-width:860px;margin:auto;padding:clamp(20px,6vw,72px) 20px}
      header{border-bottom:1px solid GrayText;margin-bottom:28px;padding-bottom:20px}
      h1{font-size:clamp(1.75rem,4.2vw,3rem);line-height:1.2;margin:.35em 0}
      .content{white-space:pre-wrap;overflow-wrap:anywhere;max-width:66ch}
      .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:16px;margin-top:28px}
      img{display:block;width:100%;height:auto;border-radius:10px}
      label,input,textarea,button{display:block;margin:12px 0;font:inherit}input,textarea{width:100%;box-sizing:border-box}
    </style></head><body><main>${content}</main></body></html>`
}

interface PreviewArticle extends ReturnType<typeof approvedNote> { publishedAt: number }
const runId = /^[a-f0-9-]{36}$/

export async function registerBrowserPreview(app: FastifyInstance, store: Store, artifactDirectory: string, token?: string) {
  function authorize(value: unknown) {
    if (!token || token !== value) throw new AppError('当前来源无法访问本机试发编辑页。', 403)
  }
  function noteFor(id: unknown) {
    const run = typeof id === 'string' && runId.test(id) ? store.get<Run>('runs', id) : undefined
    if (!run || run.mode !== 'live' || run.status !== 'success') throw new AppError('请先完成并审核本次图文。', 409)
    return approvedNote(run)
  }
  app.get<{ Querystring: { run?: string } }>(previewPath + '/editor', async (request, reply) => {
    authorize(request.headers[previewHeader])
    noteFor(request.query.run)
    return reply.type('text/html; charset=utf-8').send(document('本机试发编辑页', `
      <h1>本机试发编辑页</h1><form method="post" action="${previewSubmit}" enctype="multipart/form-data">
        <input type="hidden" name="run" value="${escapeHtml(request.query.run!)}">
        <label>标题<input id="title" name="title" required></label>
        <label>正文<textarea id="body" name="body" required></textarea></label>
        <label>图卡<input id="images" name="images" type="file" multiple required></label>
        <button type="submit">发布到本机试发站</button>
      </form>`))
  })
  await app.register(async upload => {
    upload.addContentTypeParser('multipart/form-data', { parseAs: 'buffer', bodyLimit: 24_000_000 }, (_, body, done) => done(null, body))
    upload.post<{ Body: Buffer }>(previewSubmit, { bodyLimit: 24_000_000, onRequest: async request => {
      authorize(request.headers[previewHeader])
    } }, async (request, reply) => {
      const form = await new Response(new Uint8Array(request.body), {
        headers: { 'Content-Type': request.headers['content-type'] ?? '' },
      }).formData().catch(() => { throw new AppError('无法读取提交的图文。', 400) })
      const id = String(form.get('run') ?? '')
      const note = noteFor(id)
      const normalized = (text: string) => text.replaceAll('\r\n', '\n')
      const caption = form.get('body')
      const images = form.getAll('images')
      if (form.get('title') !== note.title || typeof caption !== 'string' || normalized(caption) !== normalized(note.caption)
        || images.length !== note.images.length || !images.every(item => item instanceof File && item.type === 'image/png')) {
        throw new AppError('网页提交的图文与审核结果不符。', 422)
      }
      const match = await Promise.all(images.map(async (file, index) => {
        const original = await readFile(join(artifactDirectory, note.images[index]))
        return original.equals(new Uint8Array(await (file as File).arrayBuffer()))
      }))
      if (match.some(value => !value)) throw new AppError('网页提交的图卡与审核版本不符。', 422)
      store.transaction(() => {
        if (!store.get('browser-preview-articles', id)) {
          store.put<PreviewArticle>('browser-preview-articles', id, { ...note, publishedAt: Date.now() })
        }
      })
      return reply.type('text/html; charset=utf-8').send(document('试发回执', `<a id="receipt" href="${previewArticles}${id}">查看试发原文</a>`))
    })
  })
  app.get<{ Params: { id: string } }>(previewArticles + ':id', async (request, reply) => {
    const article = store.get<PreviewArticle>('browser-preview-articles', request.params.id)
    if (!article) throw new AppError('本机试发文章不存在。', 404)
    const publishedAt = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', dateStyle: 'long', timeStyle: 'short',
    }).format(article.publishedAt)
    return reply.type('text/html; charset=utf-8').send(document(article.title, `
      <header><small>本机试发 · 仅工作台可见</small><h1>${escapeHtml(article.title)}</h1>
        <time datetime="${new Date(article.publishedAt).toISOString()}">${publishedAt}（北京时间）</time></header>
      <p class="content">${escapeHtml(article.caption)}</p>
      <div class="cards">${article.images.map((name, index) =>
        `<img src="/api/artifacts/${encodeURIComponent(name)}" alt="图卡 ${index + 1}" width="1080" height="1350">`).join('')}</div>`))
  })
}
