import { useEffect, useState, type FormEvent } from 'react'
import { Link2, RefreshCw } from 'lucide-react'
import { overseasPlatforms, type SocialPlatform } from '../shared/social.ts'
import type { AccountSnapshot } from '../shared/platformAccounts.ts'
import { researchPlatforms } from '../shared/research.ts'
import { api } from './api.ts'
import { PlatformBrowserConnection } from './PlatformBrowserConnection.tsx'

const help = {
  instagram: { summary: '读取专业账号内容 · 可排期发布单图', credential: 'Instagram 授权令牌', scope: '使用 Meta Instagram Login 给专业账号授权。读取帖子、读取评论、发布单图各有对应权限，排期还需要平台可访问的 JPEG 图片链接。', url: 'https://www.postman.com/meta/instagram/overview' },
  tiktok: { summary: '读取授权账号的公开视频 · 到 TikTok Studio 提交', credential: 'Login Kit 用户访问令牌', scope: '读取需要 user.info.basic 和 video.list。审核后由创作者在 TikTok Studio 上传准备好的视频。', url: 'https://developers.tiktok.com/docs/en/display-api-get-started' },
  facebook: { summary: '公共主页帖子 · 审批后可排期发布文本', credential: '公共主页访问令牌', scope: '选择你有权限管理的公共主页。读取需 pages_read_engagement，发布需 pages_manage_posts。', url: 'https://developers.facebook.com/docs/graph-api/reference/page/feed/' },
  x: { summary: '读取本账号帖子 · 审批后可排期发布文本', credential: 'OAuth 用户访问令牌', scope: '读取账号需 users.read 和 tweet.read，发布还需 tweet.write。公开搜帖可另填 App Bearer Token。', url: 'https://docs.x.com/x-api/posts/create-post' },
}
type Platform = typeof overseasPlatforms[number]
type State = Record<SocialPlatform, { account?: { name: string }; officialSearch: boolean; snapshot?: AccountSnapshot }>
type InstagramState = { instagram: 'missing' | 'workspace' | 'environment'; editable: boolean }

export function SocialPlatforms({ onSaved }: { onSaved: () => Promise<void> }) {
  const [value, setValue] = useState<State>()
  const [instagram, setInstagram] = useState<InstagramState>()
  const [editing, setEditing] = useState<Platform>()
  const [busy, setBusy] = useState<Platform>()
  const [error, setError] = useState<{ platform?: Platform; message: string }>()
  const [notice, setNotice] = useState<{ platform: Platform; message: string }>()
  const load = () => api<State>('/social-platforms').then(setValue)
  useEffect(() => {
    void Promise.all([load(), api<InstagramState>('/model-connections').then(setInstagram)]).catch(cause => setError({ message: cause.message }))
  }, [])

  async function save(event: FormEvent<HTMLFormElement>, platform: Platform) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const token = fields.get('token')
    setBusy(platform); setError(undefined); setNotice(undefined)
    try {
      if (platform === 'instagram') {
        const checked = await api<InstagramState & { readCount: number }>('/platform-connections/instagram', 'PUT', { user: fields.get('user'), token })
        setInstagram(checked)
        setNotice({ platform, message: `已验证媒体读取权限，本次读取 ${checked.readCount} 条帖子。评论和发布权限分别在对应操作中验证。` })
        await onSaved()
      } else {
        const searchToken = fields.get('searchToken')?.toString().trim()
        setValue(await api<State>('/social-platforms/' + platform, 'PUT', { token, ...(searchToken ? { searchToken } : {}) }))
      }
      setEditing(undefined)
    } catch (cause) { setError({ platform, message: cause instanceof Error ? cause.message : '连接失败。' }) }
    finally { setBusy(undefined) }
  }

  async function read(platform: Platform) {
    setBusy(platform); setError(undefined); setNotice(undefined)
    try {
      if (platform === 'instagram') {
        const { readCount } = await api<{ readCount: number }>('/platform-connections/instagram/read', 'POST')
        setNotice({ platform, message: `已验证媒体读取权限，本次读取 ${readCount} 条帖子。` })
      } else {
        await api('/social-platforms/' + platform + '/read', 'POST')
        await load()
      }
    } catch (cause) { setError({ platform, message: cause instanceof Error ? cause.message : '读取失败。' }) }
    finally { setBusy(undefined) }
  }

  return <section className="connections-list social-connections" aria-label="海外平台">
    <h3>海外平台</h3>
    {overseasPlatforms.map(platform => {
      const state = platform === 'instagram' ? undefined : value?.[platform]
      const authorized = platform === 'instagram' ? !!instagram && instagram.instagram !== 'missing' : !!state?.account
      const canEdit = platform === 'instagram' ? !!instagram?.editable && instagram.instagram !== 'environment' : !!value
      const item = help[platform]
      const label = researchPlatforms[platform].label
      return <section className="connection-card" key={platform} aria-label={label}>
        <div className="connection-card-head"><Link2 size={17} aria-hidden="true"/><div><h3>{label}</h3></div></div>
        <PlatformBrowserConnection platform={platform}/>
        <details className="account-route account-api">
          <summary><span>开发接口 · 选填</span><span className="view-tag">{authorized ? platform === 'instagram' ? '已保存授权' : '已验证账号' : '未配置'}</span></summary>
          <div className="account-api-body">
        <p>{item.summary}</p>
        {state?.account && <p className="muted">授权账号 {state.account.name}</p>}
        <div className="row-actions">
          {canEdit && <button type="button" className="button button--small" disabled={!!busy} aria-expanded={editing === platform} onClick={() => {
            setEditing(editing === platform ? undefined : platform); setError(undefined)
          }}>{authorized ? '更换授权' : '授权工作台'}</button>}
          {authorized && <button type="button" className="button button--small" disabled={!!busy} onClick={() => void read(platform)}><RefreshCw size={14}/>{busy === platform && editing !== platform ? '正在读取…' : '检测内容读取'}</button>}
        </div>
        {platform === 'x' && state?.officialSearch && <p className="muted">已配置 X 官方公开搜索。</p>}
        {editing === platform && <form className="connection-form" onSubmit={event => void save(event, platform)}>
          <p className="muted">{item.scope} <a href={item.url} target="_blank" rel="noreferrer">官方授权说明</a></p>
          {platform === 'instagram' && <label>Instagram 专业账号 ID<input name="user" inputMode="numeric" pattern="[0-9]{1,25}" required maxLength={25}/></label>}
          <label>{item.credential}<input name="token" type="password" autoComplete="off" spellCheck={false} maxLength={platform === 'instagram' ? 1200 : 2048} required/></label>
          {platform === 'x' && <label>公开搜索 App Bearer Token<input name="searchToken" type="password" autoComplete="off" spellCheck={false} maxLength={2048} placeholder={state?.officialSearch ? '留空保留已配置的搜索令牌' : '选填'}/></label>}
          <div className="row-actions"><button className="button button--primary button--small" disabled={!!busy}>{busy === platform ? '正在验证…' : '验证并保存授权'}</button></div>
        </form>}
        {error?.platform === platform && <p className="form-error" role="alert">{error.message}</p>}
        {notice?.platform === platform && <p className="success-text" role="status">{notice.message}</p>}
        {state?.snapshot && <details className="data-details"><summary>{state.snapshot.rows.length} 条账号内容</summary>
          <a href={'/api/account-snapshots/' + state.snapshot.id + '/download'}>下载账号资料 JSON</a>
          <ul>{state.snapshot.rows.map((row, index) => <li key={index}>{row.url ? <a href={row.url} target="_blank" rel="noreferrer">{row.title || '打开原帖'}</a> : row.title}</li>)}</ul>
        </details>}
          </div>
        </details>
      </section>
    })}
    {error && !error.platform && <p className="form-error" role="alert">{error.message}</p>}
  </section>
}
