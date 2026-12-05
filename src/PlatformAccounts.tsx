import { useEffect, useState, type FormEvent } from 'react'
import { ArrowUpRight, Link2, RefreshCw } from 'lucide-react'
import { connectedPlatforms, wechatLinks, type AccountsState, type ConnectedPlatform } from '../shared/platformAccounts.ts'
import { researchPlatforms } from '../shared/research.ts'
import { api } from './api.ts'
import { WechatConnectionCheck } from './WechatConnectionCheck.tsx'
import { XhsAccountConnection } from './XhsAccountConnection.tsx'
import { PlatformBrowserConnection } from './PlatformBrowserConnection.tsx'
import { xhsOperationId } from '../shared/xiaohongshu.ts'

const help = {
  xiaohongshu: { description: '网页登录负责发布与互动。开放平台身份授权可以单独配置。', fields: ['App ID', 'App Secret'], console: 'https://openaccount.xiaohongshu.com/' },
  douyin: { description: '可在创作者中心提交内容，或接入开放平台读取自己的视频和互动数据。', fields: ['Client Key', 'Client Secret'], console: 'https://open.douyin.com/' },
  wechat: { description: '用已登录网页发布可跳过开发凭证。接口发布、自动留言和后台数据使用开发接口。', fields: ['AppID', 'AppSecret'], console: 'https://mp.weixin.qq.com/' },
}

type Device = { url: string; userCode: string; expiresAt: number; interval: number }

export function PlatformAccounts({ auth, onlyXhs, onlyWechat, xhsProject = xhsOperationId, onWechatSaved }: {
  auth?: string; onlyXhs?: boolean; onlyWechat?: boolean; xhsProject?: string; onWechatSaved?: () => void
}) {
  const [state, setState] = useState<AccountsState>()
  const [editing, setEditing] = useState<ConnectedPlatform>()
  const [operation, setOperation] = useState<ConnectedPlatform>()
  const [checkingWechat, setCheckingWechat] = useState(false)
  const [wechatSaved, setWechatSaved] = useState(false)
  const [wechatConfigVersion, setWechatConfigVersion] = useState(0)
  const [device, setDevice] = useState<Device>()
  const [qrImage, setQrImage] = useState<{ url: string; image: string }>()
  const [scanned, setScanned] = useState(false)
  const [error, setError] = useState(auth === 'failed' ? '抖音授权未完成，请核对应用的回调地址和权限。' : '')
  const refresh = () => api<AccountsState>('/account-platforms?project=' + encodeURIComponent(xhsProject)).then(setState)
  useEffect(() => { void refresh().catch(cause => setError(cause.message)) }, [xhsProject])

  useEffect(() => {
    if (!device) return
    let active = true
    void import('qrcode').then(code => code.toDataURL(device.url, { width: 148, margin: 2 }))
      .then(image => { if (active) setQrImage({ url: device.url, image }) }).catch(() => undefined)
    return () => { active = false }
  }, [device])

  useEffect(() => {
    if (!device) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const check = async () => {
      if (Date.now() >= device.expiresAt) {
        setDevice(undefined); setError('授权码已过期，请重新开始。'); return
      }
      try {
        const result = await api<{ state: string }>('/account-platforms/xiaohongshu/check', 'POST')
        if (!active) return
        if (result.state === 'connected') { setDevice(undefined); await refresh(); return }
        if (result.state === 'scanned') setScanned(true)
        timer = setTimeout(() => void check(), device.interval)
      } catch (cause) {
        if (active) { setDevice(undefined); setError(cause instanceof Error ? cause.message : '授权状态读取失败。') }
      }
    }
    timer = setTimeout(() => void check(), device.interval)
    return () => { active = false; clearTimeout(timer) }
  }, [device])

  async function save(event: FormEvent<HTMLFormElement>, platform: ConnectedPlatform) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setOperation(platform); setError('')
    try {
      const result = await api<AccountsState>('/account-platforms/' + platform, 'PUT', { id: data.get('app'), secret: data.get('secret') })
      setState(current => ({ ...result, xhsBrowser: current?.xhsBrowser }))
      form.reset(); setEditing(undefined); if (platform === 'xiaohongshu') setDevice(undefined)
      if (platform === 'wechat') { setWechatSaved(true); setWechatConfigVersion(current => current + 1); onWechatSaved?.() }
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法保存凭证。') }
    finally { setOperation(undefined) }
  }

  async function start(platform: 'douyin' | 'xiaohongshu') {
    setOperation(platform); setError('')
    try {
      if (platform === 'douyin') {
        const result = await api<{ url: string }>('/account-platforms/douyin/start', 'POST')
        window.location.assign(result.url)
      } else {
        setScanned(false)
        setDevice(await api<Device>('/account-platforms/xiaohongshu/start', 'POST'))
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : '暂时无法发起授权。') }
    finally { setOperation(undefined) }
  }

  async function read(platform: 'douyin' | 'wechat') {
    setOperation(platform); setError('')
    try { await api('/account-platforms/' + platform + '/read', 'POST'); await refresh() }
    catch (cause) { setError(cause instanceof Error ? cause.message : '读取账号资料失败。') }
    finally { setOperation(undefined) }
  }

  return <>
    <div className="connections-list">
      {!onlyWechat && !onlyXhs && <div className="platform-intro"><h3>国内平台</h3><p>可以先运行工作流。需要进入账号时，再打开对应的网页登录。每个平台的会话独立保存。</p></div>}
      {connectedPlatforms.filter(platform => (!onlyXhs || platform === 'xiaohongshu') && (!onlyWechat || platform === 'wechat')).map(platform => {
      const account = state?.platforms[platform]
      const item = help[platform]
      return <section className="connection-card" key={platform} aria-label={researchPlatforms[platform].label}>
        <div className="connection-card-head"><Link2 size={17}/><div><h3>{researchPlatforms[platform].label}</h3><p>{item.description}</p></div>
        </div>
        {platform === 'xiaohongshu' && <XhsAccountConnection key={xhsProject} id={xhsProject} account={state?.xhsBrowser?.account}
          checkedAt={state?.xhsBrowser?.checkedAt} available={state ? state.xhsBrowser?.available : false}/>}
        {platform !== 'xiaohongshu' && <PlatformBrowserConnection key={platform} platform={platform}/>}
        <details className="account-route account-api">
          <summary><span>{platform === 'xiaohongshu' ? '开放平台身份授权 · 选填' : platform === 'douyin' ? '开放平台数据读取 · 选填' : '开发接口 · 选填'}</span>
            <span className="view-tag">{account?.authorized ? platform === 'xiaohongshu' ? '身份已授权' : '已连接' :
              account?.configured ? platform === 'wechat' ? '凭证已保存' : '待授权' : '未配置'}</span></summary>
          <div className="account-api-body">
        {platform === 'wechat' && editing === 'wechat' && <div className="wechat-connect-guide">
          <ol>
            <li><strong>打开微信开发者平台</strong><p>扫码登录后，选「我的业务 → 公众号/服务号/带货助手」，进入要运营的账号。</p></li>
            <li><strong>保存账号开发凭证</strong><p>在账号详情查看 AppID，把已有 AppSecret 填在下方。如果忘记密钥，先确认旧服务是否使用它，再决定是否重置。</p></li>
            <li><strong>返回这里检测连接</strong><p>如果微信提示 IP 白名单，在该账号的开发设置中添加提示的服务器出口 IP，再检测。</p></li>
          </ol>
          <div className="row-actions">
            <a className="button button--primary button--small" href={wechatLinks.developer} target="_blank" rel="noreferrer">打开微信开发者平台<ArrowUpRight size={14}/></a>
            <a className="button button--quiet button--small" href={wechatLinks.credentials} target="_blank" rel="noreferrer">查看官方操作图<ArrowUpRight size={14}/></a>
          </div>
          <details className="data-details"><summary>为什么在公众平台扫码后还要连接？</summary>
            <p>公众平台扫码登录授权的是当前网页。工作台一键扫码接入需要微信开放平台的第三方平台资格与授权回调；当前工作台使用你自己账号的开发接口。</p>
            <p>正式发布还取决于账号权限。微信文档说明，个人主体、未认证企业主体及不支持认证的账号没有该发布接口的调用权限。</p>
            <div className="row-actions"><a href={wechatLinks.authorization} target="_blank" rel="noreferrer">扫码授权机制</a><a href={wechatLinks.publish} target="_blank" rel="noreferrer">发布接口权限</a></div>
          </details>
        </div>}
        <div className="row-actions">
          <button type="button" className="button button--small" disabled={!!operation || platform === 'wechat' && checkingWechat} onClick={() => setEditing(editing === platform ? undefined : platform)}>{account?.configured ? '更换应用凭证' : platform === 'wechat' ? '填写公众号凭证' : '配置应用凭证'}</button>
          {account?.configured && platform === 'xiaohongshu' && <button className="button button--small" disabled={!!operation} onClick={() => void start(platform)}>开始官方扫码</button>}
          {account?.configured && platform === 'douyin' && <button className="button button--small" disabled={!!operation || !state?.douyinCallback} onClick={() => void start(platform)}>开始抖音授权</button>}
          {account?.configured && (platform === 'wechat' || platform === 'douyin' && account.authorized) &&
            <button type="button" className="button button--small" disabled={!!operation || platform === 'wechat' && checkingWechat} onClick={() => void read(platform)}><RefreshCw size={14}/>读取我的内容</button>}
          {platform !== 'wechat' && <a className="button button--small" href={item.console} target="_blank" rel="noreferrer">打开开放平台<ArrowUpRight size={14}/></a>}
        </div>
        {platform === 'douyin' && account?.configured && <p className="muted">{state?.douyinCallback ? <>开发者后台回调地址 <code>{state.douyinCallback}</code></> : '扫码回调需要已登记且有登录保护的 HTTPS 工作台。'}</p>}
        {editing === platform && <form className="connection-form" onSubmit={event => void save(event, platform)}>
          <label>{item.fields[0]}<input name="app" autoComplete="off" maxLength={120} required/></label>
          <label>{item.fields[1]}<input name="secret" type="password" autoComplete="off" spellCheck={false} maxLength={512} required/></label>
          <div className="row-actions"><button className="button button--primary button--small" type="submit" disabled={!!operation}>保存应用凭证</button></div>
        </form>}
        {platform === 'wechat' && wechatSaved && <p role="status" className="muted">凭证已保存，可以检测微信连接。</p>}
        {platform === 'wechat' && account?.configured && <WechatConnectionCheck key={wechatConfigVersion} disabled={!!operation} onChecking={setCheckingWechat}/>}
        {platform === 'xiaohongshu' && device && <div className="platform-device" role="status">{qrImage?.url === device.url && <img src={qrImage.image} width={148} height={148} alt="小红书官方授权二维码"/>}<div><p>{scanned ? '已扫码，请在手机上确认。' : '用小红书 App 扫码并确认授权。'}</p>
          <a className="button button--small" href={device.url} target="_blank" rel="noreferrer">打开授权页{device.userCode && ' · ' + device.userCode}<ArrowUpRight size={14}/></a></div></div>}
        {account?.snapshot && <details className="data-details"><summary>{new Date(account.snapshot.fetchedAt).toLocaleString('zh-CN')} · {account.snapshot.rows.length} 条账号资料</summary>
          <a href={`/api/account-snapshots/${account.snapshot.id}/download`}>下载账号资料 JSON</a>
          <div className="report-table-scroll"><table className="report-table"><thead><tr><th>内容</th>{platform === 'douyin' && <><th>播放</th><th>点赞</th><th>评论</th></>}</tr></thead>
            <tbody>{account.snapshot.rows.map((row, index) => <tr key={index}><th scope="row">{row.url ? <a href={row.url} target="_blank" rel="noreferrer">{row.title || '打开内容'}</a> : row.title}</th>
              {platform === 'douyin' && <><td>{row.views ?? '—'}</td><td>{row.likes ?? '—'}</td><td>{row.comments ?? '—'}</td></>}</tr>)}</tbody></table></div>
        </details>}
        </div></details>
      </section>
    })}</div>
    {error && <p className="form-error" role="alert">{error}</p>}
  </>
}
