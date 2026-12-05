import { useState } from 'react'
import { Monitor, ShieldCheck } from 'lucide-react'
import { operationEndpoint } from '../shared/operations.ts'
import { api } from './api.ts'
import type { XhsWorkspaceStatus } from './XiaohongshuDesk.tsx'
import { projectTimestamp } from './projects.ts'

export function XhsAccountConnection({ id, account, available, checkedAt, onUpdate }: {
  id?: string; account?: string; available?: boolean; checkedAt?: number; onUpdate?: (value: XhsWorkspaceStatus) => void
}) {
  const [busy, setBusy] = useState<'login' | 'check'>()
  const [verified, setVerified] = useState<{ account?: string; at: number }>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  async function act(action: 'login' | 'check') {
    setBusy(action); setError(''); setNotice('')
    try {
      if (action === 'login') {
        await api(operationEndpoint('comments/login', id), 'POST')
        setNotice('扫码窗口已在工作台主机打开。扫码后回来点「验证登录」。')
      } else {
        const result = await api<XhsWorkspaceStatus>(operationEndpoint('account/check', id), 'POST')
        setVerified({ account: result.browserAccount, at: Date.now() }); onUpdate?.(result)
        setNotice('账号已核对。发布前工作台会再次核对目标账号。')
      }
    } catch (cause) { setError((cause as Error).message) }
    finally { setBusy(undefined) }
  }
  const bound = verified?.account ?? account
  const at = verified?.at ?? checkedAt
  return <section className="account-route" aria-label="小红书网页登录">
    <div className="account-route-head"><Monitor size={16} aria-hidden="true"/><h4>网页登录</h4><span className="view-tag" role="status">{verified?.account ? '已验证登录 · ' + verified.account : bound ? '上次绑定 · ' + bound : '待登录'}</span></div>
    <p>在本项目的浏览器里扫码。工作台会复用有效会话，供发布图文、核对原帖和处理评论。</p>
    {bound && at && <small className="muted">上次验证于 {projectTimestamp.format(at)}</small>}
    <div className="row-actions"><button className="button button--small button--primary" disabled={!!busy || available === false} onClick={() => void act('login')}>{busy === 'login' ? '正在打开…' : '打开网页登录'}</button>
      <button className="button button--small" disabled={!!busy || available === false} onClick={() => void act('check')}>{busy === 'check' ? '正在验证…' : '验证登录'}</button></div>
    {available === false && <p className="muted">此工作台主机暂时没有可打开的登录浏览器。</p>}
    {notice && <p role="status"><ShieldCheck size={14}/> {notice}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </section>
}
