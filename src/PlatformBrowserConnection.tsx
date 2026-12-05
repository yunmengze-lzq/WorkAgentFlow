import { useEffect, useState } from 'react'
import { ArrowUpRight, Monitor } from 'lucide-react'
import { browserPlatformLinks, type BrowserPlatform, type PlatformBrowserStatus } from '../shared/platformAccounts.ts'
import { researchPlatforms } from '../shared/research.ts'
import { api } from './api.ts'

const stateLabel: Record<PlatformBrowserStatus['state'], string> = {
  closed: '待登录', saved: '有登录记录，待验证', waiting: '等待平台确认', connected: '已验证登录', unverified: '待核对登录',
}
const workAreas: Record<BrowserPlatform, string> = {
  wechat: '公众号后台', douyin: '抖音创作者中心', instagram: 'Instagram',
  tiktok: 'TikTok Studio', facebook: 'Meta Business Suite', x: 'X',
}

export function PlatformBrowserConnection({ platform, compact = false, projectId }: { platform: BrowserPlatform; compact?: boolean; projectId?: string }) {
  const project = platform === 'wechat' && projectId ? '?project=' + encodeURIComponent(projectId) : ''
  const path = project ? '/wechat/project-browser' : '/platform-browser/' + platform
  const [status, setStatus] = useState<PlatformBrowserStatus>()
  const [busy, setBusy] = useState<'open' | 'check'>()
  const [error, setError] = useState('')
  const watching = status?.state === 'waiting' || status?.state === 'connected' || status?.state === 'unverified'

  useEffect(() => {
    let active = true
    const update = async () => {
      try {
        const result = await api<PlatformBrowserStatus>(path + project)
        if (active) setStatus(result)
      } catch (cause) {
        if (active) setError((cause as Error).message)
      }
    }
    void update()
    const timer = watching ? setInterval(() => void update(), 3500) : undefined
    return () => { active = false; clearInterval(timer) }
  }, [path, project, watching])

  async function act(action: 'open' | 'check') {
    setBusy(action); setError('')
    try { setStatus(await api<PlatformBrowserStatus>(path + '/' + action + project, 'POST')) }
    catch (cause) { setError((cause as Error).message) }
    finally { setBusy(undefined) }
  }

  const area = workAreas[platform]
  const label = researchPlatforms[platform].label
  const buttons = status?.available === false ?
    <a href={browserPlatformLinks[platform]} target="_blank" rel="noreferrer" className="button button--small">在当前浏览器打开{area}<ArrowUpRight size={14}/></a> :
    <div className="row-actions">
      <button type="button" className="button button--small button--primary" disabled={!status || !!busy} onClick={() => void act('open')}>
        {busy === 'open' ? '正在打开…' : status?.state === 'connected' || compact ? '打开' + area : status?.state === 'saved' ? '恢复网页登录' : '打开网页登录'}
      </button>
      {!compact && <button type="button" className="button button--small" disabled={!status || !!busy} onClick={() => void act('check')}>
        {busy === 'check' ? '正在核对…' : '验证登录'}
      </button>}
    </div>
  const feedback = <>
    {status?.state === 'waiting' && <p role="status">请在工作台主机的窗口完成{platform === 'wechat' ? '微信扫码，选择要运营的公众号' : '平台登录或身份验证'}。完成后状态会更新。</p>}
    {status?.state === 'unverified' && <p role="status">请在窗口里进入{area}的账号主页或内容管理页，再核对登录。</p>}
    {status?.available === false && !compact && <p>工作台主机没有桌面浏览器。可先在当前设备打开平台。</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </>
  if (compact) return <div className="form-stack">{buttons}{feedback}</div>
  return <section className="account-route" aria-label={label + '网页登录'}>
    <div className="account-route-head">
      <Monitor size={16} aria-hidden="true"/><h4>网页登录</h4>
      <span className="view-tag" role="status">{status ? status.available ? stateLabel[status.state] + (status.account ? ' · ' + status.account : '') : '主机浏览器不可用' : '正在检查'}</span>
    </div>
    <p>在工作台打开的窗口登录。下次打开时会复用仍有效的会话。</p>
    {buttons}{feedback}
  </section>
}
