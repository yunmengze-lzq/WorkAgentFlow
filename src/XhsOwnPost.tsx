import { useState } from 'react'
import { Upload } from 'lucide-react'
import type { RunDetail } from '../shared/workbench.ts'
import { operationEndpoint } from '../shared/operations.ts'
import { api } from './api.ts'

const encode = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(',')[1])
  reader.onerror = () => reject(new Error('图片读取失败。'))
  reader.readAsDataURL(file)
})

export function XhsOwnPost({ projectId, onRun }: { projectId: string; onRun: (detail: RunDetail) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <details className="project-member-fold">
    <summary><Upload size={16}/>提交自有图文</summary>
    <form className="form-stack own-post-form" onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const files = data.getAll('images').filter((item): item is File => item instanceof File && item.size > 0)
      if (!files.length || files.length > 4 || files.some(file => file.size > 2_097_152 || !['image/jpeg', 'image/png'].includes(file.type))) {
        setError('请选择 1–4 张 PNG 或 JPEG，每张不超过 2 MB。')
        return
      }
      setBusy(true); setError('')
      void Promise.all(files.map(encode)).then(images => api<RunDetail>(operationEndpoint('upload', projectId), 'POST', {
        title: data.get('title'), caption: data.get('caption'), aiAssisted: data.get('source') === 'ai', images,
      })).then(onRun, cause => setError((cause as Error).message)).finally(() => setBusy(false))
    }}>
      <label>标题<input name="title" required maxLength={20}/></label>
      <label>正文<textarea name="caption" required maxLength={1000} rows={4}/></label>
      <label>图片（1–4 张，每张最大 2 MB）<input name="images" type="file" accept="image/png,image/jpeg" multiple required/></label>
      <label>稿件来源<select name="source" defaultValue="" required><option value="" disabled>请选择实际情况</option>
        <option value="original">自有图文 · 未使用 AI 创作</option><option value="ai">包含 AI 创作内容</option></select></label>
      <button className="button" disabled={busy}>{busy ? '正在上传…' : '送审图文'}</button>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  </details>
}
