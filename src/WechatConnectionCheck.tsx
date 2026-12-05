import { useState } from 'react'
import { CircleAlert, CircleCheck, RefreshCw } from 'lucide-react'
import type { WechatConnectionCheck as Check } from '../shared/platformAccounts.ts'
import { api } from './api.ts'

export function WechatConnectionCheck({ disabled, onChecking }: { disabled?: boolean; onChecking?: (busy: boolean) => void }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Check>()
  const [error, setError] = useState('')

  async function check() {
    setBusy(true); onChecking?.(true); setError(''); setResult(undefined)
    try { setResult(await api<Check>('/wechat/check-connection', 'POST')) }
    catch (cause) { setError((cause as Error).message) }
    finally { setBusy(false); onChecking?.(false) }
  }

  return <div className="wechat-connection-check">
    <button className="button button--small" type="button" disabled={disabled || busy} onClick={() => void check()}><RefreshCw size={14}/>{busy ? '正在检测…' : '检测公众号连接'}</button>
    {error && <p className="form-error" role="alert">{error}</p>}
    {result && <div className="wechat-check-results" role="status">
      <strong>{result.account} · 微信已确认凭证有效</strong>
      <ul>{result.checks.map(item => <li key={item.key} data-available={item.available}>
        {item.available ? <CircleCheck size={14}/> : <CircleAlert size={14}/>}
        <div>{item.key === 'drafts' ? '读取草稿箱' : '读取已发布文章'} · {item.available ? '通过' : '未通过'}
          {item.message && <p>{item.message}</p>}</div>
      </li>)}</ul>
      <p className="muted">此检测只读取两项列表。正式发布权限以提交后的微信回执为准。</p>
    </div>}
  </div>
}
